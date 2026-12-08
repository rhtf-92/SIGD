import 'dotenv/config';
import type { Pool } from 'pg';
import { crearPool } from '../database.js';
import { Argon2Service } from '../domains/identicore/argon2.service.js';

function exigirEnvNoVacia(env: NodeJS.ProcessEnv, clave: string, minimo = 1): string {
  const valor = (env[clave] ?? '').trim();
  if (valor.length < minimo) {
    throw new Error(
      `[BOOTSTRAP_ADMIN] Falta variable obligatoria ${clave} (mínimo ${minimo} caracteres).`,
    );
  }
  return valor;
}

export async function bootstrapSuperadmin(pool: Pool, env: NodeJS.ProcessEnv = process.env): Promise<{
  idUsuario: string;
  usuario: string;
  creadoNuevo: boolean;
}> {
  const usuario = exigirEnvNoVacia(env, 'BOOTSTRAP_ADMIN_USER', 4);
  const correo = exigirEnvNoVacia(env, 'BOOTSTRAP_ADMIN_EMAIL', 5);
  const password = exigirEnvNoVacia(env, 'BOOTSTRAP_ADMIN_PASSWORD', 12);
  const dni = exigirEnvNoVacia(env, 'BOOTSTRAP_ADMIN_DNI', 8);
  const nombreCompleto = exigirEnvNoVacia(env, 'BOOTSTRAP_ADMIN_NOMBRE', 3);

  if (!/^\d{8}$/.test(dni)) {
    throw new Error('[BOOTSTRAP_ADMIN] BOOTSTRAP_ADMIN_DNI debe contener exactamente 8 dígitos.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
    throw new Error('[BOOTSTRAP_ADMIN] BOOTSTRAP_ADMIN_EMAIL no tiene formato de correo válido.');
  }

  const partes = nombreCompleto.split(/\s+/);
  const nombres = partes.slice(0, Math.max(1, Math.ceil(partes.length / 2))).join(' ');
  const apellidos = partes.slice(Math.max(1, Math.ceil(partes.length / 2))).join(' ') || 'Institucional';

  const passwordHash = await Argon2Service.hash(password, {
    type: 2,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');

    const existenteRes = await cliente.query<{ id_usuario: string }>(
      'SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario = $1 LIMIT 1',
      [usuario],
    );
    const creadoNuevo = (existenteRes.rowCount ?? 0) === 0;

    const areaRes = await cliente.query<{ area_id: string }>(
      `SELECT area_id::text FROM sigd_org.area WHERE codigo = 'DIR' AND vigente = true LIMIT 1`,
    );
    if (!areaRes.rows[0]) {
      throw new Error("[BOOTSTRAP_ADMIN] No existe el área raíz 'DIR' en sigd_org.area. Ejecute primero npm run migrate:prod.");
    }
    const areaDirId = areaRes.rows[0].area_id;

    const rolRes = await cliente.query<{ rol_id: string }>(
      `SELECT rol_id::text
         FROM sigd_org.rol_sistema
        WHERE codigo IN ('SUPERADMINISTRADOR', 'ADMINISTRADOR')
        ORDER BY CASE WHEN codigo = 'SUPERADMINISTRADOR' THEN 0 ELSE 1 END ASC
        LIMIT 1`,
    );
    if (!rolRes.rows[0]) {
      throw new Error('[BOOTSTRAP_ADMIN] No se encontró rol SUPERADMINISTRADOR ni ADMINISTRADOR en sigd_org.rol_sistema.');
    }
    const rolId = rolRes.rows[0].rol_id;

    const personaRes = await cliente.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (tipo, id_documento)
       VALUES ('NATURAL', $1)
       ON CONFLICT (tipo, id_documento) DO UPDATE
         SET id_documento = EXCLUDED.id_documento
       RETURNING id_persona::text`,
      [dni],
    );
    const idPersona = personaRes.rows[0].id_persona;

    await cliente.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, $2, $3, $4, $5)
       ON CONFLICT (id_persona) DO UPDATE
         SET nombres = EXCLUDED.nombres,
             apellidos = EXCLUDED.apellidos,
             nombre_completo = EXCLUDED.nombre_completo,
             correo = EXCLUDED.correo`,
      [idPersona, nombres, apellidos, nombreCompleto, correo],
    );

    const cuentaRes = await cliente.query<{ id_usuario: string }>(
      `INSERT INTO sigd_auth.cuenta_usuario (
         id_persona, usuario, correo, password_hash, condicion_actor, estado_cuenta, activo
       ) VALUES ($1::uuid, $2, $3, $4, 'INTERNO', 'ACTIVA', true)
       ON CONFLICT (usuario) DO UPDATE
         SET password_hash = EXCLUDED.password_hash,
             correo = EXCLUDED.correo,
             estado_cuenta = 'ACTIVA',
             activo = true,
             id_persona = EXCLUDED.id_persona
       RETURNING id_usuario::text`,
      [idPersona, usuario, correo, passwordHash],
    );
    const idUsuario = cuentaRes.rows[0].id_usuario;

    const urEx = await cliente.query<{ id_usuario_rol: string }>(
      `SELECT id_usuario_rol::text
         FROM sigd_org.usuario_rol
        WHERE id_usuario = $1::uuid AND rol_id = $2::uuid`,
      [idUsuario, rolId],
    );
    if (!urEx.rows[0]) {
      await cliente.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
         VALUES ($1::uuid, $2::uuid, $3::uuid, now())`,
        [idUsuario, rolId, areaDirId],
      );
    }

    const tvRes = await cliente.query<{ id_tipo_vinculo: number }>(
      `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = 'ADMINISTRATIVO' LIMIT 1`,
    );
    let idVinculo: string | null = null;
    if (tvRes.rows[0]) {
      const vEx = await cliente.query<{ id_vinculo: string }>(
        `SELECT id_vinculo::text FROM sigd_auth.vinculo_institucional
          WHERE id_persona = $1::uuid AND id_tipo_vinculo = $2 LIMIT 1`,
        [idPersona, tvRes.rows[0].id_tipo_vinculo],
      );
      if (vEx.rows[0]) {
        idVinculo = vEx.rows[0].id_vinculo;
      } else {
        const insV = await cliente.query<{ id_vinculo: string }>(
          `INSERT INTO sigd_auth.vinculo_institucional (
             id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, fuente_verificacion, motivo_registro
           ) VALUES ($1::uuid, $2, 'ACTIVO', now(), true, 'BOOTSTRAP_PRODUCCION', 'Alta inicial de superadministrador institucional')
           RETURNING id_vinculo::text`,
          [idPersona, tvRes.rows[0].id_tipo_vinculo],
        );
        idVinculo = insV.rows[0].id_vinculo;
      }
    }

    const habEx = await cliente.query<{ habilitacion_id: string }>(
      `SELECT habilitacion_id::text
         FROM sigd_org.habilitacion_institucional
        WHERE id_usuario = $1::uuid AND rol_id = $2::uuid AND estado = 'ACTIVA'`,
      [idUsuario, rolId],
    );
    if (!habEx.rows[0]) {
      await cliente.query(
        `INSERT INTO sigd_org.habilitacion_institucional (
           id_persona, id_usuario, id_vinculo_origen, rol_id, area_id,
           facultades, ambito_delegado, estado, fecha_inicio, motivo
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
           '[]'::jsonb, '{"ambito":"GLOBAL_TECNICO"}'::jsonb, 'ACTIVA', now(),
           'Alta inicial de administrador técnico del sistema'
         )`,
        [idPersona, idUsuario, idVinculo, rolId, areaDirId],
      );
    }

    const poRes = await cliente.query<{ perfil_id: number }>(
      `SELECT perfil_id FROM sigd_org.perfil_operativo WHERE codigo = 'ADMINISTRADOR_SIGD' LIMIT 1`,
    );
    if (poRes.rows[0]) {
      const apoEx = await cliente.query<{ id_asignacion_perfil: string }>(
        `SELECT id_asignacion_perfil::text
           FROM sigd_org.asignacion_perfil_operativo
          WHERE id_usuario = $1::uuid AND perfil_id = $2 AND estado = 'ACTIVO'`,
        [idUsuario, poRes.rows[0].perfil_id],
      );
      if (!apoEx.rows[0]) {
        await cliente.query(
          `INSERT INTO sigd_org.asignacion_perfil_operativo (
             id_usuario, perfil_id, area_id, scope, estado,
             tipo_documento_sustento, numero_documento_sustento, alcance, vigente_desde
           ) VALUES (
             $1::uuid, $2, NULL, 'GLOBAL_TECNICO', 'ACTIVO',
             'OTRO', 'BOOTSTRAP-ADMIN-INIT', '{"produccion":true}'::jsonb, now()
           )`,
          [idUsuario, poRes.rows[0].perfil_id],
        );
      }
    }

    await cliente.query('COMMIT');
    return { idUsuario, usuario, creadoNuevo };
  } catch (error) {
    await cliente.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    cliente.release();
  }
}

const esDirecto =
  process.argv[1]?.endsWith('bootstrap-superadmin.ts') ||
  process.argv[1]?.endsWith('bootstrap-superadmin.js');

if (esDirecto) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('[BOOTSTRAP_ADMIN] DATABASE_URL es obligatoria.');
    process.exit(1);
  }
  const pool = crearPool(databaseUrl);
  bootstrapSuperadmin(pool)
    .then((res) => {
      console.log(
        `[BOOTSTRAP_ADMIN] Cuenta '${res.usuario}' (${res.creadoNuevo ? 'creada' : 'actualizada de forma idempotente'}) con ID ${res.idUsuario}.`,
      );
    })
    .catch((err) => {
      console.error('[BOOTSTRAP_ADMIN] Error:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
