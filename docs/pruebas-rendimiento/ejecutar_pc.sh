#!/usr/bin/env bash
# =====================================================================
# Pruebas de rendimiento PC-01 a PC-15 (Productos y Proveedores y Compras)
# en Minikube, a través del API Gateway, guardando resultados y recursos.
#
# Uso (desde la raíz del repositorio):
#   ./docs/pruebas-rendimiento/ejecutar_pc.sh antes            los 15 escenarios
#   ./docs/pruebas-rendimiento/ejecutar_pc.sh despues PC-09    solo algunos
#
# Resultados: docs/pruebas-rendimiento/resultados/productos-compras/<fase>/
#   <escenario>_stats.csv / .html / .log   salida de Locust
#   PC-09_escalones.csv, PC-15_fases.csv    resultados por escalón o fase
#   recursos.log                             CPU, memoria y réplicas cada 15 s
# Resumen y comparación: python3 docs/pruebas-rendimiento/resumir_pc.py
# =====================================================================
set -uo pipefail

FASE="${1:?Indique la fase: antes o despues}"
shift || true
NS="cotton-cloud-paper"
LF="docs/pruebas-rendimiento/locustfile_productos_compras.py"
DIR="docs/pruebas-rendimiento/resultados/productos-compras/$FASE"
export GATEWAY_URL="${GATEWAY_URL:-http://$(minikube ip):30080}"
mkdir -p "$DIR"

# Escenarios: etiqueta | clases de usuario | usuarios | usuarios por segundo | duración
# (PC-09 y PC-15 usan formas de carga: escalones de estrés y pico continuo)
ESCENARIOS="
PC-01|ProductosUser|1|1|30s
PC-02|ProductosUser|100|4|5m
PC-03|ProductosUser|20|5|1m
PC-04|ProductosUser|50|5|2m
PC-05|ProductosUser|20|5|1m
PC-06|ProductosUser|10|2|1m
PC-07|ProductosUser|50|5|5m
PC-08|ProductosUser|20|5|1m
PC-09|ProductosUser|estres||
PC-10|ComprasUser|50|5|5m
PC-11|ComprasUser|20|5|30m
PC-12|ComprasUser|20|5|1m
PC-13|ComprasUser|20|5|1m
PC-14|ComprasUser|10|2|1m
PC-15|ProductosUser ComprasUser|pico||
"
SELECCION=" $* "

# Recursos (CPU, memoria y réplicas) cada 15 s mientras corren las pruebas
(
  while true; do
    echo "=== $(date '+%Y-%m-%d %H:%M:%S')"
    kubectl top pods -n "$NS" --no-headers 2>/dev/null
    kubectl get hpa -n "$NS" --no-headers 2>/dev/null
    sleep 15
  done
) >> "$DIR/recursos.log" &
MONITOR=$!
trap 'kill $MONITOR 2>/dev/null' EXIT

echo "Fase: $FASE | Gateway: $GATEWAY_URL | Resultados: $DIR"
echo "$ESCENARIOS" | while IFS='|' read -r etq clases usuarios tasa duracion; do
  [ -z "$etq" ] && continue
  if [ "$SELECCION" != "  " ] && [[ "$SELECCION" != *" $etq "* ]]; then continue; fi
  echo; echo "==> $etq ($(date '+%H:%M:%S'))"
  echo "### $etq inicio" >> "$DIR/recursos.log"   # marca para separar los recursos por escenario
  if [ "$usuarios" = "estres" ] || [ "$usuarios" = "pico" ]; then
    nombre="$etq"
    [ "$usuarios" = "estres" ] && salida="$DIR/PC-09_escalones.csv" || salida="$DIR/PC-15_fases.csv"
    FORMA="$usuarios" RESULTADO_FASES="$salida" \
      locust -f "$LF" --headless --tags "$etq" --only-summary \
      --csv "$DIR/$nombre" --html "$DIR/$nombre.html" $clases > "$DIR/$nombre.log" 2>&1
    awk '/\[fases\]/{f=1} f&&/^\[20/{exit} f' "$DIR/$nombre.log"
  else
    nombre="${etq}_${usuarios}u"
    locust -f "$LF" --headless --tags "$etq" --users "$usuarios" --spawn-rate "$tasa" \
      --run-time "$duracion" --only-summary \
      --csv "$DIR/$nombre" --html "$DIR/$nombre.html" $clases > "$DIR/$nombre.log" 2>&1
    grep -m1 -E "^\s*Aggregated" "$DIR/$nombre.log"
  fi
done
echo; echo "Listo. Resultados en $DIR"
