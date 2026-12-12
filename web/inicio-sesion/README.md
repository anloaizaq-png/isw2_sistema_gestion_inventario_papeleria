# Inicio de sesión (Identidad / API Gateway)

Pantalla de inicio de sesión de Cotton Cloud Paper, construida sobre la [plantilla del equipo](../plantilla/inicio_de_sesi_n_cotton_cloud_paper/code.html) sin cambiar el diseño. Habla solo con el API Gateway.

## Ejecutar

Con el sistema desplegado (`./k8s/desplegar.sh` o `docker compose up -d`):

```bash
python3 -m http.server 8088 --directory web
```

Abre `http://localhost:8088/inicio-sesion/?gateway=<url-del-gateway>`:

- Kubernetes: `?gateway=http://$(minikube ip):30080` (en Mac o Windows con Docker Desktop, la URL que entrega `minikube service gateway-service -n cotton-cloud-paper --url`).
- Docker Compose: `?gateway=http://localhost:8080`.

La URL del Gateway se recuerda en el navegador. Sin `?gateway=` se usa `http://<host>:30080`.

Usuario inicial: `admin@cottoncloud.com` / `Admin1234*`.

## Qué hace

| Función | Endpoint |
| :--- | :--- |
| Iniciar sesión con correo y contraseña | `POST /api/auth/login` |
| Si ya hay sesión válida, entra directamente | `GET /api/auth/me` |
| Si el access token expiró pero el refresh token sigue vigente, renueva y entra | `POST /api/auth/refresh` |
| "¿Olvidaste tu contraseña?": solicitar el código de recuperación | `POST /api/auth/password/forgot` |
| Guardar la contraseña nueva con el código | `POST /api/auth/password/reset` |

**Mensajes según la respuesta del Gateway:**

| Respuesta | Mensaje |
| :--- | :--- |
| `401` | Correo o contraseña incorrectos. |
| `403` | Cuenta inactiva. |
| `429` | Bloqueo por intentos fallidos con cuenta regresiva (`Retry-After`); el botón queda desactivado hasta que termina. |
| Sin conexión | No se pudo conectar con el Gateway, con su URL y la referencia de la petición. |
| Otros errores | Mensaje del Gateway y "Ref." (`X-Request-Id`) para buscarlo en los logs. |

**Recuperación de contraseña:** el Gateway responde igual exista o no el correo. Como el sistema no tiene servicio de correo, fuera de producción (`NODE_ENV` distinto de `production`) el Gateway devuelve el código y la pantalla pasa directo a "Restablecer contraseña". En producción solo muestra el mensaje genérico; el enlace de recuperación tendría la forma `inicio-sesion/?token=<código>`.

## Parámetros de la dirección

| Parámetro | Uso |
| :--- | :--- |
| `?volver=<ruta>` | Pantalla a la que se vuelve después de iniciar sesión. Solo se aceptan rutas del mismo sitio: una URL externa se ignora para que el enlace no sirva para redirigir a otra página. Por defecto va al panel principal. |
| `?sesion=expirada` | Muestra "Tu sesión terminó. Vuelve a iniciar sesión para continuar." |
| `?token=<código>` | Abre directamente "Restablecer contraseña". |
| `?gateway=<url>` | URL del Gateway (se recuerda). |

## Sesión compartida con las demás pantallas

Guarda la sesión con el mismo formato que usa `web/comun/api.js`, así que al entrar por aquí las demás pantallas ya tienen sesión:

```js
localStorage["ccp_sesion"]  = { accessToken, refreshToken, usuario }   // usuario = data.user del login
localStorage["ccp_gateway"] = "http://..."                            // URL del Gateway
```

Para enviar a esta pantalla cuando no haya sesión o se pierda (por ejemplo, desde `UI.pedirLogin` de `web/comun/ui.js`):

```js
const volver = location.pathname + location.search;
location.href = "../inicio-sesion/?sesion=expirada&volver=" + encodeURIComponent(volver);
```

El destino por defecto (`DESTINO_POR_DEFECTO` en `inicio-sesion.js`) apunta al panel principal de la plantilla; cuando Alertas y Analítica publique su panel basta con cambiar esa constante.

## Seguridad

- Los textos del servidor se insertan con `textContent`, nunca como HTML.
- El `?volver=` solo acepta rutas del mismo origen.
- La contraseña se borra del formulario después de un intento fallido.
- La política de contraseña del formulario de restablecimiento (mínimo 8 caracteres, letras y números, máximo 72 bytes) es la misma del Gateway, que de todas formas la vuelve a validar.
- Tras restablecer la contraseña se borra la sesión local, porque el Gateway revoca todas las sesiones del usuario.
