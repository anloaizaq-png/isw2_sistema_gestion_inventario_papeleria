'use strict';

const assert = require('assert');
const {
  hashPassword,
  comparePassword,
  generateAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  generateResetToken,
  durationToMs,
  validatePasswordPolicy
} = require('../src/utils/security');
const jwt = require('jsonwebtoken');
const config = require('../src/config');
const { hashToken } = require('../src/utils/http');
const { RateLimiter } = require('../src/utils/rateLimiter');

async function runAuthTests() {
  console.log('--- [TEST] Pruebas Unitarias de Seguridad y Autenticación ---');

  // 1. Hashing de contraseña con bcrypt
  const plainPassword = 'SecretPassword123*';
  const hashed = await hashPassword(plainPassword);
  assert.ok(hashed && hashed.startsWith('$2'), 'El hash generado debe ser un hash bcrypt válido');
  const isMatch = await comparePassword(plainPassword, hashed);
  assert.strictEqual(isMatch, true, 'comparePassword debe validar la contraseña correcta');
  const isWrongMatch = await comparePassword('WrongPassword', hashed);
  assert.strictEqual(isWrongMatch, false, 'comparePassword debe rechazar contraseñas incorrectas');
  console.log('✔ Hashing y comparación con bcrypt aprobados.');

  // 2. Access Token JWT (Claims exactos requeridos: sub, email, roles, permissions, sid, iss, aud)
  const mockUser = { id: 42, correo: 'usuario@cottoncloud.com', nombre: 'Usuario Prueba' };
  const mockRoles = ['VENDEDOR'];
  const mockPermissions = ['ventas:leer', 'ventas:escribir', 'productos:leer'];
  const mockSessionId = '11111111-2222-3333-4444-555555555555';

  const token = generateAccessToken(mockUser, mockRoles, mockPermissions, mockSessionId);
  assert.ok(typeof token === 'string' && token.split('.').length === 3, 'El token debe ser un JWT con 3 partes');

  const decoded = verifyAccessToken(token);
  assert.strictEqual(decoded.sub, '42', 'Claim "sub" debe coincidir con el ID de usuario');
  assert.strictEqual(decoded.email, 'usuario@cottoncloud.com', 'Claim "email" debe coincidir');
  assert.strictEqual(decoded.sid, mockSessionId, 'Claim "sid" debe coincidir con el sessionId');
  assert.deepStrictEqual(decoded.roles, mockRoles, 'Claim "roles" debe coincidir');
  assert.deepStrictEqual(decoded.permissions, mockPermissions, 'Claim "permissions" debe coincidir');
  assert.strictEqual(decoded.iss, 'cotton-cloud-gateway', 'Claim "iss" debe ser cotton-cloud-gateway');
  assert.strictEqual(decoded.aud, 'cotton-cloud-services', 'Claim "aud" debe ser cotton-cloud-services');
  console.log('✔ Emisión y validación de Access Token JWT con claims aprobados.');

  // 3. Tokens aleatorios criptográficamente seguros y su hash SHA-256
  const refreshRaw = generateRefreshToken();
  assert.strictEqual(refreshRaw.length, 80, 'Refresh token debe tener 40 bytes hexadecimales');
  const refreshHash = hashToken(refreshRaw);
  assert.strictEqual(refreshHash.length, 64, 'El hash SHA-256 debe tener 64 caracteres');

  const resetRaw = generateResetToken();
  assert.strictEqual(resetRaw.length, 64, 'Reset token debe tener 32 bytes hexadecimales');
  const resetHash = hashToken(resetRaw);
  assert.strictEqual(resetHash.length, 64, 'El hash SHA-256 del reset token debe tener 64 caracteres');
  console.log('✔ Generación criptográfica de tokens y hashing SHA-256 aprobados.');

  // 4. Rate Limiter (Protección contra fuerza bruta y escenario PR14)
  const limiter = new RateLimiter({ maxAttempts: 3, blockDurationMs: 60000 });
  const testEmail = 'fuerzabruta@cottoncloud.com';

  assert.strictEqual(limiter.check(testEmail).blocked, false, 'Inicialmente no debe estar bloqueado');

  limiter.recordFailure(testEmail); // Intento 1
  assert.strictEqual(limiter.check(testEmail).blocked, false);
  assert.strictEqual(limiter.check(testEmail).remainingAttempts, 2);

  limiter.recordFailure(testEmail); // Intento 2
  assert.strictEqual(limiter.check(testEmail).blocked, false);
  assert.strictEqual(limiter.check(testEmail).remainingAttempts, 1);

  const blockedStatus = limiter.recordFailure(testEmail); // Intento 3 -> Bloqueado
  assert.strictEqual(blockedStatus.blocked, true, 'Al alcanzar maxAttempts debe bloquearse');
  assert.strictEqual(limiter.check(testEmail).blocked, true, 'check() debe reportar bloqueo');
  assert.ok(blockedStatus.retryAfterSeconds > 0, 'Debe indicar tiempo de espera');

  // Otra cuenta no debe verse afectada (aislamiento por cuenta, clave de PR14)
  const anotherEmail = 'valido@cottoncloud.com';
  assert.strictEqual(limiter.check(anotherEmail).blocked, false, 'Otra cuenta no debe estar bloqueada');

  // Restablecimiento al ingresar correctamente
  limiter.reset(testEmail);
  assert.strictEqual(limiter.check(testEmail).blocked, false, 'El reset debe limpiar el bloqueo');
  console.log('✔ Rate Limiter en memoria y aislamiento por cuenta (PR14) aprobados.');

  // 5. Vigencias configurables: access 15 min y refresh 7 días por defecto
  assert.strictEqual(durationToMs('15m'), 15 * 60 * 1000);
  assert.strictEqual(durationToMs('7d'), 7 * 24 * 60 * 60 * 1000);
  assert.strictEqual(durationToMs('900'), 900 * 1000);
  assert.throws(() => durationToMs('quince'), /Duración inválida/);
  assert.strictEqual(durationToMs(config.jwt.accessTtl), 15 * 60 * 1000, 'Access token debe durar 15 minutos');
  assert.strictEqual(durationToMs(config.jwt.refreshTtl), 7 * 24 * 60 * 60 * 1000, 'Refresh token debe durar 7 días');
  const exp = verifyAccessToken(token);
  assert.strictEqual(exp.exp - exp.iat, 15 * 60, 'El claim exp debe quedar 15 minutos después de iat');
  console.log('✔ Vigencias de tokens (15 min / 7 días) aprobadas.');

  // 6. Política de contraseñas
  assert.strictEqual(validatePasswordPolicy('Password123*'), null);
  assert.strictEqual(validatePasswordPolicy('Admin1234*'), null);
  assert.ok(validatePasswordPolicy('Ab1'), 'Debe rechazar contraseñas cortas');
  assert.ok(validatePasswordPolicy('soloLetrasSinNumero'), 'Debe exigir al menos un número');
  assert.ok(validatePasswordPolicy('12345678'), 'Debe exigir al menos una letra');
  assert.ok(validatePasswordPolicy('a1'.repeat(40)), 'Debe rechazar más de 72 bytes (límite de bcrypt)');
  assert.ok(validatePasswordPolicy(12345678), 'Debe rechazar tipos no texto');
  console.log('✔ Política de contraseñas aprobada.');

  // 7. Rechazo de tokens con emisor, audiencia o algoritmo incorrectos
  const claims = { sub: '42', sid: mockSessionId };
  const wrongIss = jwt.sign(claims, config.jwt.secret, { issuer: 'otro-emisor', audience: config.jwt.audience, expiresIn: '5m' });
  const wrongAud = jwt.sign(claims, config.jwt.secret, { issuer: config.jwt.issuer, audience: 'otra-audiencia', expiresIn: '5m' });
  const wrongKey = jwt.sign(claims, 'otra-clave', { issuer: config.jwt.issuer, audience: config.jwt.audience, expiresIn: '5m' });
  const expired = jwt.sign({ ...claims, exp: Math.floor(Date.now() / 1000) - 10 }, config.jwt.secret, { issuer: config.jwt.issuer, audience: config.jwt.audience });
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...claims, iss: config.jwt.issuer, aud: config.jwt.audience })).toString('base64url');
  const algNone = `${header}.${body}.`;
  assert.throws(() => verifyAccessToken(wrongIss), /issuer/);
  assert.throws(() => verifyAccessToken(wrongAud), /audience/);
  assert.throws(() => verifyAccessToken(wrongKey), /signature/);
  assert.throws(() => verifyAccessToken(expired), err => err.name === 'TokenExpiredError');
  assert.throws(() => verifyAccessToken(algNone));
  console.log('✔ Rechazo de JWT con iss/aud/firma/algoritmo inválidos o expirados aprobado.');
}

module.exports = {
  runAuthTests
};
