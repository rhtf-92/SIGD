import type { Pool } from 'pg';
import { Argon2Service } from '../../domains/identicore/argon2.service.js';
import { crearPool } from '../../database.js';
import { cargarYValidarEntornoLab } from './envLab.js';
import { validarAislamientoLaboratorio } from './labIsolationGuard.js';

export type RolSeedLab =
  | 'ADMINISTRADOR'
  | 'MESA_PARTES'
  | 'ESPECIALISTA'
  | 'SECRETARIO'
  | 'DIRECTOR'
  | 'TESORERIA'
  | 'CIUDADANO';

export type PerfilOperativoSeedLab =
  | 'ADMINISTRADOR_SIGD'
  | 'GESTOR_RECEPCION_DOCUMENTAL'
  | 'GESTOR_AREA_ACADEMICA'
  | 'GESTOR_ADMINISTRATIVO'
  | 'COORDINADOR_UNIDAD'
  | 'SUBDIRECTOR_ACADEMICO'
  | 'APROBADOR_DIRECCION'
  | 'GESTOR_TESORERIA'
  | 'AUDITOR_INSTITUCIONAL'
  | 'CIUDADANO_PORTAL';

export interface CuentaSinteticaLab {
  usuario: string;
  correo: string;
  dni: string;
  nombres: string;
  apellidos: string;
  tipoCuenta: 'INTERNO' | 'EXTERNO';
  rol: RolSeedLab;
  areaCodigo: 'DIR' | 'SDA' | 'MP' | 'TES' | 'SEC_ACAD' | 'CI' | 'COORD_DSI' | 'COORD_PAGR' | 'COORD_MFOR' | null;
  cargoCodigo?: string;
  cargoNombre?: string;
  perfilOperativo?: {
    codigo: PerfilOperativoSeedLab;
    scope: 'AREA' | 'SUBARBOL' | 'INSTITUCIONAL' | 'GLOBAL_TECNICO' | 'PROPIO';
  };
  tipoVinculo?: 'DIRECTIVO' | 'DOCENTE' | 'ADMINISTRATIVO';
  facultadFirmaLab?: boolean;
  passwordEnvVar: string;
  notaBaseline: string;
}

export const CUENTAS_SINTETICAS_LAB: readonly CuentaSinteticaLab[] = [
  {
    usuario: 'admin_tech_lab',
    correo: 'admin.tech.lab@sigd-lab.local',
    dni: '90000001',
    nombres: 'Administrador Técnico',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'ADMINISTRADOR',
    areaCodigo: 'DIR',
    cargoCodigo: 'LAB_ADMIN_TECH',
    cargoNombre: '[LABORATORIO] Administrador Técnico del Sistema',
    perfilOperativo: { codigo: 'ADMINISTRADOR_SIGD', scope: 'GLOBAL_TECNICO' },
    tipoVinculo: 'ADMINISTRATIVO',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_ADMIN_TECH_PASSWORD',
    notaBaseline: 'Administración técnica; sin competencia de firma documental.',
  },
  {
    usuario: 'mesa_partes_lab',
    correo: 'mesa.partes.lab@sigd-lab.local',
    dni: '90000002',
    nombres: 'Operador Mesa de Partes',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'MESA_PARTES',
    areaCodigo: 'MP',
    cargoCodigo: 'LAB_OP_MPV',
    cargoNombre: '[LABORATORIO] Operador de Mesa de Partes',
    perfilOperativo: { codigo: 'GESTOR_RECEPCION_DOCUMENTAL', scope: 'AREA' },
    tipoVinculo: 'ADMINISTRATIVO',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_MESA_PARTES_PASSWORD',
    notaBaseline: 'Radicación, recepción, observación y derivación en MP.',
  },
  {
    usuario: 'especialista_lab',
    correo: 'especialista.lab@sigd-lab.local',
    dni: '90000003',
    nombres: 'Especialista Académico',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'ESPECIALISTA',
    areaCodigo: 'SDA',
    cargoCodigo: 'LAB_ESPECIALISTA',
    cargoNombre: '[LABORATORIO] Especialista de Subdirección Académica',
    perfilOperativo: { codigo: 'GESTOR_AREA_ACADEMICA', scope: 'AREA' },
    tipoVinculo: 'DOCENTE',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_ESPECIALISTA_PASSWORD',
    notaBaseline: 'Redacción y atención técnica en SDA; sin facultad de firma.',
  },
  {
    usuario: 'secretario_lab',
    correo: 'secretario.lab@sigd-lab.local',
    dni: '90000004',
    nombres: 'Secretario Académico',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'SECRETARIO',
    areaCodigo: 'SEC_ACAD',
    cargoCodigo: 'LAB_SECRETARIO',
    cargoNombre: '[LABORATORIO] Secretario Académico',
    perfilOperativo: { codigo: 'GESTOR_ADMINISTRATIVO', scope: 'AREA' },
    tipoVinculo: 'ADMINISTRATIVO',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_SECRETARIO_PASSWORD',
    notaBaseline: 'Gestión secretarial en SEC_ACAD.',
  },
  {
    usuario: 'coord_dsi_lab',
    correo: 'coord.dsi.lab@sigd-lab.local',
    dni: '90000005',
    nombres: 'Coordinador Área DSI',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'ESPECIALISTA',
    areaCodigo: 'COORD_DSI',
    cargoCodigo: 'LAB_COORDINADOR',
    cargoNombre: '[LABORATORIO] Coordinador de Programa DSI',
    perfilOperativo: { codigo: 'COORDINADOR_UNIDAD', scope: 'AREA' },
    tipoVinculo: 'DOCENTE',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_COORD_DSI_PASSWORD',
    notaBaseline: 'Coordinación de área académica ejemplo COORD_DSI.',
  },
  {
    usuario: 'subdirector_lab',
    correo: 'subdirector.lab@sigd-lab.local',
    dni: '90000006',
    nombres: 'Subdirector Académico',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'DIRECTOR',
    areaCodigo: 'SDA',
    cargoCodigo: 'LAB_SUBDIRECTOR',
    cargoNombre: '[LABORATORIO] Subdirector Académico',
    perfilOperativo: { codigo: 'SUBDIRECTOR_ACADEMICO', scope: 'AREA' },
    tipoVinculo: 'DIRECTIVO',
    facultadFirmaLab: true,
    passwordEnvVar: 'LAB_SUBDIRECTOR_PASSWORD',
    notaBaseline: 'Competencia de despacho/firma simulada acotada exclusivamente a SDA.',
  },
  {
    usuario: 'director_lab',
    correo: 'director.lab@sigd-lab.local',
    dni: '90000007',
    nombres: 'Director General',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'DIRECTOR',
    areaCodigo: 'DIR',
    cargoCodigo: 'LAB_DIRECTOR',
    cargoNombre: '[LABORATORIO] Director General',
    perfilOperativo: { codigo: 'APROBADOR_DIRECCION', scope: 'AREA' },
    tipoVinculo: 'DIRECTIVO',
    facultadFirmaLab: true,
    passwordEnvVar: 'LAB_DIRECTOR_PASSWORD',
    notaBaseline: 'Competencia de despacho/firma simulada acotada a DIR.',
  },
  {
    usuario: 'tesorero_lab',
    correo: 'tesorero.lab@sigd-lab.local',
    dni: '90000008',
    nombres: 'Tesorero Institucional',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'TESORERIA',
    areaCodigo: 'TES',
    cargoCodigo: 'LAB_TESORERO',
    cargoNombre: '[LABORATORIO] Tesorero de Oficina de Tesorería',
    perfilOperativo: { codigo: 'GESTOR_TESORERIA', scope: 'AREA' },
    tipoVinculo: 'ADMINISTRATIVO',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_TESORERO_PASSWORD',
    notaBaseline: 'Recaudación, pagos y ejecución en TES.',
  },
  {
    usuario: 'auditor_lab',
    correo: 'auditor.lab@sigd-lab.local',
    dni: '90000009',
    nombres: 'Auditor Interno',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'ADMINISTRADOR',
    areaCodigo: 'DIR',
    cargoCodigo: 'LAB_AUDITOR',
    cargoNombre: '[LABORATORIO] Auditor Institucional (Solo Lectura)',
    perfilOperativo: { codigo: 'AUDITOR_INSTITUCIONAL', scope: 'INSTITUCIONAL' },
    tipoVinculo: 'ADMINISTRATIVO',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_AUDITOR_PASSWORD',
    notaBaseline: 'Supervisión estricta de solo lectura sobre bitácora, trazabilidad y reportes.',
  },
  {
    usuario: 'ciudadano_lab',
    correo: 'ciudadano.lab@sigd-lab.local',
    dni: '90000010',
    nombres: 'Ciudadano Solicitante',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'EXTERNO',
    rol: 'CIUDADANO',
    areaCodigo: null,
    perfilOperativo: { codigo: 'CIUDADANO_PORTAL', scope: 'PROPIO' },
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_CIUDADANO_PASSWORD',
    notaBaseline: 'Administrado externo para Mesa de Partes Virtual y Casilla (BOLA PROPIO).',
  },
  {
    usuario: 'centro_idiomas_lab',
    correo: 'ci.lab@sigd-lab.local',
    dni: '90000011',
    nombres: 'Responsable Centro Idiomas',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'SECRETARIO',
    areaCodigo: 'CI',
    cargoCodigo: 'LAB_RESPONSABLE_CI',
    cargoNombre: '[LABORATORIO] Responsable del Centro de Idiomas',
    perfilOperativo: { codigo: 'GESTOR_AREA_ACADEMICA', scope: 'AREA' },
    tipoVinculo: 'ADMINISTRATIVO',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_CI_PASSWORD',
    notaBaseline: 'Atención especializada del Centro de Idiomas acotada a CI (sin firma directoral).',
  },
  {
    usuario: 'coord_pagr_lab',
    correo: 'coord.pagr.lab@sigd-lab.local',
    dni: '90000012',
    nombres: 'Coordinador Agropecuaria',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'ESPECIALISTA',
    areaCodigo: 'COORD_PAGR',
    cargoCodigo: 'LAB_COORD_PAGR',
    cargoNombre: '[LABORATORIO] Coordinador de Producción Agropecuaria',
    perfilOperativo: { codigo: 'COORDINADOR_UNIDAD', scope: 'AREA' },
    tipoVinculo: 'DOCENTE',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_COORD_PAGR_PASSWORD',
    notaBaseline: 'Atención comercial Ventas Agropecuarias (p2-fila-10, p3-fila-01 a p3-fila-07) en COORD_PAGR.',
  },
  {
    usuario: 'coord_mfor_lab',
    correo: 'coord.mfor.lab@sigd-lab.local',
    dni: '90000013',
    nombres: 'Coordinador Forestal',
    apellidos: '[LABORATORIO]',
    tipoCuenta: 'INTERNO',
    rol: 'ESPECIALISTA',
    areaCodigo: 'COORD_MFOR',
    cargoCodigo: 'LAB_COORD_MFOR',
    cargoNombre: '[LABORATORIO] Coordinador de Manejo Forestal',
    perfilOperativo: { codigo: 'COORDINADOR_UNIDAD', scope: 'AREA' },
    tipoVinculo: 'DOCENTE',
    facultadFirmaLab: false,
    passwordEnvVar: 'LAB_COORD_MFOR_PASSWORD',
    notaBaseline: 'Atención comercial Forestal (Mangos p2-fila-09) asignada a COORD_MFOR en sigd_lab.',
  },
];

export const UNIDADES_ORGANIZACIONALES_REQUERIDAS = [
  'DIR',
  'SDA',
  'MP',
  'TES',
  'SEC_ACAD',
  'CI',
  'COORD_DSI',
  'COORD_PAGR',
  'COORD_MFOR',
] as const;

export async function ejecutarSeedOrganizacionalLab(poolParam?: Pool): Promise<{
  usuariosCreados: string[];
  areasVerificadas: string[];
  asignacionesPersonal: number;
  facultadesLab: number;
}> {
  if (!poolParam) {
    cargarYValidarEntornoLab();
  } else {
    validarAislamientoLaboratorio(process.env);
  }

  for (const cuenta of CUENTAS_SINTETICAS_LAB) {
    const pwd = process.env[cuenta.passwordEnvVar];
    if (!pwd || pwd.trim().length < 8) {
      throw new Error(
        `[SEED_LAB] Falta contraseña de laboratorio '${cuenta.passwordEnvVar}' (mínimo 8 caracteres).`,
      );
    }
  }

  const pool = poolParam ?? crearPool(process.env.DATABASE_URL!);
  const usuariosCreados: string[] = [];
  let asignacionesPersonal = 0;
  let facultadesLab = 0;

  try {
    // 1. Verificar existencia del subárbol organizacional requerido en sigd_lab
    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo
         FROM sigd_org.area
        WHERE codigo = ANY($1::text[])
          AND vigente = true`,
      [UNIDADES_ORGANIZACIONALES_REQUERIDAS],
    );
    const mapaAreas = new Map(areasRes.rows.map((r) => [r.codigo, r.area_id]));
    for (const reqArea of UNIDADES_ORGANIZACIONALES_REQUERIDAS) {
      if (!mapaAreas.has(reqArea)) {
        throw new Error(`[SEED_LAB] Área organizacional requerida no encontrada en sigd_lab: ${reqArea}`);
      }
    }

    for (const cuenta of CUENTAS_SINTETICAS_LAB) {
      const password = process.env[cuenta.passwordEnvVar]!;
      const passwordHash = await Argon2Service.hash(password, {
        type: 2,
        memoryCost: 65536,
        timeCost: 3,
        parallelism: 4,
      });

      const personaRes = await pool.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento)
         VALUES ('NATURAL', $1)
         ON CONFLICT (tipo, id_documento) DO UPDATE
           SET id_documento = EXCLUDED.id_documento
         RETURNING id_persona::text`,
        [cuenta.dni],
      );
      const idPersona = personaRes.rows[0].id_persona;

      const nombreCompleto = `${cuenta.nombres} ${cuenta.apellidos}`.trim();
      await pool.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
         VALUES ($1::uuid, $2, $3, $4, $5)
         ON CONFLICT (id_persona) DO UPDATE
           SET nombres = EXCLUDED.nombres,
               apellidos = EXCLUDED.apellidos,
               nombre_completo = EXCLUDED.nombre_completo,
               correo = EXCLUDED.correo`,
        [idPersona, cuenta.nombres, cuenta.apellidos, nombreCompleto, cuenta.correo],
      );

      const cuentaRes = await pool.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (
           id_persona, usuario, correo, password_hash, condicion_actor, estado_cuenta, activo
         ) VALUES ($1::uuid, $2, $3, $4, $5, 'ACTIVA', true)
         ON CONFLICT (usuario) DO UPDATE
           SET password_hash = EXCLUDED.password_hash,
               correo = EXCLUDED.correo,
               condicion_actor = EXCLUDED.condicion_actor,
               estado_cuenta = 'ACTIVA',
               activo = true,
               id_persona = EXCLUDED.id_persona
         RETURNING id_usuario::text`,
        [idPersona, cuenta.usuario, cuenta.correo, passwordHash, cuenta.tipoCuenta],
      );
      const idUsuario = cuentaRes.rows[0].id_usuario;

      const rolRes = await pool.query<{ rol_id: string }>(
        `SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = $1`,
        [cuenta.rol],
      );
      if (!rolRes.rows[0]) {
        throw new Error(`[SEED_LAB] Rol no encontrado: ${cuenta.rol}`);
      }
      const rolId = rolRes.rows[0].rol_id;
      const areaId = cuenta.areaCodigo ? (mapaAreas.get(cuenta.areaCodigo) ?? null) : null;

      // usuario_rol (línea base compatible con sistema actual)
      const urExist = await pool.query<{ id_usuario_rol: string }>(
        `SELECT id_usuario_rol::text
           FROM sigd_org.usuario_rol
          WHERE id_usuario = $1::uuid AND rol_id = $2::uuid`,
        [idUsuario, rolId],
      );
      if (urExist.rows[0]) {
        await pool.query(
          `UPDATE sigd_org.usuario_rol
              SET area_id = $1::uuid, vigente_hasta = NULL
            WHERE id_usuario_rol = $2::uuid`,
          [areaId, urExist.rows[0].id_usuario_rol],
        );
      } else {
        await pool.query(
          `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
           VALUES ($1::uuid, $2::uuid, $3::uuid, now())`,
          [idUsuario, rolId, areaId],
        );
      }

      // Cargo sintético + perfil_usuario + vínculo + habilitación + asignación_personal
      let cargoId: string | null = null;
      if (cuenta.cargoCodigo && cuenta.cargoNombre && areaId) {
        const cargoRes = await pool.query<{ cargo_id: string }>(
          `INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente)
           VALUES ($1, $2, 'Cargo sintético exclusivo de LABORATORIO (no es nombramiento institucional real)', true)
           ON CONFLICT (codigo) DO UPDATE
             SET nombre = EXCLUDED.nombre,
                 descripcion = EXCLUDED.descripcion,
                 vigente = true
           RETURNING cargo_id::text`,
          [cuenta.cargoCodigo, cuenta.cargoNombre],
        );
        cargoId = cargoRes.rows[0].cargo_id;
      }

      await pool.query(
        `INSERT INTO sigd_auth.perfil_usuario (id_usuario, cargo_id, area_id, firma_electronica_habilitada)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4)
         ON CONFLICT (id_usuario) DO UPDATE
           SET cargo_id = EXCLUDED.cargo_id,
               area_id = EXCLUDED.area_id,
               firma_electronica_habilitada = EXCLUDED.firma_electronica_habilitada,
               actualizado_en = now()`,
        [idUsuario, cargoId, areaId, Boolean(cuenta.facultadFirmaLab)],
      );

      if (cuenta.tipoCuenta === 'INTERNO') {
        let idVinculo: string | null = null;
        if (cuenta.tipoVinculo) {
          const tvRes = await pool.query<{ id_tipo_vinculo: number }>(
            `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = $1`,
            [cuenta.tipoVinculo],
          );
          if (tvRes.rows[0]) {
            const vincEx = await pool.query<{ id_vinculo: string }>(
              `SELECT id_vinculo::text FROM sigd_auth.vinculo_institucional
                WHERE id_persona = $1::uuid AND id_tipo_vinculo = $2`,
              [idPersona, tvRes.rows[0].id_tipo_vinculo],
            );
            if (vincEx.rows[0]) {
              idVinculo = vincEx.rows[0].id_vinculo;
              await pool.query(
                `UPDATE sigd_auth.vinculo_institucional
                    SET estado = 'ACTIVO',
                        vigente_hasta = NULL,
                        verificado = true,
                        fuente_verificacion = 'LABORATORIO_SINTETICO',
                        motivo_registro = '[LABORATORIO] Vínculo sintético de pruebas (no real)'
                  WHERE id_vinculo = $1::uuid`,
                [idVinculo],
              );
            } else {
              const insV = await pool.query<{ id_vinculo: string }>(
                `INSERT INTO sigd_auth.vinculo_institucional (
                   id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, fuente_verificacion, motivo_registro
                 ) VALUES (
                   $1::uuid, $2, 'ACTIVO', now(), true, 'LABORATORIO_SINTETICO', '[LABORATORIO] Vínculo sintético de pruebas (no real)'
                 ) RETURNING id_vinculo::text`,
                [idPersona, tvRes.rows[0].id_tipo_vinculo],
              );
              idVinculo = insV.rows[0].id_vinculo;
            }
          }
        }

        // Habilitación institucional activa requerida por validarEstadoSesionJwt
        const habEx = await pool.query<{ habilitacion_id: string }>(
          `SELECT habilitacion_id::text
             FROM sigd_org.habilitacion_institucional
            WHERE id_usuario = $1::uuid AND rol_id = $2::uuid AND estado = 'ACTIVA'`,
          [idUsuario, rolId],
        );
        if (!habEx.rows[0]) {
          await pool.query(
            `INSERT INTO sigd_org.habilitacion_institucional (
               id_persona, id_usuario, id_vinculo_origen, rol_id, area_id,
               facultades, ambito_delegado, estado, fecha_inicio, motivo
             ) VALUES (
               $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
               '[]'::jsonb, $6::jsonb, 'ACTIVA', now(),
               '[LABORATORIO] Habilitación sintética base M61 (no es nombramiento real)'
             )`,
            [
              idPersona,
              idUsuario,
              idVinculo,
              rolId,
              areaId,
              JSON.stringify({ laboratorio: true, nota: cuenta.notaBaseline }),
            ],
          );
        }

        // Asignación personal en cargo sintético [LABORATORIO]
        if (cargoId && areaId) {
          const apEx = await pool.query<{ id_asignacion: string }>(
            `SELECT id_asignacion::text
               FROM sigd_org.asignacion_personal
              WHERE id_usuario = $1::uuid AND cargo_id = $2::uuid AND area_id = $3::uuid AND estado = 'ACTIVO'`,
            [idUsuario, cargoId, areaId],
          );
          if (!apEx.rows[0]) {
            await pool.query(
              `INSERT INTO sigd_org.asignacion_personal (
                 id_usuario, id_persona, id_vinculo, cargo_id, area_id,
                 vigente_desde, estado, tipo_documento_sustento, numero_documento_sustento, fecha_documento_sustento
               ) VALUES (
                 $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
                 now(), 'ACTIVO', 'MEMORANDO', 'LAB-SINTETICO-2026-000', CURRENT_DATE
               )`,
              [idUsuario, idPersona, idVinculo, cargoId, areaId],
            );
            asignacionesPersonal += 1;
          }
        }

        // Facultad de despacho simulada exclusivamente donde corresponde en el lab
        if (cuenta.facultadFirmaLab && cargoId) {
          const fdEx = await pool.query<{ facultad_id: string }>(
            `SELECT facultad_id::text FROM sigd_org.facultad_despacho
              WHERE usuario_id = $1::uuid AND cargo_id = $2::uuid AND vigente = true`,
            [idUsuario, cargoId],
          );
          if (!fdEx.rows[0]) {
            await pool.query(
              `INSERT INTO sigd_org.facultad_despacho (usuario_id, cargo_id, tipo_resolucion, vigente)
               VALUES ($1::uuid, $2::uuid, NULL, true)`,
              [idUsuario, cargoId],
            );
            facultadesLab += 1;
          }
        }
      }

      // Perfil operativo sintético RBAC-02 (aplica también para CIUDADANO_PORTAL con scope PROPIO)
      if (cuenta.perfilOperativo) {
        const poRes = await pool.query<{ perfil_id: number }>(
          `SELECT perfil_id FROM sigd_org.perfil_operativo WHERE codigo = $1`,
          [cuenta.perfilOperativo.codigo],
        );
        if (poRes.rows[0]) {
          const apoEx = await pool.query<{ id_asignacion_perfil: string }>(
            `SELECT id_asignacion_perfil::text
               FROM sigd_org.asignacion_perfil_operativo
              WHERE id_usuario = $1::uuid AND perfil_id = $2 AND estado = 'ACTIVO'`,
            [idUsuario, poRes.rows[0].perfil_id],
          );
          if (!apoEx.rows[0]) {
            const areaDestino =
              cuenta.perfilOperativo.scope === 'GLOBAL_TECNICO' ||
              cuenta.perfilOperativo.scope === 'INSTITUCIONAL' ||
              cuenta.perfilOperativo.scope === 'PROPIO'
                ? null
                : areaId;
            await pool.query(
              `INSERT INTO sigd_org.asignacion_perfil_operativo (
                 id_usuario, perfil_id, area_id, scope, estado,
                 tipo_documento_sustento, numero_documento_sustento, alcance, vigente_desde
               ) VALUES (
                 $1::uuid, $2, $3::uuid, $4, 'ACTIVO',
                 'OTRO', 'LAB-PERFIL-SINTETICO-2026', $5::jsonb, now()
               )`,
              [
                idUsuario,
                poRes.rows[0].perfil_id,
                areaDestino,
                cuenta.perfilOperativo.scope,
                JSON.stringify({ laboratorio: true, esNombramientoReal: false }),
              ],
            );
          }
        }
      }

      usuariosCreados.push(cuenta.usuario);
    }

    console.log(
      `[SEED_LAB] Org y usuarios sintéticos listos: ${usuariosCreados.length} cuentas, ` +
        `${areasRes.rows.length} áreas clave, ${asignacionesPersonal} asignaciones [LABORATORIO], ${facultadesLab} facultades simuladas.`,
    );

    return {
      usuariosCreados,
      areasVerificadas: [...mapaAreas.keys()].sort(),
      asignacionesPersonal,
      facultadesLab,
    };
  } finally {
    if (!poolParam) {
      await pool.end();
    }
  }
}

const esDirecto =
  process.argv[1]?.endsWith('seed-lab-isolated.ts') ||
  process.argv[1]?.endsWith('seed-lab-isolated.js');

if (esDirecto) {
  ejecutarSeedOrganizacionalLab().catch((err) => {
    console.error('[SEED_LAB] Error:', err);
    process.exit(1);
  });
}
