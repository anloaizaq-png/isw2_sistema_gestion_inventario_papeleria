'use strict';

const { verifyAccessToken } = require('../utils/security');
const { getPool } = require('../db/connection');
const { sendError } = require('../utils/http');
const { getUserRolesAndPermissions } = require('../services/authService');

/**
 * Middleware de autenticación mediante Bearer Access Token JWT.
 *
 * Verifica firma (HS256), expiración, `iss` y `aud` del token; luego confirma en la
 * base de datos que la sesión siga vigente y el usuario activo. Los roles y permisos
 * se leen de la base en cada petición, de modo que un cambio de roles o una
 * desactivación se aplican de inmediato y no al expirar el token.
 *
 * Inyecta `req.user` con { id, email, nombre, roles, permissions, sessionId }.
 *
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @returns {Promise<boolean>} true si está autenticado; false si ya se envió el error.
 */
async function authenticate(req, res) {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !/^Bearer\s+\S+$/i.test(authHeader.trim())) {
    sendError(res, 401, 'Unauthorized', 'Cabecera Authorization ausente o con formato inválido (se espera "Bearer <token>")');
    return false;
  }

  const token = authHeader.trim().split(/\s+/)[1];
  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      sendError(res, 401, 'TokenExpired', 'El token de acceso ha expirado');
    } else {
      sendError(res, 401, 'InvalidToken', 'Token de acceso inválido o no reconocido');
    }
    return false;
  }

  const userId = Number(payload.sub);
  const sessionId = payload.sid;
  if (!Number.isInteger(userId) || userId <= 0 || typeof sessionId !== 'string') {
    sendError(res, 401, 'InvalidTokenClaims', 'El token carece de los identificadores requeridos');
    return false;
  }

  try {
    const pool = getPool();

    // Sesión y usuario en una sola consulta; la sesión debe pertenecer al usuario del token
    const [rows] = await pool.execute(
      `SELECT s.\`revocada_en\`, s.\`expira_en\`, u.\`correo\`, u.\`nombre\`, u.\`activo\`
       FROM \`sesion\` s
       JOIN \`usuario\` u ON u.\`id\` = s.\`usuario_id\`
       WHERE s.\`id\` = ? AND s.\`usuario_id\` = ?`,
      [sessionId, userId]
    );

    const row = rows[0];
    if (!row) {
      sendError(res, 401, 'SessionNotFound', 'La sesión asociada al token no existe');
      return false;
    }
    if (row.revocada_en !== null) {
      sendError(res, 401, 'SessionRevoked', 'La sesión fue cerrada o revocada');
      return false;
    }
    if (new Date(row.expira_en) <= new Date()) {
      sendError(res, 401, 'SessionExpired', 'La sesión ha expirado');
      return false;
    }
    if (!row.activo) {
      sendError(res, 401, 'UserInactive', 'La cuenta de usuario se encuentra inactiva');
      return false;
    }

    const { roles, permissions } = await getUserRolesAndPermissions(pool, userId);

    req.user = {
      id: userId,
      email: row.correo,
      nombre: row.nombre,
      roles,
      permissions,
      sessionId
    };
    return true;
  } catch (err) {
    console.error('[AUTH-MIDDLEWARE] Error validando autenticación:', err);
    sendError(res, 500, 'InternalServerError', 'Error interno al validar la autenticación');
    return false;
  }
}

module.exports = {
  authenticate
};
