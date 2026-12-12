# API Gateway y Microservicio de Identidad (`gateway-service`)

Microservicio de autenticación, gestión de usuarios, roles, permisos y enrutamiento inverso (API Gateway) para el proyecto **Sistema de Gestión de Inventarios - Cotton Cloud Paper**.

## Stack Tecnológico
- **Runtime:** Node.js (v20+) nativo (sin Express).
- **Módulos nativos:** `http`, `crypto`, `fetch`.
- **Dependencias de producción:**
  - `mysql2`: Cliente de base de datos MySQL con soporte de promesas.
  - `jsonwebtoken`: Emisión y validación de Access Tokens JWT.
  - `bcryptjs`: Hashing seguro de contraseñas.
- **Base de Datos:** MySQL 8 (`identidad`).

---

## Estructura del Proyecto

```
api-gateway/
├── .env.example              # Variables de entorno de referencia
├── package.json              # Configuración y dependencias de Node.js
├── README.md                 # Documentación del microservicio
├── sql/
│   └── 01_schema.sql         # Esquema DDL de las 8 tablas de la BD identidad (fuente única)
├── src/
│   ├── config/
│   │   └── index.js          # Configuración y lectura de variables de entorno
│   ├── db/
│   │   ├── connection.js     # Pool de conexiones MySQL y reintentos de arranque
│   │   ├── initDb.js         # Aplica sql/01_schema.sql y ejecuta el seed al arrancar
│   │   └── seed.js           # Lógica idempotente de inserción de roles, permisos y admin
│   ├── middlewares/
│   │   ├── auth.js           # Validación Bearer JWT, sesión activa y usuario activo
│   │   └── rbac.js           # Guards de autorización por permisos y roles
│   ├── proxy/
│   │   └── reverseProxy.js   # Proxy inverso con streams nativos y manejo de 502/503
│   ├── routes/
│   │   ├── authRoutes.js     # Rutas /api/auth/*
│   │   ├── userRoutes.js     # Rutas /api/usuarios/*
│   │   ├── roleRoutes.js     # Rutas /api/roles/* y /api/permisos
│   │   └── proxyRoutes.js    # Tabla de enrutamiento hacia los 5 microservicios
│   ├── services/
│   │   ├── authService.js    # Lógica de login, refresh, logout, me, reset/change password
│   │   ├── userService.js    # CRUD de usuarios, paginación, unicidad de correo
│   │   └── roleService.js    # Consulta de roles, asignación de permisos
│   ├── utils/
│   │   ├── http.js           # Utilidades HTTP (body parser, respuestas JSON, IPs, UUID, SHA256)
│   │   ├── rateLimiter.js    # Limitador de tasa en memoria (protección fuerza bruta)
│   │   └── security.js       # Hashing bcrypt y generación/verificación JWT
│   ├── router.js             # Despachador de rutas nativo (internas + proxy inverso)
│   └── server.js             # Servidor HTTP nativo y punto de entrada
└── tests/
    ├── auth.test.js          # Pruebas unitarias de tokens, contraseñas y rate-limit
    ├── rbac.test.js          # Pruebas unitarias de control de acceso RBAC
    ├── proxy.test.js         # Pruebas unitarias de reverse proxy y cabeceras
    └── runTests.js           # Ejecutor integral de pruebas
```

---

## 1. Base de Datos `identidad`

Base MySQL 8 exclusiva del Gateway, sin llaves foráneas hacia otros dominios. Las 8 tablas del modelo ER (Entrega 2, Figura 2) están en [sql/01_schema.sql](sql/01_schema.sql): `usuario`, `rol`, `permiso`, `rol_permiso`, `usuario_rol`, `sesion`, `recuperacion_contrasena` y `evento_autenticacion`.

**Inicialización (idempotente):**
- En Docker Compose, MySQL ejecuta `sql/01_schema.sql` al crear el volumen.
- Al arrancar, `gateway-service` vuelve a aplicar el esquema (`CREATE TABLE IF NOT EXISTS`) y ejecuta [src/db/seed.js](src/db/seed.js). Así también funciona en Kubernetes, donde no se monta `initdb.d`.
- Manualmente: `npm run db:init`.

**Usuario administrador inicial:** se crea con `ADMIN_NAME`, `ADMIN_EMAIL` y `ADMIN_PASSWORD` (por defecto `admin@cottoncloud.com` / `Admin1234*`). Solo se aplica al crearse; si el administrador ya existe, su contraseña no se sobrescribe.

**Permisos:** `usuarios:administrar` y, por cada módulo, `<modulo>:leer` (GET/HEAD/OPTIONS) y `<modulo>:escribir` (POST/PUT/PATCH/DELETE).

| Rol | productos | inventario | ventas | compras | alertas | usuarios:administrar |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `ADMIN` | L/E | L/E | L/E | L/E | L/E | ✔ |
| `OPERADOR_INVENTARIO` | L/E | L/E | – | – | L | – |
| `VENDEDOR` | L | L | L/E | – | – | – |
| `COMPRADOR` | L | L | – | L/E | – | – |
| `ANALISTA` | L | L | L | L | L/E | – |

El seed elimina los permisos comodín antiguos (`<modulo>:*`) de bases ya inicializadas. El middleware RBAC sigue aceptando comodines si un administrador los asigna.

---

## 2. Autenticación, Usuarios y Roles

Módulo interno del Gateway: estas rutas no se reenvían a otro servicio.

| Método | Ruta | Acceso | Descripción |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/login` | Público | `{correo, password}` → access token JWT (15 min) + refresh token (7 días). Crea una `sesion` y registra el evento. |
| `POST` | `/api/auth/refresh` | Refresh token | `{refreshToken}` → nuevo par de tokens. Rotación obligatoria: el token anterior deja de ser válido. |
| `POST` | `/api/auth/logout` | Sesión | Revoca la sesión actual; su access y refresh token dejan de aceptarse. |
| `GET` | `/api/auth/me` | Sesión | Usuario, roles y permisos vigentes. |
| `POST` | `/api/auth/password/forgot` | Público (limitado) | `{correo}` → genera token de recuperación (1 h) guardado como hash. Respuesta idéntica exista o no el correo. |
| `POST` | `/api/auth/password/reset` | Token de recuperación | `{token, nuevaPassword}` → cambia la contraseña, marca el token como usado y revoca todas las sesiones. |
| `POST` | `/api/auth/password/change` | Sesión | `{passwordActual, nuevaPassword}` → cambia la contraseña y revoca las demás sesiones. |
| `GET` | `/api/usuarios` | `usuarios:administrar` | Listado paginado (`?page`, `?limit`, `?search`, `?activo=true\|false`). |
| `POST` | `/api/usuarios` | `usuarios:administrar` | `{nombre, correo, password, activo?, roles?}`. Correo repetido → `409`. |
| `GET` | `/api/usuarios/{id}` | `usuarios:administrar` | Detalle con roles y permisos. |
| `PATCH` | `/api/usuarios/{id}` | `usuarios:administrar` | Actualización parcial de `nombre`, `correo`, `password`, `activo` y `roles`. |
| `GET` | `/api/roles` | `usuarios:administrar` | Roles con sus permisos. |

Rutas adicionales con el mismo permiso: `GET /api/permisos`, `GET /api/roles/{id}` y `PUT /api/roles/{id}/permisos`.

**Seguridad:**
- Contraseñas con bcrypt (mínimo 8 caracteres, al menos una letra y un número, máximo 72 bytes). Refresh tokens y tokens de recuperación se guardan solo como hash SHA-256.
- Cada petición autenticada valida la firma HS256, la expiración, `iss` y `aud` del JWT, y además que la sesión no esté revocada ni vencida y que el usuario siga activo. Roles y permisos se leen de la base en cada petición: un cambio de roles o una desactivación se aplica de inmediato.
- Login: 5 intentos fallidos por cuenta bloquean esa cuenta 15 min (`429` + `Retry-After`). El mensaje es el mismo si el correo no existe o la contraseña es incorrecta, y el estado "inactiva" solo se informa con la contraseña correcta.
- Recuperación: máximo 3 solicitudes por correo y 10 por IP cada 15 min. Pedir un token nuevo invalida los anteriores. Fuera de `NODE_ENV=production` la respuesta incluye `debugToken` porque no hay servicio de correo.
- Desactivar a un usuario o cambiarle la contraseña desde `PATCH` revoca sus sesiones. Un administrador no puede desactivarse ni quitarse `usuarios:administrar` a sí mismo, y el rol `ADMIN` no puede perder ese permiso.
- Todas las respuestas de error son JSON `{status, error, message, timestamp}`. Los errores internos responden `500` sin exponer detalles.

---

## 3. Reverse Proxy Nativo y Enrutamiento

El Gateway identifica el destino por el prefijo de la ruta y reenvía la petición con streams nativos de `http.request`, conservando método, ruta, query string y cuerpo. Devuelve al cliente el código, las cabeceras y el cuerpo que responde el servicio.

Ejemplo: `GET /api/productos/25?x=1` → `GET http://productos-service:8080/api/productos/25?x=1`

| Ruta externa | Servicio destino | Variable de entorno | Permiso: `GET`/`HEAD` | Permiso: `POST`/`PUT`/`PATCH`/`DELETE` |
| :--- | :--- | :--- | :--- | :--- |
| `/api/productos/...` | `productos-service:8080` | `PRODUCTOS_URL` | `productos:leer` | `productos:escribir` |
| `/api/inventario/...` | `inventario-service:8080` | `INVENTARIO_URL` | `inventario:leer` | `inventario:escribir` |
| `/api/ventas/...` | `ventas-service:8080` | `VENTAS_URL` | `ventas:leer` | `ventas:escribir` |
| `/api/compras/...` | `compras-service:8080` | `COMPRAS_URL` | `compras:leer` | `compras:escribir` |
| `/api/alertas/...` | `analitica-service:8080` | `ANALITICA_URL` | `alertas:leer` | `alertas:escribir` |

Todas las rutas exigen sesión: sin JWT válido o con la sesión revocada → `401`; sin el permiso de la operación → `403`. Ninguna se reenvía antes de esas validaciones.

### Propagación de identidad
El Gateway elimina de la petición entrante toda cabecera `X-User-*` y `X-Forwarded-*`, además de `Authorization`, `Cookie` y las cabeceras hop-by-hop. Luego inyecta los valores confiables tomados de la sesión:

- `X-User-Id`: ID del usuario autenticado.
- `X-User-Email`: correo del usuario.
- `X-User-Roles`: roles separados por coma (ej. `VENDEDOR`).
- `X-User-Permissions`: permisos separados por coma (ej. `productos:leer,ventas:escribir,ventas:leer`).
- `X-Request-Id`: si el cliente envía un UUID válido se conserva (la web lo muestra como "Ref." en sus errores); cualquier otro valor se reemplaza por un UUID generado por el Gateway. Es el mismo que aparece en la respuesta al cliente, en el log de acceso, en `evento_autenticacion` y en el servicio destino.

Los servicios internos deben confiar en estas cabeceras y no en el JWT, que no se les reenvía.

### Logs de acceso
Cada petición produce una línea JSON en la salida estándar al terminar la respuesta:

```json
{"ts":"…","type":"access","requestId":"…","method":"GET","path":"/api/ventas","status":503,"durationMs":8.3,"ip":"10.0.0.7","userId":1,"upstream":"ventas-service"}
```

No se registran query string, cuerpo ni cabeceras, para no guardar tokens ni datos personales. `status` 499 indica que el cliente cerró la conexión antes de recibir la respuesta. La IP es la del socket; `X-Forwarded-For` solo se usa con `TRUST_PROXY=true`.

### Errores
Todas las respuestas de error del Gateway son JSON con la forma `{status: "error", error, message, timestamp, details?}`.

| Código | Cuándo |
| :--- | :--- |
| `401` | Sin token, token inválido o expirado, sesión revocada o usuario inactivo. |
| `403` | El usuario no tiene el permiso requerido. |
| `404` / `405` | Ruta inexistente o método no permitido. |
| `502 BadGateway` | El servicio cortó la conexión o devolvió una respuesta inválida. |
| `503 ServiceUnavailable` | El servicio rechaza la conexión, su nombre no resuelve (`ECONNREFUSED`, `ENOTFOUND`, `EHOSTUNREACH`…) o no acepta la conexión dentro de `PROXY_CONNECT_TIMEOUT_MS` (3 s; es lo que ocurre con un Service de Kubernetes sin pods). |
| `504 GatewayTimeout` | El servicio aceptó la conexión pero no respondió dentro de `PROXY_TIMEOUT_MS` (10 s por defecto). |

La caída de un servicio no afecta al Gateway ni al resto de rutas.

---

## 4. Comprobación rápida

Requiere `curl` y `jq`. Los comandos usan la variable `GW` con la dirección del Gateway.

### 4.1 Levantar el entorno

**Kubernetes (Minikube):**
```bash
./k8s/desplegar.sh
kubectl get pods,services -n cotton-cloud-paper
# Solo gateway-service debe ser NodePort (30080); todo lo demás ClusterIP 8080/3306
kubectl get services -n cotton-cloud-paper -o custom-columns=NOMBRE:.metadata.name,TIPO:.spec.type,PUERTO:.spec.ports[0].port,NODEPORT:.spec.ports[0].nodePort
GW=http://$(minikube ip):30080
# Docker Desktop (Windows/Mac): GW=$(minikube service gateway-service -n cotton-cloud-paper --url)
```

**Docker Compose:**
```bash
docker compose up -d --build
docker compose ps            # gateway-service debe quedar "healthy"
GW=http://localhost:8080
```

### 4.2 Salud y autenticación
```bash
curl -s $GW/health/ready | jq                          # {"status":"READY",...}

# Login del administrador inicial
LOGIN=$(curl -s -X POST $GW/api/auth/login -H 'Content-Type: application/json' \
  -d '{"correo":"admin@cottoncloud.com","password":"Admin1234*"}')
echo "$LOGIN" | jq '.data | {expiresIn, refreshExpiresIn, user}'
TOKEN=$(echo "$LOGIN" | jq -r .data.accessToken)
REFRESH=$(echo "$LOGIN" | jq -r .data.refreshToken)

curl -s $GW/api/auth/me -H "Authorization: Bearer $TOKEN" | jq '.data | {correo, roles, permissions}'

# Credenciales inválidas -> 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST $GW/api/auth/login \
  -H 'Content-Type: application/json' -d '{"correo":"admin@cottoncloud.com","password":"mala"}'

# Refresh con rotación: el token anterior deja de servir (200 y luego 401)
NUEVO=$(curl -s -X POST $GW/api/auth/refresh -H 'Content-Type: application/json' -d "{\"refreshToken\":\"$REFRESH\"}")
echo "$NUEVO" | jq -r '.status'
curl -s -o /dev/null -w '%{http_code}\n' -X POST $GW/api/auth/refresh \
  -H 'Content-Type: application/json' -d "{\"refreshToken\":\"$REFRESH\"}"
TOKEN=$(echo "$NUEVO" | jq -r .data.accessToken)
```

### 4.3 Usuarios y RBAC
```bash
# Crear un vendedor (201) y repetir el correo (409)
for i in 1 2; do
  curl -s -o /dev/null -w '%{http_code}\n' -X POST $GW/api/usuarios -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' \
    -d '{"nombre":"Vendedor Prueba","correo":"vendedor@cottoncloud.com","password":"Vende1234*","roles":["VENDEDOR"]}'
done
curl -s "$GW/api/usuarios?limit=5" -H "Authorization: Bearer $TOKEN" | jq '.pagination'
curl -s $GW/api/roles -H "Authorization: Bearer $TOKEN" | jq '.data[] | {nombre, permisos: [.permisos[].codigo]}'

VEND=$(curl -s -X POST $GW/api/auth/login -H 'Content-Type: application/json' \
  -d '{"correo":"vendedor@cottoncloud.com","password":"Vende1234*"}' | jq -r .data.accessToken)

curl -s -o /dev/null -w 'sin token          -> %{http_code} (401)\n' $GW/api/productos
curl -s -o /dev/null -w 'token alterado     -> %{http_code} (401)\n' $GW/api/productos -H "Authorization: Bearer ${VEND}x"
curl -s -o /dev/null -w 'vendedor usuarios  -> %{http_code} (403)\n' $GW/api/usuarios -H "Authorization: Bearer $VEND"
curl -s -o /dev/null -w 'vendedor compras   -> %{http_code} (403)\n' $GW/api/compras/proveedores -H "Authorization: Bearer $VEND"
curl -s -o /dev/null -w 'vendedor POST prod -> %{http_code} (403)\n' -X POST $GW/api/productos \
  -H "Authorization: Bearer $VEND" -H 'Content-Type: application/json' -d '{}'
curl -s -o /dev/null -w 'vendedor GET prod  -> %{http_code} (200)\n' $GW/api/productos -H "Authorization: Bearer $VEND"
```

### 4.4 Enrutamiento y cabeceras de identidad
```bash
# Método, ruta y query se conservan; la respuesta trae el X-Request-Id del Gateway
curl -s -D - -o /dev/null "$GW/api/productos?page=1&limit=2" -H "Authorization: Bearer $VEND" | grep -i x-request-id

# Intento de suplantación: el cliente envía X-User-Id/Roles falsos
curl -s -D - -o /dev/null $GW/api/productos -H "Authorization: Bearer $VEND" \
  -H 'X-User-Id: 1' -H 'X-User-Roles: ADMIN' -H 'X-Request-Id: falso' | grep -i x-request-id

# Productos registra el usuario real (id del vendedor, no 1) y el request id del Gateway (no "falso")
kubectl logs -n cotton-cloud-paper -l app=productos-service --tail=5 | grep request_id     # Kubernetes
docker compose logs --tail=5 productos-service | grep request_id                           # Compose

# Logs de acceso del Gateway (una línea JSON por petición)
kubectl logs -n cotton-cloud-paper deploy/gateway-service --tail=5 | grep '"type":"access"'
```

### 4.5 Caída de un servicio
```bash
# Kubernetes: se apaga Productos y el Gateway responde 503 en JSON; el resto sigue funcionando
kubectl scale deployment/productos-service -n cotton-cloud-paper --replicas=0
# Mientras los pods se apagan Kubernetes aún les envía tráfico: se espera a que desaparezcan
kubectl wait --for=delete pod -l app=productos-service -n cotton-cloud-paper --timeout=90s
curl -s $GW/api/productos -H "Authorization: Bearer $TOKEN" | jq        # 503 ServiceUnavailable
curl -s -o /dev/null -w '%{http_code}\n' $GW/api/auth/me -H "Authorization: Bearer $TOKEN"   # 200
kubectl scale deployment/productos-service -n cotton-cloud-paper --replicas=2
kubectl rollout status deployment/productos-service -n cotton-cloud-paper

# Docker Compose
docker compose stop productos-service
curl -s $GW/api/productos -H "Authorization: Bearer $TOKEN" | jq        # 503 ServiceUnavailable
docker compose start productos-service

# Servicio sin desplegar (p. ej. inventario mientras no tenga manifiestos en k8s/) -> 503
curl -s $GW/api/inventario -H "Authorization: Bearer $TOKEN" | jq .error
```

### 4.6 Cierre de sesión
```bash
curl -s -X POST $GW/api/auth/logout -H "Authorization: Bearer $TOKEN" | jq .message
curl -s -o /dev/null -w '%{http_code}\n' $GW/api/auth/me -H "Authorization: Bearer $TOKEN"    # 401
```
