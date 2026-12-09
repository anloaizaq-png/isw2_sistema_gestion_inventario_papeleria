# Escalado de Inventario (RNF05): configuración y demostración

**Responsable:** Ana · **Servicio:** `inventario-service` · **Namespace:** `cotton-cloud-paper`

## 1. Por qué se escala Inventario

La consulta de stock (`GET /api/inventario/stock` y `GET /api/inventario/disponibilidad`) es la operación más frecuente del sistema. La usan:

- el personal de bodega y ventas desde la aplicación web;
- Ventas, antes de confirmar cada venta;
- Alertas y Analítica, cuando evalúa umbrales.

Si `inventario-service` se satura, se frenan a la vez la consulta, la venta y las alertas. Por eso es el servicio que escala horizontalmente con la carga. Esto cumple RNF05: escalado de los módulos con más demanda sin afectar a los demás.

## 2. Qué se configuró

| Archivo | Configuración | Motivo |
| :--- | :--- | :--- |
| `k8s/inventario/deployment.yaml` | 2 réplicas iniciales, `RollingUpdate` con `maxUnavailable: 0`, `requests` 100m/128Mi, `limits` 500m/384Mi, `readinessProbe` y `livenessProbe` en `/health`, `preStop` de 5 s, `topologySpreadConstraints`. | Una réplica nueva solo recibe tráfico cuando está lista. Al bajar de réplicas, la que sale termina sus peticiones antes de cerrarse. |
| `k8s/inventario/hpa.yaml` | HPA `autoscaling/v2`: de 2 a 6 réplicas cuando la CPU media supera el 60 % de lo solicitado. Sube rápido (puede duplicar réplicas cada 30 s) y baja despacio (espera 2 min y quita 1 réplica por minuto). | Responde rápido a un pico de consultas sin oscilar cuando la carga baja. |
| `k8s/inventario/configmap.yaml` | `DB_POOL_SIZE=5`, `DB_MAX_OVERFLOW=10`, `DB_POOL_TIMEOUT=10` por réplica. | Con 6 réplicas son como máximo 6 × 15 = 90 conexiones a MySQL. |
| `k8s/inventario/db.yaml` | MySQL con `--max-connections=250` y un solo pod (`Recreate`) con volumen persistente. | Escalan los pods de la API, no la base, que deja margen para el pool de todas las réplicas. |
| `k8s/inventario/service.yaml` | `ClusterIP` `inventario-service:8080`. | El Service reparte las peticiones entre las réplicas listas. El Gateway y Ventas no cambian nada. |
| `inventario/app/config.py`, `database.py` | El pool de SQLAlchemy se lee de variables de entorno. Si no están definidas, se usan los valores de Docker Compose (10 + 20). | Sin esto, 6 réplicas × 30 conexiones = 180 superaría el límite por defecto de MySQL (151) y daría errores en pleno pico. |

**Por qué se puede escalar sin romper la consistencia:**

- `inventario-service` no guarda estado en memoria, así que cualquier réplica atiende cualquier petición.
- Los descuentos, devoluciones y traslados usan `SELECT … FOR UPDATE` y un `operacion_id` único, así que siguen siendo correctos aunque lleguen a réplicas distintas a la vez.
- El acceso externo sigue siendo solo el Gateway, en el NodePort `30080`.

## 3. Cómo ejecutar la demostración

Requisitos:

- Minikube iniciado con `minikube start --cpus=4 --memory=4608`.
- El sistema desplegado con `./k8s/desplegar.sh`, que ya habilita `metrics-server`.
- `locust` y `python3` instalados.

```bash
./docs/escalado-inventario/demo_escalado.sh
```

Variables opcionales:

- `USUARIOS` (60 por defecto).
- `TASA`: usuarios que arrancan por segundo (10 por defecto).
- `DURACION` (`3m` por defecto).
- `GATEWAY_URL`.

En Docker Desktop (Mac o Windows) la IP de Minikube no es alcanzable desde el equipo. En ese caso, obtén primero la URL del Gateway en otra terminal y pásala al script:

```bash
minikube service gateway-service -n cotton-cloud-paper --url
```

```bash
GATEWAY_URL=http://127.0.0.1:<puerto> ./docs/escalado-inventario/demo_escalado.sh
```

El script hace lo siguiente:

1. Prepara los datos con `preparar_datos.py`: 20 productos `DEMO-ESC-*`, 2 bodegas y 40 existencias. Todo pasa por el Gateway y es idempotente.
2. **Fase antes:** borra el HPA y fija Inventario en 1 réplica. Luego lanza la carga de `locustfile_escalado.py`: 60 % consultas puntuales de stock, 20 % stock por bodega y 20 % disponibilidad, todo autenticado con JWT.
3. **Fase después:** aplica `hpa.yaml` y lanza la misma carga.
4. Durante cada fase guarda cada 10 s las réplicas listas y deseadas y la CPU del HPA. Al terminar guarda `kubectl top pods`, `kubectl describe hpa` y el informe HTML de Locust.
5. Genera `comparacion.md` con `comparar.py`: peticiones, RPS, latencia promedio, p50, p95, p99 y máxima, tasa de error y réplicas máximas.

Las evidencias quedan en `docs/escalado-inventario/resultados/<fecha>/`.

## 4. Qué mostrar en la sustentación

Abre otra terminal mientras corre la fase después:

```bash
kubectl get hpa,pods -n cotton-cloud-paper -l app=inventario-service -w
```

En esa terminal se ve:

- la columna `TARGETS` del HPA subiendo por encima del 60 %;
- `REPLICAS` pasando de 2 a 3–6;
- pods nuevos que pasan a `Running 1/1` solo cuando su sonda `/health` responde.

`kubectl describe hpa inventario-service -n cotton-cloud-paper` muestra los eventos `SuccessfulRescale` con el motivo de cada cambio. Unos 2 minutos después de terminar la carga, el HPA vuelve a 2 réplicas.

## 5. Resultados (ejecución del 9 de diciembre de 2026)

**Entorno:**

- Minikube v1.39.0 con driver Docker en macOS, 4 CPU y 4.608 MiB (`minikube start --cpus=4 --memory=4608`).
- Kubernetes v1.37.0.
- Desplegados: Gateway, Productos, Inventario y Ventas, cada uno con su base de datos.
- Locust en el equipo anfitrión, contra el Gateway mediante `minikube service gateway-service --url`.
- Carga: 60 usuarios, 10 nuevos por segundo, 3 minutos por fase.

Evidencias: [`resultados/20261209-133103/`](resultados/20261209-133103/). Ahí están los informes HTML de Locust (`antes.html`, `despues.html`), los CSV, las réplicas muestreadas cada 10 s, `kubectl top` y los eventos del HPA.

| Métrica | Antes (1 réplica fija) | Después (HPA 2-6) | Cambio |
| :--- | ---: | ---: | ---: |
| Peticiones atendidas | 17.452 | 50.546 | +189,6 % |
| Throughput (RPS) | 97,23 | 282,69 | +190,8 % |
| Latencia promedio (ms) | 482,81 | 83,40 | −82,7 % |
| p50 (ms) | 220 | 37 | −83,2 % |
| p95 (ms) | 560 | 230 | −58,9 % |
| p99 (ms) | 10.000 | 510 | −94,9 % |
| Tasa de error (%) | 2,38 | 0,00 | −100 % |
| Réplicas máximas | 1 | 6 | |

**Lectura de los resultados:**

- **Antes:**
  - La única réplica llegó a ~300m de CPU. Un proceso Uvicorn de Python no aprovecha más de un núcleo.
  - Las peticiones hacían cola.
  - El 2,38 % terminó en `504 GatewayTimeout`: el Gateway corta a los 10 s (`PROXY_TIMEOUT_MS`). Por eso el p99 es exactamente 10.000 ms.
- **Después:** el HPA reaccionó en dos pasos, como registran sus eventos (`SuccessfulRescale`):
  1. De 2 a 4 réplicas unos 30 s después de empezar la carga, con la CPU media al 300 % de lo solicitado.
  2. De 4 a 6 réplicas un minuto y medio más tarde, con la CPU al 270 %.
  - Con 6 réplicas, el sistema atendió casi el triple de consultas con 0 errores.
  - El p99 bajó de 10 s a 0,5 s.
- La latencia máxima de la fase después (8,3 s) se dio en los primeros segundos, antes de que las réplicas nuevas estuvieran listas. Es el coste de partir de 2 réplicas: si se espera un pico conocido, se puede subir `minReplicas`.
- Con 6 réplicas la CPU media seguía por encima del 60 %, así que el límite lo puso `maxReplicas: 6`. Para más carga habría que subir `maxReplicas` y los recursos del clúster.

## 6. Límites conocidos

- **El Gateway puede ser el siguiente cuello de botella.** Toda la carga pasa por `gateway-service`. Si su CPU se satura antes que la de Inventario, las mejoras de latencia serán menores que las del servicio por sí solo. Conviene revisar `kubectl top pods -n cotton-cloud-paper` durante la prueba.
- **Recursos de Minikube.** Con 2 CPU y 3 GiB (un primer intento), la presión de memoria tumbó etcd y la API de Kubernetes en plena prueba: hay que usar al menos los 4 CPU y 4.608 MiB del manual. Con 4 CPU para todo el clúster, 6 réplicas de 500m más las bases pueden competir por CPU. Si los pods nuevos quedan en `Pending`, el clúster no tiene recursos disponibles, no es un fallo del HPA.
- **MySQL no escala.** Hay una sola instancia por servicio (RNF02). El escalado mejora la capacidad de la capa de API. La optimización de las consultas se trata en las pruebas P3 (Paso 4).
