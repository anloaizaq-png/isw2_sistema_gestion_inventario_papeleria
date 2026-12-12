# Documento de Arquitectura Final: Inventario y Ventas

**Responsable:** Ana · **Alcance:** `inventario-service`, `ventas-service`, escalado de Inventario (RNF05), integración web–Gateway–servicios (RNF17) y rendimiento de estos módulos.

Esta sección se integra en el documento de arquitectura del equipo. Las cifras provienen de ejecuciones reales en Minikube; las evidencias están enlazadas en cada apartado.

## 1. Topología en el namespace `cotton-cloud-paper`

```mermaid
flowchart LR
  web["Aplicación web<br/>(navegador)"] -- "HTTP :30080<br/>Bearer JWT" --> gw

  subgraph ns["Namespace cotton-cloud-paper (Minikube)"]
    gw["gateway-service<br/>NodePort 30080 → 8080<br/>JWT · RBAC · proxy"]
    gw --> dbid[("db-identidad")]

    gw -- "/api/inventario/**" --> inv
    gw -- "/api/ventas/**" --> ven
    gw -- "/api/productos/**" --> prod

    subgraph inv["inventario-service · ClusterIP 8080<br/>HPA 2–6 réplicas"]
      i1["réplica 1"]
      i2["réplica 2"]
      i3["… hasta 6"]
    end
    inv --> dbinv[("db-inventario<br/>MySQL 8 · max_conn 250")]
    inv -- "valida producto activo" --> prod

    ven["ventas-service · ClusterIP 8080<br/>1 réplica"] --> dbven[("db-ventas")]
    ven -- "precio y estado" --> prod["productos-service<br/>ClusterIP 8080"]
    ven -- "disponibilidad · descuentos · devoluciones" --> inv

    prod --> dbprod[("db-productos")]
    ana["analitica-service"] -. "stock y ventas" .-> inv
    ana -.-> ven
    com["compras-service"] -. "entradas por compra" .-> inv
  end
```

| Componente | Tipo de Service | Réplicas | Base de datos | Manifiestos |
| :--- | :--- | :--- | :--- | :--- |
| `gateway-service` | NodePort 30080 | 1 | `db-identidad` | `k8s/gateway/` (equipo) |
| `inventario-service` | ClusterIP 8080 | 2–6 (HPA) | `db-inventario` (PVC 1 GiB) | [`k8s/inventario/`](../../k8s/inventario/) |
| `ventas-service` | ClusterIP 8080 | 1 | `db-ventas` (PVC 1 GiB) | [`k8s/ventas/`](../../k8s/ventas/) |

**Principios aplicados:**

- **Base de datos propia por servicio (RNF02).** No hay llaves foráneas entre servicios: `producto_id`, `bodega_id` y `usuario_id` son referencias lógicas, que se validan por HTTP cuando hace falta.
- **Un único punto de entrada (RNF09).** Inventario y Ventas no son alcanzables desde fuera del clúster.
- **Configuración externa (RNF14).** Las URLs, credenciales y tamaños de pool salen de ConfigMap y Secret. El mismo código corre en Docker Compose y en Kubernetes.
- **Salud (RNF18).** Las sondas `readiness` y `liveness` consultan `GET /health`: una réplica recibe tráfico solo cuando responde.

## 2. Flujos principales

### 2.1 Consulta de stock (operación más frecuente)

```text
Web ──GET /api/inventario/stock?producto_id&bodega_id──► Gateway
Gateway: valida JWT y el permiso inventario:leer, agrega X-User-Id y X-Request-Id
Gateway ──► inventario-service (el Service elige una réplica lista)
Réplica ──SELECT existencia WHERE producto_id=? AND bodega_id=?──► db-inventario
         (índice único uq_existencia_producto_bodega)
```

Es una lectura sin efectos, que no depende de otros servicios y que cualquier réplica puede atender. Por eso es la operación que se escala horizontalmente.

### 2.2 Confirmación de una venta (consistencia entre servicios)

```mermaid
sequenceDiagram
  participant W as Web
  participant G as Gateway
  participant V as ventas-service
  participant I as inventario-service
  W->>G: POST /api/ventas/{id}/confirmacion {operacion_id}
  G->>V: (JWT y ventas:escribir validados)
  V->>V: SELECT venta FOR UPDATE, estado = pendiente
  loop cada ítem
    V->>I: GET /disponibilidad
  end
  loop cada ítem
    V->>I: POST /descuentos {operacion_id-item-n}
    I->>I: SELECT existencia FOR UPDATE, sin stock negativo
  end
  alt algún descuento falla
    V->>I: POST /devoluciones {reversion-…} (compensa los ya descontados)
    V-->>W: 409
  else todo bien
    V->>V: estado = confirmada
    V-->>W: 200
  end
```

No hay transacción distribuida. La consistencia se consigue con estos mecanismos:

- **Bloqueo pesimista local** en cada servicio: `SELECT … FOR UPDATE` sobre la venta y sobre la existencia.
- **Idempotencia** por `operacion_id` único en cada paso. Un reintento no descuenta dos veces.
- **Compensación** (patrón saga) si falla un ítem a mitad de la confirmación.

Las devoluciones siguen el mismo esquema en sentido inverso: `POST /api/ventas/{id}/devoluciones` llama a `POST /api/inventario/devoluciones`.

La API completa está en [docs/api](../api/README.md). Sus 49 casos se verificaron contra el sistema desplegado.

## 3. Escalado de Inventario (RNF05)

**Decisión:** escalar horizontalmente `inventario-service` con un HPA basado en CPU. No se escalan Ventas ni las bases de datos.

| Parámetro | Valor | Justificación |
| :--- | :--- | :--- |
| Réplicas | mínimo 2, máximo 6 | 2 dan disponibilidad ante la caída de un pod; 6 caben en el clúster de 4 CPU |
| Métrica | CPU al 60 % de `requests` (100m) | La consulta de stock es intensiva en CPU (Python, serialización JSON) |
| Subida | hasta +100 % cada 30 s, sin ventana | Responde a picos rápidos de consultas |
| Bajada | ventana de 120 s, −1 pod por minuto | Evita oscilaciones |
| Pool de BD por réplica | 5 + 10 de overflow | 6 × 15 = 90 conexiones, por debajo de `max_connections=250` |
| Actualización | `RollingUpdate`, `maxUnavailable: 0`, `preStop` de 5 s | Sin pérdida de capacidad ni peticiones cortadas al escalar o actualizar |

**Resultado medido** con 60 usuarios autenticados consultando stock por el Gateway durante 3 minutos por fase. Evidencias en [docs/escalado-inventario](../escalado-inventario/README.md):

| Métrica | 1 réplica fija | HPA 2–6 | Cambio |
| :--- | ---: | ---: | ---: |
| Throughput | 97 RPS | 283 RPS | +191 % |
| Latencia media | 483 ms | 83 ms | −83 % |
| p95 / p99 | 560 / 10.000 ms | 230 / 510 ms | −59 % / −95 % |
| Errores | 2,38 % (504) | 0 % | |

El HPA pasó de 2 a 4 réplicas unos 30 s después de empezar la carga y a 6 un minuto y medio más tarde. Con 6 réplicas la CPU seguía por encima del objetivo, así que el siguiente límite es `maxReplicas` y la capacidad del nodo.

**Por qué escalar no rompe la consistencia:** el servicio no guarda estado en memoria. Todo cambio de stock ocurre dentro de una transacción MySQL con bloqueo de fila y `operacion_id` único, así que dos réplicas que atienden descuentos concurrentes del mismo producto se serializan en la base de datos.

## 4. Integración web–Gateway–servicios (RNF17)

La aplicación web usará una plantilla que el equipo está definiendo. Su integración con los servicios queda fijada por este contrato:

| Aspecto | Decisión |
| :--- | :--- |
| URL base | Solo el Gateway: `http://<host>:30080/api/...`. La web nunca llama a un servicio interno. |
| CORS | El Gateway responde al *preflight* (`OPTIONS` → 204, `Access-Control-Allow-Origin: *`, permite `Authorization`). Verificado. |
| Sesión | `POST /api/auth/login` devuelve `accessToken` (15 min) y `refreshToken` (7 días). Ante un 401, la web llama a `POST /api/auth/refresh` y reintenta la petición una vez. |
| Autorización en la interfaz | `GET /api/auth/me` devuelve los roles y permisos. La web oculta las acciones sin permiso (por ejemplo, un `VENDEDOR` no ve "Crear bodega"). El Gateway las bloquea igualmente (403). |
| Errores | 401/403/5xx del Gateway → `message`. 400/404/409 de los servicios → `detail` (texto). 422 → `detail[]` con el campo (`loc`) para marcarlo en el formulario. |
| Reintentos seguros | La web genera un `operacion_id` (UUID) al abrir cada formulario que cambia stock o una venta, y lo reutiliza si el usuario reintenta. Así un doble clic no duplica la operación. |
| Trazabilidad | Cada respuesta trae `X-Request-Id`. Inventario y Ventas escriben una línea de log por petición con ese identificador, el método, la ruta, el código, la duración y el usuario. La web lo muestra en los mensajes de error como "Ref." para buscarlo: `kubectl logs -n cotton-cloud-paper -l app=inventario-service \| grep <ref>`. |
| Kardex | No hay endpoint dedicado. La web lo construye con `GET /api/inventario/movimientos?producto_id&bodega_id` y el saldo acumulado. Cada traslado deja un movimiento en origen y otro en destino, así el saldo coincide con el stock en ambas bodegas ([inventario.md](../api/inventario.md#get-apiinventariomovimientos-kardex)). |

Pantallas de este alcance y los endpoints que consumen:

| Pantalla | Endpoints |
| :--- | :--- |
| Bodegas | `GET` y `POST /inventario/bodegas` |
| Existencias | `GET /inventario/stock`, `GET /inventario/disponibilidad` |
| Movimientos | `GET` y `POST /inventario/movimientos` |
| Traslados | `POST /inventario/traslados` |
| Kardex | `GET /inventario/movimientos` |
| Ventas | `GET` y `POST /ventas`, `GET /ventas/{id}`, `POST /ventas/{id}/confirmacion` |
| Cancelaciones | `POST /ventas/{id}/cancelacion` |
| Devoluciones | `GET` y `POST /ventas/{id}/devoluciones` |

## 5. Puntos críticos de rendimiento

Medidos con las pruebas P3-01 a P3-15 sobre el sistema desplegado, todas por el Gateway con JWT, en dos rondas: código original (`antes`) y con optimizaciones (`despues`). Detalle completo en [`docs/pruebas-rendimiento/README_inventario_ventas.md`](../pruebas-rendimiento/README_inventario_ventas.md).

1. **Ventas se congelaba con escrituras concurrentes sobre la misma venta.** Era el hallazgo más grave.
   - *Causa:* los endpoints de crear, confirmar y devolver eran `async def` pero usaban la sesión síncrona de SQLAlchemy. Una petición esperando un bloqueo de MySQL (`SELECT … FOR UPDATE`) detenía el único hilo del bucle de eventos. La que tenía el bloqueo ya no podía terminar, y todo el proceso quedaba parado hasta el timeout de MySQL o un reinicio del pod.
   - *Efecto:* P3-14 (devoluciones concurrentes) fallaba al 100 % y P3-15 (confirmación con integración) al 46,5 %.
   - *Corrección:* endpoints síncronos, que FastAPI ejecuta en su threadpool. Se aplicó lo mismo a `registrar_movimiento` de Inventario.
   - *Resultado:* P3-14 pasa a 0 % de errores (de 2,3 a 56,7 RPS; p95 de 10 s a 51 ms) y P3-15 a 0 % (de 1,2 a 19,9 RPS).
2. **Reinicios por la sonda de vida y descuadre de la saga.**
   - *Causa:* `/health` era síncrono. Con el threadpool lleno no respondía en 1 s y Kubernetes reiniciaba el pod. Si moría a mitad de una confirmación, Inventario quedaba descontado y la venta seguía `pendiente`.
   - *Corrección:* `/health` asíncrono y sin E/S.
   - *Resultado:* la verificación de consistencia Ventas↔Inventario pasa de FALLO a OK (6.335 unidades cuadradas) y los reinicios bajan de 4 a 1.
3. **Llamadas entre servicios sin reutilizar conexiones.**
   - *Corrección:* cada llamada a Productos o Inventario abría un cliente `httpx` nuevo; ahora se usa un `httpx.Client` compartido con *keep-alive*.
   - *Resultado:* junto con el punto 1, crear venta (P3-09) baja su p95 de 370 a 64 ms y devolver (P3-13) de 150 a 64 ms.
4. **Listado de ventas sin paginación.**
   - *Situación:* `GET /api/ventas?estado` devolvía miles de ventas y cargaba sus detalles con una consulta por venta (N+1).
   - *Corrección 1:* con `selectinload` son 2 consultas por petición. Los errores de P3-10 bajan de 54,7 % a 2,2 %, pero la latencia sigue en ~5 s por el tamaño de la respuesta.
   - *Corrección 2:* paginación opcional con `limit` y `offset`, ordenada por `id` descendente. Sin `limit` devuelve todo como antes, así Alertas y Analítica, que suma un rango de fechas completo, no cambia (acordado con su responsable).
   - *Resultado con páginas de 50:* P3-10 pasa a 0 % de errores, 39,5 RPS (antes 6,1) y media de 581 ms (antes 5,2 s).
5. **Consulta de stock bajo carga.**
   - *Situación:* con una sola réplica, la CPU del pod se satura (~300m: un proceso Uvicorn no aprovecha más de un núcleo).
   - *Mitigación:* el HPA, con resultado de 97 a 283 RPS (sección 3).
   - *P3-01 a P3-08:* 0 % de errores en las dos rondas; en P3-03 (80 usuarios) Inventario escaló hasta 5 réplicas.
6. **Conexiones a MySQL al escalar.**
   - *Situación:* 6 réplicas × 30 conexiones (180) superaban el límite por defecto de MySQL (151).
   - *Mitigación:* pool configurable por réplica y `max_connections=250`.
7. **Contención en el mismo producto.** Los descuentos concurrentes sobre la misma existencia se serializan por el bloqueo de fila. Es correcto: con 150 unidades escasas y 30 usuarios no hubo sobreventa ni stock negativo (P3-06, P3-12). Pero limita el throughput de un producto muy vendido: en P3-12, p95 de 1,7 s.
8. **El Gateway como paso obligado.** Toda petición pasa por el Gateway, que valida el JWT. Llegó a ~360m de CPU en P3-03; si Inventario sigue escalando, es el siguiente cuello de botella.

| Prueba | Errores antes → después | RPS antes → después | p95 antes → después |
| :--- | :--- | :--- | :--- |
| P3-09 crear venta | 0 % → 0 % | 22,6 → 29,0 | 370 → 64 ms |
| P3-10 listar ventas (completo) | 54,7 % → 2,2 % | 5,7 → 6,1 | 10 s → 9,1 s |
| P3-10 listar ventas (páginas de 50) | 54,7 % → 0 % | 5,7 → 39,5 | 10 s → 1,7 s |
| P3-14 devoluciones concurrentes | 100 % → 0 % | 2,3 → 56,7 | 10 s → 51 ms |
| P3-15 integración Ventas → Inventario | 46,5 % → 0 % | 1,2 → 19,9 | 10 s → 1,8 s |

## 6. Decisiones y *trade-offs*

| Decisión | Alternativa descartada | Motivo | Coste aceptado |
| :--- | :--- | :--- | :--- |
| HPA por CPU en Inventario | Réplicas fijas altas | Ajusta la capacidad a la demanda y libera recursos cuando no hay carga | 20–60 s de reacción ante un pico. Durante ese tiempo la latencia sube (se midió un máximo de 8,3 s en los primeros 13 s). |
| Bloqueo pesimista (`FOR UPDATE`) | Bloqueo optimista con versión | Garantiza cero stock negativo sin reintentos en el cliente | Contención en productos muy vendidos |
| Saga con compensación en la confirmación | Transacción distribuida (2PC) | Cada servicio mantiene su base (RNF02) | Hay una ventana breve en la que el stock ya está descontado y la venta sigue `pendiente` |
| `operacion_id` del cliente | Detección de duplicados en el servidor por contenido | Determinista y simple, sirve para reintentos de red y dobles clics | El cliente debe generar y conservar el identificador |
| Escalar la API y no MySQL | Réplicas de lectura de MySQL | Simplicidad en Minikube (una base por servicio, PVC `ReadWriteOnce`) | La base es el límite final de capacidad |
| Ventas con 1 réplica | HPA también en Ventas | Su carga es menor y depende de Inventario, que sí escala | Sin redundancia ante la caída del pod (Kubernetes lo reinicia) |
| Kardex calculado en el cliente | Endpoint `/kardex` con saldo | No cambiar el contrato del servicio en esta entrega | La lógica del saldo vive en la web |

## 7. Riesgos y trabajo pendiente

- **Gateway (otro responsable):** en `develop`, `api-gateway/src/services/userService.js:241` tiene un error de sintaxis que impide arrancarlo, y el driver MySQL no acepta el login por defecto de MySQL 8 si la conexión no va cifrada. Para las pruebas de este documento se usó una copia corregida fuera del repositorio.
- **Índice para el listado de ventas:** con páginas, P3-10 tiene un p95 de 1,7 s porque cada página filtra y ordena sobre todo el histórico. Si sigue creciendo, conviene un índice `(estado, id)` en `venta`.
- **Ventas a medio confirmar:** si un pod muere entre los descuentos y el cambio de estado por una causa ajena (nodo caído, falta de memoria), la venta queda `pendiente` con stock ya descontado. Como los descuentos son idempotentes por `operacion_id`, una tarea de reconciliación puede reintentar esas confirmaciones sin riesgo.
- **Recursos mínimos del clúster:** con 2 CPU y 3 GiB, la prueba de carga tumbó etcd. El clúster debe iniciarse con `minikube start --cpus=4 --memory=4608`.

### Corregido en las imágenes `cotton-inventario:1.3` y `cotton-ventas:1.3`

- **Traslados en el kardex:** cada traslado registra también un movimiento `TRASLADO_ENTRADA` en la bodega destino. Al arrancar, Inventario completa los traslados antiguos que no lo tenían (en Minikube se completaron 3.368, sin duplicados aunque arrancaron dos réplicas a la vez).
- **Motivo de cancelación:** se guarda en `venta.motivo_cancelacion`. Ventas agrega la columna al arrancar si la tabla ya existía.
- **Arranque con varias réplicas:** Inventario y Ventas crean las tablas con reintentos y espera creciente, igual que Productos y Compras.
- **Trazabilidad:** Inventario y Ventas registran cada petición con su `X-Request-Id`, así la "Ref." que muestra la web se encuentra en los logs.
