import { randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import { firmarTokenAcceso } from '../../src/core/auth/jwt.service.js';
import { obtenerPool } from './database.helper.js';

export async function crearAreaPrueba(nombre = 'Área E2E', vigente = true, pool: Pool = obtenerPool()) {
  const { rows } = await pool.query<{ area_id: string }>(
    `INSERT INTO sigd_org.area (codigo, nombre, vigente) VALUES ($1, $2, $3) RETURNING area_id`,
    [`E2E_${randomBytes(7).toString('hex')}`, nombre, vigente],
  );
  return rows[0].area_id;
}

export async function crearPersonaPrueba(pool: Pool = obtenerPool(), documento?: string) {
  const dni = documento ?? String(10_000_000 + Number.parseInt(randomBytes(4).toString('hex'), 16) % 90_000_000);
  const { rows } = await pool.query<{ id_persona: string }>(
    `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`, [dni],
  );
  const personaId = rows[0].id_persona;
  await pool.query(`INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo)
    VALUES ($1, 'Ana', 'Quispe Ramos', 'Ana Quispe Ramos')`, [personaId]);
  return { personaId, dni };
}

export async function crearCuentaPrueba(
  pool: Pool = obtenerPool(),
  documento?: string,
  codigoRol = 'CIUDADANO',
) {
  const persona = await crearPersonaPrueba(pool, documento);
  const areaId = await crearAreaPrueba('Mesa E2E', true, pool);
  const sufijo = randomBytes(8).toString('hex');
  const passwordHash = await argon2.hash(randomBytes(24).toString('base64url'), { type: argon2.argon2id });
  const { rows } = await pool.query<{ id_usuario: string }>(
    `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash)
     VALUES ($1, $2, $3, $4) RETURNING id_usuario`,
    [persona.personaId, `e2e_${sufijo}`, `e2e_${sufijo}@example.test`, passwordHash],
  );
  const usuarioId = rows[0].id_usuario;
  await pool.query('INSERT INTO sigd_auth.perfil_usuario (id_usuario, area_id) VALUES ($1, $2)', [usuarioId, areaId]);
  const rol = await pool.query<{ rol_id: string }>(
    'SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = $1 AND vigente', [codigoRol],
  );
  if (rol.rows.length !== 1) throw new Error(`Falta el rol canónico ${codigoRol} en las migraciones E2E.`);
  await pool.query('INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id) VALUES ($1, $2, $3)',
    [usuarioId, rol.rows[0].rol_id, areaId]);
  return { ...persona, usuarioId, areaId };
}

export async function crearSesionPrueba(usuarioId: string, pool: Pool = obtenerPool(), rol = 'ESTUDIANTE'): Promise<string> {
  const sid = randomBytes(32).toString('hex');
  await pool.query(`INSERT INTO sigd_auth.sesion_usuario (id_usuario, refresh_token, expira_en)
    VALUES ($1, $2, now() + interval '1 hour')`, [usuarioId, sid]);
  return firmarTokenAcceso({ sub: usuarioId, sid, roles: [rol] });
}

export async function crearTipoTramitePrueba(pool: Pool = obtenerPool()): Promise<string> {
  const { rows } = await pool.query<{ tipo_tramite_id: string }>(
    `INSERT INTO sigd_doc.tipo_tramite_tupa (codigo, denominacion, unidad_organica)
     VALUES ($1, 'Solicitud de certificado estudiantil', 'Mesa E2E') RETURNING tipo_tramite_id`,
    [`E2E_${randomBytes(8).toString('hex')}`],
  );
  return rows[0].tipo_tramite_id;
}

export async function crearCargaConfirmadaPrueba(usuarioId: string, hash: string, pool: Pool = obtenerPool()) {
  const storagePath = `e2e/${usuarioId}/${randomUUID()}.pdf`;
  const documento = { nombreArchivo: 'certificado.pdf', contentType: 'application/pdf',
    tamanoBytes: 245_760, hashSha256: hash, storagePath };
  await pool.query(`INSERT INTO sigd_doc.carga_documento
    (usuario_id, nombre_archivo, tamano_bytes, sha256, s3_bucket, s3_key, estado)
    VALUES ($1, $2, $3, $4, 'sigd-e2e', $5, 'CONFIRMADO')`,
    [usuarioId, documento.nombreArchivo, documento.tamanoBytes, hash, storagePath]);
  return documento;
}
