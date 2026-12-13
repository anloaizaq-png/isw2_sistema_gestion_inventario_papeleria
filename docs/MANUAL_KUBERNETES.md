# Manual de despliegue en Kubernetes (Minikube)

Cómo desplegar Cotton Cloud Paper completo en Minikube y comprobar que funciona (RNF04). Las convenciones de los manifiestos están en [k8s/README.md](../k8s/README.md).

## 1. Requisitos

| Herramienta | Versión probada | Comprobar |
| :--- | :--- | :--- |
| Docker | 24 o superior | `docker --version` |
| Minikube | 1.39 | `minikube version` |
| kubectl | 1.37 | `kubectl version --client` |
| Equipo | 4 CPU y 8 GB de RAM (Minikube usa 4,5 GB) | `nproc` y `free -h` |

Instalación en Ubuntu: Minikube y kubectl según su documentación oficial (`minikube.sigs.k8s.io` y `kubernetes.io/docs/tasks/tools`). No hace falta `sudo` para usar Minikube con el driver de Docker si el usuario está en el grupo `docker`.

## 2. Iniciar Minikube

```bash
minikube start --cpus=4 --memory=4608
minikube status
```

`minikube status` debe mostrar `host`, `kubelet` y `apiserver` en `Running`. Si el equipo tiene menos memoria, se puede bajar `--memory`, pero con menos de 4 GB las seis bases MySQL no arrancan todas.

## 3. Desplegar todo

Desde la raíz del repositorio:

```bash
./k8s/desplegar.sh
```

El script, en este orden:

1. Verifica que Minikube esté iniciado y habilita `metrics-server` (necesario para el HPA).
2. Construye las imágenes de los seis componentes **dentro de Minikube** con `minikube image build` (la primera vez tarda varios minutos). Por eso los Deployment usan `imagePullPolicy: IfNotPresent`.
3. Crea el namespace `cotton-cloud-paper`.
4. Aplica ConfigMaps, Secrets y bases de datos, y espera a que cada MySQL esté listo.
5. Aplica los microservicios (Deployment, Service y HPA de cada carpeta) y espera a que estén listos.
6. Comprueba que `gateway-service` sea el único Service externo (NodePort 30080) y que respondan `/health/ready` y el login del administrador.

Para volver a aplicar los manifiestos sin reconstruir las imágenes: `./k8s/desplegar.sh --sin-construir`.

## 4. Verificar

```bash
kubectl get pods -n cotton-cloud-paper
kubectl get services -n cotton-cloud-paper
kubectl get hpa -n cotton-cloud-paper
```

- Todos los pods en `Running` y `1/1` (Productos e Inventario con 2 réplicas cada uno).
- Solo `gateway-service` es `NodePort` (`8080:30080`); los demás son `ClusterIP`.
- El HPA de Productos muestra un porcentaje de CPU (`cpu: 3%/60%`). Los primeros 1–2 minutos puede decir `<unknown>`: es normal mientras `metrics-server` reúne datos.

Prueba por el Gateway:

```bash
GW=http://$(minikube ip):30080
TOKEN=$(curl -s -X POST "$GW/api/auth/login" -H "Content-Type: application/json" \
  -d '{"correo":"admin@cottoncloud.com","password":"Admin1234*"}' \
  | python3 -c 'import sys,json;print(json.load(sys.stdin)["data"]["accessToken"])')
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $TOKEN" "$GW/api/productos"
curl -s -o /dev/null -w "%{http_code}\n" "$GW/api/productos"
```

El primero debe dar `200` y el segundo, sin token, `401`.

En Docker Desktop (Windows o Mac) la IP de Minikube no es accesible desde el equipo; se usa la URL que entrega `minikube service gateway-service -n cotton-cloud-paper --url`.

## 5. Operación

| Tarea | Comando |
| :--- | :--- |
| Logs de un componente | `kubectl logs -n cotton-cloud-paper -l componente=productos --tail=50` |
| Seguir una petición | `kubectl logs -n cotton-cloud-paper -l componente=compras --tail=200 \| grep <request_id>` |
| Uso de CPU y memoria | `kubectl top pods -n cotton-cloud-paper` |
| Ver el escalado en vivo | `kubectl get hpa -n cotton-cloud-paper -w` |
| Escalar a mano | `kubectl scale deployment/compras-service --replicas=2 -n cotton-cloud-paper` |
| Reiniciar un servicio | `kubectl rollout restart deployment/productos-service -n cotton-cloud-paper` |
| Persistencia | Borrar el pod de una base (`kubectl delete pod -n cotton-cloud-paper -l app=db-compras`): al volver, los datos siguen ahí porque están en el PVC |

### Desplegar un cambio de código

1. Subir la versión de la imagen en `k8s/<componente>/deployment.yaml` y en la función `imagen_y_codigo()` de `k8s/desplegar.sh`.
2. Construir la imagen: `minikube image build -t cotton-<componente>:<versión> ./<carpeta>`.
3. Aplicar: `kubectl apply -f k8s/<componente>/` y `kubectl rollout status deployment/<componente>-service -n cotton-cloud-paper`.

## 6. Borrar

```bash
kubectl delete namespace cotton-cloud-paper   # borra todo el sistema, incluidas las bases
minikube stop                                 # detiene el clúster sin borrarlo
```

## 7. Problemas frecuentes

| Síntoma | Causa | Solución |
| :--- | :--- | :--- |
| `minikube status` falla después de limpiar Docker | `docker system prune` borró el contenedor detenido de Minikube | `minikube delete` y luego `minikube start --cpus=4 --memory=4608` y `./k8s/desplegar.sh` |
| `eval $(minikube docker-env)` da error | El clúster usa containerd | No hace falta: `desplegar.sh` usa `minikube image build` |
| Pod en `CrashLoopBackOff` o `Running 0/1` | La base aún no estaba lista o falta una variable | `kubectl logs -n cotton-cloud-paper <pod> --previous` y `kubectl describe pod ...` |
| `ErrImageNeverPull` o `ImagePullBackOff` | La imagen no está dentro de Minikube | `minikube image ls \| grep cotton` y reconstruirla |
| HPA en `<unknown>` más de 3 minutos | `metrics-server` no está corriendo | `minikube addons enable metrics-server` |
| Pods en `Pending` | Falta memoria en el nodo | `kubectl describe pod ...`; reiniciar Minikube con más memoria |
| El Gateway responde 503 en una ruta | Ese componente no está desplegado o no está listo | `kubectl get pods -n cotton-cloud-paper` |
