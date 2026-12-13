'use strict';

const crypto = require('crypto');

/**
 * Parsea el cuerpo de una petición entrante como JSON
 * @param {import('http').IncomingMessage} req
 * @param {number} maxBytes Límite de tamaño en bytes (por defecto 1MB)
 * @returns {Promise<any>}
 */
function parseJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    let bytesReceived = 0;

    req.on('data', chunk => {
      bytesReceived += chunk.length;
      if (bytesReceived > maxBytes) {
        const err = new Error('El cuerpo de la petición excede el límite permitido');
        err.statusCode = 413;
        err.code = 'PayloadTooLarge';
        reject(err);
        req.destroy();
        return;
      }
      body += chunk.toString('utf8');
    });

    req.on('end', () => {
      if (!body || body.trim() === '') {
        return resolve({});
      }
      try {
        const parsed = JSON.parse(body);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const typeErr = new Error('El cuerpo debe ser un objeto JSON');
          typeErr.statusCode = 400;
          typeErr.code = 'InvalidJSON';
          return reject(typeErr);
        }
        resolve(parsed);
      } catch (err) {
        const parseErr = new Error('El formato del cuerpo debe ser un JSON válido');
        parseErr.statusCode = 400;
        parseErr.code = 'InvalidJSON';
        reject(parseErr);
      }
    });

    req.on('error', err => reject(err));
  });
}

/**
 * Envía una respuesta HTTP en formato JSON
 * @param {import('http').ServerResponse} res
 * @param {number} statusCode
 * @param {any} data
 * @param {Record<string, string>} headers
 */
function sendJson(res, statusCode, data, headers = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...headers
  });
  res.end(payload);
}

/**
 * Envía una respuesta de error estandarizada
 * @param {import('http').ServerResponse} res
 * @param {number} statusCode
 * @param {string} error
 * @param {string} message
 * @param {any} details
 * @param {Record<string, string>} headers
 */
function sendError(res, statusCode, error, message, details = null, headers = {}) {
  const body = {
    status: 'error',
    error,
    message,
    timestamp: new Date().toISOString()
  };
  if (details) {
    body.details = details;
  }
  sendJson(res, statusCode, body, headers);
}

/**
 * Crea un error HTTP controlado que las rutas traducen a una respuesta JSON
 * @param {number} statusCode
 * @param {string} code
 * @param {string} message
 * @param {object} extra Propiedades adicionales (ej. retryAfter)
 * @returns {Error}
 */
function httpError(statusCode, code, message, extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/**
 * Traduce un error lanzado por un servicio a una respuesta JSON.
 * Los errores no controlados (sin statusCode) se registran y se responden como 500
 * sin exponer detalles internos (SQL, rutas, etc.).
 * @param {import('http').ServerResponse} res
 * @param {Error} err
 */
function sendServiceError(res, err) {
  if (!err.statusCode) {
    console.error('[GATEWAY] Error interno no controlado:', err);
    return sendError(res, 500, 'InternalServerError', 'Ocurrió un error interno al procesar la solicitud');
  }
  const headers = err.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {};
  return sendError(res, err.statusCode, err.code || 'Error', err.message, null, headers);
}

/**
 * Obtiene la dirección IP del cliente.
 * `X-Forwarded-For` solo se considera si TRUST_PROXY=true (Gateway detrás de un balanceador
 * de confianza); de lo contrario el cliente podría falsificarla para evadir límites por IP.
 * @param {import('http').IncomingMessage} req
 * @returns {string}
 */
function getClientIp(req) {
  if (process.env.TRUST_PROXY === 'true') {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
      return String(forwarded).split(',')[0].trim();
    }
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Identificador de rastreo de la petición. Se calcula una sola vez, de modo que el mismo
 * valor aparece en la respuesta, en los logs, en la auditoría y en la cabecera enviada al
 * servicio destino.
 *
 * Si el cliente envía un `X-Request-Id` con formato UUID se conserva (la aplicación web lo
 * muestra como "Ref." en sus errores para buscarlo en los logs). Cualquier otro valor se
 * descarta y el Gateway genera uno nuevo, para que no se pueda inyectar texto en los logs.
 * @param {import('http').IncomingMessage} req
 * @returns {string}
 */
function getRequestId(req) {
  if (!req.requestId) {
    const enviado = req.headers && req.headers['x-request-id'];
    req.requestId = typeof enviado === 'string' && UUID_REGEX.test(enviado.trim())
      ? enviado.trim().toLowerCase()
      : crypto.randomUUID();
  }
  return req.requestId;
}

/**
 * Calcula el hash SHA-256 de una cadena (para refresh tokens y tokens de recuperación)
 * @param {string} token
 * @returns {string}
 */
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

module.exports = {
  parseJsonBody,
  sendJson,
  sendError,
  httpError,
  sendServiceError,
  getClientIp,
  getRequestId,
  hashToken
};
