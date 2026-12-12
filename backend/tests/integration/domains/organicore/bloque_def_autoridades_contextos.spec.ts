import 'dotenv/config';
import express from 'express';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { crearPool } from '../../../../src/database.js';
import { crearUsuariosAdminRouter } from '../../../../src/domains/organicore/usuariosAdmin.routes.js';
import {
  MATRIZ_PROPUESTA_AUTORIDADES_VALIDACION,
  PERMISO_VALIDACION_VINCULO_INSTITUCIONAL,
  validarVinculoInstitucional,
} from '../../../../src/domains/identicore/identidadInstitucional.service.js';
import {
  MATRIZ_REFERENCIA_CARGOS_FACULTADES,
  MatrizFacultadesService,
} from '../../../../src/domains/organicore/matrizFacultades.service.js';
import {
  diagnosticarRequisitosActivacionIdentidad,
  evaluarCoordinacionEncargaturasUnidad,
  tieneAsignacionVigenteEnAreaSiExigible,
  validarCadenaVigenciaContextoInstitucional,
} from '../../../../src/core/auth/vigenciaInstitucional.service.js';
import { listarContextosDisponibles } from '../../../../src/core/auth/contexto.service.js';
import { obtenerAutorizacionCuenta } from '../../../../src/core/auth/auth.guard.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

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

describe('Etapa 2 (Bloques D, E y F) — Autoridades, Facultades y Contextos', () => {
  const prevFlag = process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
  afterEach(() => {
    if (prevFlag === undefined) delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    else process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = prevFlag;
  });

  it('Bloque D: separa ADMIN_USUARIOS de IDENTIDAD_VINCULO_VALIDAR en rutas reales HTTP', async () => {
    const ADMIN_SIN_VAL = '11111111-1111-4111-8111-111111111101';
    const VALIDADOR_SIN_ADMIN = '22222222-2222-4222-8222-222222222202';
    const OBJ_ID = '33333333-3333-4333-8333-333333333303';
    const VINC_ID = '44444444-4444-4444-8444-444444444404';
    const CTX_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const CTX_VAL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

    const mockPool = {
      query: vi.fn(async (_sql: string, params: unknown[] = []) => {
        const sub = String(params[0] ?? '');
        if (sub === ADMIN_SIN_VAL) {
          return {
            rows: [{
              roles: ['ADMINISTRADOR'],
              permisos: [{ codigo: 'ADMIN_USUARIOS', ambito: 'GLOBAL', areaId: null }],
              unidad_organica_id: null,
            }],
            rowCount: 1,
          };
        }
        if (sub === VALIDADOR_SIN_ADMIN) {
          return {
            rows: [{
              roles: ['SECRETARIO'],
              permisos: [{ codigo: PERMISO_VALIDACION_VINCULO_INSTITUCIONAL, ambito: 'AREA', areaId: 'area-sec' }],
              unidad_organica_id: 'area-sec',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(),
    } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use('/api/v1/admin/usuarios', crearUsuariosAdminRouter(mockPool));
    app.use(errorMiddleware);

    const tokAdmin = firmarTokenAcceso({ sub: ADMIN_SIN_VAL, roles: ['ADMINISTRADOR'], ctx: CTX_ADMIN, rol: 'ADMINISTRADOR' });
    const tokValidador = firmarTokenAcceso({ sub: VALIDADOR_SIN_ADMIN, roles: ['SECRETARIO'], ctx: CTX_VAL, rol: 'SECRETARIO' });

    // 1. ADMIN_USUARIOS NO puede validar ni cesar vínculos
    const rAdminValidar = await request(app)
      .post(`/api/v1/admin/usuarios/${OBJ_ID}/vinculos/${VINC_ID}/validar`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ fuenteValidacion: 'RRHH_ADMINISTRACION', documentoSustento: 'RD 001-2026' });
    expect(rAdminValidar.status).toBe(403);
    expect(rAdminValidar.body.code).toBe('AUTORIDAD_VALIDACION_NO_CONFIGURADA');

    const rAdminEstado = await request(app)
      .post(`/api/v1/admin/usuarios/personas/${OBJ_ID}/vinculos/${VINC_ID}/estado`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ estado: 'SUSPENDIDO', motivoCese: 'Suspensión de prueba' });
    expect(rAdminEstado.status).toBe(403);

    // 2. Validador sin ADMIN_USUARIOS NO puede administrar usuarios ni asignar roles
    const rValUsers = await request(app)
      .get('/api/v1/admin/usuarios')
      .set('Authorization', `Bearer ${tokValidador}`);
    expect(rValUsers.status).toBe(403);

    const rValRoles = await request(app)
      .post(`/api/v1/admin/usuarios/${OBJ_ID}/roles`)
      .set('Authorization', `Bearer ${tokValidador}`)
      .send({ rolId: VINC_ID });
    expect(rValRoles.status).toBe(403);

    // 3. El mismo validador SÍ pasa el middleware específico de vínculo (fallará solo en 503/404 del servicio por mockPool)
    const rValVinculoRead = await request(app)
      .get(`/api/v1/admin/usuarios/personas/${OBJ_ID}/vinculos`)
      .set('Authorization', `Bearer ${tokValidador}`);
    expect(rValVinculoRead.status).not.toBe(401);
    expect(rValVinculoRead.status).not.toBe(403);
  });

  it('Bloque D: impide autovalidación con segunda cuenta de la misma persona y aislamiento entre instituciones', async () => {
    const CUENTA_ALT_ACTOR = '11111111-1111-4111-8111-111111111199';
    const PERSONA_MISMA = '55555555-5555-4555-8555-555555555555';
    const CUENTA_OBJETIVO = '11111111-1111-4111-8111-111111111111';
    const INST_1 = '018f9805-51aa-7000-8111-2b00c3f00001';
    const INST_2 = '018f9805-51aa-7000-8111-2b00c3f00099';
    const VINC_ID = '22222222-2222-4222-8222-222222222222';

    const clientQuery = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('AS misma_institucion')) {
        return { rows: [{ id_persona: PERSONA_MISMA, id_documento: '12345678', misma_institucion: true }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_org.institucion')) return { rows: [{ institucion_id: INST_1 }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('institucion_id')) {
        return { rows: [{ id_usuario: CUENTA_OBJETIVO, id_persona: PERSONA_MISMA, activo: true, institucion_id: INST_1 }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.vinculo_institucional')) {
        return {
          rows: [{
            vinculo_id: VINC_ID,
            id_persona: PERSONA_MISMA,
            institucion_id: INST_1,
            tipo_vinculo: 'ESTUDIANTE',
            estado: 'PENDIENTE_VALIDACION',
            evidencia_verificada: true,
            evidencia_referencia: 'Constancia',
            evidencia_verificada_por: '99999999-9999-4999-8999-999999999999',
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
              permisos: [{ codigo: PERMISO_VALIDACION_VINCULO_INSTITUCIONAL, ambito: 'GLOBAL', areaId: null }],
              unidad_organica_id: null,
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    } as unknown as Pool;

    await expect(
      validarVinculoInstitucional(
        mockPool,
        CUENTA_OBJETIVO,
        VINC_ID,
        { fuenteValidacion: 'SECRETARIA_ACADEMICA', documentoSustento: 'RD 005-2026' },
        CUENTA_ALT_ACTOR,
        'USUARIO',
      ),
    ).rejects.toMatchObject({ status: 403, code: 'AUTOVALIDACION_PROHIBIDA' });

    await expect(
      validarVinculoInstitucional(
        mockPool,
        CUENTA_OBJETIVO,
        VINC_ID,
        { fuenteValidacion: 'SECRETARIA_ACADEMICA', documentoSustento: 'RD 005-2026', institucionId: INST_2 },
        CUENTA_ALT_ACTOR,
        'USUARIO',
      ),
    ).rejects.toMatchObject({ status: 403, code: 'ACCESO_ENTRE_INSTITUCIONES_DENEGADO' });

    // Verificar matriz propuesta de autoridades bloqueada como pendiente
    expect(MATRIZ_PROPUESTA_AUTORIDADES_VALIDACION.every((a) => a.concedePermisosAutomaticos === false && a.estadoAprobacion === 'PENDIENTE_APROBACION')).toBe(true);
  });

  it('Bloque E: valida matriz de cargos/facultades, segregación sin herencia ni concesión automática sobre sigd_jacobo_demo', async () => {
    const adminRes = await pool.query<{ id_usuario: string }>(
      `SELECT cu.id_usuario::text
         FROM sigd_auth.cuenta_usuario cu
         JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario AND ur.vigente_hasta IS NULL
         JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.codigo = 'ADMINISTRADOR' AND rs.vigente = TRUE
        WHERE cu.activo = TRUE
        LIMIT 1`,
    );
    const matrizSvc = new MatrizFacultadesService(pool);
    const data = await matrizSvc.obtenerMatrizCargosFacultades(adminRes.rows[0].id_usuario);

    expect(data.reglaSegregacion.cargoNoEquivaleARol).toBe(true);
    expect(data.reglaSegregacion.herenciaJerarquicaAutomatica).toBe(false);
    expect(data.reglaSegregacion.concedePermisosAutomaticos).toBe(false);
    expect(MATRIZ_REFERENCIA_CARGOS_FACULTADES.length).toBe(13);

    const adminTecnico = data.matrizPropuestaVsEfectiva.find((m) => m.codigoPerfil === 'ADMINISTRADOR_TECNICO')!;
    expect(adminTecnico.permisosEfectivosActualesEnRol).not.toContain('RESOLUCION_FIRMAR');
    expect(adminTecnico.permisosEfectivosActualesEnRol).not.toContain(PERMISO_VALIDACION_VINCULO_INSTITUCIONAL);

    const jefeAdm = data.matrizPropuestaVsEfectiva.find((m) => m.codigoPerfil === 'JEFE_UNIDAD_ADMINISTRATIVA')!;
    expect(jefeAdm.permisosEfectivosActualesEnRol.some((p) => p.startsWith('TESORERIA_'))).toBe(false);

    const coord = data.matrizPropuestaVsEfectiva.find((m) => m.codigoPerfil === 'COORDINADOR_ACADEMICO')!;
    expect(coord.alcanceModelo).toBe('PROGRAMA_ESTUDIO');
    expect(data.asignacionesConAutorizacionEfectiva.length).toBe(10);
  });

  it('Bloque F: evalúa vigencia real en PG (asignación finalizada, encargatura futura/vencida/revocada, contradicción y compatibilidad actual)', async () => {
    // 1. Con SIGD_IDENTIDAD_MODELO_ACTIVO=false, los perfiles actuales conservan sus contextos sin bloqueo
    delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    const reqs = await diagnosticarRequisitosActivacionIdentidad(pool);
    expect(reqs.modeloActivadoActual).toBe(false);
    expect(reqs.listoParaActivar).toBe(false);
    expect(reqs.autoridadesValidacionConfiguradas).toBe(0);

    const perfilesActivos = await pool.query<{ id_usuario: string; usuario: string }>(
      `SELECT id_usuario::text, usuario FROM sigd_auth.cuenta_usuario
        WHERE usuario IN ('admin', 'ventanilla.demo', 'operador.demo', 'tesorero.demo', 'director.demo') AND activo = TRUE`,
    );
    expect(perfilesActivos.rowCount).toBe(5);
    for (const u of perfilesActivos.rows) {
      const ctxs = await listarContextosDisponibles(pool, u.id_usuario);
      expect(ctxs.length).toBeGreaterThanOrEqual(1);
      const auth = await obtenerAutorizacionCuenta(pool, u.id_usuario, ctxs[0].idAsignacion);
      expect(auth).not.toBeNull();
      expect(auth?.permisos.length).toBeGreaterThan(0);
    }

    // 2. Pruebas sobre transacciones revertidas de vigencia institucional
    await conTransaccionRevertida(async (client) => {
      const admin = perfilesActivos.rows.find((r) => r.usuario === 'admin')!;
      const areaRes = await client.query<{ area_id: string; institucion_id: string }>(
        `SELECT area_id::text, institucion_id::text FROM sigd_org.area WHERE vigente = TRUE AND codigo = 'ADM' LIMIT 1`,
      );
      const cargoRes = await client.query<{ cargo_id: string }>(
        `SELECT cargo_id::text FROM sigd_org.cargo WHERE vigente = TRUE AND institucion_id = $1::uuid LIMIT 1`,
        [areaRes.rows[0].institucion_id],
      );
      const otroUser = perfilesActivos.rows.find((r) => r.usuario !== 'admin')!;

      // Asignación finalizada invalida su designación/contexto derivado
      const asigFin = await client.query<{ id_asignacion: string }>(
        `INSERT INTO sigd_org.asignacion_personal (institucion_id, id_usuario, cargo_id, area_id, vigente_desde, vigente_hasta)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, now() - interval '10 days', now() - interval '1 hour')
         RETURNING id_asignacion::text`,
        [areaRes.rows[0].institucion_id, otroUser.id_usuario, cargoRes.rows[0].cargo_id, areaRes.rows[0].area_id],
      );
      const respDerivado = await client.query<{ responsable_id: string }>(
        `INSERT INTO sigd_org.unidad_responsable (institucion_id, area_id, id_asignacion, id_usuario, documento_sustento, registrado_por, vigente_desde)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'RD-TEST-F1', $5::uuid, now() - interval '5 days')
         RETURNING responsable_id::text`,
        [areaRes.rows[0].institucion_id, areaRes.rows[0].area_id, asigFin.rows[0].id_asignacion, otroUser.id_usuario, admin.id_usuario],
      );
      const evResp = await validarCadenaVigenciaContextoInstitucional(client, {
        idUsuario: otroUser.id_usuario,
        responsableId: respDerivado.rows[0].responsable_id,
      });
      expect(evResp.valido).toBe(false);
      expect(evResp.codigoBloqueo).toBe('ASIGNACION_FINALIZADA_O_INEXISTENTE');

      process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'true';
      const tieneVigente = await tieneAsignacionVigenteEnAreaSiExigible(client, otroUser.id_usuario, areaRes.rows[0].area_id);
      expect(tieneVigente).toBe(false);

      // Encargatura futura, vencida y revocada no son válidas
      const encFutura = await client.query<{ id: string }>(
        `INSERT INTO sigd_org.unidad_encargatura (
           institucion_id, area_id, id_usuario_encargado, cargo_id, tipo_encargatura,
           motivo_encargatura, documento_sustento, autoridad_autoriza_id, registrado_por,
           fecha_inicio, fecha_fin, estado_registro
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'VACACIONES', 'Futura programada', 'MEMO-F1', $5::uuid, $5::uuid,
           now() + interval '2 days', now() + interval '5 days', 'PROGRAMADA')
         RETURNING encargatura_unidad_id::text AS id`,
        [areaRes.rows[0].institucion_id, areaRes.rows[0].area_id, otroUser.id_usuario, cargoRes.rows[0].cargo_id, admin.id_usuario],
      );
      expect((await validarCadenaVigenciaContextoInstitucional(client, { idUsuario: otroUser.id_usuario, encargaturaUnidadId: encFutura.rows[0].id })).codigoBloqueo).toBe('ENCARGATURA_NO_VIGENTE');

      const encVencida = await client.query<{ id: string }>(
        `INSERT INTO sigd_org.unidad_encargatura (
           institucion_id, area_id, id_usuario_encargado, cargo_id, tipo_encargatura,
           motivo_encargatura, documento_sustento, autoridad_autoriza_id, registrado_por,
           fecha_inicio, fecha_fin, estado_registro
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'LICENCIA', 'Vencida por tiempo', 'MEMO-F2', $5::uuid, $5::uuid,
           now() - interval '5 days', now() - interval '1 hour', 'VIGENTE')
         RETURNING encargatura_unidad_id::text AS id`,
        [areaRes.rows[0].institucion_id, areaRes.rows[0].area_id, otroUser.id_usuario, cargoRes.rows[0].cargo_id, admin.id_usuario],
      );
      expect((await validarCadenaVigenciaContextoInstitucional(client, { idUsuario: otroUser.id_usuario, encargaturaUnidadId: encVencida.rows[0].id })).codigoBloqueo).toBe('ENCARGATURA_NO_VIGENTE');

      const encRevocada = await client.query<{ id: string }>(
        `INSERT INTO sigd_org.unidad_encargatura (
           institucion_id, area_id, id_usuario_encargado, cargo_id, tipo_encargatura,
           motivo_encargatura, documento_sustento, autoridad_autoriza_id, registrado_por,
           fecha_inicio, fecha_fin, revocado_en, revocado_por, estado_registro
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'AUSENCIA_TEMPORAL', 'Revocada antes', 'MEMO-F3', $5::uuid, $5::uuid,
           now() - interval '1 hour', now() + interval '2 days', now(), $5::uuid, 'REVOCADA')
         RETURNING encargatura_unidad_id::text AS id`,
        [areaRes.rows[0].institucion_id, areaRes.rows[0].area_id, otroUser.id_usuario, cargoRes.rows[0].cargo_id, admin.id_usuario],
      );
      expect((await validarCadenaVigenciaContextoInstitucional(client, { idUsuario: otroUser.id_usuario, encargaturaUnidadId: encRevocada.rows[0].id })).codigoBloqueo).toBe('ENCARGATURA_NO_VIGENTE');

      // Contradicción entre unidad_encargatura (vigente) y encargatura_despacho (distinta persona) -> bloquea ambas
      const area2Res = await client.query<{ area_id: string }>(
        `SELECT area_id::text FROM sigd_org.area WHERE vigente = TRUE AND codigo = 'ABAST' LIMIT 1`,
      );
      const area2Id = area2Res.rows[0].area_id;
      const tercerUser = perfilesActivos.rows.find((r) => r.usuario !== 'admin' && r.id_usuario !== otroUser.id_usuario)!;
      await client.query(
        `INSERT INTO sigd_org.unidad_encargatura (
           institucion_id, area_id, id_usuario_encargado, cargo_id, tipo_encargatura,
           motivo_encargatura, documento_sustento, autoridad_autoriza_id, registrado_por,
           fecha_inicio, fecha_fin, estado_registro
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'SUSTITUCION_TEMPORAL', 'Activa unidad', 'MEMO-F4', $5::uuid, $5::uuid,
           now() - interval '1 hour', now() + interval '1 day', 'VIGENTE')`,
        [areaRes.rows[0].institucion_id, area2Id, otroUser.id_usuario, cargoRes.rows[0].cargo_id, admin.id_usuario],
      );
      await client.query(
        `INSERT INTO sigd_org.encargatura_despacho (
           usuario_id, titular_usuario_id, cargo_id, vigente, inicio, fin, institucion_id, area_despacho_id, autoridad_designante_id, motivo_encargatura
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, TRUE, now() - interval '1 hour', now() + interval '1 day', $4::uuid, $5::uuid, $2::uuid, 'Despacho contradictorio de prueba')`,
        [tercerUser.id_usuario, admin.id_usuario, cargoRes.rows[0].cargo_id, areaRes.rows[0].institucion_id, area2Id],
      );
      const coord = await evaluarCoordinacionEncargaturasUnidad(client, {
        areaId: area2Id,
        institucionId: areaRes.rows[0].institucion_id,
      });
      expect(coord.conflictoContradictorio).toBe(true);
    });
  });
});
