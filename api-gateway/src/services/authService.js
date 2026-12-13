'use strict';

const crypto = require('crypto');
const config = require('../config');
const { getPool } = require('../db/connection');
const {
  comparePassword,
  hashPassword,
  durationToMs,
  validatePasswordPolicy,
  generateAccessToken,
  generateRefreshToken,
  generateResetToken
} = require('../utils/security');
const { hashToken, httpError } = require('../utils/http');
const {
  loginRateLimiter,
  forgotPasswordRateLimiter,
  forgotPasswordIpRateLimiter
} = require('../utils/rateLimiter');

const ACCESS_TTL_MS = durationToMs(config.jwt.accessTtl);
const REFRESH_TTL_MS = durationToMs(config.jwt.refreshTtl);
const RESET_TTL_MS = durationToMs(config.passwordResetTtl);

/**
 * Registra un evento de autenticación en la tabla `evento_autenticacion`.
 * Un fallo de auditoría no debe interrumpir el flujo de autenticación.
 */
async function logAuthEvent(pool, { userId = null, tipo, resultado, ip = null, requestId = null }) {
  try {
    await pool.execute(
      `INSERT INTO \`evento_autenticacion\` (\`usuario_id\`, \`tipo\`, \`resultado\`, \`ip_origen\`, \`request_id\`)
       VALUES (?, ?, ?, ?, ?)`,
      [userId, tipo, resultado, ip, requestId ? String(requestId).slice(0, 100) : null]
    );
  } catch (err) {
    console.error('[AUTH-SERVICE] Error registrando evento de autenticación:', err.message);
  }
}

/**
 * Obtiene los nombres de roles y códigos de permisos vigentes de un usuario
 */
async function getUserRolesAndPermissions(pool, userId) {
  const [rows] = await pool.execute(
    `SELECT r.\`nombre\` AS rol, p.\`codigo\` AS permiso
     FROM \`usuario_rol\` ur
     JOIN \`rol\` r ON r.\`id\` = ur.\`rol_id\`
     LEFT JOIN \`rol_permiso\` rp ON rp.\`rol_id\` = r.\`id\`
     LEFT JOIN \`permiso\` p ON p.\`id\` = rp.\`permiso_id\`
     WHERE ur.\`usuario_id\` = ?`,
    [userId]
  );

  const roles = [...new Set(rows.map(r => r.rol))].sort();
  const permissions = [...new Set(rows.map(r => r.permiso).filter(Boolean))].sort();
  return { roles, permissions };
}

/**
 * Revoca las sesiones activas de un usuario, opcionalmente conservando una
 * @returns {Promise<number>} cantidad de sesiones revocadas
 */
async function revokeUserSessions(pool, userId, exceptSessionId = null) {
  const [result] = exceptSessionId
    ? await pool.execute(
      'UPDATE `sesion` SET `revocada_en` = NOW() WHERE `usuario_id` = ? AND `revocada_en` IS NULL AND `id` <> ?',
      [userId, exceptSessionId]
    )
    : await pool.execute(
      'UPDATE `sesion` SET `revocada_en` = NOW() WHERE `usuario_id` = ? AND `revocada_en` IS NULL',
      [userId]
    );
  return result.affectedRows;
}

function normalizeEmail(correo) {
  return typeof correo === 'string' ? correo.trim().toLowerCase() : '';
}

function buildTokenResponse(accessToken, refreshToken) {
  return {
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: Math.floor(ACCESS_TTL_MS / 1000),
    refreshExpiresIn: Math.floor(REFRESH_TTL_MS / 1000)
  };
}

function rateLimitError(message, retryAfterSeconds) {
  return httpError(429, 'RateLimitExceeded', message, { retryAfter: retryAfterSeconds });
}

/**
 * Inicio de sesión (POST /api/auth/login)
 * Emite access token JWT (15 min) + refresh token opaco (7 días) ligado a una sesión persistida.
 */
async function login({ correo, password, ip, requestId }) {
  const email = normalizeEmail(correo);
  if (!email || typeof password !== 'string' || password.length === 0) {
    throw httpError(400, 'ValidationError', 'Los campos "correo" y "password" son obligatorios');
  }

  const pool = getPool();

  // 1. Control de intentos por cuenta (protección de fuerza bruta)
  const rateStatus = loginRateLimiter.check(email);
  if (rateStatus.blocked) {
    await logAuthEvent(pool, { tipo: 'LOGIN', resultado: 'BLOCKED_RATE_LIMIT', ip, requestId });
    throw rateLimitError(
      `Demasiados intentos fallidos para esta cuenta. Intente de nuevo en ${rateStatus.retryAfterSeconds} segundos.`,
      rateStatus.retryAfterSeconds
    );
  }

  // 2. Buscar usuario y validar contraseña. Si el usuario no existe se compara contra un
  //    hash ficticio para que el tiempo de respuesta no revele qué correos están registrados.
  const [users] = await pool.execute(
    'SELECT `id`, `nombre`, `correo`, `password_hash`, `activo` FROM `usuario` WHERE `correo` = ?',
    [email]
  );
  const user = users[0] || null;
  const passwordMatch = await comparePassword(password, user ? user.password_hash : null);

  if (!user || !passwordMatch) {
    const failStatus = loginRateLimiter.recordFailure(email);
    await logAuthEvent(pool, {
      userId: user ? user.id : null,
      tipo: 'LOGIN',
      resultado: user ? 'FAILURE_BAD_PASSWORD' : 'FAILURE_USER_NOT_FOUND',
      ip,
      requestId
    });
    if (failStatus.blocked) {
      throw rateLimitError(
        `Demasiados intentos fallidos para esta cuenta. Intente de nuevo en ${failStatus.retryAfterSeconds} segundos.`,
        failStatus.retryAfterSeconds
      );
    }
    throw httpError(401, 'InvalidCredentials', 'Credenciales inválidas');
  }

  // 3. Solo tras validar la contraseña se informa que la cuenta está inactiva
  if (!user.activo) {
    await logAuthEvent(pool, { userId: user.id, tipo: 'LOGIN', resultado: 'FAILURE_USER_INACTIVE', ip, requestId });
    throw httpError(403, 'UserInactive', 'La cuenta de usuario se encuentra inactiva');
  }

  loginRateLimiter.reset(email);

  // 4. Crear sesión persistida (solo se guarda el hash del refresh token)
  const { roles, permissions } = await getUserRolesAndPermissions(pool, user.id);
  const sessionId = crypto.randomUUID();
  const refreshToken = generateRefreshToken();

  await pool.execute(
    `INSERT INTO \`sesion\` (\`id\`, \`usuario_id\`, \`refresh_token_hash\`, \`expira_en\`)
     VALUES (?, ?, ?, ?)`,
    [sessionId, user.id, hashToken(refreshToken), new Date(Date.now() + REFRESH_TTL_MS)]
  );

  const accessToken = generateAccessToken(user, roles, permissions, sessionId);
  await logAuthEvent(pool, { userId: user.id, tipo: 'LOGIN', resultado: 'SUCCESS', ip, requestId });

  return {
    ...buildTokenResponse(accessToken, refreshToken),
    user: {
      id: user.id,
      nombre: user.nombre,
      correo: user.correo,
      roles,
      permissions
    }
  };
}

/**
 * Renovación de sesión con rotación obligatoria (POST /api/auth/refresh)
 *
 * El refresh token se rota dentro de la misma sesión: el hash almacenado se reemplaza
 * de forma atómica, por lo que el token anterior deja de existir y cualquier reintento
 * con él se rechaza con 401. La condición sobre el hash anterior en el UPDATE evita
 * que dos renovaciones concurrentes con el mismo token obtengan ambas un token válido.
 */
async function refresh({ refreshToken, ip, requestId }) {
  if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
    throw httpError(400, 'ValidationError', 'El campo "refreshToken" es obligatorio');
  }

  const pool = getPool();
  const oldHash = hashToken(refreshToken);

  const [sessions] = await pool.execute(
    `SELECT s.\`id\`, s.\`usuario_id\`, s.\`revocada_en\`, s.\`expira_en\`,
            u.\`nombre\`, u.\`correo\`, u.\`activo\`
     FROM \`sesion\` s
     JOIN \`usuario\` u ON u.\`id\` = s.\`usuario_id\`
     WHERE s.\`refresh_token_hash\` = ?`,
    [oldHash]
  );

  const session = sessions[0];
  if (!session) {
    await logAuthEvent(pool, { tipo: 'REFRESH', resultado: 'FAILURE_TOKEN_NOT_FOUND', ip, requestId });
    throw httpError(401, 'InvalidRefreshToken', 'Token de refresco inválido, ya utilizado o revocado');
  }

  const fail = async (resultado, code, message) => {
    await logAuthEvent(pool, { userId: session.usuario_id, tipo: 'REFRESH', resultado, ip, requestId });
    return httpError(401, code, message);
  };

  if (session.revocada_en !== null) {
    throw await fail('FAILURE_SESSION_REVOKED', 'SessionRevoked', 'La sesión asociada al token fue cerrada o revocada');
  }
  if (new Date(session.expira_en) <= new Date()) {
    throw await fail('FAILURE_EXPIRED', 'RefreshTokenExpired', 'El token de refresco ha expirado');
  }
  if (!session.activo) {
    await revokeUserSessions(pool, session.usuario_id);
    throw await fail('FAILURE_USER_INACTIVE', 'UserInactive', 'La cuenta de usuario se encuentra inactiva');
  }

  // Rotación atómica: solo una petición puede reemplazar el hash vigente
  const newRefreshToken = generateRefreshToken();
  const [result] = await pool.execute(
    `UPDATE \`sesion\`
     SET \`refresh_token_hash\` = ?, \`expira_en\` = ?
     WHERE \`id\` = ? AND \`refresh_token_hash\` = ? AND \`revocada_en\` IS NULL`,
    [hashToken(newRefreshToken), new Date(Date.now() + REFRESH_TTL_MS), session.id, oldHash]
  );

  if (result.affectedRows !== 1) {
    throw await fail('FAILURE_CONCURRENT_ROTATION', 'InvalidRefreshToken', 'Token de refresco inválido, ya utilizado o revocado');
  }

  const user = { id: session.usuario_id, nombre: session.nombre, correo: session.correo };
  const { roles, permissions } = await getUserRolesAndPermissions(pool, user.id);
  const accessToken = generateAccessToken(user, roles, permissions, session.id);

  await logAuthEvent(pool, { userId: user.id, tipo: 'REFRESH', resultado: 'SUCCESS', ip, requestId });

  return buildTokenResponse(accessToken, newRefreshToken);
}

/**
 * Cierre de sesión (POST /api/auth/logout)
 * Revoca la sesión actual; su refresh token queda invalidado y el access token
 * deja de aceptarse porque el middleware valida el estado de la sesión.
 */
async function logout({ sessionId, userId, ip, requestId }) {
  const pool = getPool();

  await pool.execute(
    'UPDATE `sesion` SET `revocada_en` = NOW() WHERE `id` = ? AND `usuario_id` = ? AND `revocada_en` IS NULL',
    [sessionId, userId]
  );

  await logAuthEvent(pool, { userId, tipo: 'LOGOUT', resultado: 'SUCCESS', ip, requestId });

  return { message: 'Sesión cerrada exitosamente' };
}

/**
 * Perfil autenticado (GET /api/auth/me)
 */
async function getMe({ userId }) {
  const pool = getPool();

  const [users] = await pool.execute(
    'SELECT `id`, `nombre`, `correo`, `activo`, `creado_en`, `actualizado_en` FROM `usuario` WHERE `id` = ?',
    [userId]
  );

  if (users.length === 0) {
    throw httpError(404, 'UserNotFound', 'Usuario no encontrado');
  }

  const user = users[0];
  const { roles, permissions } = await getUserRolesAndPermissions(pool, user.id);

  return {
    id: user.id,
    nombre: user.nombre,
    correo: user.correo,
    activo: Boolean(user.activo),
    creadoEn: user.creado_en,
    actualizadoEn: user.actualizado_en,
    roles,
    permissions
  };
}

/**
 * Solicitud de recuperación de contraseña (POST /api/auth/password/forgot)
 * Público, con control de intentos por correo y por IP. La respuesta es idéntica
 * exista o no el correo, para no revelar qué cuentas están registradas.
 */
async function forgotPassword({ correo, ip, requestId }) {
  const email = normalizeEmail(correo);
  if (!email) {
    throw httpError(400, 'ValidationError', 'El campo "correo" es obligatorio');
  }

  const pool = getPool();

  const ipStatus = forgotPasswordIpRateLimiter.check(ip);
  const emailStatus = forgotPasswordRateLimiter.check(email);
  if (ipStatus.blocked || emailStatus.blocked) {
    const retryAfter = Math.max(ipStatus.retryAfterSeconds, emailStatus.retryAfterSeconds);
    await logAuthEvent(pool, { tipo: 'PASSWORD_FORGOT', resultado: 'BLOCKED_RATE_LIMIT', ip, requestId });
    throw rateLimitError(`Demasiadas solicitudes de recuperación. Intente de nuevo en ${retryAfter} segundos.`, retryAfter);
  }
  forgotPasswordIpRateLimiter.recordFailure(ip);
  forgotPasswordRateLimiter.recordFailure(email);

  const [users] = await pool.execute(
    'SELECT `id`, `activo` FROM `usuario` WHERE `correo` = ?',
    [email]
  );

  let resetToken = null;

  if (users.length > 0 && users[0].activo) {
    const userId = users[0].id;

    // Solo el token más reciente es válido: se invalidan los pendientes
    await pool.execute(
      'UPDATE `recuperacion_contrasena` SET `usada_en` = NOW() WHERE `usuario_id` = ? AND `usada_en` IS NULL',
      [userId]
    );

    resetToken = generateResetToken();
    await pool.execute(
      `INSERT INTO \`recuperacion_contrasena\` (\`usuario_id\`, \`token_hash\`, \`expira_en\`)
       VALUES (?, ?, ?)`,
      [userId, hashToken(resetToken), new Date(Date.now() + RESET_TTL_MS)]
    );

    await logAuthEvent(pool, { userId, tipo: 'PASSWORD_FORGOT', resultado: 'SUCCESS', ip, requestId });
  } else {
    await logAuthEvent(pool, { tipo: 'PASSWORD_FORGOT', resultado: 'USER_NOT_FOUND_OR_INACTIVE', ip, requestId });
  }

  const response = {
    message: 'Si el correo electrónico está registrado, se generó un enlace de recuperación.'
  };

  // Sin servicio de correo, fuera de producción se devuelve el token para pruebas
  if (config.env !== 'production' && resetToken) {
    response.debugToken = resetToken;
  }

  return response;
}

/**
 * Restablecimiento de contraseña con token válido (POST /api/auth/password/reset)
 * Cambia la contraseña, marca el token como usado y revoca todas las sesiones.
 */
async function resetPassword({ token, nuevaPassword, ip, requestId }) {
  if (typeof token !== 'string' || token.length === 0 || nuevaPassword === undefined) {
    throw httpError(400, 'ValidationError', 'Los campos "token" y "nuevaPassword" son obligatorios');
  }
  const policyError = validatePasswordPolicy(nuevaPassword);
  if (policyError) {
    throw httpError(400, 'WeakPassword', policyError);
  }

  const pool = getPool();
  const tokenHash = hashToken(token);

  const [tokens] = await pool.execute(
    `SELECT rc.\`id\`, rc.\`usuario_id\`, rc.\`expira_en\`, rc.\`usada_en\`, u.\`activo\`
     FROM \`recuperacion_contrasena\` rc
     JOIN \`usuario\` u ON u.\`id\` = rc.\`usuario_id\`
     WHERE rc.\`token_hash\` = ?`,
    [tokenHash]
  );

  const record = tokens[0];
  const invalid = !record || record.usada_en !== null || new Date(record.expira_en) <= new Date() || !record.activo;
  if (invalid) {
    await logAuthEvent(pool, {
      userId: record ? record.usuario_id : null,
      tipo: 'PASSWORD_RESET',
      resultado: 'FAILURE_INVALID_TOKEN',
      ip,
      requestId
    });
    throw httpError(400, 'InvalidToken', 'El token de recuperación es inválido, expiró o ya fue utilizado');
  }

  // Marcar el token como usado de forma atómica (evita dos restablecimientos concurrentes)
  const [marked] = await pool.execute(
    'UPDATE `recuperacion_contrasena` SET `usada_en` = NOW() WHERE `id` = ? AND `usada_en` IS NULL',
    [record.id]
  );
  if (marked.affectedRows !== 1) {
    throw httpError(400, 'InvalidToken', 'El token de recuperación es inválido, expiró o ya fue utilizado');
  }

  const newHash = await hashPassword(nuevaPassword);
  await pool.execute('UPDATE `usuario` SET `password_hash` = ? WHERE `id` = ?', [newHash, record.usuario_id]);
  const revoked = await revokeUserSessions(pool, record.usuario_id);

  await logAuthEvent(pool, { userId: record.usuario_id, tipo: 'PASSWORD_RESET', resultado: 'SUCCESS', ip, requestId });

  return {
    message: 'Contraseña restablecida exitosamente. Las sesiones anteriores fueron revocadas.',
    sesionesRevocadas: revoked
  };
}

/**
 * Cambio de contraseña autenticado (POST /api/auth/password/change)
 * Exige la contraseña actual y revoca las demás sesiones del usuario.
 */
async function changePassword({ userId, sessionId, passwordActual, nuevaPassword, ip, requestId }) {
  if (typeof passwordActual !== 'string' || passwordActual.length === 0 || nuevaPassword === undefined) {
    throw httpError(400, 'ValidationError', 'Los campos "passwordActual" y "nuevaPassword" son obligatorios');
  }
  const policyError = validatePasswordPolicy(nuevaPassword);
  if (policyError) {
    throw httpError(400, 'WeakPassword', policyError);
  }
  if (passwordActual === nuevaPassword) {
    throw httpError(400, 'ValidationError', 'La nueva contraseña debe ser diferente a la actual');
  }

  const pool = getPool();

  const [users] = await pool.execute('SELECT `id`, `password_hash` FROM `usuario` WHERE `id` = ?', [userId]);
  if (users.length === 0) {
    throw httpError(404, 'UserNotFound', 'Usuario no encontrado');
  }

  const isMatch = await comparePassword(passwordActual, users[0].password_hash);
  if (!isMatch) {
    await logAuthEvent(pool, { userId, tipo: 'PASSWORD_CHANGE', resultado: 'FAILURE_BAD_PASSWORD', ip, requestId });
    throw httpError(400, 'InvalidCurrentPassword', 'La contraseña actual es incorrecta');
  }

  const newHash = await hashPassword(nuevaPassword);
  await pool.execute('UPDATE `usuario` SET `password_hash` = ? WHERE `id` = ?', [newHash, userId]);
  const revoked = await revokeUserSessions(pool, userId, sessionId);

  await logAuthEvent(pool, { userId, tipo: 'PASSWORD_CHANGE', resultado: 'SUCCESS', ip, requestId });

  return {
    message: 'Contraseña actualizada exitosamente. Las demás sesiones fueron revocadas.',
    sesionesRevocadas: revoked
  };
}

module.exports = {
  login,
  refresh,
  logout,
  getMe,
  forgotPassword,
  resetPassword,
  changePassword,
  getUserRolesAndPermissions,
  revokeUserSessions,
  logAuthEvent
};
