# API de Ventas y Pedidos

Prefijo: `/api/ventas` · Servicio interno: `ventas-service:8080` · Acceso: `$GW/api/ventas/...`. Consulta autenticación, errores e idempotencia en [README.md](README.md). Todos los ejemplos son respuestas reales del sistema desplegado.

| Método y ruta | Uso | Permiso | Éxito |
| :--- | :--- | :--- | :--- |
| `GET /api/ventas` | Listar ventas | `ventas:leer` | 200 |
| `POST /api/ventas` | Crear venta (pedido pendiente) | `ventas:escribir` | 201 |
| `GET /api/ventas/{id}` | Consultar una venta con sus detalles | `ventas:leer` | 200 |
| `POST /api/ventas/{id}/confirmacion` | Confirmar y descontar stock | `ventas:escribir` | 200 |
| `POST /api/ventas/{id}/cancelacion` | Cancelar un pedido pendiente | `ventas:escribir` | 200 |
| `POST /api/ventas/{id}/devoluciones` | Registrar una devolución de cliente | `ventas:escribir` | 201 |
| `GET /api/ventas/{id}/devoluciones` | Listar las devoluciones de una venta | `ventas:leer` | 200 |

## Ciclo de vida de una venta

```text
                POST /ventas
                     │
                     ▼
              ┌────────────┐  POST /{id}/cancelacion   ┌───────────┐
              │ pendiente  │ ────────────────────────► │ cancelada │
              └────────────┘                           └───────────┘
                     │ POST /{id}/confirmacion
                     │ (verifica y descuenta stock en Inventario)
                     ▼
              ┌────────────┐  POST /{id}/devoluciones (0..n, sin superar lo vendido)
              │ confirmada │ ─────────► reintegra stock en Inventario
              └────────────┘
```

- **Solo un pedido `pendiente` se puede confirmar o cancelar.** Una venta confirmada no se cancela, se devuelve.
- **El stock solo cambia al confirmar.** Crear un pedido no reserva stock.

---

### `GET /api/ventas`

| Parámetro (query) | Tipo | Descripción |
| :--- | :--- | :--- |
| `estado` | string | opcional: `pendiente`, `confirmada` o `cancelada` |
| `fecha_inicio` | datetime | opcional, incluida (`2026-12-01T00:00:00`) |
| `fecha_fin` | datetime | opcional, incluida |
| `limit` | int | opcional, 1–500: máximo de ventas a devolver. **Sin `limit` devuelve todas** las que cumplan los filtros |
| `offset` | int | opcional, ≥ 0 (por defecto 0): ventas a saltar; se usa junto con `limit` para paginar |

Devuelve una lista de ventas con el mismo formato que `GET /{id}`, ordenada por `id` descendente (de la más reciente a la más antigua). El orden es estable, así que páginas consecutivas no repiten ni saltan ventas.

- **Paginar:** `?estado=pendiente&limit=50&offset=0`, luego `offset=50`, `offset=100`… hasta recibir una lista con menos de `limit` elementos.
- **Sin paginar:** si no se envía `limit` se devuelve el listado completo, como antes. Alertas y Analítica lo usa así para sumar un rango de fechas.
- `limit` fuera de 1–500 u `offset` negativo responden **422**.

### `POST /api/ventas`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `bodega_id` | int | obligatorio, mayor que 0: bodega de despacho |
| `detalles` | lista | obligatoria, al menos 1 ítem `{producto_id, cantidad}` (ambos mayores que 0) |
| `usuario_id` | int | opcional (por defecto, `X-User-Id` del token) |

El cliente **no envía precios**. Por cada producto, Ventas consulta Productos para validar que exista y esté activo y toma su `precio_venta`. Con eso calcula los subtotales y el total.

```bash
curl -s -X POST "$GW/api/ventas" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"bodega_id":3,"detalles":[{"producto_id":1,"cantidad":5}]}'
```

**201**
```json
{"id": 1, "usuario_id": 1, "bodega_id": 3, "estado": "pendiente", "total": "5000.00",
 "fecha": "2026-12-09T18:53:16", "operacion_id": null,
 "detalles": [{"id": 1, "venta_id": 1, "producto_id": 1, "cantidad": 5,
               "precio_unitario": "1000.00", "subtotal": "5000.00"}]}
```

Los importes son decimales serializados como **string** (`"5000.00"`), para no perder precisión.

| Error | Respuesta real |
| :--- | :--- |
| 422 sin detalles | `{"detail": [{"type": "too_short", "loc": ["body", "detalles"], "msg": "List should have at least 1 item after validation, not 0", …}]}` |
| 404 producto inexistente | `{"detail": "El producto con ID … no fue encontrado en el catálogo"}` |
| 400 producto inactivo | `{"detail": "El producto con ID … no se encuentra activo"}` |
| 503 Productos no responde | `{"detail": "Servicio de Productos no disponible o sin respuesta: …"}` |

### `GET /api/ventas/{id}`

Devuelve la venta con sus `detalles`, con el mismo formato que la respuesta de creación. Si no existe, **404** `{"detail": "Venta con ID 999999 no encontrada"}`.

### `POST /api/ventas/{id}/confirmacion`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `operacion_id` | string | obligatorio, 1–100 (idempotencia) |

Pasos que sigue el servicio:

1. Bloquea la venta (`SELECT … FOR UPDATE`) y valida que esté `pendiente`.
2. Por cada ítem, consulta `GET /api/inventario/disponibilidad`.
3. Por cada ítem, llama a `POST /api/inventario/descuentos` con `operacion_id = "<operacion_id>-item-<detalle_id>"`.
4. **Compensación:** si un descuento falla, reintegra los ítems ya descontados (`reversion-…`) y responde 409.
5. Si todo va bien, marca la venta como `confirmada` y guarda el `operacion_id`.

```bash
curl -s -X POST "$GW/api/ventas/1/confirmacion" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"operacion_id":"conf-0001"}'
```

**200**
```json
{"mensaje": "Venta confirmada y stock descontado con éxito", "venta_id": 1, "estado": "confirmada",
 "operacion_id": "conf-0001", "total": "5000.00", "idempotente": false}
```

En la prueba, el stock del producto 1 en la bodega 3 bajó de 70 a 65.

Si se repite con el mismo `operacion_id`, responde **200** con `"mensaje": "Venta ya confirmada previamente (idempotencia)"` e `"idempotente": true`, sin volver a descontar.

| Error | Respuesta real |
| :--- | :--- |
| 409 ya confirmada con otro `operacion_id` | `{"detail": "La venta ya ha sido confirmada con otra operación"}` |
| 409 venta cancelada | `{"detail": "No se puede confirmar una venta en estado cancelada"}` |
| 409 stock insuficiente | `{"detail": "Stock insuficiente para producto 2 en bodega 3"}` |
| 404 venta inexistente | `{"detail": "Venta con ID … no encontrada"}` |
| 503 Inventario no responde | `{"detail": "Servicio de Inventario no disponible o sin respuesta al consultar disponibilidad: …"}` |

### `POST /api/ventas/{id}/cancelacion`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `motivo` | string | opcional, máximo 255 |

```bash
curl -s -X POST "$GW/api/ventas/2/cancelacion" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"motivo":"Cliente desiste"}'
```

**200**
```json
{"mensaje": "Venta cancelada exitosamente", "venta_id": 2, "estado": "cancelada", "motivo": "Cliente desiste"}
```

Si la venta no está `pendiente`, responde **409** `{"detail": "No se puede cancelar la venta: estado actual 'confirmada'"}`.

No toca Inventario, porque un pedido pendiente no ha descontado stock. El `motivo` se guarda en la venta y aparece como `motivo_cancelacion` en `GET /api/ventas/{id}` y en el listado (es `null` si la venta no está cancelada o se canceló sin motivo).

### `POST /api/ventas/{id}/devoluciones`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `operacion_id` | string | obligatorio, único (idempotencia) |
| `motivo` | string | opcional, por defecto `"Devolución de cliente"` |
| `detalles` | lista | obligatoria, al menos 1 ítem `{detalle_venta_id, cantidad}` |

Reglas que aplica el servicio:

- Solo sobre ventas `confirmada`.
- Cada `detalle_venta_id` debe pertenecer a la venta.
- La suma de todo lo devuelto para un detalle no puede superar la cantidad vendida.
- Por cada ítem reintegra el stock con `POST /api/inventario/devoluciones` (`operacion_id = "<operacion_id>-item-<detalle_venta_id>"`).

```bash
curl -s -X POST "$GW/api/ventas/1/devoluciones" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"operacion_id":"dev-0001","motivo":"Producto defectuoso","detalles":[{"detalle_venta_id":1,"cantidad":2}]}'
```

**201**
```json
{"id": 1, "venta_id": 1, "estado": "COMPLETADA", "motivo": "Producto defectuoso",
 "fecha": "2026-12-09T18:53:16", "operacion_id": "dev-0001",
 "detalles": [{"id": 1, "devolucion_id": 1, "detalle_venta_id": 1, "cantidad": 2}]}
```

En la prueba, el stock volvió de 65 a 67. Si se repite con el mismo `operacion_id`, devuelve **201** con la misma devolución, sin reintegrar dos veces.

| Error | Respuesta real |
| :--- | :--- |
| 409 supera lo vendido | `{"detail": "Cantidad acumulada a devolver (12) supera la cantidad vendida (5) para el detalle 1"}` |
| 409 venta no confirmada | `{"detail": "Solo se pueden registrar devoluciones sobre ventas confirmadas (estado actual: 'cancelada')"}` |
| 400 detalle de otra venta | `{"detail": "El detalle_venta … no pertenece a la venta …"}` |
| 503 Inventario no responde | La devolución no queda registrada en Ventas. Si tenía varios ítems y alguno ya se había reintegrado, ese reintegro no se deshace: al reintentar con el mismo `operacion_id`, Inventario lo reconoce como ya hecho y no lo duplica. |

### `GET /api/ventas/{id}/devoluciones`

Lista las devoluciones de la venta, con el mismo formato que la respuesta anterior. Si la venta no existe, **404**.
