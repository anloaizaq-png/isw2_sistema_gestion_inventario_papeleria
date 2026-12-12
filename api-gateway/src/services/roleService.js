'use strict';

const { getPool } = require('../db/connection');
const { httpError } = require('../utils/http');

/**
 * Servicio de consulta y gestión de Roles y Permisos (requiere usuarios:administrar)
 */

/**
 * Consulta de todos los roles junto con sus permisos vigentes
 * GET /api/roles
 */
async function listRoles() {
  const pool = getPool();

  const [roles] = await pool.execute(
    'SELECT `id`, `nombre`, `descripcion` FROM `rol` ORDER BY `id` ASC'
  );

  for (const rol of roles) {
    const [permisos] = await pool.execute(
      `SELECT p.\`id\`, p.\`codigo\`, p.\`descripcion\`
       FROM \`permiso\` p
       JOIN \`rol_permiso\` rp ON rp.\`permiso_id\` = p.\`id\`
       WHERE rp.\`rol_id\` = ?
       ORDER BY p.\`codigo\` ASC`,
      [rol.id]
    );
    rol.permisos = permisos.map(p => ({
      id: p.id,
      codigo: p.codigo,
      descripcion: p.descripcion
    }));
  }

  return roles;
}

/**
 * Consulta de un rol específico con sus permisos
 * GET /api/roles/:id
 */
async function getRoleById(id) {
  const pool = getPool();

  const [roles] = await pool.execute(
    'SELECT `id`, `nombre`, `descripcion` FROM `rol` WHERE `id` = ?',
    [id]
  );

  if (roles.length === 0) {
    throw httpError(404, 'RoleNotFound', `Rol con ID ${id} no encontrado`);
  }

  const rol = roles[0];
  const [permisos] = await pool.execute(
    `SELECT p.\`id\`, p.\`codigo\`, p.\`descripcion\`
     FROM \`permiso\` p
     JOIN \`rol_permiso\` rp ON rp.\`permiso_id\` = p.\`id\`
     WHERE rp.\`rol_id\` = ?`,
    [rol.id]
  );
  rol.permisos = permisos;

  return rol;
}

/**
 * Asigna/sincroniza permisos a un rol
 * PUT /api/roles/:id/permisos
 */
async function assignPermissionsToRole(roleId, permissionCodesOrIds = []) {
  if (!Array.isArray(permissionCodesOrIds)
    || permissionCodesOrIds.some(p => typeof p !== 'string' && !Number.isInteger(p))) {
    throw httpError(400, 'ValidationError', 'El campo "permisos" debe ser un arreglo de códigos o IDs de permiso');
  }

  const rol = await getRoleById(roleId);
  const pool = getPool();

  const codes = [...new Set(permissionCodesOrIds.filter(p => typeof p === 'string').map(p => p.trim()))];
  const ids = [...new Set(permissionCodesOrIds.filter(Number.isInteger))];

  const [rows] = await pool.query(
    'SELECT `id`, `codigo` FROM `permiso` WHERE `codigo` IN (?) OR `id` IN (?)',
    [codes.length ? codes : [null], ids.length ? ids : [null]]
  );
  const missing = [
    ...codes.filter(c => !rows.some(r => r.codigo === c)),
    ...ids.filter(i => !rows.some(r => r.id === i))
  ];
  if (missing.length > 0) {
    throw httpError(400, 'UnknownPermission', `Permisos inexistentes: ${missing.join(', ')}`);
  }

  if (rol.nombre === 'ADMIN' && !rows.some(r => r.codigo === 'usuarios:administrar')) {
    throw httpError(400, 'AdminLockout', 'El rol ADMIN debe conservar el permiso usuarios:administrar');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('DELETE FROM `rol_permiso` WHERE `rol_id` = ?', [roleId]);
    if (rows.length > 0) {
      await conn.query(
        'INSERT INTO `rol_permiso` (`rol_id`, `permiso_id`) VALUES ?',
        [rows.map(r => [roleId, r.id])]
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  return await getRoleById(roleId);
}

/**
 * Listado de todos los permisos disponibles en el sistema
 * GET /api/permisos
 */
async function listPermissions() {
  const pool = getPool();
  const [permisos] = await pool.execute(
    'SELECT `id`, `codigo`, `descripcion` FROM `permiso` ORDER BY `codigo` ASC'
  );
  return permisos;
}

module.exports = {
  listRoles,
  getRoleById,
  assignPermissionsToRole,
  listPermissions
};
