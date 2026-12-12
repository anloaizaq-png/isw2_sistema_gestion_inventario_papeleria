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

# Componentes en orden de arranque (carpetas dentro de k8s/). El Gateway va al final:
# es el único punto de entrada y enruta hacia los demás.
TODOS=(productos inventario ventas compras analitica gateway)

# Imagen y carpeta de código de cada componente (al cambiar el código se sube la versión
# aquí y en el deployment.yaml del componente)
# (función con case en lugar de arreglos asociativos: compatible con el bash 3.2 de macOS)
imagen_y_codigo() {
  case "$1" in
    gateway)    echo "cotton-gateway:1.3 api-gateway" ;;
    productos)  echo "cotton-productos:1.1 productos" ;;
    inventario) echo "cotton-inventario:1.0 inventario" ;;
    ventas)     echo "cotton-ventas:1.0 ventas-pedidos" ;;
    compras)    echo "cotton-compras:1.1 proveedores-compras" ;;
    analitica)  echo "cotton-analitica:1.0 alertas-analitica" ;;
  esac
}

paso() { echo; echo "==> $*"; }

# Solo se despliegan los componentes que ya tienen manifiestos en k8s/<componente>/.
# Mientras falte alguno, el Gateway responde 503 en sus rutas.
COMPONENTES=()
for c in "${TODOS[@]}"; do
  if [ -f "k8s/$c/deployment.yaml" ]; then
    COMPONENTES+=("$c")
  else
    echo "AVISO: k8s/$c/ no tiene manifiestos todavía; se omite ese componente."
  fi
done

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
  for c in "${COMPONENTES[@]}"; do
    read -r imagen codigo <<< "$(imagen_y_codigo "$c")"
    minikube image build -t "$imagen" "./$codigo"
  done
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
  for db in $(kubectl get deployment -n "$NS" -l "componente=$c" -o name | grep '/db-'); do
    kubectl rollout status "$db" -n "$NS" --timeout=600s
  done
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

# 8. Verificación del punto de entrada
paso "Verificando el API Gateway"
kubectl get pods,services,hpa -n "$NS"

TIPO="$(kubectl get service gateway-service -n "$NS" -o jsonpath='{.spec.type}')"
PUERTO="$(kubectl get service gateway-service -n "$NS" -o jsonpath='{.spec.ports[0].nodePort}')"
EXTERNOS="$(kubectl get services -n "$NS" -o jsonpath='{range .items[?(@.spec.type!="ClusterIP")]}{.metadata.name}{" "}{end}')"
if [ "$TIPO" != "NodePort" ] || [ "$PUERTO" != "30080" ] || [ "$EXTERNOS" != "gateway-service " ]; then
  echo "ERROR: solo gateway-service debe estar expuesto, como NodePort 30080 (externos: ${EXTERNOS:-ninguno})"
  exit 1
fi
echo "OK: gateway-service es el único Service externo (NodePort 30080 -> 8080)."

URL="http://$(minikube ip):30080"
# El NodePort tarda unos segundos en apuntar al pod recién listo: se reintenta hasta 30 s
LISTO=false
for _ in $(seq 1 10); do
  if curl -fsS --max-time 3 "$URL/health/ready" >/dev/null 2>&1; then LISTO=true; break; fi
  sleep 3
done
if [ "$LISTO" = true ]; then
  CODIGO_LOGIN="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X POST "$URL/api/auth/login" \
    -H 'Content-Type: application/json' \
    -d '{"correo":"admin@cottoncloud.com","password":"Admin1234*"}')"
  echo "OK: $URL/health/ready responde; login del administrador -> HTTP $CODIGO_LOGIN"
else
  echo "AVISO: $URL no responde desde este equipo (habitual con Docker Desktop en Windows o Mac)."
  echo "Use la URL que entrega:  minikube service gateway-service -n $NS --url"
fi

paso "Despliegue terminado"
echo "API Gateway (único punto de entrada): $URL"
