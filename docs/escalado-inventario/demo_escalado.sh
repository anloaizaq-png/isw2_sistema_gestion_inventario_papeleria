#!/usr/bin/env bash
# =====================================================================
# Demostración de escalado de Inventario (RNF05) - consultas de stock
#
# Requisitos: sistema desplegado con ./k8s/desplegar.sh, kubectl, python3 y locust.
#
# Uso (desde la raíz del repositorio):
#   ./docs/escalado-inventario/demo_escalado.sh
#   USUARIOS=80 DURACION=4m ./docs/escalado-inventario/demo_escalado.sh
#   GATEWAY_URL=http://127.0.0.1:54321 ./docs/escalado-inventario/demo_escalado.sh
#
# Fases (misma carga en las dos):
#   antes   -> sin HPA, inventario-service fijo en 1 réplica
#   despues -> con k8s/inventario/hpa.yaml (2 a 6 réplicas por CPU)
# Resultados: docs/escalado-inventario/resultados/<fecha>/
# =====================================================================
set -euo pipefail

NS="cotton-cloud-paper"
DEPLOY="inventario-service"
USUARIOS="${USUARIOS:-60}"
TASA="${TASA:-10}"
DURACION="${DURACION:-3m}"
DIR="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
SALIDA="$DIR/resultados/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$SALIDA"

paso() { echo; echo "==> $*"; }

for cmd in kubectl python3 locust; do
  command -v "$cmd" >/dev/null || { echo "Falta '$cmd' en el PATH"; exit 1; }
done
kubectl get deployment "$DEPLOY" -n "$NS" >/dev/null || { echo "Despliegue primero con ./k8s/desplegar.sh"; exit 1; }

# 1. URL del Gateway (único punto de entrada, NodePort 30080)
PF_PID=""
limpiar() {
  [ -n "${MUESTREO_PID:-}" ] && kill "$MUESTREO_PID" 2>/dev/null || true
  [ -n "$PF_PID" ] && kill "$PF_PID" 2>/dev/null || true
}
trap limpiar EXIT

if [ -z "${GATEWAY_URL:-}" ]; then
  candidato="http://$(minikube ip 2>/dev/null):30080"
  if curl -sf -m 3 "$candidato/health" >/dev/null 2>&1; then
    GATEWAY_URL="$candidato"
  else
    # Docker Desktop en Mac/Windows: la IP de Minikube no es alcanzable desde el equipo.
    # Lo ideal es exportar GATEWAY_URL con la salida de: minikube service gateway-service -n cotton-cloud-paper --url
    echo "La IP de Minikube no responde; se usa kubectl port-forward (un solo pod del Gateway)."
    echo "Para medir sin ese cuello de botella, exporte GATEWAY_URL con 'minikube service gateway-service -n $NS --url'."
    kubectl port-forward -n "$NS" svc/gateway-service 30080:8080 >/dev/null 2>&1 &
    PF_PID=$!
    sleep 3
    GATEWAY_URL="http://127.0.0.1:30080"
  fi
fi
curl -sf -m 5 "$GATEWAY_URL/health" >/dev/null || { echo "El Gateway no responde en $GATEWAY_URL"; exit 1; }
echo "Gateway: $GATEWAY_URL"
export GATEWAY_URL

# 2. Datos de prueba (idempotente)
paso "Preparando productos, bodegas y existencias de demostración"
python3 -I "$DIR/preparar_datos.py" --gateway "$GATEWAY_URL"

# Las evidencias de kubectl no deben abortar la prueba si la API tarda en responder
esperar_api() {
  for _ in $(seq 1 30); do
    kubectl get --raw /readyz --request-timeout=5s >/dev/null 2>&1 && return 0
    echo "La API de Kubernetes no responde; reintentando en 10 s..."
    sleep 10
  done
  echo "La API de Kubernetes sigue sin responder: revise los recursos de Minikube (minikube start --cpus=4 --memory=4608)."
  exit 1
}

# Muestrea cada 10 s: hora, réplicas listas, réplicas deseadas, % CPU medio del HPA
muestrear() {
  local archivo="$1"
  echo "hora,listas,deseadas,cpu_hpa" > "$archivo"
  while true; do
    listas=$(kubectl get deploy "$DEPLOY" -n "$NS" -o jsonpath='{.status.readyReplicas}' 2>/dev/null || echo 0)
    deseadas=$(kubectl get deploy "$DEPLOY" -n "$NS" -o jsonpath='{.spec.replicas}' 2>/dev/null || echo 0)
    cpu=$(kubectl get hpa "$DEPLOY" -n "$NS" -o jsonpath='{.status.currentMetrics[0].resource.current.averageUtilization}' 2>/dev/null || echo "")
    echo "$(date +%H:%M:%S),${listas:-0},${deseadas:-0},${cpu:--}" >> "$archivo"
    sleep 10
  done
}

fase() {
  local nombre="$1"
  paso "Fase '$nombre': $USUARIOS usuarios, $DURACION"
  esperar_api
  kubectl get pods -n "$NS" -l app="$DEPLOY" -o wide > "$SALIDA/${nombre}_pods_inicio.txt" 2>&1 || true
  muestrear "$SALIDA/${nombre}_replicas.csv" &
  MUESTREO_PID=$!
  locust -f "$DIR/locustfile_escalado.py" --host "$GATEWAY_URL" --headless \
    -u "$USUARIOS" -r "$TASA" -t "$DURACION" --only-summary \
    --csv "$SALIDA/$nombre" --html "$SALIDA/${nombre}.html" || true
  kubectl top pods -n "$NS" -l app="$DEPLOY" > "$SALIDA/${nombre}_top.txt" 2>&1 || true
  kubectl get pods -n "$NS" -l app="$DEPLOY" -o wide > "$SALIDA/${nombre}_pods_fin.txt" 2>&1 || true
  kubectl get hpa -n "$NS" > "$SALIDA/${nombre}_hpa.txt" 2>&1 || true
  kubectl describe hpa "$DEPLOY" -n "$NS" > "$SALIDA/${nombre}_hpa_eventos.txt" 2>&1 || true
  kill "$MUESTREO_PID" 2>/dev/null || true
  MUESTREO_PID=""
}

# 3. ANTES: sin HPA y 1 réplica
paso "Quitando el HPA y fijando $DEPLOY en 1 réplica"
kubectl delete hpa "$DEPLOY" -n "$NS" --ignore-not-found
kubectl scale deployment/"$DEPLOY" -n "$NS" --replicas=1
kubectl rollout status deployment/"$DEPLOY" -n "$NS" --timeout=180s
sleep 20   # deja que terminen los pods sobrantes
fase antes

# 4. DESPUÉS: con HPA
paso "Aplicando k8s/inventario/hpa.yaml (2 a 6 réplicas)"
esperar_api
kubectl apply -f "$RAIZ/k8s/inventario/hpa.yaml"
kubectl rollout status deployment/"$DEPLOY" -n "$NS" --timeout=180s
sleep 30   # el HPA necesita una primera lectura de métricas
fase despues

# 5. Comparación
paso "Comparación (también en $SALIDA/comparacion.md)"
python3 -I "$DIR/comparar.py" "$SALIDA"

echo
echo "Evidencias en: $SALIDA"
echo "El HPA queda aplicado; bajará a 2 réplicas tras ~2 minutos sin carga."
