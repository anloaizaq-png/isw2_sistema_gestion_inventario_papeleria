# API de Proveedores y Compras (RNF08)

**Responsable:** Angie · Prefijo: `/api/compras` · Servicio interno: `compras-service:8080` · Acceso: `$GW/api/compras/...`
**Contrato completo:** [`../openapi/proveedores-compras-openapi.json`](../openapi/proveedores-compras-openapi.json) (OpenAPI 3.1 generado por el servicio, versión 1.1.0). Con el servicio en ejecución también se consulta en `/docs` (Swagger) y `/openapi.json` dentro del clúster.

Los valores de los ejemplos son ilustrativos; los campos y mensajes son los del código del servicio.

## 1. Acceso, autenticación y permisos

Todo el tráfico entra por el **API Gateway** (RNF09). Compras es `ClusterIP`: no se alcanza desde fuera del clúster. El token se obtiene igual que en [productos.md](productos.md#1-acceso-autenticación-y-permisos) y se envía en `Authorization: Bearer $TOKEN`. **Ninguna ruta es pública.**

El Gateway exige `compras:leer` para `GET` y `compras:escribir` para `POST` y `PUT`, y reenvía `X-User-Id` (se guarda como `usuario_id` en órdenes y devoluciones, RF10) y `X-Request-Id`.

| Rol | Lee | Escribe |
| :--- | :---: | :---: |
| ADMIN | Sí | Sí |
| COMPRADOR | Sí | Sí |
| ANALISTA | Sí | No (403) |
| OPERADOR_INVENTARIO, VENDEDOR | No (403) | No (403) |

## 2. Resumen de endpoints

| Método y ruta | Uso | Éxito | Errores del servicio |
| :--- | :--- | :---: | :--- |
| `GET /api/compras/proveedores` | Listar con paginación y filtros por estado y nombre (RF03) | 200 | 422 |
| `GET /api/compras/proveedores/{id}` | Consultar un proveedor | 200 | 404 |
| `POST /api/compras/proveedores` | Registrar proveedor | 201 | 422 |
| `PUT /api/compras/proveedores/{id}` | Actualizar proveedor | 200 | 404, 422 |
| `DELETE /api/compras/proveedores/{id}` | Baja lógica: queda `inactivo` | 200 | 404 |
| `POST /api/compras/proveedores/{id}/productos` | Asociar un producto al proveedor | 201 | 404, 409, 422, 502, 503 |
| `GET /api/compras/proveedores/{id}/productos` | Productos asociados al proveedor | 200 | 404 |
| `POST /api/compras/ordenes-compra` | Crear orden manual o desde una sugerencia (RF06, RF16) | 201 | 409, 422, 502, 503 |
| `GET /api/compras/ordenes-compra` | Listar órdenes por estado y proveedor | 200 | 422 |
| `GET /api/compras/ordenes-compra/sugeridas` | Sugerencias de reabastecimiento pendientes (vienen de Alertas) | 200 | 502, 503 |
| `GET /api/compras/ordenes-compra/{id}` | Consultar una orden con su detalle | 200 | 404 |
| `PUT /api/compras/ordenes-compra/{id}/recibir` | Recepción parcial o total; registra la entrada en Inventario | 200 | 404, 409, 422, 502, 503 |
| `PUT /api/compras/ordenes-compra/{id}/cancelar` | Cancelar una orden pendiente | 200 | 404, 409 |
| `POST /api/compras/devoluciones-proveedor` | Devolución a proveedor; registra la salida en Inventario (RF13) | 201 | 404, 409, 422, 502, 503 |
| `GET /api/compras/devoluciones-proveedor` | Listar devoluciones por orden o proveedor | 200 | 422 |
| `GET /api/compras/devoluciones-proveedor/{id}` | Consultar una devolución | 200 | 404 |
| `GET /health` | Salud del servicio, solo dentro del clúster (sondas) | 200 | — |

Los 401, 403, 503 del Gateway y 504 los responde el Gateway, con su propio formato.

## 3. Formato de los errores

Formato de FastAPI: `{"detail": "mensaje"}`, o una lista de campos en los 422 de validación (igual que Productos).

| Código | Cuándo |
| :--- | :--- |
| 404 | Proveedor, orden o devolución inexistente |
| 409 | Producto ya asociado al proveedor; proveedor inactivo al asociar; sugerencia que ya generó una orden; cancelar una orden que no está `pendiente`; recibir una orden `recibida_total` o `cancelada`; devolver de una orden que no ha recibido mercancía; stock insuficiente en la bodega para devolver; conflicto informado por Inventario |
| 422 | Datos inválidos; NIT con formato incorrecto o repetido (`Ya existe un proveedor con ese NIT`); proveedor inexistente o inactivo al crear la orden; producto repetido en la orden, recepción o devolución; producto inexistente o inactivo en Productos; producto que no pertenece a la orden; recibir o devolver más de lo pendiente; operación rechazada por Inventario |
| 502 | Productos, Inventario o Alertas respondieron con un formato inesperado |
| 503 | No se pudo conectar con Productos, Inventario o Alertas |

## 4. Proveedores

| Campo | Tipo | Obligatorio | Regla |
| :--- | :--- | :---: | :--- |
| `nombre` | texto (1–150) | Sí | |
| `nit` | texto | Sí | 6 a 12 dígitos y dígito de verificación opcional (`900123456-7`); único |
| `contacto_nombre` | texto (hasta 150) | No | |
| `telefono` | texto (hasta 30) | No | |
| `email` | texto (hasta 150) | No | Formato de correo |
| `direccion` | texto (hasta 200) | No | |
| `estado` | `activo` o `inactivo` | No | Por defecto `activo` |

```bash
curl -s -X POST "$GW/api/compras/proveedores" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"nombre":"Distribuidora Andina","nit":"900123456-7","telefono":"3001234567","email":"ventas@andina.co"}'
curl -s -H "Authorization: Bearer $TOKEN" "$GW/api/compras/proveedores?estado=activo&nombre=andina&page=1&limit=20"
```

El listado responde `{page, limit, total, data}` (`page` desde 1, `limit` de 1 a 100, por defecto 20). Se paginó en la Entrega 4 porque, sin paginar, la prueba de pico PC-15 de la Entrega 3 tardó 15,8 s de media con miles de proveedores.

### Asociar productos

```bash
curl -s -X POST "$GW/api/compras/proveedores/1/productos" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"producto_id":1}'
```

Compras consulta a Productos que el producto exista y esté activo antes de asociarlo.

## 5. Órdenes de compra

### Crear

```bash
curl -s -X POST "$GW/api/compras/ordenes-compra" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"proveedor_id":1,"detalles":[{"producto_id":1,"cantidad":10,"precio_unitario":2000}]}'
```

```json
{"id": 1, "proveedor_id": 1, "usuario_id": 1, "sugerencia_id": null, "fecha_creacion": "2026-12-12T15:31:02",
 "estado": "pendiente", "origen": "manual", "total": 20000.0,
 "detalles": [{"producto_id": 1, "cantidad_solicitada": 10, "cantidad_recibida": 0, "cantidad_devuelta": 0, "precio_unitario": 2000.0}]}
```

- El **total lo calcula el servicio** (suma de cantidad × precio unitario); no se acepta del cliente.
- Cada producto se valida contra Productos (existe y está activo).
- **Desde una sugerencia (RF16):** se envía además `"sugerencia_id"`. La orden queda con `origen: "alerta"` y Compras marca la sugerencia como `atendida` en Alertas. Si esa sugerencia ya generó una orden, responde 409. Las sugerencias pendientes se consultan con `GET /api/compras/ordenes-compra/sugeridas`.

### Recibir mercancía

```bash
curl -s -X PUT "$GW/api/compras/ordenes-compra/1/recibir" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"bodega_id":1,"productos_recibidos":[{"producto_id":1,"cantidad":10}]}'
```

- Por cada línea, Compras registra una **ENTRADA** en Inventario (`POST /api/inventario/movimientos`) con `operacion_id = compra-<orden>-<producto>-<ya recibido>`. Si la misma recepción se reintenta, Inventario reconoce el `operacion_id` y no duplica el stock.
- Solo si Inventario acepta todas las entradas se actualiza la orden: `recibida_parcial` si falta algo, `recibida_total` si se completó.
- No se puede recibir más de lo pendiente (422) ni recibir una orden cerrada o cancelada (409).

### Cancelar

`PUT /api/compras/ordenes-compra/{id}/cancelar` solo funciona con órdenes `pendiente`; en otro estado responde 409.

### Estados

```text
pendiente ──recibir (parcial)──> recibida_parcial ──recibir (resto)──> recibida_total
    │                                   │
    └──recibir (todo)───────────────────┴───────────────────────────────> recibida_total
pendiente ──cancelar──> cancelada
```

## 6. Devoluciones a proveedor (RF13)

```bash
curl -s -X POST "$GW/api/compras/devoluciones-proveedor" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"orden_compra_id":1,"bodega_id":1,"motivo":"Producto defectuoso","productos":[{"producto_id":1,"cantidad":3}]}'
```

1. Se valida que la orden haya recibido mercancía y que no se devuelva más de lo recibido menos lo ya devuelto.
2. Se consulta la disponibilidad en Inventario de **todas** las líneas antes de sacar algo (409 si no hay stock).
3. Se registra una **SALIDA** por línea en Inventario, con `operacion_id = devprov-<orden>-<producto>-<ya devuelto>` (idempotente).
4. Solo entonces se guarda la devolución y se actualiza `cantidad_devuelta` en la orden.

Las devoluciones de clientes son de Ventas y Pedidos.

## 7. Trazabilidad

Cada petición queda en el log con el `X-Request-Id` y el usuario, y Compras reenvía el mismo `X-Request-Id` a Productos, Inventario y Alertas. Con un solo identificador se sigue una recepción por todos los servicios:

```bash
kubectl logs -n cotton-cloud-paper -l app=compras-service --tail=200 | grep <request_id>
kubectl logs -n cotton-cloud-paper -l app=inventario-service --tail=200 | grep <request_id>
```
