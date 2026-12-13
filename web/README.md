# Aplicación web: Cotton Cloud Paper (RNF17)

Aplicación web estática (HTML, Tailwind y JavaScript sin dependencias) construida sobre la [plantilla del equipo](plantilla/README.md). Todas las pantallas hablan **solo con el API Gateway**.

| Carpeta | Contenido | Responsable |
| :--- | :--- | :--- |
| [`plantilla/`](plantilla/README.md) | Pantallas de referencia exportadas de Stitch y guía de diseño (sin modificar) | Equipo |
| [`comun/`](comun/) | Base compartida: configuración de Tailwind, cliente del Gateway y utilidades de interfaz | Ana |
| [`inventario/`](inventario/) | Inventario — Bodegas y Movimientos | Ana |
| [`ventas/`](ventas/) | Ventas y Pedidos | Ana |
| [`inicio-sesion/`](inicio-sesion/README.md) | Inicio de sesión y recuperación de contraseña | Identidad / Gateway |
| [`usuarios-roles/`](usuarios-roles/README.md) | Usuarios y Roles | Identidad / Gateway |

## Ejecutar

Con el sistema desplegado en Minikube (`./k8s/desplegar.sh`):

1. Obtén la URL del Gateway (en Mac o Windows con Docker Desktop, el comando abre un túnel y debe quedar abierto):

   ```bash
   minikube service gateway-service -n cotton-cloud-paper --url
   ```

2. Sirve la carpeta `web/`:

   ```bash
   python3 -m http.server 8088 --directory web
   ```

3. Abre `http://localhost:8088/inventario/?gateway=<url-del-gateway>`. La URL del Gateway se recuerda en el navegador, así que las demás pantallas ya no la necesitan. Sin `?gateway=` se usa `http://<host>:30080`, el NodePort del Gateway.

Si no hay sesión, cualquier pantalla lleva a `inicio-sesion/` y, al entrar, regresa a donde estaba (`?volver=`). La sesión se comparte entre todas las pantallas.

## Pantallas implementadas

**Inventario — Bodegas y Movimientos** (`inventario/`):

| Función | Endpoints |
| :--- | :--- |
| Tarjetas de bodegas con unidades almacenadas; clic para filtrar existencias | `GET /api/inventario/bodegas`, `GET /api/inventario/stock` |
| Nueva bodega | `POST /api/inventario/bodegas` |
| Existencias por producto y bodega con estado (normal, stock bajo, agotado) | `GET /api/inventario/stock` |
| Verificar disponibilidad | `GET /api/inventario/disponibilidad` |
| Registrar entrada, salida o ajuste | `POST /api/inventario/movimientos` |
| Traslado entre bodegas, con el disponible en origen | `POST /api/inventario/traslados` |
| Historial de movimientos con filtros por tipo y búsqueda | `GET /api/inventario/movimientos` |
| Kardex de un producto en una bodega, con saldo acumulado | `GET /api/inventario/movimientos?producto_id&bodega_id` |

**Ventas y Pedidos** (`ventas/`):

| Función | Endpoints |
| :--- | :--- |
| Listado paginado con filtros por estado y fechas; búsqueda por número de venta | `GET /api/ventas?estado&fecha_inicio&fecha_fin&limit&offset`, `GET /api/ventas/{id}` |
| Nueva venta con varios productos, total estimado y stock disponible por línea | `POST /api/ventas`, `GET /api/inventario/stock` |
| Detalle rápido: ítems, total y devoluciones | `GET /api/ventas/{id}`, `GET /api/ventas/{id}/devoluciones` |
| Confirmar venta y descontar stock | `POST /api/ventas/{id}/confirmacion` |
| Cancelar pedido pendiente | `POST /api/ventas/{id}/cancelacion` |
| Registrar devolución, limitada a lo que queda por devolver | `POST /api/ventas/{id}/devoluciones` |

Ambas pantallas leen el catálogo (`GET /api/productos`) para mostrar nombres y códigos en lugar de identificadores.

## Reglas que aplican las pantallas

- **Permisos:** las acciones de escritura se muestran solo con `inventario:escribir` o `ventas:escribir`, según `GET /api/auth/me`. El Gateway igual las bloquea (403).
- **Sesión:** ante un 401, el cliente renueva el token con `POST /api/auth/refresh` una sola vez y repite la petición. Si no puede, pide iniciar sesión de nuevo.
- **Reintentos seguros:** cada formulario que cambia stock genera su `operacion_id` al abrirse. En la confirmación y la devolución se reutiliza solo si el resultado fue incierto (sin respuesta, 5xx o 504). Tras un error definitivo (4xx) se genera uno nuevo, porque reutilizarlo después de una compensación haría que Inventario tomara el descuento como ya aplicado.
- **Errores:** se muestra el mensaje del servicio (`detail`) o del Gateway (`message`), y en los 422 se marca el campo. Cada petición envía su propio `X-Request-Id`, que aparece como "Ref." en el aviso de error.
- **Seguridad:** los datos del servidor se insertan como texto, nunca como HTML.

## Para las demás pantallas

Cada módulo puede reutilizar la base de `comun/`:

```html
<script src="https://cdn.tailwindcss.com?plugins=forms,container-queries"></script>
<script src="../comun/tailwind-config.js"></script>
...
<script src="../comun/api.js"></script>
<script src="../comun/ui.js"></script>
```

```js
const yo = await UI.prepararShell(iniciar, "compras:leer"); // sesión, píldora, Salir y aviso si falta el permiso de lectura
const pagina = await CCP.api.get("/api/compras");   // token, renovación y errores incluidos
if (CCP.tiene("compras:escribir")) { /* mostrar acciones */ }
```

El menú lateral de todas las pantallas enlaza las pantallas de cada módulo: `alertas/` (Inicio / Analítica), `productos/`, `inventario/`, `ventas/`, `compras/` y `usuarios-roles/`. Después de iniciar sesión, `inicio-sesion/` lleva a la primera pantalla que el usuario puede ver, en el orden del menú (por ejemplo, un vendedor sin `alertas:leer` entra a `productos/`).

## Limitaciones conocidas

- `GET /api/inventario/movimientos` no tiene paginación: el historial se descarga completo y se muestra de a 25. Con historiales muy grandes conviene agregar `limit` y `offset`, como en Ventas.
- El Gateway todavía no escribe el `X-Request-Id` en su log. Inventario y Ventas sí (desde `cotton-inventario:1.3` y `cotton-ventas:1.3`), así que la "Ref." de un error se busca con `kubectl logs -n cotton-cloud-paper -l app=inventario-service | grep <ref>` (o `app=ventas-service`).
