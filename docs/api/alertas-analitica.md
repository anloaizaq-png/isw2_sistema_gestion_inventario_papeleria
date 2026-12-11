# API de Alertas y Analítica (RNF08)

**Responsable:** Salomé · Prefijo: `/api/alertas` · Servicio interno: `analitica-service:8080` · Acceso: `$GW/api/alertas/...`

Autenticación, punto de acceso y formato de los errores del Gateway son los mismos del resto del sistema (ver [README.md](README.md)): login en `POST /api/auth/login`, `Authorization: Bearer $TOKEN` en cada petición y ninguna ruta pública. Los campos y mensajes de esta página corresponden al código del servicio; los valores de los ejemplos son ilustrativos.

| Método y ruta | Uso | Permiso | Éxito |
| :--- | :--- | :--- | :--- |
| `GET /` | Listar alertas con filtros y paginación | `alertas:leer` | 200 |
| `GET /{id}` | Consultar una alerta | `alertas:leer` | 200 |
| `PATCH /{id}/estado` | Cambiar el estado de atención de una alerta | `alertas:escribir` | 200 |
| `POST /evaluar` | Evaluar el stock y generar alertas y sugerencias | `alertas:escribir` | 200 |
| `GET /umbrales` | Listar umbrales de stock mínimo | `alertas:leer` | 200 |
| `POST /umbrales` | Crear umbral | `alertas:escribir` | 201 |
| `PUT /umbrales/{id}` | Actualizar umbral | `alertas:escribir` | 200 |
| `DELETE /umbrales/{id}` | Desactivar umbral (no se borra) | `alertas:escribir` | 204 |
| `GET /temporadas` | Listar temporadas | `alertas:leer` | 200 |
| `POST /temporadas` | Crear temporada | `alertas:escribir` | 201 |
| `PUT /temporadas/{id}` | Actualizar temporada | `alertas:escribir` | 200 |
| `DELETE /temporadas/{id}` | Eliminar temporada | `alertas:escribir` | 204 |
| `GET /analitica/rotacion` | Rotación alta, media o baja | `alertas:leer` | 200 |
| `GET /analitica/clasificacion-abc` | Clasificación A, B o C del mes | `alertas:leer` | 200 |
| `GET /analitica/proximos-agotarse` | Productos cerca del umbral | `alertas:leer` | 200 |
| `GET /analitica/sin-movimiento` | Productos sin ventas en N días | `alertas:leer` | 200 |
| `GET /analitica/demanda-temporada` | Productos más vendidos en una temporada | `alertas:leer` | 200 |
| `GET /sugerencias-reabastecimiento` | Listar sugerencias (las usa Compras) | `alertas:leer` | 200 |
| `PATCH /sugerencias-reabastecimiento/{id}/estado` | Marcar atendida o pendiente (lo usa Compras) | `alertas:escribir` | 200 |
| `GET /reportes/existencias` | Reporte de existencias (RF11) | `alertas:leer` | 200 |
| `GET /reportes/valorizacion` | Reporte de valorización (RF11) | `alertas:leer` | 200 |
| `GET /reportes/ventas` | Reporte de ventas (RF11) | `alertas:leer` | 200 |
| `GET /reportes/compras` | Reporte de compras (RF11) | `alertas:leer` | 200 |
| `GET /reportes/rotacion` | Mayor y menor rotación (RF11) | `alertas:leer` | 200 |
| `GET /reportes/bajo-stock` | Productos con bajo stock (RF11) | `alertas:leer` | 200 |
| `GET /panel` | Panel de indicadores (RF14) | `alertas:leer` | 200 |
| `GET /health` | Salud del servicio, solo dentro del clúster (sondas) | — | 200 |

## Errores de este servicio

Todos los errores del servicio usan el mismo formato:

```json
{"codigo": 404, "mensaje": "Alerta no encontrada"}
```

| Código | Significado |
| :--- | :--- |
| 400 | Datos inválidos; `mensaje` dice qué campo y por qué |
| 404 | Alerta, umbral, temporada o sugerencia inexistente |
| 502 | Un servicio consultado respondió con un formato inesperado |
| 503 | Un servicio consultado no responde (Inventario, Ventas y Pedidos, Productos o Proveedores y Compras), o la base de datos no está disponible |
| 500 | Error interno no controlado |

Los 401, 403 y 504 los responde el Gateway, con su propio formato.

---

## Alertas

### `GET /api/alertas/`

| Parámetro (query) | Tipo | Regla |
| :--- | :--- | :--- |
| `estado` | string | opcional: `pendiente`, `en_gestion`, `atendida`, `descartada` |
| `tipo` | string | opcional: `stock_bajo`, `agotado`, `sin_movimiento` |
| `producto_id` | int | opcional |
| `pagina` | int | opcional, por defecto 1 |
| `limite` | int | opcional, por defecto 20, máximo 100 |

Ordena de la más reciente a la más antigua.

```bash
curl -s "$GW/api/alertas/?estado=pendiente&limite=10" -H "Authorization: Bearer $TOKEN"
```

**200**
```json
{"total": 1, "items": [{"id": 7, "producto_id": 12, "tipo": "stock_bajo", "estado": "pendiente",
  "stock_actual": 3, "umbral_aplicado": 5, "multiplicador_aplicado": 1.0,
  "fecha_generacion": "2026-12-09T23:10:04", "fecha_atencion": null, "usuario_atencion_id": null}]}
```

| Error | Mensaje |
| :--- | :--- |
| 400 estado inválido | `estado debe ser uno de: pendiente, en_gestion, atendida, descartada` |
| 400 límite mayor a 100 | `limite no puede ser mayor que 100` |

### `GET /api/alertas/{id}`

Devuelve una alerta con los mismos campos del listado. **404** `Alerta no encontrada`.

### `PATCH /api/alertas/{id}/estado`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `estado` | string | obligatorio: `pendiente`, `en_gestion`, `atendida`, `descartada` |

El usuario se toma de `X-User-Id`, que envía el Gateway (RF10):

| Nuevo estado | Usuario de atención | Fecha de atención |
| :--- | :--- | :--- |
| `pendiente` | se borra | se borra |
| `en_gestion` | se guarda | se borra |
| `atendida` o `descartada` | se guarda | fecha actual |

```bash
curl -s -X PATCH "$GW/api/alertas/7/estado" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"estado":"en_gestion"}'
```

**200** devuelve la alerta actualizada. El cambio bloquea la fila (`SELECT … FOR UPDATE`): si dos usuarios cambian la misma alerta a la vez, se atienden uno tras otro y cada respuesta muestra lo que guardó esa petición.

| Error | Mensaje |
| :--- | :--- |
| 400 sin cuerpo JSON | `El cuerpo de la solicitud debe ser un objeto JSON` |
| 400 estado inválido | `estado es obligatorio y debe ser uno de: pendiente, en_gestion, atendida, descartada` |
| 404 | `Alerta no encontrada` |

### `POST /api/alertas/evaluar`

Sin cuerpo. Consulta el stock en Inventario y lo compara con los umbrales activos:

- Umbral aplicado = `stock_minimo` × multiplicador de la temporada vigente (1 si no hay; el mayor si hay varias), redondeado hacia arriba.
- Stock ≤ umbral aplicado: crea una alerta `agotado` (stock 0) o `stock_bajo` y una sugerencia de 2 × umbral aplicado − stock unidades.
- No duplica una alerta pendiente o en gestión del mismo producto y tipo.

```bash
curl -s -X POST "$GW/api/alertas/evaluar" -H "Authorization: Bearer $TOKEN"
```

**200**
```json
{"productos_evaluados": 5, "alertas_generadas": 2}
```

**503** `Inventario no disponible` · **502** `Respuesta inesperada del servicio de Inventario`

---

## Umbrales

### `GET /api/alertas/umbrales`

```json
[{"id": 1, "producto_id": 12, "bodega_id": null, "stock_minimo": 5, "activo": true}]
```

### `POST /api/alertas/umbrales` y `PUT /api/alertas/umbrales/{id}`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `producto_id` | int | obligatorio, mayor que 0 |
| `stock_minimo` | int | obligatorio, mayor o igual a 0 |
| `bodega_id` | int o null | opcional; sin bodega, el umbral se compara con la suma de todas las bodegas |
| `activo` | boolean | opcional, por defecto `true` |

```bash
curl -s -X POST "$GW/api/alertas/umbrales" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"producto_id":12,"stock_minimo":5}'
```

**201** (`POST`) o **200** (`PUT`) devuelve el umbral.

| Error | Mensaje |
| :--- | :--- |
| 400 | `producto_id es obligatorio y debe ser un entero positivo` |
| 400 | `stock_minimo es obligatorio y debe ser un entero mayor o igual a 0` |
| 400 | `bodega_id debe ser un entero positivo o null` |
| 400 | `activo debe ser true o false` |
| 404 (`PUT`) | `Umbral no encontrado` |

### `DELETE /api/alertas/umbrales/{id}`

Lo desactiva (`activo = false`); no lo borra. **204** sin cuerpo · **404** `Umbral no encontrado`.

---

## Temporadas

### `GET /api/alertas/temporadas`

Ordenadas por fecha de inicio.

```json
[{"id": 1, "nombre": "Regreso a clases", "fecha_inicio": "2027-01-10", "fecha_fin": "2027-02-15", "multiplicador": 1.5}]
```

### `POST /api/alertas/temporadas` y `PUT /api/alertas/temporadas/{id}`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `nombre` | string | obligatorio, hasta 100 caracteres |
| `fecha_inicio` | string `AAAA-MM-DD` | obligatorio |
| `fecha_fin` | string `AAAA-MM-DD` | obligatorio, no anterior a `fecha_inicio` |
| `multiplicador` | número | obligatorio, entre 1 y 99.99 (se guarda con 2 decimales) |

```bash
curl -s -X POST "$GW/api/alertas/temporadas" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"nombre":"Regreso a clases","fecha_inicio":"2027-01-10","fecha_fin":"2027-02-15","multiplicador":1.5}'
```

**201** (`POST`) o **200** (`PUT`) devuelve la temporada.

| Error | Mensaje |
| :--- | :--- |
| 400 | `nombre es obligatorio` · `nombre no puede tener más de 100 caracteres` |
| 400 | `fecha_inicio es obligatoria y debe tener el formato AAAA-MM-DD` |
| 400 | `fecha_fin no puede ser anterior a fecha_inicio` |
| 400 | `multiplicador es obligatorio y debe ser un número` · `multiplicador debe estar entre 1 y 99.99` |
| 404 (`PUT`) | `Temporada no encontrada` |

### `DELETE /api/alertas/temporadas/{id}`

La elimina. **204** sin cuerpo · **404** `Temporada no encontrada`.

---

## Analítica

Estos endpoints consultan Inventario y Ventas y Pedidos. Si alguno no responde: **503** (`Inventario no disponible` o `Ventas no disponible`).

### `GET /api/alertas/analitica/rotacion`

| Parámetro (query) | Tipo | Regla |
| :--- | :--- | :--- |
| `desde`, `hasta` | `AAAA-MM-DD` | obligatorios; `hasta` no anterior a `desde` |
| `nivel` | string | opcional: `alta`, `media`, `baja` |

Índice = unidades vendidas ÷ stock actual. Los productos vendidos se dividen en tercios (alta, media, baja); los no vendidos son baja.

```json
[{"producto_id": 12, "unidades_vendidas": 40, "indice_rotacion": 4.0, "nivel": "alta"}]
```

**400** `desde es obligatoria (formato AAAA-MM-DD)` · `hasta no puede ser anterior a desde` · `nivel debe ser uno de: alta, media, baja`

### `GET /api/alertas/analitica/clasificacion-abc`

Clasifica por ingresos del mes en curso: A hasta el 80 % acumulado, B hasta el 95 %, C el resto. Guarda el resultado en `clasificacion_producto`.

```json
[{"producto_id": 12, "categoria": "A", "periodo_calculo": "2026-12"}]
```

### `GET /api/alertas/analitica/proximos-agotarse`

Productos con stock por encima del umbral aplicado, pero a no más del 25 %.

```json
[{"producto_id": 14, "stock_actual": 6, "stock_minimo": 5, "dias_sin_movimiento": null}]
```

### `GET /api/alertas/analitica/sin-movimiento`

| Parámetro (query) | Tipo | Regla |
| :--- | :--- | :--- |
| `dias` | int | opcional, por defecto 90, mínimo 1 |

Productos con stock y sin ventas en ese período. `dias_sin_movimiento` es `null` si el producto nunca se ha vendido.

```json
[{"producto_id": 20, "stock_actual": 15, "stock_minimo": 5, "dias_sin_movimiento": null}]
```

### `GET /api/alertas/analitica/demanda-temporada`

| Parámetro (query) | Tipo | Regla |
| :--- | :--- | :--- |
| `temporada_id` | int | obligatorio |

Productos vendidos durante la temporada, de mayor a menor unidades vendidas, con los mismos campos que la rotación. **404** `Temporada no encontrada`.

---

## Sugerencias de reabastecimiento

### `GET /api/alertas/sugerencias-reabastecimiento`

| Parámetro (query) | Tipo | Regla |
| :--- | :--- | :--- |
| `estado` | string | opcional: `pendiente`, `atendida` |

Proveedores y Compras la consulta con `?estado=pendiente`.

```json
[{"id": 3, "alerta_id": 7, "producto_id": 12, "proveedor_id": null, "cantidad_sugerida": 7,
  "estado": "pendiente", "orden_compra_id": null}]
```

### `PATCH /api/alertas/sugerencias-reabastecimiento/{id}/estado`

| Campo | Tipo | Regla |
| :--- | :--- | :--- |
| `estado` | string | obligatorio: `pendiente` o `atendida` |
| `orden_compra_id` | int o null | opcional, entero positivo; se borra si el estado vuelve a `pendiente` |

Compras lo llama al crear una orden desde una sugerencia:

```json
{"estado": "atendida", "orden_compra_id": 15}
```

**200** devuelve la sugerencia. **400** `estado es obligatorio y debe ser uno de: pendiente, atendida` · `orden_compra_id debe ser un entero positivo o null` · **404** `Sugerencia no encontrada`.

---

## Reportes (RF11) y panel (RF14)

Consultan los datos en el momento de la petición. Los parámetros `desde` y `hasta` usan el formato `AAAA-MM-DD`.

| Reporte | Parámetros | Si un servicio no responde |
| :--- | :--- | :--- |
| `GET /reportes/existencias` | — | Inventario: 503. Productos: el reporte sale sin código ni nombre, con `advertencia` |
| `GET /reportes/valorizacion` | — | Inventario o Productos: 503 (el precio es necesario) |
| `GET /reportes/ventas` | `desde`, `hasta` obligatorios | Ventas: 503. Productos: sin nombres, con `advertencia` |
| `GET /reportes/compras` | `desde`, `hasta` obligatorios | Proveedores y Compras: 503 |
| `GET /reportes/rotacion` | `desde`, `hasta` obligatorios; `orden` (`mayor` o `menor`, por defecto `mayor`); `limite` (1–100, por defecto 10) | Inventario o Ventas: 503. Productos: sin nombres, con `advertencia` |
| `GET /reportes/bajo-stock` | — | Inventario: 503. Productos: sin nombres, con `advertencia` |
| `GET /panel` | `desde` y `hasta` opcionales (por defecto, el mes en curso) | Inventario, Ventas o Productos: 503 |

### `GET /api/alertas/reportes/existencias`

```json
{"fecha_generacion": "2026-12-09T23:00:00+00:00", "total_productos": 1, "total_unidades": 60,
 "items": [{"producto_id": 12, "codigo": "C1", "nombre": "Cuaderno", "stock_total": 60,
            "bodegas": [{"bodega_id": 1, "cantidad": 40}, {"bodega_id": 2, "cantidad": 20}]}]}
```

### `GET /api/alertas/reportes/valorizacion`

Valor = stock total × precio de venta. Solo incluye productos con stock, de mayor a menor valor.

```json
{"fecha_generacion": "2026-12-09T23:00:00+00:00", "criterio": "precio_venta", "valor_total": 150000.0,
 "items": [{"producto_id": 12, "codigo": "C1", "nombre": "Cuaderno", "stock_total": 60,
            "precio_venta": 2500.0, "valor": 150000.0}]}
```

### `GET /api/alertas/reportes/ventas?desde=2026-12-01&hasta=2026-12-31`

Solo ventas confirmadas, de mayor a menor ingreso.

```json
{"desde": "2026-12-01", "hasta": "2026-12-31", "total_unidades": 10, "total_ingresos": 25000.0,
 "items": [{"producto_id": 12, "codigo": "C1", "nombre": "Cuaderno", "unidades_vendidas": 10, "ingresos": 25000.0}]}
```

### `GET /api/alertas/reportes/compras?desde=2026-12-01&hasta=2026-12-31`

Filtra por la fecha de creación de la orden. El total comprado y el resumen por proveedor no incluyen las órdenes canceladas.

```json
{"desde": "2026-12-01", "hasta": "2026-12-31", "numero_ordenes": 2, "total_comprado": 100000.0,
 "por_estado": {"recibida_total": {"ordenes": 1, "total": 100000.0}, "cancelada": {"ordenes": 1, "total": 5000.0}},
 "por_proveedor": [{"proveedor_id": 7, "ordenes": 1, "total": 100000.0}],
 "items": [{"id": 1, "proveedor_id": 7, "fecha_creacion": "2026-12-01T10:00:00", "estado": "recibida_total", "total": 100000.0}]}
```

### `GET /api/alertas/reportes/rotacion?desde=2026-12-01&hasta=2026-12-31&orden=menor&limite=5`

Mismo cálculo que `/analitica/rotacion`, con código y nombre del producto.

```json
{"desde": "2026-12-01", "hasta": "2026-12-31", "orden": "menor",
 "items": [{"producto_id": 20, "codigo": "E1", "nombre": "Esfero", "unidades_vendidas": 0, "indice_rotacion": 0.0, "nivel": "baja"}]}
```

**400** `orden debe ser uno de: mayor, menor` · `limite debe estar entre 1 y 100`

### `GET /api/alertas/reportes/bajo-stock`

Misma regla que `POST /evaluar`. Primero los agotados y luego los de menor stock.

```json
{"fecha_generacion": "2026-12-09T23:00:00+00:00", "multiplicador_aplicado": 1.0, "total": 1,
 "items": [{"producto_id": 14, "codigo": "R1", "nombre": "Resma", "bodega_id": null,
            "stock_actual": 0, "umbral_aplicado": 3, "tipo": "agotado"}]}
```

### `GET /api/alertas/panel`

```json
{"fecha_generacion": "2026-12-09T23:00:00+00:00", "desde": "2026-12-01", "hasta": "2026-12-09",
 "existencias": {"productos_con_stock": 3, "total_unidades": 62},
 "productos_bajo_stock": 1, "productos_agotados": 1, "valor_inventario": 755025.0,
 "ventas": {"unidades_vendidas": 13, "ingresos": 34000.5},
 "rotacion": {"alta": 1, "media": 1, "baja": 2}, "alertas_abiertas": 4}
```

| Indicador | Cómo se calcula |
| :--- | :--- |
| `productos_bajo_stock` | Productos con stock bajo pero no agotado, según la regla de `/evaluar` |
| `productos_agotados` | Productos activos en Productos con stock total 0 |
| `valor_inventario` | Igual que el reporte de valorización |
| `rotacion` | Cuántos productos hay en cada nivel en el período |
| `alertas_abiertas` | Alertas en estado `pendiente` o `en_gestion` |