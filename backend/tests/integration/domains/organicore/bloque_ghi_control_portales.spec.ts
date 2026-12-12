import 'dotenv/config';
import type { Pool, PoolClient } from 'pg';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { crearPool } from '../../../../src/database.js';
import {
  evaluarSolicitudAutoridadInicial,
  obtenerResumenIdentidadParaAuth,
  validarVinculoInstitucional,
  verificarElegibilidadCasillaM41,
  esVinculoVigenteEnFecha,
} from '../../../../src/domains/identicore/identidadInstitucional.service.js';
import { crearUsuariosAdminService } from '../../../../src/domains/organicore/usuariosAdmin.service.js';
import { evaluarAlcanceEfectivoMotor } from '../../../../src/domains/organicore/matrizFacultades.service.js';
import {
  diagnosticarRequisitosActivacionIdentidad,
  validarCadenaVigenciaContextoInstitucional,
} from '../../../../src/core/auth/vigenciaInstitucional.service.js';
import { listarContextosDisponibles } from '../../../../src/core/auth/contexto.service.js';

const dbUrl = process.env.DATABASE_URL ?? 'postgresql://postgres:sigd_dev_pass@localhost:5433/sigd_jacobo_demo';
const pool = crearPool(dbUrl);

afterAll(async () => {
  await pool.end();
});

async function conTransaccionRevertida(fn: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

describe('Etapa 3 (Bloques G, H e I) — Autorización, Control de Activación y Portales', () => {
  const prevFlag = process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
  afterEach(() => {
    if (prevFlag === undefined) delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    else process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = prevFlag;
  });

  it('G2 & G3: delimita validación por competencia de área, bloquea EGRESADO/TITULADO/PRACTICANTE, impide autoconcesión de IDENTIDAD_VINCULO_VALIDAR y cierra SUBARBOL_EXPRESO', async () => {
    const SEC_USER = '11111111-1111-4111-8111-111111111110';
    const OBJ_USER = '22222222-2222-4222-8222-222222222220';
    const AREA_SEC = '33333333-3333-4333-8333-333333333330';
    const VINC_ID = '44444444-4444-4444-8444-444444444440';
    const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';

    let tipoVinculoObjetivo = 'DOCENTE_CONTRATADO';
    const mockClient = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM sigd_org.institucion')) return { rows: [{ institucion_id: INST_ID }], rowCount: 1 };
      if (sql.includes('AS misma_institucion')) return { rows: [{ id_persona: '99999999-9999-4999-8999-999999999990', id_documento: '11111111', misma_institucion: true }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('id_persona::text')) {
        return { rows: [{ id_usuario: OBJ_USER, id_persona: '88888888-8888-4888-8888-888888888880', activo: true, institucion_id: INST_ID }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_org.area WHERE area_id')) return { rows: [{ codigo: 'SEC' }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.vinculo_institucional')) {
        return {
          rows: [{
            vinculo_id: VINC_ID,
            id_persona: '88888888-8888-4888-8888-888888888880',
            institucion_id: INST_ID,
            tipo_vinculo: tipoVinculoObjetivo,
            estado: 'PENDIENTE_VALIDACION',
            evidencia_verificada: true,
            evidencia_referencia: 'Constancia',
            evidencia_verificada_por: SEC_USER,
            evidencia_verificada_en: new Date().toISOString(),
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const mockPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
        if (sql.includes('AS permisos')) {
          return {
            rows: [{
              roles: ['SECRETARIO'],
              permisos: [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'AREA', areaId: AREA_SEC }],
              unidad_organica_id: AREA_SEC,
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => ({ query: mockClient, release: vi.fn() })),
    } as unknown as Pool;

    // SEC con competencia en ESTUDIANTE NO puede validar DOCENTE_CONTRATADO
    await expect(
      validarVinculoInstitucional(
        mockPool,
        OBJ_USER,
        VINC_ID,
        { fuenteValidacion: 'SECRETARIA_ACADEMICA', documentoSustento: 'Constancia SEC 01' },
        SEC_USER,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO' });

    // EGRESADO / TITULADO / PRACTICANTE siguen cerrados por política pendiente
    tipoVinculoObjetivo = 'EGRESADO';
    await expect(
      validarVinculoInstitucional(
        mockPool,
        OBJ_USER,
        VINC_ID,
        { fuenteValidacion: 'SECRETARIA_ACADEMICA', documentoSustento: 'Constancia Egreso 01' },
        SEC_USER,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'POLITICA_VINCULO_PENDIENTE_APROBACION' });

    // G3: SUBARBOL_EXPRESO cerrado hasta extensión estructural autorizada; alcances ejecutables OK
    expect(evaluarAlcanceEfectivoMotor('SUBARBOL_EXPRESO').permitido).toBe(false);
    expect(evaluarAlcanceEfectivoMotor('PROGRAMA_ESTUDIO').permitido).toBe(true);
    expect(evaluarAlcanceEfectivoMotor('ACTUACION_ASIGNADA').permitido).toBe(true);

    // G2: ADMIN_USUARIOS no puede inyectar IDENTIDAD_VINCULO_VALIDAR vía actualizarPermisosRol sobre ADMINISTRADOR
    await conTransaccionRevertida(async (client) => {
      const rolesYPerms = await client.query<{ admin_rol_id: string; val_perm_id: string; admin_user_id: string }>(
        `SELECT
           (SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'ADMINISTRADOR' LIMIT 1) AS admin_rol_id,
           (SELECT permiso_id::text FROM sigd_org.permiso_sistema WHERE codigo = 'IDENTIDAD_VINCULO_VALIDAR' LIMIT 1) AS val_perm_id,
           (SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario = 'admin' LIMIT 1) AS admin_user_id`,
      );
      const { admin_rol_id, val_perm_id, admin_user_id } = rolesYPerms.rows[0];
      if (val_perm_id) {
        const svc = crearUsuariosAdminService({
          connect: async () => ({
            query: async (sql: string, params?: unknown[]) => {
              if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
              return client.query(sql, params);
            },
            release: () => {},
          }),
        } as unknown as Pool);
        await expect(
          svc.actualizarPermisosRol(admin_rol_id, [val_perm_id], admin_user_id),
        ).rejects.toMatchObject({ status: 403, code: 'ESCALAMIENTO_AUTORIDAD_VALIDACION_PROHIBIDO' });
      }
    });
  });

  it('H1, H2, H3 & H4: evalúa diagnóstico completo, autoridad inicial y escenarios de SIGD_IDENTIDAD_MODELO_ACTIVO=true en PG sin persistir datos ficticios', async () => {
    delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    const diag = await diagnosticarRequisitosActivacionIdentidad(pool);
    expect(diag.modeloActivadoActual).toBe(false);
    expect(diag.listoParaActivar).toBe(false);
    expect(diag.cuentasAdministrativasTecnicas).toBeGreaterThanOrEqual(1);
    expect(diag.observacionesInformativasNoBloqueantes.some((o) => o.includes('NO bloqueante'))).toBe(true);
    expect(diag.requisitosBloqueantes.some((b) => b.includes('28 unidades'))).toBe(false);

    // H3: Bloquea autoconcesión y rol técnico ADMINISTRADOR en evaluarSolicitudAutoridadInicial
    const adminIds = await pool.query<{ actor_id: string; rol_admin: string; rol_sec: string; otro_user: string }>(
      `SELECT
         (SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario = 'admin' LIMIT 1) AS actor_id,
         (SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'ADMINISTRADOR' LIMIT 1) AS rol_admin,
         (SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'SECRETARIO' LIMIT 1) AS rol_sec,
         (SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario = 'operador.demo' LIMIT 1) AS otro_user`,
    );
    const ids = adminIds.rows[0];
    const autoEval = await evaluarSolicitudAutoridadInicial(pool, {
      actorId: ids.actor_id,
      candidatoUsuarioId: ids.actor_id,
      rolDestinoId: ids.rol_sec,
      documentoAutorizacion: 'R.D. 100-2026',
      autoridadOtorganteId: ids.otro_user,
    });
    expect(autoEval.elegible).toBe(false);
    expect(autoEval.codigoBloqueo).toBe('AUTOVALIDACION_PROHIBIDA');

    const adminRoleEval = await evaluarSolicitudAutoridadInicial(pool, {
      actorId: ids.actor_id,
      candidatoUsuarioId: ids.otro_user,
      rolDestinoId: ids.rol_admin,
      documentoAutorizacion: 'R.D. 100-2026',
      autoridadOtorganteId: ids.actor_id,
    });
    expect(adminRoleEval.elegible).toBe(false);
    expect(adminRoleEval.codigoBloqueo).toBe('ROL_INCOMPATIBLE_AUTORIDAD');

    const validEval = await evaluarSolicitudAutoridadInicial(pool, {
      actorId: ids.actor_id,
      candidatoUsuarioId: ids.otro_user,
      rolDestinoId: ids.rol_sec,
      documentoAutorizacion: 'R.D. 105-2026-SUIZA',
      autoridadOtorganteId: ids.actor_id,
    });
    expect(validEval.elegible).toBe(true);
    expect(validEval.aprobacionEfectivaHabilitada).toBe(false);

    // H4: Simulación en transacción revertida con SIGD_IDENTIDAD_MODELO_ACTIVO=true
    await conTransaccionRevertida(async (client) => {
      process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'true';
      const datos = await client.query<{
        ciudadano_id: string;
        admin_id: string;
        operador_id: string;
        director_id: string;
        area_sec: string;
        cargo_id: string;
        inst_id: string;
      }>(`
        SELECT
          (SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario = 'ciudadano.demo' LIMIT 1) AS ciudadano_id,
          (SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario = 'admin' LIMIT 1) AS admin_id,
          (SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario = 'operador.demo' LIMIT 1) AS operador_id,
          (SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario = 'director.demo' LIMIT 1) AS director_id,
          (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'SEC' LIMIT 1) AS area_sec,
          (SELECT cargo_id::text FROM sigd_org.cargo WHERE vigente = TRUE LIMIT 1) AS cargo_id,
          (SELECT institucion_id::text FROM sigd_org.institucion WHERE activo = TRUE LIMIT 1) AS inst_id
      `);
      const d = datos.rows[0];
      const wrapPool = {
        query: (sql: string, params?: unknown[]) => client.query(sql, params),
      } as unknown as Pool;

      // Externo sin vínculo validado -> sin casillero institucional
      const casillaExterno = await verificarElegibilidadCasillaM41(wrapPool, d.ciudadano_id);
      expect(casillaExterno.permitido).toBe(false);
      expect(casillaExterno.codigoError).toBe('CASILLA_SOLO_INTERNO_VALIDADO');

      // Estudiante validado -> portal personal y casillero habilitado
      const persEstRes = await client.query<{ id_persona: string }>(
        `SELECT id_persona::text FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
        [d.ciudadano_id],
      );
      await client.query(
        `INSERT INTO sigd_auth.vinculo_institucional (
           id_persona, institucion_id, tipo_vinculo, estado, programa_codigo,
           evidencia_verificada, evidencia_referencia, evidencia_verificada_por, evidencia_verificada_en,
           validado_por, validado_en, fuente_validacion, documento_sustento
         ) VALUES ($1::uuid, $2::uuid, 'ESTUDIANTE', 'ACTIVO', 'DSI', TRUE, 'Nómina 2026', $3::uuid, now(), $3::uuid, now(), 'SECRETARIA_ACADEMICA', 'NOMINA-01')`,
        [persEstRes.rows[0].id_persona, d.inst_id, d.admin_id],
      );
      await client.query(
        `UPDATE sigd_auth.usuario_institucion SET tipo_membresia = 'INTERNO_VALIDADO' WHERE id_usuario = $1::uuid`,
        [d.ciudadano_id],
      );
      const resumenEst = await obtenerResumenIdentidadParaAuth(wrapPool, d.ciudadano_id, ['ESTUDIANTE']);
      expect(resumenEst.portalRecomendado).toBe('PORTAL_PERSONAL');
      expect(resumenEst.casillaElegible).toBe(true);

      // Evidencia insuficiente -> nunca se considera vínculo vigente
      expect(
        esVinculoVigenteEnFecha({
          estado: 'ACTIVO',
          fechaInicio: new Date().toISOString(),
          fechaFin: null,
          evidenciaVerificada: false,
          validadoPor: d.admin_id,
          validadoEn: new Date().toISOString(),
        }),
      ).toBe(false);

      // Administrativo con asignación vigente vs asignación finalizada en su área operativa
      const opRolRes = await client.query<{ area_id: string | null }>(
        `SELECT area_id::text FROM sigd_org.usuario_rol
          WHERE id_usuario = $1::uuid AND area_id IS NOT NULL AND vigente_hasta IS NULL LIMIT 1`,
        [d.operador_id],
      );
      const areaOp = opRolRes.rows[0]?.area_id ?? d.area_sec;
      const opPersRes = await client.query<{ id_persona: string }>(
        `SELECT id_persona::text FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
        [d.operador_id],
      );
      await client.query(
        `INSERT INTO sigd_auth.vinculo_institucional (
           id_persona, institucion_id, tipo_vinculo, estado,
           evidencia_verificada, evidencia_referencia, evidencia_verificada_por, evidencia_verificada_en,
           validado_por, validado_en, fuente_validacion, documento_sustento
         ) VALUES ($1::uuid, $2::uuid, 'ADMINISTRATIVO', 'ACTIVO', TRUE, 'Res 01', $3::uuid, now(), $3::uuid, now(), 'RRHH_ADMINISTRACION', 'RD-01')
         ON CONFLICT DO NOTHING`,
        [opPersRes.rows[0].id_persona, d.inst_id, d.admin_id],
      );
      const updAsig = await client.query(
        `UPDATE sigd_org.asignacion_personal SET vigente_hasta = NULL WHERE id_usuario = $1::uuid AND area_id = $2::uuid`,
        [d.operador_id, areaOp],
      );
      if ((updAsig.rowCount ?? 0) === 0) {
        await client.query(
          `INSERT INTO sigd_org.asignacion_personal (institucion_id, id_usuario, cargo_id, area_id, vigente_desde)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, now() - interval '1 day')`,
          [d.inst_id, d.operador_id, d.cargo_id, areaOp],
        );
      }
      const ctxsVig = await listarContextosDisponibles(wrapPool, d.operador_id);
      expect(ctxsVig.some((c) => c.areaId === areaOp)).toBe(true);

      await client.query(
        `UPDATE sigd_org.asignacion_personal SET vigente_hasta = now() - interval '1 minute' WHERE id_usuario = $1::uuid AND area_id = $2::uuid`,
        [d.operador_id, areaOp],
      );
      const ctxsFin = await listarContextosDisponibles(wrapPool, d.operador_id);
      expect(ctxsFin.some((c) => c.areaId === areaOp)).toBe(false);

      // Encargatura futura no genera contexto válido
      const encFut = await client.query<{ id: string }>(
        `INSERT INTO sigd_org.unidad_encargatura (
           institucion_id, area_id, id_usuario_encargado, cargo_id, tipo_encargatura,
           motivo_encargatura, documento_sustento, autoridad_autoriza_id, registrado_por,
           fecha_inicio, fecha_fin, estado_registro
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'VACACIONES', 'Futura H4', 'MEMO-H4', $5::uuid, $5::uuid,
           now() + interval '1 day', now() + interval '3 days', 'PROGRAMADA')
         RETURNING encargatura_unidad_id::text AS id`,
        [d.inst_id, d.area_sec, d.operador_id, d.cargo_id, d.admin_id],
      );
      expect(
        (await validarCadenaVigenciaContextoInstitucional(client, { idUsuario: d.operador_id, encargaturaUnidadId: encFut.rows[0].id })).valido,
      ).toBe(false);
    });
  });
});
