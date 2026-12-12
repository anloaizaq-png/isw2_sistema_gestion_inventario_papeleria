'use strict';

const http = require('http');
const config = require('./config');
const { closePool } = require('./db/connection');
const { initDatabase } = require('./db/initDb');
const { dispatch, readiness } = require('./router');
const { sendError } = require('./utils/http');

/**
 * Punto de entrada del microservicio Gateway y Servicio de Identidad
 */
async function startServer() {
  if (config.jwt.isDefaultSecret && config.env === 'production') {
    console.warn('[GATEWAY] ADVERTENCIA: JWT_SECRET usa el valor por defecto. Defina un secreto propio para producción.');
  }

  const server = http.createServer((req, res) => {
    dispatch(req, res).catch(err => {
      console.error('[GATEWAY] Error no capturado en la petición:', err);
      if (!res.headersSent) {
        sendError(res, 500, 'InternalServerError', 'Ocurrió un error interno no controlado');
      } else {
        res.destroy();
      }
    });
  });

  // Inicialización de la BD en segundo plano (reintenta hasta conectar con MySQL).
  // Si no se logra, el proceso termina para que Docker o Kubernetes lo reinicien,
  // en lugar de quedar atendiendo peticiones sin esquema.
  initDatabase()
    .then(() => { readiness.dbReady = true; })
    .catch(err => {
      console.error(`[SERVER] No fue posible inicializar la base de datos identidad: ${err.message}`);
      process.exit(1);
    });

  server.listen(config.port, '0.0.0.0', () => {
    console.log(`[GATEWAY] gateway-service escuchando en el puerto ${config.port} (Modo: ${config.env})`);
  });

  // Apagado ordenado (Graceful Shutdown)
  const shutdown = async (signal) => {
    console.log(`[GATEWAY] Señal ${signal} recibida, procediendo a apagar el servidor...`);
    server.close(async () => {
      console.log('[GATEWAY] Servidor HTTP cerrado.');
      await closePool();
      process.exit(0);
    });

    setTimeout(() => {
      console.error('[GATEWAY] Apagado forzado por tiempo límite excedido.');
      process.exit(1);
    }, 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (require.main === module) {
  startServer().catch(err => {
    console.error('[GATEWAY] Error fatal al iniciar el servidor:', err);
    process.exit(1);
  });
}

module.exports = {
  startServer
};
