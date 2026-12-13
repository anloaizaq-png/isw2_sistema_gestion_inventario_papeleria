'use strict';

const DEFAULT_JWT_SECRET = 'cotton_cloud_super_secret_jwt_key_2024';

// Configuración centralizada del microservicio Gateway y Base de Datos Identidad
module.exports = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 8080,

  db: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER || 'identidad_user',
    password: process.env.DB_PASSWORD || 'identidad_pass',
    database: process.env.DB_NAME || 'identidad',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    charset: 'utf8mb4',
    // TLS hacia MySQL (activo por defecto). MySQL 8 autentica con caching_sha2_password:
    // sin TLS el cliente tendría que pedir la clave RSA del servidor sin verificarla.
    // MySQL genera un certificado autofirmado, por eso no se valida salvo DB_SSL_VERIFY=true
    // (en ese caso se usa la CA indicada en DB_SSL_CA).
    ssl: process.env.DB_SSL === 'false'
      ? undefined
      : {
        rejectUnauthorized: process.env.DB_SSL_VERIFY === 'true',
        ...(process.env.DB_SSL_CA ? { ca: require('fs').readFileSync(process.env.DB_SSL_CA, 'utf8') } : {})
      }
  },

  jwt: {
    secret: process.env.JWT_SECRET || DEFAULT_JWT_SECRET,
    isDefaultSecret: !process.env.JWT_SECRET || process.env.JWT_SECRET === DEFAULT_JWT_SECRET,
    accessTtl: process.env.JWT_EXPIRES_IN || '15m',
    refreshTtl: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
    issuer: process.env.JWT_ISSUER || 'cotton-cloud-gateway',
    audience: process.env.JWT_AUDIENCE || 'cotton-cloud-services'
  },

  // Vigencia del token de recuperación de contraseña
  passwordResetTtl: process.env.PASSWORD_RESET_EXPIRES_IN || '1h',

  adminSeed: {
    name: process.env.ADMIN_NAME || 'Administrador Inicial',
    email: process.env.ADMIN_EMAIL || 'admin@cottoncloud.com',
    password: process.env.ADMIN_PASSWORD || 'Admin1234*'
  },

  // Service Discovery por variables de entorno para los 5 microservicios destino
  services: {
    productos: process.env.PRODUCTOS_URL || 'http://productos-service:8080',
    inventario: process.env.INVENTARIO_URL || 'http://inventario-service:8080',
    ventas: process.env.VENTAS_URL || 'http://ventas-service:8080',
    compras: process.env.COMPRAS_URL || 'http://compras-service:8080',
    analitica: process.env.ANALITICA_URL || 'http://analitica-service:8080'
  },

  // Tiempo de espera para peticiones hacia microservicios destino (10 segundos por defecto)
  proxyTimeoutMs: parseInt(process.env.PROXY_TIMEOUT_MS, 10) || 10000,

  // Tiempo máximo para establecer la conexión TCP con el destino. Un Service de Kubernetes
  // sin pods disponibles no rechaza la conexión sino que la deja colgada: este límite permite
  // responder 503 en pocos segundos en lugar de esperar PROXY_TIMEOUT_MS.
  proxyConnectTimeoutMs: parseInt(process.env.PROXY_CONNECT_TIMEOUT_MS, 10) || 3000
};
