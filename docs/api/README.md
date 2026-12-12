# API de Inventario y Ventas (RNF08)

**Responsable:** Ana · **Servicios:** `inventario-service`, `ventas-service` · **Verificado contra el sistema desplegado en Minikube el 9 de diciembre de 2026.**

| Documento | Contenido |
| :--- | :--- |
| [inventario.md](inventario.md) | Bodegas, existencias (stock y disponibilidad), movimientos, kardex, traslados, descuentos y reintegros |
| [ventas.md](ventas.md) | Ventas, confirmación, cancelación y devoluciones de clientes |
| [../openapi/inventario-openapi.json](../openapi/inventario-openapi.json) | Contrato OpenAPI 3.1 exportado del servicio en ejecución |
| [../openapi/ventas-openapi.json](../openapi/ventas-openapi.json) | Contrato OpenAPI 3.1 exportado del servicio en ejecución |
| [verificar_api.py](verificar_api.py) | Script que recorre los 49 casos de esta documentación contra el Gateway y comprueba cada código HTTP (y, en la paginación de ventas, el contenido) |

## 1. Punto de acceso

Todo el tráfico externo entra por el **API Gateway** (RNF09). Inventario y Ventas son `ClusterIP` en el puerto 8080 y no se exponen fuera del clúster.

```text
http://<ip-minikube>:30080/api/inventario/...
http://<ip-minikube>:30080/api/ventas/...
```

En Docker Desktop (Mac o Windows) la IP de Minikube no es accesible desde tu equipo. Usa la URL que devuelve este comando:

```bash
minikube service gateway-service -n cotton-cloud-paper --url
```

En los ejemplos, `$GW` es esa URL y `$TOKEN` es el token de acceso.

## 2. Autenticación y permisos

1. **Obtener el token:**

   ```bash
   curl -s -X POST "$GW/api/auth/login" -H "Content-Type: application/json" \
     -d '{"correo":"admin@cottoncloud.com","password":"Admin1234*"}'
   ```

   La respuesta trae `data.accessToken`, que dura 15 minutos, y `data.refreshToken`, que se renueva con `POST /api/auth/refresh`. Esas credenciales son las de desarrollo de `docker-compose.yml`.

2. **Enviar el token en cada petición:** `Authorization: Bearer $TOKEN`. Ninguna ruta de Inventario ni de Ventas es pública.

3. **Permiso requerido:** el Gateway lo calcula según el método HTTP.

   | Operación | Permiso requerido |
   | :--- | :--- |
   | `GET` en `/api/inventario/**` | `inventario:leer` |
   | `POST` en `/api/inventario/**` | `inventario:escribir` |
   | `GET` en `/api/ventas/**` | `ventas:leer` |
   | `POST` en `/api/ventas/**` | `ventas:escribir` |

   Roles iniciales que tienen esos permisos:

   | Rol | Inventario | Ventas |
   | :--- | :--- | :--- |
   | `ADMIN` | leer y escribir | leer y escribir |
   | `OPERADOR_INVENTARIO` | leer y escribir | — |
   | `VENDEDOR` | leer | leer y escribir |
   | `COMPRADOR` | leer | — |
   | `ANALISTA` | leer | leer |

4. **Identidad propagada:** el Gateway reenvía la petición con `X-User-Id`, `X-User-Roles`, `X-User-Permissions` y `X-Request-Id`. Los servicios toman el usuario de `X-User-Id`, que se guarda en `movimiento.usuario_id` y `venta.usuario_id`, así que el cliente no necesita enviar `usuario_id`.

## 3. Formato de errores

Hay dos formatos, según dónde se produzca el error.

**Errores del Gateway** (401, 403, 502, 503 y 504):

```json
{"status": "error", "error": "Unauthorized",
 "message": "Cabecera Authorization ausente o formato inválido (se espera \"Bearer <token>\")",
 "timestamp": "2026-12-09T18:53:13.513Z"}
```

**Errores de Inventario y Ventas** (FastAPI):

- Errores de negocio (400, 404 y 409): `{"detail": "texto"}`, por ejemplo:

  ```json
  {"detail": "Stock insuficiente: disponible 10, requerido 999"}
  ```

- Errores de validación (422): `detail` es una lista con el campo y el motivo, por ejemplo:

  ```json
  {"detail": [{"type": "missing", "loc": ["body", "nombre"], "msg": "Field required", "input": {"ubicacion": "x"}}]}
  ```

| Código | Significado en estos servicios |
| :--- | :--- |
| 200 / 201 | Operación correcta. Un 200 o 201 con `"idempotente": true` significa que la operación ya se había hecho antes y no se repitió. |
| 400 | Regla de negocio sobre los datos (por ejemplo, traslado a la misma bodega o producto inactivo). |
| 401 / 403 | Sin token, token vencido o sin el permiso del módulo (Gateway). |
| 404 | Producto, bodega o venta inexistente. |
| 409 | Conflicto de estado o de stock: stock insuficiente, venta ya confirmada o cancelada, devolución mayor a lo vendido. |
| 422 | Cuerpo o parámetros que no cumplen el esquema. |
| 503 | Un servicio del que se depende no responde (Productos para Inventario, Inventario o Productos para Ventas). |
| 504 | El servicio no respondió al Gateway en 10 s (`PROXY_TIMEOUT_MS`). |

## 4. Idempotencia con `operacion_id`

Las operaciones que cambian stock aceptan un `operacion_id`, que el cliente genera (por ejemplo un UUID) y debe ser único por operación:

- **Obligatorio:** en movimientos, descuentos, reintegros, confirmación de venta y devoluciones.
- **Opcional:** en traslados.

Si se reintenta la misma operación (un timeout de red o un doble clic), el servicio devuelve el resultado original sin aplicar el cambio dos veces. Esto lo garantiza la base de datos: hay un índice `UNIQUE` sobre `operacion_id`, y las existencias se bloquean con `SELECT … FOR UPDATE` en cada cambio. Por eso sigue siendo correcto aunque Inventario tenga varias réplicas.

## 5. Verificar esta documentación

```bash
python3 -I docs/api/verificar_api.py --gateway "$GW"
```

El script crea sus propias bodegas y ventas y usa los productos activos existentes. Si no hay, primero se cargan con `docs/escalado-inventario/preparar_datos.py`. Última ejecución: **49/49 pasos con el código esperado**.
