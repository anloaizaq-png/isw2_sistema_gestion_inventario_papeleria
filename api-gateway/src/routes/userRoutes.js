'use strict';

const userService = require('../services/userService');
const { authenticate } = require('../middlewares/auth');
const { requirePermission } = require('../middlewares/rbac');
const { parseJsonBody, sendJson, sendError, sendServiceError } = require('../utils/http');

/**
 * Rutas de Administración de Usuarios (/api/usuarios/*)
 * Todas requieren sesión y el permiso `usuarios:administrar`.
 *
 *   GET   /api/usuarios          listado paginado (?page, ?limit, ?search, ?activo)
 *   POST  /api/usuarios          creación (nombre, correo, password, activo?, roles?)
 *   GET   /api/usuarios/{id}     detalle con roles y permisos
 *   PATCH /api/usuarios/{id}     actualización parcial, activación/desactivación y roles
 */
async function handleUserRoutes(req, res, pathname, query) {
  const method = req.method;

  if (!(await authenticate(req, res))) return;
  if (!requirePermission(req, res, 'usuarios:administrar')) return;

  try {
    if (pathname === '/api/usuarios') {
      if (method === 'GET') {
        const result = await userService.listUsers({
          page: query.get('page') || 1,
          limit: query.get('limit') || 10,
          search: query.get('search') || '',
          activo: query.get('activo')
        });
        return sendJson(res, 200, { status: 'success', ...result });
      }

      if (method === 'POST') {
        const body = await parseJsonBody(req);
        const newUser = await userService.createUser({
          nombre: body.nombre,
          correo: body.correo ?? body.email,
          password: body.password,
          activo: body.activo ?? true,
          roles: body.roles ?? []
        });
        return sendJson(res, 201, { status: 'success', data: newUser });
      }

      return sendError(res, 405, 'MethodNotAllowed', `Método ${method} no permitido en ${pathname}`);
    }

    const match = pathname.match(/^\/api\/usuarios\/(\d+)$/);
    if (match) {
      const userId = parseInt(match[1], 10);

      if (method === 'GET') {
        const user = await userService.getUserById(userId);
        return sendJson(res, 200, { status: 'success', data: user });
      }

      if (method === 'PATCH') {
        const body = await parseJsonBody(req);
        const updatedUser = await userService.updateUser(userId, {
          nombre: body.nombre,
          correo: body.correo ?? body.email,
          password: body.password,
          activo: body.activo,
          roles: body.roles
        }, req.user.id);
        return sendJson(res, 200, { status: 'success', data: updatedUser });
      }

      return sendError(res, 405, 'MethodNotAllowed', `Método ${method} no permitido en ${pathname}`);
    }
  } catch (err) {
    return sendServiceError(res, err);
  }

  sendError(res, 404, 'NotFound', `Ruta ${method} ${pathname} no encontrada en usuarios`);
}

module.exports = {
  handleUserRoutes
};
