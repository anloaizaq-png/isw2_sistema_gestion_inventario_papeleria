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

El Gateway redirige las peticiones entrantes hacia los microservicios correspondientes conservando el método HTTP, query params, cabeceras y cuerpo mediante streams nativos de `http.request`:

| Ruta Externa | Microservicio Destino | Variable de Entorno | Permiso Requerido (GET / escritura) | Acceso Público |
| :--- | :--- | :--- | :--- | :--- |
| `/api/productos/*` | `productos-service:8080` | `PRODUCTOS_URL` | `productos:leer` / `productos:escribir` | Sí (`GET` catálogo) |
| `/api/inventario/*` | `inventario-service:8080` | `INVENTARIO_URL` | `inventario:leer` / `inventario:escribir` | No (Protegido) |
| `/api/ventas/*` | `ventas-service:8080` | `VENTAS_URL` | `ventas:leer` / `ventas:escribir` | No (Protegido) |
| `/api/compras/*` | `compras-service:8080` | `COMPRAS_URL` | `compras:leer` / `compras:escribir` | No (Protegido) |
| `/api/alertas/*` | `analitica-service:8080` | `ANALITICA_URL` | `alertas:leer` / `alertas:escribir` | No (Protegido) |

### Propagación de Identidad y Auditoría
En todas las peticiones reenviadas, el Gateway inyecta las siguientes cabeceras internas para auditoría de los microservicios:
- `X-User-Id`: ID numérico del usuario autenticado.
- `X-User-Roles`: Lista de roles separados por coma (ej. `ADMIN`, `VENDEDOR`).
- `X-User-Permissions`: Lista de permisos separados por coma (ej. `productos:leer,ventas:leer,ventas:escribir`).
- `X-Request-Id`: Identificador único UUID de rastreo de la petición.

### Resiliencia y Manejo de Errores
- **503 Service Unavailable:** Si el microservicio de destino se encuentra caído o detenido (`ECONNREFUSED`, `ENOTFOUND`).
- **504 Gateway Timeout:** Si el microservicio de destino supera el tiempo límite de respuesta (`PROXY_TIMEOUT_MS`).
- **502 Bad Gateway:** Si ocurre una interrupción de conexión o respuesta truncada.
- Las fallas en un microservicio destino no afectan al Gateway ni a los otros servicios activos.
