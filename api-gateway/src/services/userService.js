'use strict';

const { getPool } = require('../db/connection');
const { hashPassword, validatePasswordPolicy } = require('../utils/security');
const { httpError } = require('../utils/http');
const { getUserRolesAndPermissions, revokeUserSessions } = require('./authService');

/**
 * Servicio de administración de usuarios (requiere permiso usuarios:administrar)
 */

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NOMBRE_MAX = 255;
const ADMIN_PERMISSION = 'usuarios:administrar';

function validateNombre(nombre) {
  if (typeof nombre !== 'string' || nombre.trim() === '') {
    throw httpError(400, 'ValidationError', 'El campo "nombre" es obligatorio y debe ser texto');
  }
  if (nombre.trim().length > NOMBRE_MAX) {
    throw httpError(400, 'ValidationError', `El campo "nombre" no puede superar ${NOMBRE_MAX} caracteres`);
  }
  return nombre.trim();
}

function validateCorreo(correo) {
  const email = typeof correo === 'string' ? correo.trim().toLowerCase() : '';
  if (!EMAIL_REGEX.test(email) || email.length > 255) {
    throw httpError(400, 'ValidationError', 'El campo "correo" debe ser un correo electrónico válido');
  }
  return email;
}

function validatePassword(password) {
  const policyError = validatePasswordPolicy(password);
  if (policyError) {
    throw httpError(400, 'WeakPassword', policyError);
  }
}

function validateActivo(activo) {
  if (typeof activo !== 'boolean') {
    throw httpError(400, 'ValidationError', 'El campo "activo" debe ser booleano (true/false)');
  }
}

/**
 * Convierte una lista de nombres de rol en IDs; rechaza roles inexistentes con 400
 */
async function resolveRoleIds(conn, roles) {
  if (!Array.isArray(roles) || roles.some(r => typeof r !== 'string')) {
    throw httpError(400, 'ValidationError', 'El campo "roles" debe ser un arreglo de nombres de rol');
  }
  const names = [...new Set(roles.map(r => r.trim().toUpperCase()).filter(Boolean))];
  if (names.length === 0) return [];

  const [rows] = await conn.query('SELECT `id`, `nombre` FROM `rol` WHERE `nombre` IN (?)', [names]);
  const found = new Map(rows.map(r => [r.nombre, r.id]));
  const missing = names.filter(n => !found.has(n));
  if (missing.length > 0) {
    throw httpError(400, 'UnknownRole', `Roles inexistentes: ${missing.join(', ')}`);
  }
  return names.map(n => found.get(n));
}

async function replaceUserRoles(conn, userId, roleIds) {
  await conn.execute('DELETE FROM `usuario_rol` WHERE `usuario_id` = ?', [userId]);
  if (roleIds.length > 0) {
    await conn.query(
      'INSERT INTO `usuario_rol` (`usuario_id`, `rol_id`) VALUES ?',
      [roleIds.map(rolId => [userId, rolId])]
    );
  }
}

/**
 * Ejecuta `fn` dentro de una transacción con una conexión dedicada del pool
 */
async function withTransaction(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

function serializeUser(row) {
  return {
    id: row.id,
    nombre: row.nombre,
    correo: row.correo,
    activo: Boolean(row.activo),
    creadoEn: row.creado_en,
    actualizadoEn: row.actualizado_en
  };
}

/**
 * Listado paginado de usuarios
 * GET /api/usuarios?page=1&limit=10&search=...&activo=true|false
 */
async function listUsers({ page = 1, limit = 10, search = '', activo = null }) {
  const pool = getPool();

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
  const offset = (pageNum - 1) * limitNum;

  const where = [];
  const params = [];
  if (search && search.trim() !== '') {
    const term = `%${search.trim()}%`;
    where.push('(`nombre` LIKE ? OR `correo` LIKE ?)');
    params.push(term, term);
  }
  if (activo === 'true' || activo === 'false') {
    where.push('`activo` = ?');
    params.push(activo === 'true' ? 1 : 0);
  }
  const whereSql = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : '';

  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM \`usuario\`${whereSql}`, params);
  const [users] = await pool.query(
    `SELECT \`id\`, \`nombre\`, \`correo\`, \`activo\`, \`creado_en\`, \`actualizado_en\`
     FROM \`usuario\`${whereSql}
     ORDER BY \`id\` ASC LIMIT ? OFFSET ?`,
    [...params, limitNum, offset]
  );

  // Roles de todos los usuarios de la página en una sola consulta
  const rolesByUser = new Map();
  if (users.length > 0) {
    const [roleRows] = await pool.query(
      `SELECT ur.\`usuario_id\`, r.\`nombre\`
       FROM \`usuario_rol\` ur
       JOIN \`rol\` r ON r.\`id\` = ur.\`rol_id\`
       WHERE ur.\`usuario_id\` IN (?)
       ORDER BY r.\`nombre\``,
      [users.map(u => u.id)]
    );
    for (const row of roleRows) {
      if (!rolesByUser.has(row.usuario_id)) rolesByUser.set(row.usuario_id, []);
      rolesByUser.get(row.usuario_id).push(row.nombre);
    }
  }

  return {
    data: users.map(u => ({ ...serializeUser(u), roles: rolesByUser.get(u.id) || [] })),
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum)
    }
  };
}

/**
 * Consulta de usuario por ID con roles y permisos consolidados
 * GET /api/usuarios/:id
 */
async function getUserById(id) {
  const pool = getPool();

  const [users] = await pool.execute(
    'SELECT `id`, `nombre`, `correo`, `activo`, `creado_en`, `actualizado_en` FROM `usuario` WHERE `id` = ?',
    [id]
  );
  if (users.length === 0) {
    throw httpError(404, 'UserNotFound', `Usuario con ID ${id} no encontrado`);
  }

  const { roles, permissions } = await getUserRolesAndPermissions(pool, id);
  return { ...serializeUser(users[0]), roles, permissions };
}

/**
 * Creación de usuario (correo duplicado -> 409)
 * POST /api/usuarios
 */
async function createUser({ nombre, correo, password, activo = true, roles = [] }) {
  const nombreOk = validateNombre(nombre);
  const email = validateCorreo(correo);
  validatePassword(password);
  validateActivo(activo);

  const passwordHash = await hashPassword(password);

  try {
    const userId = await withTransaction(async conn => {
      const roleIds = await resolveRoleIds(conn, roles);
      const [result] = await conn.execute(
        `INSERT INTO \`usuario\` (\`nombre\`, \`correo\`, \`password_hash\`, \`activo\`)
         VALUES (?, ?, ?, ?)`,
        [nombreOk, email, passwordHash, activo ? 1 : 0]
      );
      await replaceUserRoles(conn, result.insertId, roleIds);
      return result.insertId;
    });
    return await getUserById(userId);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw httpError(409, 'EmailConflict', `El correo '${email}' ya se encuentra registrado`);
    }
    throw err;
  }
}

/**
 * Actualización parcial de usuario: datos, activación/desactivación y asignación de roles
 * PATCH /api/usuarios/:id
 *
 * Desactivar al usuario o cambiar su contraseña revoca sus sesiones activas.
 * Un administrador no puede desactivarse ni quitarse el permiso de administración a sí mismo.
 */
async function updateUser(id, { nombre, correo, password, activo, roles }, actorId = null) {
  const pool = getPool();
  const current = await getUserById(id);
  const isSelf = actorId !== null && Number(actorId) === Number(id);

  const updates = [];
  const params = [];

  if (nombre !== undefined) {
    updates.push('`nombre` = ?');
    params.push(validateNombre(nombre));
  }
  if (correo !== undefined) {
    const email = validateCorreo(correo);
    if (email !== current.correo) {
      updates.push('`correo` = ?');
      params.push(email);
    }
  }
  if (password !== undefined) {
    validatePassword(password);
    updates.push('`password_hash` = ?');
    params.push(await hashPassword(password));
  }
  if (activo !== undefined) {
    validateActivo(activo);
    if (isSelf && activo === false) {
      throw httpError(400, 'SelfDeactivation', 'No puede desactivar su propia cuenta');
    }
    updates.push('`activo` = ?');
    params.push(activo ? 1 : 0);
  }

  if (updates.length === 0 && roles === undefined) {
    throw httpError(400, 'ValidationError', 'No se envió ningún campo para actualizar (nombre, correo, password, activo, roles)');
  }

  try {
    await withTransaction(async conn => {
      if (roles !== undefined) {
        const roleIds = await resolveRoleIds(conn, roles);

        if (isSelf) {
          const [adminRoles] = roleIds.length === 0 ? [[]] : await conn.query(
            `SELECT 1 FROM \`rol_permiso\` rp
             JOIN \`permiso\` p ON p.\`id\` = rp.\`permiso_id\`
             WHERE rp.\`rol_id\` IN (?) AND p.\`codigo\` = ? LIMIT 1`,
            [roleIds, ADMIN_PERMISSION]
          );
          if (adminRoles.length === 0) {
            throw httpError(400, 'SelfLockout', `No puede quitarse a sí mismo el permiso ${ADMIN_PERMISSION}`);
          }
        }

        await replaceUserRoles(conn, id, roleIds);
      }

      if (updates.length > 0) {
        await conn.execute(`UPDATE \`usuario\` SET ${updates.join(', ')} WHERE \`id\` = ?`, [...params, id]);
      }
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw httpError(409, 'EmailConflict', 'El correo ya está en uso por otro usuario');
    }
    throw err;
  }

  if (activo === false || password !== undefined) {
    await revokeUserSessions(pool, id);
  }

  return await getUserById(id);
}

module.exports = {
  listUsers,
  getUserById,
  createUser,
  updateUser
};
