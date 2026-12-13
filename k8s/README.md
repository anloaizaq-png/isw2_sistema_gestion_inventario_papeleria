# Kubernetes: estrategia común de despliegue

Cotton Cloud Paper se despliega en **Minikube** (RNF04). Esta carpeta contiene los manifiestos de los seis componentes y el script que despliega todo el sistema. El paso a paso completo está en el [manual de despliegue](../docs/MANUAL_KUBERNETES.md).

## 1. Estructura

```
k8s/
├── namespace.yaml        namespace cotton-cloud-paper
├── desplegar.sh          despliegue completo en orden
├── gateway/              API Gateway y Usuarios (Wendy)
├── productos/            Productos (Angie), incluye hpa.yaml
├── inventario/           Inventario (Ana)
├── ventas/               Ventas y Pedidos (Ana)
├── compras/              Proveedores y Compras (Angie)
└── analitica/            Alertas y Analítica (Salomé)
```

Cada carpeta tiene los mismos archivos:

| Archivo | Qué contiene | Requerimiento |
| :--- | :--- | :--- |
| `deployment.yaml` | Deployment del microservicio: imagen, réplicas, variables, recursos y sondas `/health`. | RNF04, RNF18 |
| `service.yaml` | Service con el nombre de la Tabla 3 de la Entrega 2, en el puerto 8080. | RNF01, RNF09 |
| `configmap.yaml` | Variables no sensibles (host de la base, URLs de otros servicios). | RNF14 |
| `secret.yaml` | Contraseñas y claves. | RNF07 |
| `db.yaml` | Base de datos propia: volumen persistente, MySQL 8 y su Service interno. | RNF02 |
| `hpa.yaml` | Escalado automático (solo los servicios que escalan). | RNF05 |

Se mantiene la forma de los ejemplos de clase: un `deployment.yaml` y un `service.yaml` por aplicación, un namespace, imágenes locales con `imagePullPolicy: IfNotPresent` y `NodePort` para el acceso externo. Se agregan los elementos que el enunciado exige y que no estaban en esos ejemplos: ConfigMap, Secret, volúmenes y escalado.

## 2. Convenciones

- **Namespace:** `cotton-cloud-paper` en todos los recursos. El Deployment y el Service de cada componente deben estar en el mismo namespace: un Service solo encuentra los pods de su propio namespace. Además, el `selector` del Service debe coincidir con la etiqueta `app` del Deployment.
- **Nombres:** el Service y el Deployment de cada microservicio se llaman igual que en la Tabla 3 de la Entrega 2 (`gateway-service`, `productos-service`, `inventario-service`, `ventas-service`, `compras-service`, `analitica-service`). Las bases se llaman igual que en `docker-compose.yml` (`db-productos`, `db-compras`, etc.). Por eso **el código no cambia** entre Docker Compose y Kubernetes (RNF14).
- **Etiquetas:** `app` (nombre del recurso), `componente` (carpeta) y `sistema: cotton-cloud-paper`. Sirven para filtrar pods y logs:
  `kubectl logs -n cotton-cloud-paper -l componente=compras`
- **Puertos:** todos los microservicios escuchan en el 8080 y todas las bases en el 3306.
- **Variables:** los mismos nombres y valores de `docker-compose.yml`. Lo sensible (`DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `JWT_SECRET`, `ADMIN_PASSWORD`) va en el Secret y lo demás en el ConfigMap.
- **Secretos:** los `secret.yaml` contienen solo los valores de desarrollo que ya están en `.env.example`, porque el repositorio es público.
- **Imágenes:** `cotton-<componente>:<versión>`, construidas dentro de Minikube por `desplegar.sh` con `minikube image build`, que funciona sea cual sea el motor del clúster (Docker o containerd). Al cambiar el código se sube la versión en el `deployment.yaml` y en `desplegar.sh`.
- **Recursos:** cada microservicio pide `100m` de CPU y `128Mi` de memoria, con límite de `500m` y `384Mi`. Cada MySQL pide `256Mi` con límite de `768Mi`.
- **Sondas:** `readinessProbe` y `livenessProbe` sobre `GET /health` en los microservicios y `mysqladmin ping` en las bases. El Gateway usa `GET /health/ready` como readiness: responde `503` hasta que la base `identidad` tiene su esquema y su seed, y si no logra conectarse con ella el contenedor termina y Kubernetes lo reinicia.

## 3. Redes y acceso

- Solo `gateway-service` es `NodePort` (puerto **30080**): es el único punto de entrada externo (RNF09).
- Los demás microservicios y todas las bases son `ClusterIP`: solo se alcanzan desde dentro del clúster, por su nombre (DNS de Kubernetes).
- El Gateway valida el JWT y el permiso de cada petición y reenvía la identidad en `X-User-Id`, `X-User-Email`, `X-User-Roles`, `X-User-Permissions` y `X-Request-Id`. Los servicios internos confían en esas cabeceras porque no son alcanzables desde fuera del clúster.
- Al terminar, `desplegar.sh` comprueba que `gateway-service` sea el único Service no `ClusterIP`, que use el NodePort 30080 y que responda `/health/ready` y el login del administrador.

## 4. Volúmenes

Cada base de datos tiene un `PersistentVolumeClaim` de 1 GiB (`db-<nombre>-datos`). Si el pod de MySQL se borra o se reinicia, los datos se conservan. El MySQL usa una sola réplica con estrategia `Recreate`, porque dos pods no pueden usar el mismo volumen a la vez.

La base de Analítica carga `alertas-analitica/db/schema.sql` al crearse, igual que en `docker-compose.yml`: `desplegar.sh` crea el ConfigMap `analitica-db-init` a partir de ese archivo. El Gateway, Productos, Inventario, Ventas y Compras crean sus tablas al arrancar.

## 5. Escalado

- `productos/hpa.yaml`: entre 2 y 5 réplicas de Productos cuando el uso de CPU supera el 60 % de lo solicitado. Requiere `minikube addons enable metrics-server`, que `desplegar.sh` ya ejecuta.
- `inventario/hpa.yaml`: entre 2 y 6 réplicas de Inventario al 60 % de CPU, con subida rápida y bajada estabilizada (2 min). Cada réplica limita su pool de conexiones (`DB_POOL_SIZE`, `DB_MAX_OVERFLOW` en `inventario/configmap.yaml`) y `db-inventario` acepta 250 conexiones. Demostración reproducible en [docs/escalado-inventario](../docs/escalado-inventario/README.md).
- Para escalar otro servicio se copia ese archivo y se cambian el nombre del Deployment y los límites. Ejemplo manual: `kubectl scale deployment/inventario-service --replicas=3 -n cotton-cloud-paper`.

## 6. Componentes sin manifiestos

`desplegar.sh` despliega solo los componentes que tienen `k8s/<componente>/deployment.yaml` y avisa de los que faltan. Mientras falte uno, el Gateway responde `503 ServiceUnavailable` en sus rutas sin afectar al resto.

## 7. Qué debe revisar cada responsable

Los manifiestos de los seis componentes siguen esta plantilla, con las variables tomadas de `docker-compose.yml`. Cada responsable verifica los de su carpeta y los ajusta si su servicio necesita algo distinto (por ejemplo, otro escalado o más memoria). Si cambia una variable, debe cambiarla también en `docker-compose.yml`.