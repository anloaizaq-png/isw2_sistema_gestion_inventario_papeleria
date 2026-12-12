# API de Productos (RNF08)

**Responsable:** Angie · Prefijo: `/api/productos` · Servicio interno: `productos-service:8080` · Acceso: `$GW/api/productos/...`
**Contrato completo:** [`../openapi/productos-openapi.json`](../openapi/productos-openapi.json) (OpenAPI 3.1 generado por el servicio, versión 1.1.0). Con el servicio en ejecución también se consulta en `/docs` (Swagger) y `/openapi.json` dentro del clúster.

## 1. Acceso, autenticación y permisos

Todo el tráfico entra por el **API Gateway** (RNF09). Productos es `ClusterIP`: no se alcanza desde fuera del clúster.

```bash
GW=http://$(minikube ip):30080
TOKEN=$(curl -s -X POST "$GW/api/auth/login" -H "Content-Type: application/json" \
  -d '{"correo":"admin@cottoncloud.com","password":"Admin1234*"}' \
  | python3 -c 'import sys,json;print(json.load(sys.stdin)["data"]["accessToken"])')
curl -s -H "Authorization: Bearer $TOKEN" "$GW/api/productos?limit=5"
```

El token dura 15 minutos. **Ninguna ruta de Productos es pública**: sin token el Gateway responde 401.
El Gateway exige `productos:leer` para `GET` y `productos:escribir` para `POST`, `PUT`, `PATCH` y `DELETE`, y reenvía `X-User-Id` y `X-Request-Id` al servicio.

| Rol | Lee | Escribe |
| :--- | :---: | :---: |
| ADMIN | Sí | Sí |
| OPERADOR_INVENTARIO | Sí | Sí |
| VENDEDOR | Sí | No (403) |
| COMPRADOR | Sí | No (403) |
| ANALISTA | Sí | No (403) |

## 2. Resumen de endpoints

| Método y ruta | Uso | Permiso | Éxito | Errores del servicio |
| :--- | :--- | :--- | :---: | :--- |
| `GET /api/productos` | Listar con paginación y filtros | `productos:leer` | 200 | 422 |
| `GET /api/productos/buscar` | Buscar por código, código de barras, nombre, categoría, marca o proveedor (RF12) | `productos:leer` | 200 | 422 |
| `GET /api/productos/{id}` | Consultar un producto | `productos:leer` | 200 | 404 |
| `POST /api/productos` | Crear producto (RF01) | `productos:escribir` | 201 | 400, 409, 422 |
| `PUT /api/productos/{id}` | Reemplazar todos los campos | `productos:escribir` | 200 | 400, 404, 409, 422 |
| `PATCH /api/productos/{id}` | Modificar solo los campos enviados | `productos:escribir` | 200 | 400, 404, 409, 422 |
| `DELETE /api/productos/{id}` | Baja lógica: queda `inactivo` y sigue consultable | `productos:escribir` | 200 | 404 |
| `GET /api/productos/categorias` | Listar categorías y subcategorías con paginación (RF02) | `productos:leer` | 200 | 422 |
| `GET /api/productos/categorias/{id}` | Consultar una categoría | `productos:leer` | 200 | 404 |
| `POST /api/productos/categorias` | Crear categoría o subcategoría | `productos:escribir` | 201 | 400, 409, 422 |
| `PUT /api/productos/categorias/{id}` | Actualizar categoría | `productos:escribir` | 200 | 400, 404, 409, 422 |
| `DELETE /api/productos/categorias/{id}` | Eliminar categoría sin subcategorías ni productos | `productos:escribir` | 204 | 404, 409 |
| `GET /health` | Salud del servicio, solo dentro del clúster (sondas) | — | 200 | — |

Los 401, 403, 503 y 504 los responde el Gateway, con su propio formato.

## 3. Formato de los errores

El servicio responde los errores con el formato de FastAPI:

```json
{"detail": "Ya existe un producto con ese código"}
```

En los 422 de validación, `detail` es una lista con el campo y el motivo:

```json
{"detail": [{"loc": ["body", "precio_venta"], "msg": "Input should be greater than or equal to 0", "type": "..."}]}
```

| Código | Cuándo |
| :--- | :--- |
| 400 | La categoría indicada no existe; la categoría padre no existe; una categoría no puede ser su propio padre; solo se permiten dos niveles (categoría y subcategoría) |
| 404 | Producto o categoría inexistente |
| 409 | Código de producto repetido; nombre de categoría repetido en el mismo nivel; categoría con subcategorías o productos al eliminar |
| 422 | Datos con formato inválido (por ejemplo, precio negativo o con más de 2 decimales), parámetros fuera de rango (`page < 1`, `limit > 100`) o un campo obligatorio enviado como nulo en `PATCH` |

## 4. Productos

### Campos

| Campo | Tipo | Obligatorio | Regla |
| :--- | :--- | :---: | :--- |
| `codigo` | texto (1–50) | Sí | Único |
| `nombre` | texto (1–150) | Sí | |
| `precio_venta` | número, 2 decimales | Sí | Mayor o igual a 0 |
| `codigo_barras` | texto (hasta 50) | No | |
| `descripcion` | texto | No | |
| `categoria_id` | entero | No | Debe existir |
| `unidad_medida` | texto (hasta 30) | No | Ej.: unidad, paquete, caja |
| `marca` | texto (hasta 100) | No | |
| `proveedor_id` | entero | No | Referencia lógica a Proveedores y Compras (sin llave foránea, RNF02) |
| `estado` | `activo` o `inactivo` | No | Por defecto `activo` |

La respuesta agrega `id`, `fecha_creacion` y `fecha_actualizacion`.

### `GET /api/productos`

Parámetros: `page` (desde 1, por defecto 1), `limit` (1 a 100, por defecto 20), `categoria_id`, `proveedor_id`, `estado`.

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$GW/api/productos?page=1&limit=2&estado=activo"
```

```json
{
  "page": 1, "limit": 2, "total": 11,
  "data": [
    {"id": 1, "codigo": "CUA-100", "codigo_barras": "7701234567890", "nombre": "Cuaderno argollado 100 hojas",
     "descripcion": null, "categoria_id": 1, "unidad_medida": "unidad", "marca": "Norma",
     "precio_venta": 8500.0, "proveedor_id": null, "estado": "activo",
     "fecha_creacion": "2026-12-12T15:20:11", "fecha_actualizacion": "2026-12-12T15:20:11"}
  ]
}
```

### `GET /api/productos/buscar`

Filtros combinables: `codigo` y `codigo_barras` (exactos), `nombre`, `marca` y `categoria` (contienen el texto; `categoria` busca por nombre de categoría), `proveedor` (id) y `limit` (1 a 100, por defecto 50). Devuelve una lista ordenada por id, sin envoltura de paginación.

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$GW/api/productos/buscar?nombre=cuaderno&marca=Norma"
```

### `POST /api/productos`

```bash
curl -s -X POST "$GW/api/productos" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"codigo":"CUA-100","nombre":"Cuaderno argollado 100 hojas","precio_venta":8500,
       "categoria_id":1,"marca":"Norma","unidad_medida":"unidad","codigo_barras":"7701234567890"}'
```

Respuesta 201 con el producto creado. Si el código ya existe: 409.

### `PUT` y `PATCH /api/productos/{id}`

`PUT` recibe todos los campos (como en la creación). `PATCH` recibe solo los que cambian:

```bash
curl -s -X PATCH "$GW/api/productos/1" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"precio_venta":9000}'
```

### `DELETE /api/productos/{id}`

No borra el registro: cambia `estado` a `inactivo` y devuelve el producto (200). Así se conserva el historial que usan Inventario, Ventas y Compras.

## 5. Categorías y subcategorías

Campos: `nombre` (1–100) y `categoria_padre_id` (opcional). Una categoría sin padre es raíz; con padre es subcategoría. Solo hay dos niveles.

```bash
curl -s -X POST "$GW/api/productos/categorias" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"nombre":"Cuadernos"}'
curl -s -X POST "$GW/api/productos/categorias" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"nombre":"Argollados","categoria_padre_id":1}'
curl -s -H "Authorization: Bearer $TOKEN" "$GW/api/productos/categorias?page=1&limit=20"
```

El listado responde `{page, limit, total, data}` igual que el de productos (paginado desde la Entrega 4).
`DELETE` responde 204 sin cuerpo, o 409 si la categoría tiene subcategorías o productos.

## 6. Trazabilidad

Cada petición queda en el log del servicio con el `X-Request-Id` del Gateway y el usuario:

```text
request_id=2c007465-... usuario=1 POST /api/productos -> 201 12 ms
```

```bash
kubectl logs -n cotton-cloud-paper -l app=productos-service --tail=50 | grep <request_id>
```
