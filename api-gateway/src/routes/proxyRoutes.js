'use strict';

const config = require('../config');
const { forwardRequest } = require('../proxy/reverseProxy');
const { authenticate } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/rbac');

/**
 * Tabla de enrutamiento hacia los 5 microservicios destino
 * Define prefijo de ruta, URL destino y módulo de permisos RBAC.
 * Todas las rutas exigen sesión (JWT) y el permiso del módulo según la operación.
 */
const PROXY_ROUTES = [
  {
    prefix: '/api/productos',
    serviceKey: 'productos',
    serviceName: 'productos-service',
    permissionModule: 'productos'
  },
  {
    prefix: '/api/inventario',
    serviceKey: 'inventario',
    serviceName: 'inventario-service',
    permissionModule: 'inventario'
  },
  {
    prefix: '/api/ventas',
    serviceKey: 'ventas',
    serviceName: 'ventas-service',
    permissionModule: 'ventas'
  },
  {
    prefix: '/api/compras',
    serviceKey: 'compras',
    serviceName: 'compras-service',
    permissionModule: 'compras'
  },
  {
    prefix: '/api/alertas',
    serviceKey: 'analitica',
    serviceName: 'analitica-service',
    permissionModule: 'alertas'
  }
];

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Permiso requerido según la operación: `<modulo>:leer` para lecturas,
 * `<modulo>:escribir` para cualquier método que modifique datos.
 * @param {object} route
 * @param {string} method
 * @returns {string}
 */
function requiredPermissionFor(route, method) {
  const accion = READ_METHODS.has(method) ? 'leer' : 'escribir';
  return `${route.permissionModule}:${accion}`;
}

/**
 * Busca si la ruta coincide con alguno de los microservicios destino
 * @param {string} pathname
 * @returns {object|null}
 */
function matchProxyRoute(pathname) {
  for (const route of PROXY_ROUTES) {
    if (pathname === route.prefix || pathname.startsWith(route.prefix + '/')) {
      return route;
    }
  }
  return null;
}

/**
 * Manejador principal de rutas de proxy inverso
 * Aplica autenticación JWT y RBAC antes de reenviar la petición
 *
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} pathname
 * @returns {Promise<boolean>} Retorna true si la ruta fue capturada por el proxy, false si no corresponde
 */
async function handleProxyRoutes(req, res, pathname) {
  const route = matchProxyRoute(pathname);
  if (!route) {
    return false;
  }

  // 401 si no hay JWT válido o la sesión no está vigente
  if (!(await authenticate(req, res))) {
    return true;
  }

  // 403 si el rol no concede `<modulo>:leer` (lecturas) o `<modulo>:escribir` (cambios)
  if (!requirePermission(req, res, requiredPermissionFor(route, req.method))) {
    return true;
  }

  forwardRequest(req, res, config.services[route.serviceKey], route.serviceName);
  return true;
}

module.exports = {
  PROXY_ROUTES,
  matchProxyRoute,
  requiredPermissionFor,
  handleProxyRoutes
};
