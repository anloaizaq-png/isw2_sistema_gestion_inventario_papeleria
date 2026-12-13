'use strict';

const http = require('http');
const https = require('https');
const config = require('../config');
const { sendError, getRequestId, getClientIp } = require('../utils/http');

// Cabeceras hop-by-hop (RFC 7230 §6.1): aplican a una sola conexión y no se reenvían
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade'
]);

// Errores de red que indican que el servicio destino no está disponible
const UNAVAILABLE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN']);

/**
 * Elimina cabeceras hop-by-hop, incluidas las listadas en `Connection`
 * @param {Record<string, string|string[]>} headers
 * @returns {Record<string, string|string[]>}
 */
function stripHopByHop(headers) {
  const result = { ...headers };
  const connection = headers['connection'];
  if (connection) {
    for (const name of String(connection).split(',')) {
      delete result[name.trim().toLowerCase()];
    }
  }
  for (const name of HOP_BY_HOP) {
    delete result[name];
  }
  return result;
}

/**
 * Construye las cabeceras que recibe el microservicio destino.
 *
 * - Descarta cualquier cabecera `X-User-*` enviada por el cliente: solo el Gateway puede
 *   establecerlas. `X-Request-Id` se reemplaza por el valor validado de getRequestId.
 * - Descarta `Authorization`: el JWT termina en el Gateway y la identidad viaja en
 *   las cabeceras confiables.
 * - Inyecta X-User-Id, X-User-Email, X-User-Roles, X-User-Permissions y X-Request-Id.
 *
 * @param {import('http').IncomingMessage} req
 * @param {URL} targetUrl
 * @returns {Record<string, string|string[]>}
 */
function buildUpstreamHeaders(req, targetUrl) {
  const headers = stripHopByHop(req.headers);

  for (const name of Object.keys(headers)) {
    if (name.startsWith('x-user-') || name === 'x-request-id' || name.startsWith('x-forwarded-')) {
      delete headers[name];
    }
  }
  delete headers['authorization'];
  delete headers['cookie'];

  headers['host'] = targetUrl.host;
  headers['x-forwarded-for'] = getClientIp(req);
  headers['x-forwarded-proto'] = req.socket.encrypted ? 'https' : 'http';
  if (req.headers['host']) {
    headers['x-forwarded-host'] = req.headers['host'];
  }
  headers['x-request-id'] = getRequestId(req);

  if (req.user) {
    headers['x-user-id'] = String(req.user.id);
    headers['x-user-email'] = req.user.email || '';
    headers['x-user-roles'] = (req.user.roles || []).join(',');
    headers['x-user-permissions'] = (req.user.permissions || []).join(',');
  }

  return headers;
}

/**
 * Reenvía la petición al microservicio destino con streams nativos.
 * Conserva método, ruta, query string y cuerpo; devuelve al cliente la respuesta tal cual.
 *
 * Errores (siempre JSON):
 *   503 ServiceUnavailable  el servicio rechaza la conexión, su nombre no resuelve o no
 *                           acepta la conexión dentro de PROXY_CONNECT_TIMEOUT_MS
 *   504 GatewayTimeout      el servicio no responde dentro de PROXY_TIMEOUT_MS
 *   502 BadGateway          la conexión se corta o la respuesta es inválida
 *
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} targetBaseUrl URL base del destino (ej. http://productos-service:8080)
 * @param {string} serviceName Nombre del servicio (logs y errores)
 */
function forwardRequest(req, res, targetBaseUrl, serviceName) {
  const requestId = getRequestId(req);
  res.locals = { ...(res.locals || {}), upstream: serviceName };

  let targetUrl;
  try {
    const base = new URL(targetBaseUrl);
    const incoming = new URL(req.url, 'http://gateway.local');
    targetUrl = new URL(incoming.pathname + incoming.search, base);
  } catch (err) {
    console.error(`[PROXY] URL de destino inválida para '${serviceName}': ${targetBaseUrl}`);
    sendError(res, 500, 'GatewayMisconfigured', `El destino configurado para '${serviceName}' no es válido`);
    return;
  }

  const isHttps = targetUrl.protocol === 'https:';
  const clientModule = isHttps ? https : http;

  const proxyReq = clientModule.request({
    protocol: targetUrl.protocol,
    hostname: targetUrl.hostname,
    port: targetUrl.port || (isHttps ? 443 : 80),
    path: targetUrl.pathname + targetUrl.search,
    method: req.method,
    headers: buildUpstreamHeaders(req, targetUrl),
    timeout: config.proxyTimeoutMs
  });

  let failed = false;
  const fail = (status, code, message, details) => {
    if (failed) return;
    failed = true;
    if (res.headersSent) {
      // La respuesta ya empezó: no se puede cambiar el estado, solo cortar la conexión
      res.destroy();
      return;
    }
    sendError(res, status, code, message, { service: serviceName, ...details });
  };

  proxyReq.on('response', proxyRes => {
    const headers = stripHopByHop(proxyRes.headers);
    headers['x-request-id'] = requestId;
    res.writeHead(proxyRes.statusCode, headers);
    proxyRes.pipe(res);

    proxyRes.on('error', err => {
      console.error(`[PROXY] Respuesta interrumpida desde '${serviceName}' (${requestId}): ${err.message}`);
      fail(502, 'BadGateway', `La respuesta de '${serviceName}' se interrumpió`, { code: err.code || 'UNKNOWN' });
    });
  });

  // Plazo de conexión: si el destino no acepta la conexión a tiempo se considera no disponible
  proxyReq.on('socket', socket => {
    if (!socket.connecting) return; // socket reutilizado (keep-alive), ya conectado
    const connectTimer = setTimeout(() => {
      fail(503, 'ServiceUnavailable', `El microservicio '${serviceName}' no está disponible`, {
        code: 'CONNECT_TIMEOUT',
        timeoutMs: config.proxyConnectTimeoutMs
      });
      proxyReq.destroy();
    }, config.proxyConnectTimeoutMs);
    socket.once('connect', () => clearTimeout(connectTimer));
    socket.once('close', () => clearTimeout(connectTimer));
  });

  proxyReq.on('timeout', () => {
    fail(504, 'GatewayTimeout', `El microservicio '${serviceName}' no respondió a tiempo`, { timeoutMs: config.proxyTimeoutMs });
    proxyReq.destroy();
  });

  proxyReq.on('error', err => {
    console.error(`[PROXY] Error comunicando con '${serviceName}' (${requestId}): ${err.code || ''} ${err.message}`);
    if (UNAVAILABLE_CODES.has(err.code)) {
      fail(503, 'ServiceUnavailable', `El microservicio '${serviceName}' no está disponible`, { code: err.code });
    } else {
      fail(502, 'BadGateway', `Error de comunicación con el microservicio '${serviceName}'`, { code: err.code || 'UNKNOWN' });
    }
  });

  // Si el cliente aborta, se cancela la petición al destino
  req.on('aborted', () => proxyReq.destroy());
  req.on('error', err => proxyReq.destroy(err));

  req.pipe(proxyReq);
}

module.exports = {
  forwardRequest,
  buildUpstreamHeaders,
  stripHopByHop
};
