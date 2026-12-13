# Usuarios y Roles (Identidad / API Gateway)

Pantalla de administración de cuentas, roles y permisos de Cotton Cloud Paper, construida sobre la [plantilla del equipo](../plantilla/usuarios_y_roles_cotton_cloud_paper/code.html). Habla solo con el API Gateway y requiere el permiso `usuarios:administrar` (rol `ADMIN`).

## Ejecutar

Con el sistema desplegado (`./k8s/desplegar.sh` o `docker compose up -d`):

```bash
python3 -m http.server 8088 --directory web
```

Abre `http://localhost:8088/usuarios-roles/?gateway=<url-del-gateway>` (Kubernetes: `http://$(minikube ip):30080`; Docker Compose: `http://localhost:8080`). Si no hay sesión, envía al [inicio de sesión](../inicio-sesion/README.md) y vuelve aquí después de entrar.

Usuario inicial: `admin@cottoncloud.com` / `Admin1234*`.

## Qué hace

| Función | Endpoint |
| :--- | :--- |
| Perfil del encabezado y comprobación del permiso `usuarios:administrar` | `GET /api/auth/me` |
| Tabla de usuarios con roles, estado y fecha de creación; búsqueda por nombre o correo (sin distinguir tildes ni mayúsculas), filtros por rol y estado, paginación de 10 | `GET /api/usuarios?limit=100&page=N` (se recorren todas las páginas) |
| Nuevo usuario: nombre, correo, contraseña inicial, estado y roles | `POST /api/usuarios` |
| Editar usuario: nombre, correo y contraseña nueva opcional (solo se envían los campos que cambian) | `PATCH /api/usuarios/{id}` |
| Asignar roles | `PATCH /api/usuarios/{id}` con `roles` |
| Activar o desactivar, con confirmación | `PATCH /api/usuarios/{id}` con `activo` |
| Panel de roles con sus permisos y número de usuarios | `GET /api/roles` |
| Abrir un rol y marcar o desmarcar permisos del catálogo, agrupados por módulo; "Guardar cambios" | `GET /api/permisos`, `PUT /api/roles/{id}/permisos` |
| Salir | `POST /api/auth/logout` |

Los cambios de roles y permisos aplican desde la siguiente petición de cada usuario, porque el Gateway los lee de la base en cada petición.

## Reglas que respeta

Las aplica el Gateway; la pantalla las refleja para no ofrecer acciones que van a fallar:

- No se puede desactivar la propia cuenta: el botón aparece deshabilitado en la fila marcada "(tú)".
- `ADMIN` siempre conserva `usuarios:administrar`: esa casilla aparece bloqueada.
- Desactivar un usuario o cambiar su contraseña cierra sus sesiones abiertas (se avisa en la confirmación).
- La contraseña sigue la política del Gateway: mínimo 8 caracteres, con al menos una letra y un número.

**Mensajes del Gateway:** un correo repetido (`409`) se marca en el campo de correo; una contraseña débil, en el de contraseña; los demás errores se muestran con su "Referencia" (`X-Request-Id`) para buscarlos en los logs.

## Sesión

Usa el mismo formato de sesión que el inicio de sesión y `web/comun/api.js` (`localStorage["ccp_sesion"]` y `localStorage["ccp_gateway"]`):

- Si el access token venció, lo renueva una vez con el refresh token y repite la petición.
- Si la renovación falla, vuelve a `../inicio-sesion/?sesion=expirada&volver=/usuarios-roles/`.
- Si el usuario no tiene `usuarios:administrar`, muestra "No tienes acceso a esta sección" y no carga datos.

## Seguridad

- Los nombres, correos y mensajes del servidor se insertan con `textContent`, nunca como HTML.
