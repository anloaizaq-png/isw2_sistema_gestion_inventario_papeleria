#!/usr/bin/env bash
# =====================================================================
# Ronda completa de pruebas P3-01 a P3-15 (Inventario y Ventas) sobre Minikube.
#
# Uso (desde la raíz del repositorio):
#   GATEWAY_URL=http://127.0.0.1:<puerto> ./docs/pruebas-rendimiento/ejecutar_p3.sh <ronda> [--reiniciar-datos]
#   SOLO="P3-01 P3-02" ...   ejecuta solo esos escenarios
#
#   <ronda>             nombre de la ronda: antes, despues, ... (carpeta de resultados)
#   --reiniciar-datos   VACÍA las tablas de db-inventario y db-ventas antes de empezar, para que
#                       todas las rondas partan del mismo estado. Solo para el entorno de pruebas.
#
# Por escenario guarda en docs/pruebas-rendimiento/resultados/inventario-ventas/<ronda>/:
#   P3-XX.html, P3-XX_stats.csv, P3-XX_failures.csv y P3-XX_recursos.csv (CPU/memoria cada 5 s).
# Al final: consistencia.md (verificación en base de datos) y resumen.md.
# =====================================================================
set -euo pipefail

RONDA="${1:?Indique la ronda: antes | despues | ...}"
NS="cotton-cloud-paper"
DIR="$(cd "$(dirname "$0")" && pwd)"
SALIDA="$DIR/resultados/inventario-ventas/$RONDA"
: "${GATEWAY_URL:?Exporte GATEWAY_URL (minikube service gateway-service -n cotton-cloud-paper --url)}"
mkdir -p "$SALIDA"

# id usuarios rampa duración
ESCENARIOS="
P3-01 10 2 1m
P3-02 40 5 1m
P3-03 80 10 2m
P3-04 10 2 1m
P3-05 40 5 1m
P3-06 5 1 1m
P3-07 30 5 2m
P3-08 20 4 1m
P3-09 10 2 1m
P3-10 40 5 1m
P3-11 5 1 1m
P3-12 30 5 2m
P3-13 5 1 1m
P3-14 20 4 1m
P3-15 40 5 1m
"

if [ "${2:-}" = "--reiniciar-datos" ]; then
  echo "==> Vaciando las tablas de Inventario y Ventas (entorno de pruebas)"
  kubectl exec -n "$NS" deploy/db-inventario -- sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" inventario -e "SET FOREIGN_KEY_CHECKS=0; TRUNCATE movimiento; TRUNCATE traslado; TRUNCATE existencia; TRUNCATE bodega; SET FOREIGN_KEY_CHECKS=1;"' 2>/dev/null
  kubectl exec -n "$NS" deploy/db-ventas -- sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" ventas -e "SET FOREIGN_KEY_CHECKS=0; TRUNCATE detalle_devolucion; TRUNCATE devolucion; TRUNCATE detalle_venta; TRUNCATE venta; SET FOREIGN_KEY_CHECKS=1;"' 2>/dev/null
fi

echo "==> Preparando datos de la ronda '$RONDA'"
python3 -I "$DIR/preparar_datos_p3.py" --gateway "$GATEWAY_URL" --ronda "$RONDA"
cp "$DIR/datos_p3.json" "$SALIDA/datos_p3.json"

# Recursos cada 5 s: hora, pod, cpu(m), memoria(Mi)
muestrear() {
  echo "hora,pod,cpu_m,mem_mi" > "$1"
  while true; do
    kubectl top pods -n "$NS" --no-headers 2>/dev/null \
      | awk -v h="$(date +%H:%M:%S)" '{gsub("m","",$2); gsub("Mi","",$3); print h","$1","$2","$3}' >> "$1" || true
    sleep 5
  done
}

esperar_reposo() {
  # Entre escenarios: todos los servicios listos (un escenario no debe heredar la caída del anterior)
  for d in gateway-service inventario-service ventas-service productos-service; do
    kubectl wait -n "$NS" --for=condition=available "deployment/$d" --timeout=300s >/dev/null || true
  done
  # y el HPA de vuelta al mínimo, para que cada prueba parta igual
  for _ in $(seq 1 30); do
    r=$(kubectl get deploy inventario-service -n "$NS" -o jsonpath='{.status.readyReplicas}' 2>/dev/null || echo 0)
    [ "${r:-0}" -le 2 ] && return 0
    sleep 10
  done
}

echo "$ESCENARIOS" | while read -r id usuarios rampa duracion; do
  [ -z "$id" ] && continue
  if [ -n "${SOLO:-}" ] && ! echo " $SOLO " | grep -q " $id "; then continue; fi
  esperar_reposo
  echo "==> $id: $usuarios usuarios, rampa $rampa/s, $duracion"
  muestrear "$SALIDA/${id}_recursos.csv" &
  MPID=$!
  locust -f "$DIR/locustfile_inventario_ventas.py" --host "$GATEWAY_URL" --headless \
    --tags "$id" -u "$usuarios" -r "$rampa" -t "$duracion" --only-summary \
    --csv "$SALIDA/$id" --html "$SALIDA/$id.html" > "$SALIDA/${id}_locust.log" 2>&1 || true
  kill "$MPID" 2>/dev/null || true
  rm -f "$SALIDA/${id}_stats_history.csv" "$SALIDA/${id}_exceptions.csv"
  tail -n 4 "$SALIDA/${id}_locust.log" | head -n 1
done

echo "==> Verificando consistencia en las bases de datos"
python3 -I "$DIR/verificar_consistencia_p3.py" --salida "$SALIDA/consistencia.md" || true

echo "==> Resumen"
python3 -I "$DIR/resumen_p3.py" "$SALIDA"
