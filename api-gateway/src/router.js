'use strict';

const config = require('./config');
const { handleAuthRoutes } = require('./routes/authRoutes');
const { handleUserRoutes } = require('./routes/userRoutes');
const { handleRoleRoutes } = require('./routes/roleRoutes');
const { handleProxyRoutes } = require('./routes/proxyRoutes');
const { sendJson, sendError, getRequestId, getClientIp } = require('./utils/http');

// Estado de preparación: el Gateway solo recibe tráfico cuando la BD identidad está lista
const readiness = { dbReady: false };

/**
 * Registra una línea JSON por petición cuando termina la respuesta (o el cliente la aborta).
 * No incluye query string, cuerpo ni cabeceras para no registrar tokens ni datos personales.
 */
function attachAccessLog(req, res, pathname) {
  const start = process.hrtime.bigint();
  let logged = false;

  const log = (aborted) => {
    if (logged) return;
    logged = true;
    const entry = {
      ts: new Date().toISOString(),
      type: 'access',
      requestId: getRequestId(req),
      method: req.method,
      path: pathname,
      status: aborted && !res.writableFinished ? 499 : res.statusCode,
      durationMs: Number((Number(process.hrtime.bigint() - start) / 1e6).toFixed(1)),
      ip: getClientIp(req),
      userId: req.user ? req.user.id : null,
      upstream: (res.locals && res.locals.upstream) || null
    };
    console.log(JSON.stringify(entry));
  };

  res.on('finish', () => log(false));
  res.on('close', () => log(true));
}

/**
 * Enrutador principal del API Gateway y Servicio de Identidad
 */
async function dispatch(req, res) {
  const requestId = getRequestId(req);

  let pathname;
  try {
    pathname = new URL(req.url, 'http://gateway.local').pathname;
  } catch {
    pathname = req.url;
  }
  attachAccessLog(req, res, pathname);

  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id');
  res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Retry-After');

  // Peticiones CORS pre-flight
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const searchParams = new URL(req.url, 'http://gateway.local').searchParams;

  // Readiness: 503 hasta que el esquema y el seed de `identidad` estén aplicados
  if (pathname === '/health/ready') {
    if (req.method !== 'GET') {
      return sendError(res, 405, 'MethodNotAllowed', `Método ${req.method} no permitido en /health/ready`);
    }
    return readiness.dbReady
      ? sendJson(res, 200, { status: 'READY', service: 'gateway-service', db: 'identidad' })
      : sendError(res, 503, 'NotReady', 'La base de datos identidad aún se está inicializando');
  }

  // Liveness: el proceso responde
  if (pathname === '/health') {
    if (req.method !== 'GET') {
      return sendError(res, 405, 'MethodNotAllowed', `Método ${req.method} no permitido en /health`);
    }
    return sendJson(res, 200, {
      status: 'UP',
      service: 'gateway-service',
      environment: config.env,
      timestamp: new Date().toISOString()
    });
  }

  // Módulo interno de Autenticación
  if (pathname.startsWith('/api/auth/')) {
    return handleAuthRoutes(req, res, pathname);
  }

  // Módulo interno de Usuarios
  if (pathname === '/api/usuarios' || pathname.startsWith('/api/usuarios/')) {
    return handleUserRoutes(req, res, pathname, searchParams);
  }

  // Módulo interno de Roles y Permisos
  if (pathname === '/api/roles' || pathname.startsWith('/api/roles/') || pathname === '/api/permisos') {
    return handleRoleRoutes(req, res, pathname);
  }

  // Proxy inverso hacia productos, inventario, ventas, compras y alertas
  if (await handleProxyRoutes(req, res, pathname)) {
    return;
  }

  sendError(res, 404, 'NotFound', `Ruta ${req.method} ${pathname} no encontrada en el Gateway`);
}

module.exports = {
  dispatch,
  readiness
};
