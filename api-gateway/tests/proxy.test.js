'use strict';

const assert = require('assert');
const { matchProxyRoute, requiredPermissionFor, PROXY_ROUTES } = require('../src/routes/proxyRoutes');
const { hasPermission } = require('../src/middlewares/rbac');
const { buildUpstreamHeaders } = require('../src/proxy/reverseProxy');

function runProxyTests() {
  console.log('--- [TEST] Pruebas Unitarias de Reverse Proxy y Propagación de Identidad ---');

  // 1. Verificación de Service Discovery y mapeo de rutas hacia los 5 microservicios
  const expectedServices = [
    { path: '/api/productos', key: 'productos', name: 'productos-service', mod: 'productos' },
    { path: '/api/productos/123/precios', key: 'productos', name: 'productos-service', mod: 'productos' },
    { path: '/api/inventario', key: 'inventario', name: 'inventario-service', mod: 'inventario' },
    { path: '/api/inventario/movimientos', key: 'inventario', name: 'inventario-service', mod: 'inventario' },
    { path: '/api/ventas', key: 'ventas', name: 'ventas-service', mod: 'ventas' },
    { path: '/api/ventas/pedidos', key: 'ventas', name: 'ventas-service', mod: 'ventas' },
    { path: '/api/compras', key: 'compras', name: 'compras-service', mod: 'compras' },
    { path: '/api/compras/ordenes', key: 'compras', name: 'compras-service', mod: 'compras' },
    { path: '/api/alertas', key: 'analitica', name: 'analitica-service', mod: 'alertas' },
    { path: '/api/alertas/stock-minimo', key: 'analitica', name: 'analitica-service', mod: 'alertas' }
  ];

  for (const item of expectedServices) {
    const matched = matchProxyRoute(item.path);
    assert.ok(matched, `La ruta '${item.path}' debe coincidir con un microservicio proxy`);
    assert.strictEqual(matched.serviceKey, item.key, `serviceKey para '${item.path}' debe ser '${item.key}'`);
    assert.strictEqual(matched.serviceName, item.name, `serviceName para '${item.path}' debe ser '${item.name}'`);
    assert.strictEqual(requiredPermissionFor(matched, 'GET'), `${item.mod}:leer`, `GET '${item.path}' debe exigir '${item.mod}:leer'`);
    assert.strictEqual(requiredPermissionFor(matched, 'POST'), `${item.mod}:escribir`, `POST '${item.path}' debe exigir '${item.mod}:escribir'`);
    assert.strictEqual(requiredPermissionFor(matched, 'DELETE'), `${item.mod}:escribir`);
  }
  console.log('✔ Mapeo y coincidencia de rutas para los 5 microservicios aprobado.');

  // 2. Ruta desconocida no debe coincidir con el proxy
  assert.strictEqual(matchProxyRoute('/api/desconocido'), null);
  assert.strictEqual(matchProxyRoute('/otra-ruta'), null);
  console.log('✔ Descarte de rutas no pertenecientes a microservicios aprobado.');

  // 3. Ninguna ruta de módulo es pública: todas exigen sesión y permiso
  for (const route of PROXY_ROUTES) {
    assert.ok(!('publicMethods' in route), `${route.prefix} no debe declarar métodos públicos`);
    assert.ok(route.permissionModule, `${route.prefix} debe declarar su módulo de permisos`);
  }
  console.log('✔ Todas las rutas de módulos protegidas con JWT y permiso aprobadas.');

  // 4. RBAC por operación con la matriz real del seed
  const { ROLE_PERMISOS } = require('../src/db/seed');
  const as = rol => ({ roles: [rol], permissions: ROLE_PERMISOS[rol] });
  const can = (rol, path, method) => hasPermission(as(rol), requiredPermissionFor(matchProxyRoute(path), method));

  assert.strictEqual(can('ADMIN', '/api/compras/ordenes-compra', 'DELETE'), true);
  assert.strictEqual(can('VENDEDOR', '/api/ventas', 'POST'), true);
  assert.strictEqual(can('VENDEDOR', '/api/productos/25', 'GET'), true);
  assert.strictEqual(can('VENDEDOR', '/api/productos/25', 'PUT'), false, 'VENDEDOR no modifica productos');
  assert.strictEqual(can('VENDEDOR', '/api/compras/proveedores', 'GET'), false, 'VENDEDOR no consulta compras');
  assert.strictEqual(can('COMPRADOR', '/api/compras/ordenes-compra', 'POST'), true);
  assert.strictEqual(can('COMPRADOR', '/api/ventas', 'GET'), false);
  assert.strictEqual(can('OPERADOR_INVENTARIO', '/api/inventario/movimientos', 'POST'), true);
  assert.strictEqual(can('OPERADOR_INVENTARIO', '/api/alertas', 'GET'), true);
  assert.strictEqual(can('OPERADOR_INVENTARIO', '/api/alertas/umbrales', 'PUT'), false);
  assert.strictEqual(can('ANALISTA', '/api/ventas', 'GET'), true);
  assert.strictEqual(can('ANALISTA', '/api/ventas', 'POST'), false, 'ANALISTA solo consulta ventas');
  assert.strictEqual(can('ANALISTA', '/api/alertas/umbrales', 'PATCH'), true);
  console.log('✔ Validación de permisos RBAC por microservicio y operación aprobada.');

  // 5. Cabeceras hacia el destino: identidad confiable y limpieza de cabeceras falsificadas
  const fakeReq = {
    headers: {
      host: 'localhost:30080',
      authorization: 'Bearer eyJ.token.cliente',
      cookie: 'sesion=1',
      connection: 'keep-alive, x-secreto',
      'keep-alive': 'timeout=5',
      'x-secreto': 'hop',
      'content-type': 'application/json',
      'x-user-id': '1',
      'x-user-roles': 'ADMIN',
      'x-user-permissions': '*',
      'x-user-email': 'falso@evil.com',
      'x-user-cualquiera': 'inyectado',
      'x-request-id': 'id-del-cliente',
      'x-forwarded-for': '6.6.6.6'
    },
    socket: { remoteAddress: '10.0.0.7', encrypted: false },
    requestId: 'req-gateway-uuid',
    user: {
      id: 99,
      email: 'operador@cottoncloud.com',
      roles: ['OPERADOR_INVENTARIO'],
      permissions: ['inventario:escribir', 'inventario:leer']
    }
  };
  const upstream = buildUpstreamHeaders(fakeReq, new URL('http://inventario-service:8080/api/inventario'));

  assert.strictEqual(upstream['x-user-id'], '99', 'X-User-Id debe venir de la sesión, no del cliente');
  assert.strictEqual(upstream['x-user-email'], 'operador@cottoncloud.com');
  assert.strictEqual(upstream['x-user-roles'], 'OPERADOR_INVENTARIO');
  assert.strictEqual(upstream['x-user-permissions'], 'inventario:escribir,inventario:leer');
  assert.strictEqual(upstream['x-request-id'], 'req-gateway-uuid', 'X-Request-Id lo fija el Gateway');

  // X-Request-Id del cliente: se conserva si es un UUID, se reemplaza si no lo es
  const { getRequestId } = require('../src/utils/http');
  const uuidCliente = '3f2b8c1e-9a4d-4e7f-8b21-5c6d7e8f9a0b';
  assert.strictEqual(getRequestId({ headers: { 'x-request-id': uuidCliente } }), uuidCliente, 'UUID del cliente se conserva');
  for (const malo of ['id-del-cliente', 'abc\ninyectado', '', 'x'.repeat(200)]) {
    const generado = getRequestId({ headers: { 'x-request-id': malo } });
    assert.notStrictEqual(generado, malo, `"${malo.slice(0, 20)}" no debe aceptarse`);
    assert.match(generado, /^[0-9a-f-]{36}$/, 'Se genera un UUID nuevo');
  }
  const req = { headers: {} };
  assert.strictEqual(getRequestId(req), getRequestId(req), 'Se calcula una sola vez por petición');
  assert.strictEqual(upstream['x-user-cualquiera'], undefined, 'Se descartan cabeceras X-User-* desconocidas');
  assert.strictEqual(upstream['authorization'], undefined, 'El JWT no se reenvía al servicio');
  assert.strictEqual(upstream['cookie'], undefined);
  assert.strictEqual(upstream['x-forwarded-for'], '10.0.0.7', 'X-Forwarded-For del cliente no se confía');
  assert.strictEqual(upstream['connection'], undefined, 'Cabeceras hop-by-hop eliminadas');
  assert.strictEqual(upstream['keep-alive'], undefined);
  assert.strictEqual(upstream['x-secreto'], undefined, 'Cabeceras listadas en Connection eliminadas');
  assert.strictEqual(upstream['host'], 'inventario-service:8080');
  assert.strictEqual(upstream['content-type'], 'application/json', 'Cabeceras de contenido se conservan');
  console.log('✔ Inyección de cabeceras X-User-* / X-Request-Id y limpieza de falsificadas aprobada.');
}

module.exports = {
  runProxyTests
};
