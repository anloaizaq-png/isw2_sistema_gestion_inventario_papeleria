'use strict';

const authService = require('../services/authService');
const { authenticate } = require('../middlewares/auth');
const { parseJsonBody, sendJson, sendError, sendServiceError, getClientIp, getRequestId } = require('../utils/http');

/**
 * Rutas internas de Autenticación (/api/auth/*)
 *
 * Públicas: login, refresh, password/forgot, password/reset.
 * Con sesión: logout, me, password/change.
 */
const ROUTES = {
  'POST /api/auth/login': {
    auth: false,
    handler: async ({ body, ip, requestId }) => ({
      status: 200,
      data: await authService.login({
        correo: body.correo ?? body.email,
        password: body.password ?? body.contrasena,
        ip,
        requestId
      })
    })
  },

  'POST /api/auth/refresh': {
    auth: false,
    handler: async ({ body, ip, requestId }) => ({
      status: 200,
      data: await authService.refresh({
        refreshToken: body.refreshToken ?? body.refresh_token,
        ip,
        requestId
      })
    })
  },

  'POST /api/auth/logout': {
    auth: true,
    handler: async ({ req, ip, requestId }) => ({
      status: 200,
      flat: await authService.logout({
        sessionId: req.user.sessionId,
        userId: req.user.id,
        ip,
        requestId
      })
    })
  },

  'GET /api/auth/me': {
    auth: true,
    handler: async ({ req }) => ({
      status: 200,
      data: await authService.getMe({ userId: req.user.id })
    })
  },

  'POST /api/auth/password/forgot': {
    auth: false,
    handler: async ({ body, ip, requestId }) => ({
      status: 200,
      flat: await authService.forgotPassword({
        correo: body.correo ?? body.email,
        ip,
        requestId
      })
    })
  },

  'POST /api/auth/password/reset': {
    auth: false,
    handler: async ({ body, ip, requestId }) => ({
      status: 200,
      flat: await authService.resetPassword({
        token: body.token,
        nuevaPassword: body.nuevaPassword ?? body.password,
        ip,
        requestId
      })
    })
  },

  'POST /api/auth/password/change': {
    auth: true,
    handler: async ({ req, body, ip, requestId }) => ({
      status: 200,
      flat: await authService.changePassword({
        userId: req.user.id,
        sessionId: req.user.sessionId,
        passwordActual: body.passwordActual ?? body.currentPassword,
        nuevaPassword: body.nuevaPassword ?? body.newPassword,
        ip,
        requestId
      })
    })
  }
};

async function handleAuthRoutes(req, res, pathname) {
  const route = ROUTES[`${req.method} ${pathname}`];
  if (!route) {
    const knownPath = Object.keys(ROUTES).some(key => key.endsWith(` ${pathname}`));
    return knownPath
      ? sendError(res, 405, 'MethodNotAllowed', `Método ${req.method} no permitido en ${pathname}`)
      : sendError(res, 404, 'NotFound', `Endpoint ${req.method} ${pathname} no encontrado`);
  }

  if (route.auth && !(await authenticate(req, res))) return;

  try {
    const body = req.method === 'GET' ? {} : await parseJsonBody(req);
    const result = await route.handler({
      req,
      body,
      ip: getClientIp(req),
      requestId: getRequestId(req)
    });
    const payload = result.flat
      ? { status: 'success', ...result.flat }
      : { status: 'success', data: result.data };
    return sendJson(res, result.status, payload);
  } catch (err) {
    return sendServiceError(res, err);
  }
}

module.exports = {
  handleAuthRoutes
};
