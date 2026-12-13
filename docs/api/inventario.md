# API de Inventario

Prefijo: `/api/inventario` · Servicio interno: `inventario-service:8080` · Acceso: `$GW/api/inventario/...`. Consulta autenticación, errores e idempotencia en [README.md](README.md). Todos los ejemplos son respuestas reales del sistema desplegado.

| Método y ruta | Uso | Permiso | Éxito |
| :--- | :--- | :--- | :--- |
| `GET /bodegas` | Listar bodegas | `inventario:leer` | 200 |
| `POST /bodegas` | Crear bodega | `inventario:escribir` | 201 |
| `GET /stock` | Consultar existencias | `inventario:leer` | 200 |
| `GET /disponibilidad` | Saber si hay unidades suficientes | `inventario:leer` | 200 |
| `GET /movimientos` | Historial de movimientos (base del kardex) | `inventario:leer` | 200 |
| `POST /movimientos` | Entradas, salidas y ajustes | `inventario:escribir` | 201 |
| `POST /traslados` | Mover unidades entre bodegas | `inventario:escribir` | 201 |
| `POST /descuentos` | Descontar stock por venta (lo usa Ventas) | `inventario:escribir` | 200 |
| `POST /devoluciones` | Reintegrar stock por devolución (lo usa Ventas) | `inventario:escribir` | 200 |
| `GET /health` | Salud del servicio, solo dentro del clúster (sondas) | — | 200 |

---

## Bodegas

### `GET /api/inventario/bodegas`

Lista todas las bodegas.

```bash
curl -s "$GW/api/inventario/bodegas" -H "Authorization: Bearer $TOKEN"
```

```json
[{"nombre": "Bodega Demo Norte", "ubicacion": "Escalado RNF05 - Norte", "activa": true, "id": 1}]
```

### `POST /api/inventario/bodegas`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `nombre` | string | obligatorio, 1–255 |
| `ubicacion` | string | obligatorio, 1–255 |
| `activa` | boolean | opcional, por defecto `true` |

```bash
curl -s -X POST "$GW/api/inventario/bodegas" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"nombre":"Bodega Doc A","ubicacion":"Sede principal","activa":true}'
```

**201**
```json
{"nombre": "Bodega Doc A", "ubicacion": "Sede principal", "activa": true, "id": 3}
```

**422** si falta un campo obligatorio:
```json
{"detail": [{"type": "missing", "loc": ["body", "nombre"], "msg": "Field required", "input": {"ubicacion": "x"}}]}
```

---

## Existencias

### `GET /api/inventario/stock`

Consulta las existencias, con filtros opcionales.

| Parámetro (query) | Tipo | Descripción |
| :--- | :--- | :--- |
| `producto_id` | int | opcional |
| `bodega_id` | int | opcional |

- Sin filtros devuelve todas las existencias.
- Con `producto_id` da el stock del producto en todas las bodegas.
- Con `bodega_id` da el inventario de una bodega.

```bash
curl -s "$GW/api/inventario/stock?producto_id=1&bodega_id=3" -H "Authorization: Bearer $TOKEN"
```

**200**
```json
[{"id": 41, "producto_id": 1, "bodega_id": 3, "cantidad": 100, "cantidad_reservada": 0, "stock_minimo": 0}]
```

El stock disponible es `cantidad - cantidad_reservada`. Si no hay registro para esa combinación, la respuesta es `[]`, no un 404.

Es la consulta más frecuente del sistema y la que justifica el escalado de Inventario. Detalles en [docs/escalado-inventario](../escalado-inventario/README.md).

### `GET /api/inventario/disponibilidad`

| Parámetro (query) | Tipo | Regla |
| :--- | :--- | :--- |
| `producto_id` | int | obligatorio |
| `bodega_id` | int | obligatorio |
| `cantidad` | int | obligatorio, mayor que 0 |

```bash
curl -s "$GW/api/inventario/disponibilidad?producto_id=2&bodega_id=3&cantidad=50" -H "Authorization: Bearer $TOKEN"
```

**200** (siempre es 200: el resultado va en `disponible`)
```json
{"disponible": false, "producto_id": 2, "bodega_id": 3, "cantidad_solicitada": 50,
 "stock_disponible": 10, "cantidad": 10, "cantidad_reservada": 0}
```

**422** si `cantidad=0`:
```json
{"detail": [{"type": "greater_than", "loc": ["query", "cantidad"], "msg": "Input should be greater than 0", "input": "0", "ctx": {"gt": 0}}]}
```

---

## Movimientos

### `POST /api/inventario/movimientos`

Registra una entrada, salida o ajuste. Antes de registrar, valida contra Productos que el producto exista y esté activo.

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `operacion_id` | string | obligatorio, único, 1–100 (idempotencia) |
| `producto_id` | int | obligatorio, mayor que 0, debe existir y estar activo en Productos |
| `bodega_id` | int | obligatorio, la bodega debe existir y estar activa |
| `tipo` | string | obligatorio |
| `cantidad` | int | obligatorio, mayor que 0 |
| `usuario_id` | int | opcional (por defecto, `X-User-Id`) |

Cómo afecta `tipo` al stock:

- Si contiene `SALIDA` o `REDUCCION`, **resta** y no permite quedar en negativo (409).
- Cualquier otro valor (`ENTRADA`, `AJUSTE`, …) **suma**.
- La primera entrada de un producto en una bodega crea su existencia.

```bash
curl -s -X POST "$GW/api/inventario/movimientos" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"operacion_id":"entrada-0001","producto_id":1,"bodega_id":3,"tipo":"ENTRADA","cantidad":100}'
```

**201**. Si se repite con el mismo `operacion_id`, devuelve exactamente el mismo movimiento y el stock no cambia.
```json
{"id": 41, "existencia_id": 41, "bodega_id": 3, "traslado_id": null, "operacion_id": "entrada-0001",
 "tipo": "ENTRADA", "cantidad": 100, "usuario_id": 1, "fecha": "2026-12-09T18:53:14"}
```

| Error | Respuesta real |
| :--- | :--- |
| 409 salida mayor al stock | `{"detail": "Stock insuficiente: disponible 10, requerido 999"}` |
| 404 producto inexistente | `{"detail": "El producto con ID 999999 no existe en el catálogo"}` |
| 404 bodega inexistente | `{"detail": "Bodega 999999 no encontrada"}` |
| 400 producto o bodega inactivos | `{"detail": "El producto con ID … no se encuentra activo"}` |
| 503 Productos no responde | `{"detail": "Servicio de Productos no disponible o sin respuesta: …"}` |

### `GET /api/inventario/movimientos` (kardex)

| Parámetro (query) | Tipo | Descripción |
| :--- | :--- | :--- |
| `producto_id` | int | opcional |
| `bodega_id` | int | opcional |
| `tipo` | string | opcional, coincidencia exacta |
| `fecha` | datetime | opcional, filtra por día (`2026-12-09T00:00:00`) |

Devuelve los movimientos del más reciente al más antiguo.

```bash
curl -s "$GW/api/inventario/movimientos?producto_id=1" -H "Authorization: Bearer $TOKEN"
```

```json
[{"id": 43, "existencia_id": 41, "bodega_id": 3, "traslado_id": 1, "operacion_id": "doc-traslado-…",
  "tipo": "TRASLADO", "cantidad": 30, "usuario_id": 1, "fecha": "2026-12-09T18:53:15"},
 {"id": 41, "existencia_id": 41, "bodega_id": 3, "traslado_id": null, "operacion_id": "doc-entrada-…",
  "tipo": "ENTRADA", "cantidad": 100, "usuario_id": 1, "fecha": "2026-12-09T18:53:14"}]
```

**Cómo construir el kardex.** No hay un endpoint `/kardex`: el kardex de un producto en una bodega se arma con esta consulta, filtrando por `producto_id` y `bodega_id` y recorriendo los movimientos del más antiguo al más reciente.

- `cantidad` siempre es positiva. El signo depende de `tipo`:

  | Tipo | Efecto en el saldo |
  | :--- | :--- |
  | `ENTRADA`, `AJUSTE`, `DEVOLUCION` | suma (+) |
  | `SALIDA`, `REDUCCION`, `DESCUENTO` (venta) | resta (−) |
  | `TRASLADO` | resta (−) en la bodega de origen |
  | `TRASLADO_ENTRADA` | suma (+) en la bodega destino |

- El saldo se acumula y debe coincidir con `cantidad` de `GET /stock`.

Cada traslado registra **dos movimientos** con el mismo `traslado_id`: `TRASLADO` en la bodega de origen y `TRASLADO_ENTRADA` en la bodega destino (su `operacion_id` es `traslado-<traslado_id>-entrada`). Así el kardex de cualquier bodega se arma solo con sus movimientos. Los traslados hechos con versiones anteriores, que solo tenían el movimiento de origen, se completan automáticamente al arrancar el servicio, con la fecha original.

---

## Traslados

### `POST /api/inventario/traslados`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `producto_id` | int | obligatorio |
| `bodega_origen_id` | int | obligatorio, distinta del destino |
| `bodega_destino_id` | int | obligatorio |
| `cantidad` | int | obligatorio, mayor que 0 |
| `operacion_id` | string | opcional. Si no se envía, el servicio genera `traslado-<uuid>`, pero entonces **no** es idempotente ante reintentos |
| `usuario_id` | int | opcional |

Bloquea las dos existencias en orden de `bodega_id`, para evitar interbloqueos entre traslados cruzados. Descuenta en origen, suma en destino (creando la existencia si no había), registra el traslado y sus dos movimientos (`TRASLADO` en origen y `TRASLADO_ENTRADA` en destino). Todo ocurre en una sola transacción.

```bash
curl -s -X POST "$GW/api/inventario/traslados" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"producto_id":1,"bodega_origen_id":3,"bodega_destino_id":4,"cantidad":30,"operacion_id":"traslado-0001"}'
```

**201**
```json
{"mensaje": "Traslado realizado con éxito", "traslado_id": 1, "operacion_id": "traslado-0001",
 "producto_id": 1, "bodega_origen_id": 3, "bodega_destino_id": 4, "cantidad": 30,
 "stock_origen": 70, "stock_destino": 30, "idempotente": false}
```

Si se repite con el mismo `operacion_id` también responde 201, con `"mensaje": "Traslado ya procesado previamente (idempotencia)"` e `"idempotente": true`. Los stocks no cambian.

| Error | Respuesta real |
| :--- | :--- |
| 400 misma bodega | `{"detail": "La bodega de origen y destino no pueden ser iguales"}` |
| 409 stock insuficiente | `{"detail": "Stock insuficiente en bodega origen 3: disponible 70, requerido 10000"}` |
| 404 bodega inexistente | `{"detail": "Bodega de origen 99 no encontrada"}` |
| 400 bodega inactiva | `{"detail": "Una o ambas bodegas no están activas"}` |

---

## Operaciones internas (las usa Ventas)

Estos endpoints también se pueden llamar por el Gateway, pero normalmente los invoca `ventas-service` por la red interna (`http://inventario-service:8080`), sin pasar por el Gateway.

### `POST /api/inventario/descuentos`

Descuenta unidades por una venta confirmada. Nunca deja stock negativo.

Cuerpo:

```json
{"operacion_id": "conf-1-item-1", "venta_id": 1, "producto_id": 1, "bodega_id": 3, "cantidad": 5}
```

**200**
```json
{"mensaje": "Descuento de inventario realizado con éxito", "operacion_id": "conf-1-item-1", "venta_id": 1,
 "producto_id": 1, "bodega_id": 3, "cantidad_descontada": 5, "nuevo_stock": 65, "idempotente": false}
```

Si no hay existencia o no alcanza, responde **409** `{"detail": "Stock insuficiente para producto … en bodega …: disponible …, requerido …"}`.

### `POST /api/inventario/devoluciones`

Reintegra unidades por una devolución. Si no había existencia, la crea.

Cuerpo:

```json
{"operacion_id": "dev-1-item-1", "devolucion_id": 1, "producto_id": 1, "bodega_id": 3, "cantidad": 2, "motivo": "Producto defectuoso"}
```

**200**
```json
{"mensaje": "Devolución reintegrada con éxito al inventario", "operacion_id": "dev-1-item-1", "devolucion_id": 1,
 "producto_id": 1, "bodega_id": 3, "cantidad_reintegrada": 2, "nuevo_stock": 67, "idempotente": false}
```

Las dos operaciones son idempotentes por `operacion_id` y quedan en el historial de movimientos como tipo `DESCUENTO` y `DEVOLUCION`.
