#!/usr/bin/env bash
# =====================================================================
# Despliegue completo de Cotton Cloud Paper en Minikube
#
# Uso (desde la raíz del repositorio):
#   ./k8s/desplegar.sh                 construye las imágenes y despliega todo
#   ./k8s/desplegar.sh --sin-construir despliega sin reconstruir las imágenes
#
# Orden: namespace -> configuración y bases de datos -> servicios -> Gateway.
# Para borrar todo:  kubectl delete namespace cotton-cloud-paper
# =====================================================================
set -euo pipefail

NS="cotton-cloud-paper"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"

CONSTRUIR=true
if [ "${1:-}" = "--sin-construir" ]; then
  CONSTRUIR=false
fi

# Componentes en orden de arranque (carpetas dentro de k8s/)
COMPONENTES=(productos inventario ventas compras analitica gateway)

paso() { echo; echo "==> $*"; }

# 1. Minikube en ejecución
paso "Verificando Minikube"
if ! minikube status >/dev/null 2>&1; then
  echo "Minikube no está iniciado. Inícielo con:"
  echo "  minikube start --cpus=4 --memory=4608"
  exit 1
fi

# 2. metrics-server: lo necesita el escalado automático (HPA) de Productos
paso "Habilitando metrics-server"
minikube addons enable metrics-server

# 3. Imágenes: se construyen dentro de Minikube, por eso los Deployment usan
#    imagePullPolicy: IfNotPresent. "minikube image build" funciona con cualquier
#    motor del clúster (Docker o containerd), sin configurar nada más.
if [ "$CONSTRUIR" = true ]; then
  paso "Construyendo imágenes dentro de Minikube (la primera vez tarda varios minutos)"
  minikube image build -t cotton-gateway:1.0    ./api-gateway
  minikube image build -t cotton-productos:1.1  ./productos
  minikube image build -t cotton-inventario:1.3 ./inventario
  minikube image build -t cotton-ventas:1.3     ./ventas-pedidos
  minikube image build -t cotton-compras:1.1    ./proveedores-compras
  minikube image build -t cotton-analitica:1.0  ./alertas-analitica
fi

# 4. Namespace
paso "Creando el namespace $NS"
kubectl apply -f k8s/namespace.yaml

# 5. Script SQL inicial de Analítica (se monta en su MySQL, como en docker-compose)
kubectl create configmap analitica-db-init -n "$NS" \
  --from-file=schema.sql=alertas-analitica/db/schema.sql \
  --dry-run=client -o yaml | kubectl apply -f -

# 6. Configuración y bases de datos de cada componente
paso "Creando ConfigMaps, Secrets y bases de datos"
for c in "${COMPONENTES[@]}"; do
  kubectl apply -f "k8s/$c/configmap.yaml" -f "k8s/$c/secret.yaml" -f "k8s/$c/db.yaml"
done

paso "Esperando a que las bases de datos estén listas (puede tardar unos minutos la primera vez)"
for c in "${COMPONENTES[@]}"; do
  db="$(kubectl get deployment -n "$NS" -l "componente=$c" -o name | grep '/db-')"
  kubectl rollout status "$db" -n "$NS" --timeout=600s
done

# 7. Servicios (todo lo de cada carpeta: deployment, service y hpa si existe)
paso "Desplegando los microservicios"
for c in "${COMPONENTES[@]}"; do
  kubectl apply -f "k8s/$c/"
done

paso "Esperando a que los microservicios estén listos"
for c in "${COMPONENTES[@]}"; do
  kubectl rollout status "deployment/$c-service" -n "$NS" --timeout=300s
done

# 8. Resumen
paso "Despliegue terminado"
kubectl get pods,services,hpa -n "$NS"
echo
echo "API Gateway (único punto de entrada): http://$(minikube ip):30080"
echo "Si esa dirección no responde (Docker Desktop en Windows o Mac), use:"
echo "  minikube service gateway-service -n $NS --url"