'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');

const SALT_ROUNDS = 10;
const PASSWORD_MIN_LENGTH = 8;
// bcrypt solo considera los primeros 72 bytes de la contraseña
const PASSWORD_MAX_BYTES = 72;

// Hash de referencia para igualar el tiempo de respuesta cuando el usuario no existe
const DUMMY_HASH = bcrypt.hashSync('cotton-cloud-dummy-password', SALT_ROUNDS);

const DURATION_UNITS = { s: 1000, m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 };

/**
 * Convierte una duración tipo '15m', '7d', '3600s' o '900' (segundos) a milisegundos
 * @param {string|number} value
 * @returns {number}
 */
function durationToMs(value) {
  if (typeof value === 'number') return value * 1000;
  const match = String(value).trim().match(/^(\d+)\s*([smhd]?)$/);
  if (!match) {
    throw new Error(`Duración inválida: '${value}' (use formatos como 900, 15m, 12h o 7d)`);
  }
  return parseInt(match[1], 10) * DURATION_UNITS[match[2] || 's'];
}

/**
 * Valida la política de contraseñas. Retorna un mensaje de error o null si es válida.
 * @param {any} password
 * @returns {string|null}
 */
function validatePasswordPolicy(password) {
  if (typeof password !== 'string') {
    return 'La contraseña debe ser una cadena de texto';
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`;
  }
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return `La contraseña no puede superar ${PASSWORD_MAX_BYTES} bytes`;
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'La contraseña debe contener al menos una letra y un número';
  }
  return null;
}

/**
 * Hashea una contraseña con bcrypt
 * @param {string} password
 * @returns {Promise<string>}
 */
async function hashPassword(password) {
  return bcrypt.hash(password, SALT_ROUNDS);
}

/**
 * Compara una contraseña con su hash bcrypt
 * @param {string} password
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
async function comparePassword(password, hash) {
  return bcrypt.compare(String(password), hash || DUMMY_HASH);
}

/**
 * Genera un Access Token JWT con los claims requeridos por la especificación:
 * sub, email, roles, permissions, sid, iss, aud, exp, iat
 * @param {object} user
 * @param {string[]} roles
 * @param {string[]} permissions
 * @param {string} sessionId
 * @returns {string}
 */
function generateAccessToken(user, roles, permissions, sessionId) {
  const payload = {
    sub: String(user.id),
    email: user.correo,
    nombre: user.nombre,
    roles: Array.isArray(roles) ? roles : [],
    permissions: Array.isArray(permissions) ? permissions : [],
    sid: sessionId
  };

  const options = {
    algorithm: 'HS256',
    expiresIn: config.jwt.accessTtl,
    issuer: config.jwt.issuer,
    audience: config.jwt.audience
  };

  return jwt.sign(payload, config.jwt.secret, options);
}

/**
 * Valida y decodifica un Access Token JWT
 * @param {string} token
 * @returns {object} payload decodificado
 */
function verifyAccessToken(token) {
  return jwt.verify(token, config.jwt.secret, {
    algorithms: ['HS256'],
    issuer: config.jwt.issuer,
    audience: config.jwt.audience
  });
}

/**
 * Genera un Refresh Token criptográficamente seguro
 * @returns {string}
 */
function generateRefreshToken() {
  return crypto.randomBytes(40).toString('hex');
}

/**
 * Genera un token de recuperación de contraseña criptográficamente seguro
 * @returns {string}
 */
function generateResetToken() {
  return crypto.randomBytes(32).toString('hex');
}

module.exports = {
  PASSWORD_MIN_LENGTH,
  durationToMs,
  validatePasswordPolicy,
  hashPassword,
  comparePassword,
  generateAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  generateResetToken
};
