# Documento de Arquitectura Final: Productos y Proveedores y Compras

**Responsable:** Angie Vanessa Loaiza Quintero · **Servicios:** `productos-service`, `compras-service` · **Versión desplegada:** `cotton-productos:1.1`, `cotton-compras:1.1`
Documentación de API: [productos.md](../api/productos.md) y [proveedores-compras.md](../api/proveedores-compras.md). Estrategia común de Kubernetes: [k8s/README.md](../../k8s/README.md) y [manual de despliegue](../MANUAL_KUBERNETES.md).

## 1. Topología en el namespace `cotton-cloud-paper`

```text
                    Navegador / Locust
                           │  http://<ip-minikube>:30080   (único NodePort)
                    ┌──────▼──────┐
                    │ gateway-service │  valida JWT y permiso, agrega X-User-Id y X-Request-Id
                    └──┬────────┬──┘
        /api/productos │        │ /api/compras
          ┌────────────▼─┐   ┌──▼─────────────┐
          │productos-service│ │ compras-service │──► inventario-service  (entradas y salidas)
          │ 2 a 5 réplicas │◄─┤  1 réplica      │──► analitica-service   (sugerencias)
          │ HPA CPU 60 %   │   └──┬─────────────┘
          └──┬───────────┘      │
       ┌─────▼──────┐     ┌─────▼──────┐
       │db-productos│     │ db-compras │   MySQL 8, PVC de 1 GiB cada una
       └────────────┘     └────────────┘
```

| Recurso | Productos | Proveedores y Compras |
| :--- | :--- | :--- |
| Deployment / Service | `productos-service`, ClusterIP 8080 | `compras-service`, ClusterIP 8080 |
| Réplicas | 2 a 5 (HPA `productos/hpa.yaml`, CPU 60 %) | 1, escalable con `kubectl scale` |
| Recursos por réplica | 100m / 128Mi (límite 500m / 384Mi) | igual |
| Base de datos | `db-productos` (MySQL 8, PVC `db-productos-datos`) | `db-compras` (MySQL 8, PVC `db-compras-datos`) |
| Configuración | ConfigMap `productos-config`, Secret `productos-secret` | ConfigMap `compras-config` (incluye `PRODUCTOS_URL`, `INVENTARIO_URL`, `ALERTAS_URL`), Secret `compras-secret` |
| Sondas | `GET /health` (readiness y liveness) | igual |

Cada servicio solo accede a su base de datos (RNF02). Los identificadores de otros dominios (`producto_id`, `proveedor_id`, `usuario_id`, `bodega_id`, `sugerencia_id`) son referencias lógicas sin llave foránea, y se validan por API.

## 2. Flujos principales

### 2.1 Consulta del catálogo (operación más frecuente)

`GET /api/productos` → Gateway (`productos:leer`) → una de las réplicas de `productos-service` (el Service reparte las peticiones) → `db-productos`. Productos no depende de otros servicios, por eso es el que se escala horizontalmente: lo consultan la web, Inventario, Ventas, Compras y Alertas.

### 2.2 Orden de compra y recepción (RF06, RF04)

1. `POST /api/compras/ordenes-compra`: Compras valida el proveedor en su base y cada producto en Productos (`GET /api/productos/{id}`), calcula el total y guarda la orden en `pendiente` con el `usuario_id` del Gateway.
2. `PUT /api/compras/ordenes-compra/{id}/recibir`: por cada línea, Compras registra una ENTRADA en Inventario con un `operacion_id` determinista (`compra-<orden>-<producto>-<ya recibido>`). Inventario descarta un `operacion_id` repetido, así que un reintento tras un fallo de red no duplica el stock. La orden solo cambia de estado cuando Inventario aceptó todas las entradas.
3. Devolución a proveedor (RF13): Compras verifica primero la disponibilidad de todas las líneas y luego registra las SALIDAS con `operacion_id = devprov-...`, también idempotentes.

### 2.3 Orden desde una sugerencia de reabastecimiento (RF16)

`GET /api/compras/ordenes-compra/sugeridas` consulta a Alertas las sugerencias `pendiente`. Al crear una orden con `sugerencia_id`, la orden queda con `origen: alerta`, la base impide dos órdenes para la misma sugerencia (409) y Compras marca la sugerencia como `atendida` en Alertas. Esa notificación es de mejor esfuerzo: si Alertas no responde, la orden se conserva y se registra una advertencia en el log.

Verificado de punta a punta por el Gateway en Minikube (12/12/2026): umbral de stock mínimo 10 → `POST /api/alertas/evaluar` generó la sugerencia 1 (cantidad 13) → orden 2 con `origen: alerta` y total 26.000 → sugerencia `atendida` con `orden_compra_id: 2` → segundo intento con la misma sugerencia: 409.

## 3. Reglas de negocio

- **Baja lógica** de productos y proveedores (`estado = inactivo`): no se borran porque órdenes, movimientos y ventas los referencian.
- Código de producto único (409) y NIT de proveedor único (422, según el contrato de la Entrega 2).
- Categorías de dos niveles; no se elimina una categoría con subcategorías o productos.
- El total de la orden lo calcula el servidor.
- No se recibe más de lo pendiente ni se devuelve más de lo recibido; solo se cancelan órdenes `pendiente`.

## 4. Integración web–Gateway–servicios (RNF17)

- La aplicación web llama **solo al Gateway** (`http://<ip-minikube>:30080`), nunca a un servicio interno, con el cliente común `web/comun/api.js`: token en `Authorization`, renovación automática ante 401 y un `X-Request-Id` por petición que se muestra en los mensajes de error para buscarlo en los logs.
- El Gateway tiene CORS habilitado, y los servicios no necesitan configuración adicional para la web.
- Las acciones de escritura se ocultan según los permisos de `GET /api/auth/me` (`productos:escribir`, `compras:escribir`); aunque se mostraran, el Gateway responde 403.
- Los listados usan la paginación del servicio (`page`, `limit`, `total`), así la pantalla nunca descarga el catálogo completo.
- Pantallas de estos componentes, según la plantilla del equipo (`web/plantilla/`): **Catálogo** (productos, búsqueda, categorías, alta, edición y baja) y **Proveedores y compras** (proveedores, asociación de productos, órdenes, sugerencias, recepción, cancelación y devoluciones).

## 5. Observabilidad (RNF10)

- Cada petición se registra con `request_id`, `usuario`, método, ruta, código y duración. Las sondas `/health` no se registran, para no llenar el log.
- Compras reenvía el `X-Request-Id` a Productos, Inventario y Alertas. Prueba del 12/12/2026: una recepción con `request_id=2c007465-2477-4f8b-9aa9-2505e11b0684` aparece en `gateway-service` (acceso), `compras-service` (`PUT .../recibir -> 200`) e `inventario-service` (`POST /api/inventario/movimientos -> 201`).
- Logs por componente: `kubectl logs -n cotton-cloud-paper -l componente=productos` (o `compras`).

## 6. Escalado (RNF05)

- HPA de Productos: mínimo 2 réplicas (disponibilidad si una se reinicia), máximo 5, objetivo 60 % de la CPU solicitada. Necesita `metrics-server`.
- Demostración (12/12/2026): con carga concurrente por el Gateway el HPA marcó `cpu: 210%/60%` y pasó de 2 a 4 réplicas sin intervención (RNF05).
- Varias réplicas arrancando a la vez podían chocar al crear las tablas (error MySQL 1050). Se corrigió reintentando la creación al arrancar (`_crear_tablas`).
- Compras no tiene HPA: recibe mucha menos carga y sus operaciones dependen de Inventario. Se escala a mano si hace falta: `kubectl scale deployment/compras-service --replicas=2 -n cotton-cloud-paper`.

## 7. Puntos críticos de rendimiento

- **Listados sin paginar.** En la Entrega 3 el listado de proveedores tardó 15,8 s de media con 200 usuarios. En la Entrega 4 se paginaron proveedores y categorías (`limit` máximo 100).
- **Gateway con una réplica.** En las pruebas por el Gateway, el sistema deja de ganar peticiones por segundo aunque se agreguen usuarios, mientras el Gateway se acerca a su límite de CPU (500m). Las réplicas adicionales de Productos solo ayudan hasta ese punto.
- **Pico repentino.** El HPA tarda entre 1 y 2 minutos en crear réplicas; un salto instantáneo de 10 a 200 usuarios se atiende primero con las 2 réplicas mínimas.
- Resultados completos antes y después: [README_productos_compras.md](../pruebas-rendimiento/README_productos_compras.md) y `docs/pruebas-rendimiento/resultados/productos-compras/`.

## 8. Decisiones y *trade-offs*

| Decisión | Motivo | Costo |
| :--- | :--- | :--- |
| FastAPI + SQLAlchemy (autorizado por el docente) | Contrato OpenAPI generado del código (RNF08) y validación declarativa | Tecnología no vista en clase |
| REST síncrono entre servicios | Es lo definido en la Entrega 2 y basta para el volumen de la papelería | Si Inventario no responde, la recepción falla (503) en vez de quedar en cola |
| `operacion_id` determinista | Reintentos seguros sin transacciones distribuidas | Depende de que Inventario respete la idempotencia |
| HPA solo en Productos | Es el servicio más consultado (RNF05) | Compras se escala a mano |
| Secret con valores de desarrollo | El repositorio es público; los Secrets de Kubernetes son base64, no cifrado | En producción habría que usar valores reales fuera del repositorio |
| MySQL con estrategia `Recreate` | Dos pods no pueden usar el mismo volumen | Unos segundos sin base al actualizar |
| Versiones exactas en `requirements.txt` | Imágenes reproducibles (RNF03, RNF14) | Las actualizaciones de librerías se hacen a propósito |

## 9. Riesgos y trabajo pendiente

- `GET /api/compras/ordenes-compra` y `GET /api/compras/devoluciones-proveedor` aún no están paginados; con muchas órdenes tendrían el mismo problema que tenían los proveedores.
- El Gateway con una sola réplica limita la capacidad total; escalarlo es responsabilidad de ese componente.
- La notificación a Alertas al usar una sugerencia no se reintenta si Alertas está caído.
