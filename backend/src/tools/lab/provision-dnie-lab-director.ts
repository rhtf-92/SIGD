import { Argon2Service } from '../../domains/identicore/argon2.service.js';
import { crearPool } from '../../database.js';
import { cargarYValidarEntornoLab } from './envLab.js';
import { validarAislamientoLaboratorio } from './labIsolationGuard.js';

const CUENTA_DNIE_LAB = {
  usuario: 'director_dnie_lab',
  correo: 'director.dnie.lab@sigd-lab.local',
  dni: '61006146',
  nombres: 'GERIC ALDAIR',
  apellidos: 'SALAS ORMEÑO',
  nombreCompleto: 'SALAS ORMEÑO GERIC ALDAIR',
  rolCodigo: 'DIRECTOR',
  areaCodigo: 'DIR',
  cargoCodigo: 'LAB_DIRECTOR',
  perfilOperativoCodigo: 'APROBADOR_DIRECCION',
  tipoVinculoCodigo: 'DIRECTIVO',
} as const;

export async function provisionarDirectorDnieLab(): Promise<{
  usuario: string;
  dni: string;
  idUsuario: string;
  idPersona: string;
  areaCodigo: string;
  rolCodigo: string;
  siglaDirAprobada: boolean;
}> {
  cargarYValidarEntornoLab();
  validarAislamientoLaboratorio(process.env);

  const password = process.env.LAB_DNIE_DIRECTOR_PASSWORD?.trim() || 'LabDnieDir#2026!';
  const passwordHash = await Argon2Service.hash(password, {
    type: 2,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  const pool = crearPool(process.env.DATABASE_URL!);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const areaRes = await client.query<{ area_id: string }>(
      `SELECT area_id::text FROM sigd_org.area WHERE codigo = $1 AND vigente = true LIMIT 1`,
      [CUENTA_DNIE_LAB.areaCodigo],
    );
    if (!areaRes.rows[0]) {
      throw new Error(`[LAB_DNIE] No existe el área ${CUENTA_DNIE_LAB.areaCodigo} en sigd_lab.`);
    }
    const areaId = areaRes.rows[0].area_id;

    const rolRes = await client.query<{ rol_id: string }>(
      `SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = $1 LIMIT 1`,
      [CUENTA_DNIE_LAB.rolCodigo],
    );
    if (!rolRes.rows[0]) {
      throw new Error(`[LAB_DNIE] No existe el rol ${CUENTA_DNIE_LAB.rolCodigo} en sigd_lab.`);
    }
    const rolId = rolRes.rows[0].rol_id;

    const cargoRes = await client.query<{ cargo_id: string }>(
      `SELECT cargo_id::text FROM sigd_org.cargo WHERE codigo = $1 LIMIT 1`,
      [CUENTA_DNIE_LAB.cargoCodigo],
    );
    if (!cargoRes.rows[0]) {
      throw new Error(`[LAB_DNIE] No existe el cargo ${CUENTA_DNIE_LAB.cargoCodigo} en sigd_lab.`);
    }
    const cargoId = cargoRes.rows[0].cargo_id;

    const personaRes = await client.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (tipo, id_documento)
       VALUES ('NATURAL', $1)
       ON CONFLICT (tipo, id_documento) DO UPDATE
         SET id_documento = EXCLUDED.id_documento
       RETURNING id_persona::text`,
      [CUENTA_DNIE_LAB.dni],
    );
    const idPersona = personaRes.rows[0].id_persona;

    await client.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, $2, $3, $4, $5)
       ON CONFLICT (id_persona) DO UPDATE
         SET nombres = EXCLUDED.nombres,
             apellidos = EXCLUDED.apellidos,
             nombre_completo = EXCLUDED.nombre_completo,
             correo = EXCLUDED.correo`,
      [
        idPersona,
        CUENTA_DNIE_LAB.nombres,
        CUENTA_DNIE_LAB.apellidos,
        CUENTA_DNIE_LAB.nombreCompleto,
        CUENTA_DNIE_LAB.correo,
      ],
    );

    const cuentaRes = await client.query<{ id_usuario: string }>(
      `INSERT INTO sigd_auth.cuenta_usuario (
         id_persona, usuario, correo, password_hash, condicion_actor, estado_cuenta, activo
       ) VALUES ($1::uuid, $2, $3, $4, 'INTERNO', 'ACTIVA', true)
       ON CONFLICT (usuario) DO UPDATE
         SET id_persona = EXCLUDED.id_persona,
             correo = EXCLUDED.correo,
             password_hash = EXCLUDED.password_hash,
             condicion_actor = 'INTERNO',
             estado_cuenta = 'ACTIVA',
             activo = true
       RETURNING id_usuario::text`,
      [idPersona, CUENTA_DNIE_LAB.usuario, CUENTA_DNIE_LAB.correo, passwordHash],
    );
    const idUsuario = cuentaRes.rows[0].id_usuario;

    // Fecha histórica anterior a director_lab para no desplazar la consulta LIMIT 1 de autoridad principal DIR
    const vigenteBase = '2026-01-01T00:00:00Z';

    const urEx = await client.query<{ id_usuario_rol: string }>(
      `SELECT id_usuario_rol::text FROM sigd_org.usuario_rol WHERE id_usuario = $1::uuid AND rol_id = $2::uuid`,
      [idUsuario, rolId],
    );
    if (urEx.rows[0]) {
      await client.query(
        `UPDATE sigd_org.usuario_rol SET area_id = $1::uuid, vigente_hasta = NULL WHERE id_usuario_rol = $2::uuid`,
        [areaId, urEx.rows[0].id_usuario_rol],
      );
    } else {
      await client.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::timestamptz)`,
        [idUsuario, rolId, areaId, vigenteBase],
      );
    }

    await client.query(
      `INSERT INTO sigd_auth.perfil_usuario (id_usuario, cargo_id, area_id, firma_electronica_habilitada)
       VALUES ($1::uuid, $2::uuid, $3::uuid, true)
       ON CONFLICT (id_usuario) DO UPDATE
         SET cargo_id = EXCLUDED.cargo_id,
             area_id = EXCLUDED.area_id,
             firma_electronica_habilitada = true,
             actualizado_en = now()`,
      [idUsuario, cargoId, areaId],
    );

    let idVinculo: string | null = null;
    const tvRes = await client.query<{ id_tipo_vinculo: number }>(
      `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = $1`,
      [CUENTA_DNIE_LAB.tipoVinculoCodigo],
    );
    if (tvRes.rows[0]) {
      const vincEx = await client.query<{ id_vinculo: string }>(
        `SELECT id_vinculo::text FROM sigd_auth.vinculo_institucional
          WHERE id_persona = $1::uuid AND id_tipo_vinculo = $2`,
        [idPersona, tvRes.rows[0].id_tipo_vinculo],
      );
      if (vincEx.rows[0]) {
        idVinculo = vincEx.rows[0].id_vinculo;
        await client.query(
          `UPDATE sigd_auth.vinculo_institucional
              SET estado = 'ACTIVO', vigente_hasta = NULL, verificado = true,
                  fuente_verificacion = 'LABORATORIO_SINTETICO',
                  motivo_registro = '[LABORATORIO] Cuenta aislada para prueba real DNIe local'
            WHERE id_vinculo = $1::uuid`,
          [idVinculo],
        );
      } else {
        const insV = await client.query<{ id_vinculo: string }>(
          `INSERT INTO sigd_auth.vinculo_institucional (
             id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, fuente_verificacion, motivo_registro
           ) VALUES (
             $1::uuid, $2, 'ACTIVO', $3::timestamptz, true, 'LABORATORIO_SINTETICO',
             '[LABORATORIO] Cuenta aislada para prueba real DNIe local'
           ) RETURNING id_vinculo::text`,
          [idPersona, tvRes.rows[0].id_tipo_vinculo, vigenteBase],
        );
        idVinculo = insV.rows[0].id_vinculo;
      }
    }

    const habEx = await client.query<{ habilitacion_id: string }>(
      `SELECT habilitacion_id::text FROM sigd_org.habilitacion_institucional
        WHERE id_usuario = $1::uuid AND rol_id = $2::uuid AND estado = 'ACTIVA'`,
      [idUsuario, rolId],
    );
    if (!habEx.rows[0]) {
      await client.query(
        `INSERT INTO sigd_org.habilitacion_institucional (
           id_persona, id_usuario, id_vinculo_origen, rol_id, area_id,
           facultades, ambito_delegado, estado, fecha_inicio, motivo
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
           '[]'::jsonb, '{"laboratorio":true,"nota":"Prueba real DNIe local en DIR"}'::jsonb,
           'ACTIVA', $6::timestamptz, '[LABORATORIO] Habilitación DNIe prueba local'
         )`,
        [idPersona, idUsuario, idVinculo, rolId, areaId, vigenteBase],
      );
    }

    const apEx = await client.query<{ id_asignacion: string }>(
      `SELECT id_asignacion::text FROM sigd_org.asignacion_personal
        WHERE id_usuario = $1::uuid AND cargo_id = $2::uuid AND area_id = $3::uuid AND estado = 'ACTIVO'`,
      [idUsuario, cargoId, areaId],
    );
    if (!apEx.rows[0]) {
      await client.query(
        `INSERT INTO sigd_org.asignacion_personal (
           id_usuario, id_persona, id_vinculo, cargo_id, area_id,
           vigente_desde, estado, tipo_documento_sustento, numero_documento_sustento, fecha_documento_sustento
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
           $6::timestamptz, 'ACTIVO', 'MEMORANDO', 'LAB-DNIE-2026-001', '2026-01-01'::date
         )`,
        [idUsuario, idPersona, idVinculo, cargoId, areaId, vigenteBase],
      );
    }

    const fdEx = await client.query<{ facultad_id: string }>(
      `SELECT facultad_id::text FROM sigd_org.facultad_despacho
        WHERE usuario_id = $1::uuid AND cargo_id = $2::uuid AND vigente = true`,
      [idUsuario, cargoId],
    );
    if (!fdEx.rows[0]) {
      await client.query(
        `INSERT INTO sigd_org.facultad_despacho (usuario_id, cargo_id, tipo_resolucion, vigente)
         VALUES ($1::uuid, $2::uuid, NULL, true)`,
        [idUsuario, cargoId],
      );
    }

    const poRes = await client.query<{ perfil_id: number }>(
      `SELECT perfil_id FROM sigd_org.perfil_operativo WHERE codigo = $1 LIMIT 1`,
      [CUENTA_DNIE_LAB.perfilOperativoCodigo],
    );
    if (poRes.rows[0]) {
      const apoEx = await client.query<{ id_asignacion_perfil: string }>(
        `SELECT id_asignacion_perfil::text FROM sigd_org.asignacion_perfil_operativo
          WHERE id_usuario = $1::uuid AND perfil_id = $2 AND estado = 'ACTIVO'`,
        [idUsuario, poRes.rows[0].perfil_id],
      );
      if (!apoEx.rows[0]) {
        await client.query(
          `INSERT INTO sigd_org.asignacion_perfil_operativo (
             id_usuario, perfil_id, area_id, scope, estado,
             tipo_documento_sustento, numero_documento_sustento, alcance, vigente_desde
           ) VALUES (
             $1::uuid, $2, $3::uuid, 'AREA', 'ACTIVO',
             'OTRO', 'LAB-DNIE-PERFIL-2026', '{"laboratorio":true,"esNombramientoReal":false}'::jsonb, $4::timestamptz
           )`,
          [idUsuario, poRes.rows[0].perfil_id, areaId, vigenteBase],
        );
      }
    }

    // Habilitar sigla DIR en sigd_lab para permitir preparar y firmar memorandos desde DIR (sin tocar SDA ni CI)
    await client.query(
      `UPDATE sigd_doc.sigla_documental_area
          SET aprobado_oficial = true,
              observaciones = 'Habilitada en laboratorio para pruebas reales de firma DNIe local (DIR)',
              actualizado_en = now()
        WHERE area_id = $1::uuid`,
      [areaId],
    );

    await client.query('COMMIT');

    return {
      usuario: CUENTA_DNIE_LAB.usuario,
      dni: CUENTA_DNIE_LAB.dni,
      idUsuario,
      idPersona,
      areaCodigo: CUENTA_DNIE_LAB.areaCodigo,
      rolCodigo: CUENTA_DNIE_LAB.rolCodigo,
      siglaDirAprobada: true,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

const esDirecto =
  process.argv[1]?.endsWith('provision-dnie-lab-director.ts') ||
  process.argv[1]?.endsWith('provision-dnie-lab-director.js');

if (esDirecto) {
  provisionarDirectorDnieLab()
    .then((r) => {
      console.log('[LAB_DNIE] Cuenta aprovisionada:', JSON.stringify(r));
    })
    .catch((err) => {
      console.error('[LAB_DNIE] Error:', err);
      process.exit(1);
    });
}
