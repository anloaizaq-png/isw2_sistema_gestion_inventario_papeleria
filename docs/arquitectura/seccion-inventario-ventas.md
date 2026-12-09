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

La API completa está en [docs/api](../api/README.md). Sus 43 casos se verificaron contra el sistema desplegado.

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
| Trazabilidad | Cada respuesta trae `X-Request-Id`. La web lo muestra en los mensajes de error para buscarlo en los logs (`kubectl logs -l componente=inventario`). |
| Kardex | No hay endpoint dedicado. La web lo construye con `GET /api/inventario/movimientos?producto_id&bodega_id` y el saldo acumulado (ver la limitación en [inventario.md](../api/inventario.md#get-apiinventariomovimientos-kardex)). |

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

1. **Consulta de stock bajo carga.** Con una sola réplica, la CPU del pod se satura (~300m: un proceso Uvicorn no aprovecha más de un núcleo) y las peticiones hacen cola hasta el timeout de 10 s del Gateway. Mitigado con el HPA (sección 3).
2. **Conexiones a MySQL al escalar.** Antes de configurar el pool por réplica, 6 réplicas × 30 conexiones (180) superaban el límite por defecto de MySQL (151). Mitigado con pool configurable y `max_connections=250`.
3. **Confirmación de ventas en serie.** Cada ítem hace 2 llamadas HTTP a Inventario, y cada llamada abre un cliente `httpx` nuevo, sin reutilizar conexiones. La latencia crece con el número de ítems y con la latencia de Inventario. Se mide en las pruebas P3-11, P3-12 y P3-15.
4. **Contención en el mismo producto.** Descuentos concurrentes sobre la misma existencia se serializan por el bloqueo de fila. Es correcto pero limita el throughput de ventas de un mismo producto (P3-07 y P3-12).
5. **Listados sin paginación.** `GET /inventario/stock`, `GET /inventario/movimientos` y `GET /ventas` sin filtros devuelven todo. Con el crecimiento de movimientos y ventas aumenta el tamaño de la respuesta y la latencia.
6. **El Gateway como paso obligado.** Toda petición pasa por una réplica del Gateway, que valida el JWT. Si Inventario sigue escalando, el siguiente cuello de botella es el Gateway.

Las pruebas P3-01 a P3-15 miden estos puntos y comparan antes y después de las optimizaciones (Paso 4, `docs/pruebas-rendimiento`).

## 6. Decisiones y *trade-offs*

| Decisión | Alternativa descartada | Motivo | Coste aceptado |
| :--- | :--- | :--- | :--- |
| HPA por CPU en Inventario | Réplicas fijas altas | Ajusta la capacidad a la demanda y libera recursos cuando no hay carga | 20–60 s de reacción ante un pico. Durante ese tiempo la latencia sube (se midió un máximo de 8,3 s en los primeros 13 s). |
| Bloqueo pesimista (`FOR UPDATE`) | Bloqueo optimista con versión | Garantiza cero stock negativo sin reintentos en el cliente | Contención en productos muy vendidos |
| Saga con compensación en la confirmación | Transacción distribuida (2PC) | Cada servicio mantiene su base (RNF02) | Hay una ventana breve en la que el stock ya está descontado y la venta sigue `pendiente` |
| `operacion_id` del cliente | Detección de duplicados en el servidor por contenido | Determinista y simple, sirve para reintentos de red y dobles clics | El cliente debe generar y conservar el identificador |
| Escalar la API y no MySQL | Réplicas de lectura de MySQL | Simplicidad en Minikube (una base por servicio, PVC `ReadWriteOnce`) | La base es el límite final de capacidad |
| Ventas con 1 réplica | HPA también en Ventas | Su carga es menor y depende de Inventario, que sí escala | Sin redundancia ante la caída del pod (Kubernetes lo reinicia) |
| Kardex calculado en el cliente | Endpoint `/kardex` con saldo | No cambiar el contrato del servicio en esta entrega | Lógica en la web y la limitación del movimiento de traslado en destino |

## 7. Riesgos y trabajo pendiente

- **Traslados en el kardex:** registrar el movimiento de entrada en la bodega destino.
- **Cancelación:** guardar el `motivo` en la base de datos; hoy solo se devuelve en la respuesta.
- **Arranque con varias réplicas:** si dos réplicas intentan crear las tablas a la vez al arrancar, una puede fallar. Productos y Compras ya lo resolvieron con reintentos; conviene aplicar lo mismo en Inventario y Ventas.
- **Gateway (otro responsable):** en `develop`, `api-gateway/src/services/userService.js:241` tiene un error de sintaxis que impide arrancarlo, y el driver MySQL no acepta el login por defecto de MySQL 8 si la conexión no va cifrada. Para las pruebas de este documento se usó una copia corregida fuera del repositorio.
- **Recursos mínimos del clúster:** con 2 CPU y 3 GiB, la prueba de carga tumbó etcd. El clúster debe iniciarse con `minikube start --cpus=4 --memory=4608`.
