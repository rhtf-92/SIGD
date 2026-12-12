import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  detectarComandosTransaccionalesNivelSuperior,
  validarEstructuraTransaccional,
} from '../../../../src/db/migrate.js';
import {
  registrarVinculoPendiente,
  validarVinculoInstitucional,
  cambiarEstadoVinculoInstitucional,
  obtenerResumenIdentidadParaAuth,
  registrarVinculoSchema,
} from '../../../../src/domains/identicore/identidadInstitucional.service.js';
import { RegistroCiudadanoService } from '../../../../src/domains/identicore/registroCiudadano.service.js';
import type { UbigeoService } from '../../../../src/domains/identicore/ubigeo.service.js';
import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';
import { listarContextosDisponibles } from '../../../../src/core/auth/contexto.service.js';
import { crearUsuariosAdminService } from '../../../../src/domains/organicore/usuariosAdmin.service.js';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PERSONA_ID = '55555555-5555-4555-8555-555555555555';
const ADMIN_ID = '99999999-9999-4999-8999-999999999999';
const ADMIN_PERSONA_ID = '66666666-6666-4666-8666-666666666666';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';
const VINCULO_ID = '22222222-2222-4222-8222-222222222222';
const CAP_ID = '33333333-3333-4333-8333-333333333333';

describe('R2.1 — Identidad Institucional Controlada y Candidata Migración 41', () => {
  const prevFlag = process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
  afterEach(() => {
    if (prevFlag === undefined) {
      delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    } else {
      process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = prevFlag;
    }
  });
  it('la migración candidata 41 y su reversión cumplen reglas DDL y no otorgan INTERNO_VALIDADO por defecto ni POSTULANTE', () => {
    const rutaAplicada = path.resolve(process.cwd(), 'migraciones/41_sigd_auth_vinculo_institucional.sql');
    const rutaPendiente = path.resolve(process.cwd(), 'migraciones/pendientes/41_sigd_auth_vinculo_institucional.sql');
    const mig41 = fs.readFileSync(
      fs.existsSync(rutaAplicada) ? rutaAplicada : rutaPendiente,
      'utf8',
    );
    const rev41 = fs.readFileSync(
      path.resolve(process.cwd(), 'migraciones_reversion/reversion_41_sigd_auth_vinculo_institucional.sql'),
      'utf8',
    );

    expect(() => validarEstructuraTransaccional(mig41, '41_sigd_auth_vinculo_institucional.sql')).not.toThrow();
    expect(detectarComandosTransaccionalesNivelSuperior(mig41)).toEqual([]);
    expect(detectarComandosTransaccionalesNivelSuperior(rev41)).toEqual([]);

    expect(mig41).toContain("DEFAULT 'SIN_CLASIFICAR'");
    expect(mig41).not.toContain("DEFAULT 'INTERNO_VALIDADO'");
    expect(mig41).not.toContain("'POSTULANTE'");
    expect(mig41).not.toMatch(/INSERT INTO sigd_auth\.vinculo_institucional/i);
    expect(mig41).toContain('chk_vinculo_validacion_activa');
    expect(mig41).toContain('evidencia_verificada = TRUE');
    expect(mig41).toContain('evidencia_verificada_por IS NOT NULL');
    expect(mig41).toContain('evidencia_verificada_en IS NOT NULL');
    expect(mig41).toContain('chk_vinculo_docente_contratado_fin');
  });

  it('rechaza POSTULANTE y exige fechaFin en DOCENTE_CONTRATADO', async () => {
    const pool = { query: vi.fn(), connect: vi.fn() } as unknown as Pool;
    await expect(
      registrarVinculoPendiente(pool, USER_ID, { tipoVinculo: 'POSTULANTE' }, ADMIN_ID),
    ).rejects.toMatchObject({ status: 422, code: 'POSTULANTE_ES_CIUDADANO_EXTERNO' });

    const parsedDocContratado = registrarVinculoSchema.safeParse({
      tipoVinculo: 'DOCENTE_CONTRATADO',
      programaCodigo: 'DSI',
    });
    expect(parsedDocContratado.success).toBe(false);
  });

  it('sin Migración 41 aplicada nunca devuelve INTERNO_VALIDADO por defecto y bloquea mutaciones con 503 controlado', async () => {
    const pool = {
      query: vi.fn().mockResolvedValue({ rows: [{ tabla_vinculo: null, col_membresia: false }], rowCount: 1 }),
      connect: vi.fn(),
    } as unknown as Pool;

    const resumenDirectorSinValidar = await obtenerResumenIdentidadParaAuth(pool, USER_ID, ['DIRECTOR'], false);
    expect(resumenDirectorSinValidar.esquemaMigrado).toBe(false);
    expect(resumenDirectorSinValidar.tipoMembresia).toBe('SIN_CLASIFICAR');
    expect(resumenDirectorSinValidar.casillaElegible).toBe(false);

    const resumenCiudadano = await obtenerResumenIdentidadParaAuth(pool, USER_ID, ['CIUDADANO'], false);
    expect(resumenCiudadano.tipoMembresia).toBe('EXTERNO_PORTAL');
    expect(resumenCiudadano.portalRecomendado).toBe('PORTAL_EXTERNO');

    await expect(
      registrarVinculoPendiente(pool, USER_ID, { tipoVinculo: 'ESTUDIANTE', programaCodigo: 'DSI' }, ADMIN_ID),
    ).rejects.toMatchObject({ status: 503, code: 'MIGRACION_41_PENDIENTE' });
  });

  it('flujo completo: registra PENDIENTE_VALIDACION, valida ACTIVO (-> INTERNO_VALIDADO) y cesa con Política B sin DELETE', async () => {
    const sqlEjecutados: string[] = [];
    const clientQuery = vi.fn(async (sql: string) => {
      sqlEjecutados.push(sql);
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('AS tabla_vinculo')) return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
      if (sql.includes('AS misma_institucion')) return { rows: [{ id_persona: ADMIN_PERSONA_ID, misma_institucion: true }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('id_persona::text')) {
        return { rows: [{ id_usuario: USER_ID, id_persona: PERSONA_ID, activo: true, institucion_id: INST_ID }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_org.institucion')) return { rows: [{ institucion_id: INST_ID }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.persona WHERE id_persona')) return { rows: [{ id_persona: PERSONA_ID }], rowCount: 1 };
      if (sql.includes('INSERT INTO sigd_auth.vinculo_institucional')) {
        return {
          rows: [{
            vinculo_id: VINCULO_ID,
            id_persona: PERSONA_ID,
            institucion_id: INST_ID,
            tipo_vinculo: 'DOCENTE_CONTRATADO',
            estado: 'PENDIENTE_VALIDACION',
            programa_codigo: 'DSI',
            codigo_matricula_o_modular: null,
            fecha_inicio: '2026-03-01T00:00:00Z',
            fecha_fin: '2026-12-31T23:59:59Z',
            fecha_cese: null,
            motivo_cese: null,
            validado_por: null,
            validado_en: null,
            fuente_validacion: null,
            documento_sustento: null,
            evidencia_verificada: false,
            evidencia_referencia: null,
            evidencia_verificada_por: null,
            evidencia_verificada_en: null,
            observaciones: null,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_auth.vinculo_institucional') && sql.includes('FOR UPDATE')) {
        return {
          rows: [{
            vinculo_id: VINCULO_ID,
            id_persona: PERSONA_ID,
            institucion_id: INST_ID,
            tipo_vinculo: 'DOCENTE_CONTRATADO',
            estado: 'PENDIENTE_VALIDACION',
            programa_codigo: 'DSI',
            fecha_inicio: '2026-03-01T00:00:00Z',
            fecha_fin: '2099-12-31T23:59:59Z',
            evidencia_verificada: true,
            evidencia_referencia: 'Resolución verificada',
            evidencia_verificada_por: ADMIN_ID,
            evidencia_verificada_en: '2026-11-25T12:50:00Z',
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('UPDATE sigd_auth.vinculo_institucional') && sql.includes("estado = 'ACTIVO'")) {
        return {
          rows: [{
            vinculo_id: VINCULO_ID,
            id_persona: PERSONA_ID,
            institucion_id: INST_ID,
            tipo_vinculo: 'DOCENTE_CONTRATADO',
            estado: 'ACTIVO',
            programa_codigo: 'DSI',
            codigo_matricula_o_modular: null,
            fecha_inicio: '2026-03-01T00:00:00Z',
            fecha_fin: '2099-12-31T23:59:59Z',
            fecha_cese: null,
            motivo_cese: null,
            validado_por: ADMIN_ID,
            validado_en: '2026-11-25T13:00:00Z',
            fuente_validacion: 'RRHH_ADMINISTRACION',
            documento_sustento: 'RD N° 015-2026-IESTP-SUIZA',
            evidencia_verificada: true,
            evidencia_referencia: 'Resolución verificada',
            evidencia_verificada_por: ADMIN_ID,
            evidencia_verificada_en: '2026-11-25T12:50:00Z',
            observaciones: null,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('UPDATE sigd_auth.vinculo_institucional') && sql.includes('SET estado = $3')) {
        return {
          rows: [{
            vinculo_id: VINCULO_ID,
            id_persona: PERSONA_ID,
            institucion_id: INST_ID,
            tipo_vinculo: 'DOCENTE_CONTRATADO',
            estado: 'CESADO',
            programa_codigo: 'DSI',
            codigo_matricula_o_modular: null,
            fecha_inicio: '2026-03-01T00:00:00Z',
            fecha_fin: '2099-12-31T23:59:59Z',
            fecha_cese: '2026-11-25T13:10:00Z',
            motivo_cese: 'Término contractual',
            validado_por: ADMIN_ID,
            validado_en: '2026-11-25T13:00:00Z',
            fuente_validacion: 'RRHH_ADMINISTRACION',
            documento_sustento: 'RD N° 015-2026-IESTP-SUIZA',
            evidencia_verificada: true,
            evidencia_referencia: 'Resolución verificada',
            evidencia_verificada_por: ADMIN_ID,
            evidencia_verificada_en: '2026-11-25T12:50:00Z',
            observaciones: null,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('SELECT tipo_vinculo') && sql.includes('FROM sigd_auth.vinculo_institucional')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('INSERT INTO sigd_audit.bitacora_auditoria')) {
        return { rows: [{ id_auditoria: '44444444-4444-4444-8444-444444444444' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
        if (sql.includes('AS permisos')) {
          return {
            rows: [{
              roles: ['DIRECTOR'],
              permisos: [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'GLOBAL', areaId: null }],
              unidad_organica_id: null,
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    } as unknown as Pool;

    const creado = await registrarVinculoPendiente(pool, USER_ID, {
      tipoVinculo: 'DOCENTE_CONTRATADO',
      programaCodigo: 'DSI',
      fechaFin: '2099-12-31T23:59:59.000Z',
    }, ADMIN_ID);
    expect(creado.estado).toBe('PENDIENTE_VALIDACION');
    expect(sqlEjecutados.some((s) => s.includes("'SIN_CLASIFICAR'"))).toBe(true);

    const validado = await validarVinculoInstitucional(pool, USER_ID, VINCULO_ID, {
      fuenteValidacion: 'RRHH_ADMINISTRACION',
      documentoSustento: 'RD N° 015-2026-IESTP-SUIZA',
    }, ADMIN_ID);
    expect(validado.estado).toBe('ACTIVO');
    expect(sqlEjecutados.some((s) => s.includes("SET tipo_membresia = 'INTERNO_VALIDADO'"))).toBe(true);

    const cesado = await cambiarEstadoVinculoInstitucional(pool, USER_ID, VINCULO_ID, {
      estado: 'CESADO',
      motivoCese: 'Término contractual',
    }, ADMIN_ID);
    expect(cesado.estado).toBe('CESADO');
    expect(sqlEjecutados.some((s) => s.includes('UPDATE sigd_auth.sesion_usuario'))).toBe(true);
    expect(sqlEjecutados.some((s) => /\bDELETE\s+FROM\b/i.test(s))).toBe(false);
  });

  it('permite activar usuario ESTUDIANTE solo cuando existe vínculo institucional ACTIVO validado y revoca sesiones en revocarCapacidad', async () => {
    let tieneVinculo = false;
    const queries: string[] = [];
    const clientQuery = vi.fn(async (sql: string) => {
      queries.push(sql);
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('to_regclass')) return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario=$1::uuid FOR UPDATE')) {
        return { rows: [{ id_persona: 'p1', activo: false }], rowCount: 1 };
      }
      if (sql.includes("r.codigo NOT IN ('CIUDADANO', 'ESTUDIANTE')")) return { rows: [{ total: 0 }], rowCount: 1 };
      if (sql.includes("r.codigo = 'ESTUDIANTE'")) return { rows: [{ total: 1 }], rowCount: 1 };
      if (sql.startsWith('SELECT cu.id_usuario::text')) return { rows: [{ id: USER_ID, estado: 'ACTIVO' }], rowCount: 1 };
      if (sql.includes('sigd_auth.vinculo_institucional')) return { rows: [{ existe: tieneVinculo }], rowCount: 1 };
      if (sql.includes('FROM sigd_org.usuario_capacidad')) return { rows: [{ id_usuario_capacidad: CAP_ID, id_capacidad: 'c1', area_id: null }], rowCount: 1 };
      if (sql.includes('INSERT INTO sigd_audit.bitacora_auditoria')) return { rows: [{ id_auditoria: 'a1' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const service = crearUsuariosAdminService({ connect: async () => ({ query: clientQuery, release: vi.fn() }) } as unknown as Pool);

    await expect(service.actualizarUsuario(USER_ID, { estado: 'ACTIVO' })).rejects.toMatchObject({
      status: 422,
      code: 'ACTIVACION_SIN_ROLES',
    });

    tieneVinculo = true;
    await expect(service.actualizarUsuario(USER_ID, { estado: 'ACTIVO' })).resolves.toMatchObject({ estado: 'ACTIVO' });

    await service.revocarCapacidad(USER_ID, CAP_ID, ADMIN_ID);
    expect(queries.some((s) => s.includes('UPDATE sigd_auth.sesion_usuario SET revocado_en = now()'))).toBe(true);
  });

  it('suprime contextos operativos cuando DOCENTE_CONTRATADO venció y registra externos/postulantes como EXTERNO_PORTAL', async () => {
    const poolContextos = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('JOIN sigd_org.usuario_rol ur')) {
          return {
            rows: [
              { id_asignacion: 'r1', codigo: 'DOCENTE', nombre: 'Docente', area_id: null, area_codigo: null, area_nombre: null, vigente_desde: '2026-01-01', vigente_hasta: null, activo: true, permisos: [] },
              { id_asignacion: 'r2', codigo: 'ESTUDIANTE', nombre: 'Estudiante', area_id: null, area_codigo: null, area_nombre: null, vigente_desde: '2026-01-01', vigente_hasta: null, activo: true, permisos: [] },
            ],
            rowCount: 2,
          };
        }
        if (sql.includes('to_regclass')) {
          return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('id_persona::text')) {
          return { rows: [{ id_usuario: USER_ID, id_persona: PERSONA_ID, activo: true, institucion_id: INST_ID }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_org.institucion')) {
          return { rows: [{ institucion_id: INST_ID }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_auth.vinculo_institucional v')) {
          // Solo queda vigente ESTUDIANTE; el vínculo DOCENTE_CONTRATADO venció
          return {
            rows: [{
              vinculo_id: VINCULO_ID,
              id_persona: PERSONA_ID,
              institucion_id: INST_ID,
              tipo_vinculo: 'ESTUDIANTE',
              estado: 'ACTIVO',
              programa_codigo: 'DSI',
              codigo_matricula_o_modular: 'M-1',
              fecha_inicio: '2026-01-01T00:00:00Z',
              fecha_fin: null,
              fecha_cese: null,
              motivo_cese: null,
              validado_por: ADMIN_ID,
              validado_en: '2026-02-01T00:00:00Z',
              fuente_validacion: 'SECRETARIA_ACADEMICA',
              documento_sustento: 'Nómina 2026-I',
              evidencia_verificada: true,
              evidencia_referencia: 'Constancia',
              evidencia_verificada_por: ADMIN_ID,
              evidencia_verificada_en: '2026-01-25T00:00:00Z',
              observaciones: null,
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    // Con SIGD_IDENTIDAD_MODELO_ACTIVO=false (predeterminado), la sola existencia del esquema NO restringe globalmente
    delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    const contextosSinActivar = await listarContextosDisponibles(poolContextos, USER_ID);
    expect(contextosSinActivar.map((c) => c.codigo)).toEqual(['DOCENTE', 'ESTUDIANTE']);

    // Al activar explícitamente SIGD_IDENTIDAD_MODELO_ACTIVO=true, suprime contextos cuyo vínculo venció
    process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'true';
    const contextos = await listarContextosDisponibles(poolContextos, USER_ID);
    expect(contextos.map((c) => c.codigo)).toEqual(['ESTUDIANTE']);

    const clientQueries: Array<{ sql: string; params?: unknown[] }> = [];
    const txClientQuery = vi.fn(async (sql: string, params?: unknown[]) => {
      clientQueries.push({ sql, params });
      if (sql.includes('FROM sigd_auth.persona p')) return { rows: [], rowCount: 0 };
      if (sql.includes('INSERT INTO sigd_auth.persona (')) return { rows: [{ id: 'p-ext' }], rowCount: 1 };
      if (sql.includes('INSERT INTO sigd_auth.cuenta_usuario')) return { rows: [{ id: USER_ID }], rowCount: 1 };
      if (sql.includes('FROM sigd_org.institucion')) return { rows: [{ institucion_id: INST_ID }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.usuario_institucion')) return { rows: [{ activo: true }], rowCount: 1 };
      if (sql.includes('FROM sigd_org.rol_sistema')) return { rows: [{ rol_id: 'r-ciu' }], rowCount: 1 };
      if (sql.includes('FROM sigd_org.usuario_rol ur')) return { rows: [{ id_usuario_rol: 'ur-1' }], rowCount: 1 };
      if (sql.includes('INSERT INTO sigd_auth.notificacion_casilla')) return { rows: [{ id: 'cas-1', cvd: 'CVD-CASILLA-11111111', hash_sha256: 'a'.repeat(64) }], rowCount: 1 };
      if (sql.includes('INSERT INTO sigd_audit.evento_outbox')) return { rows: [{ id_evento: 'evt-1' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const poolRegistro = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true }], rowCount: 1 };
        if (sql.includes('information_schema')) {
          return {
            rows: [
              'persona', 'persona_natural', 'persona_juridica', 'cuenta_usuario', 'perfil_usuario', 'consentimiento_datos', 'auditoria_usuarios',
            ].map((table_name) => ({ table_name, column_name: 'id' })),
          };
        }
        return { rows: [{ id: '1' }], rowCount: 1 };
      }),
      connect: vi.fn(async () => ({ query: txClientQuery, release: vi.fn() })),
    } as unknown as Pool;

    vi.spyOn(Argon2Service, 'hashArgon2id').mockResolvedValueOnce('hash-unitario');
    const regService = new RegistroCiudadanoService(poolRegistro, { contieneDistrito: vi.fn().mockResolvedValue(true) } as unknown as UbigeoService);
    await regService.registrarCiudadano({
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '74561239',
      nombres: 'Postulante',
      apellidoPaterno: 'Externo',
      apellidoMaterno: 'Prueba',
      fechaNacimiento: '1999-05-10',
      correo: 'postulante.externo@example.test',
      celular: '999888777',
      password: 'PasswordValida123!',
      consentimientoDatos: true,
      aceptaNotificaciones: true,
      declaracionJuradaAceptada: true,
    }, null);
    expect(
      clientQueries.some((q) => q.sql.includes('INSERT INTO sigd_auth.usuario_institucion') && q.params?.[2] === 'EXTERNO_PORTAL'),
    ).toBe(true);
  });

  it('permite /tramites/mis-expedientes a ESTUDIANTE o cuenta con vínculo institucional ACTIVO sin abrirlo a MESA_PARTES', async () => {
    const crearApp = (roles: string[], conVinculo: boolean) => {
      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('AS permisos')) return { rows: [{ roles, permisos: [] }], rowCount: 1 };
          if (sql.includes('to_regclass')) return { rows: [{ tabla_vinculo: conVinculo ? 'sigd_auth.vinculo_institucional' : null, col_membresia: conVinculo }], rowCount: 1 };
          if (sql.includes('sigd_auth.vinculo_institucional v')) return { rows: [{ existe: conVinculo }], rowCount: 1 };
          if (sql.includes('FROM sigd_auth.cuenta_usuario cuenta')) return { rows: [{ id: 'exp-1', cut: 'EXP-2026-000239' }], rowCount: 1 };
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;
      const app = express();
      app.use('/api/v1', crearRouterTramites(pool));
      app.use(errorMiddleware);
      return app;
    };

    const token = firmarTokenAcceso({ sub: USER_ID, roles: ['ESTUDIANTE'] });
    const resEst = await request(crearApp(['ESTUDIANTE'], false)).get('/api/v1/tramites/mis-expedientes').set('Authorization', `Bearer ${token}`);
    expect(resEst.status).toBe(200);

    const resVinculo = await request(crearApp([], true)).get('/api/v1/tramites/mis-expedientes').set('Authorization', `Bearer ${token}`);
    expect(resVinculo.status).toBe(200);

    const resMp = await request(crearApp(['MESA_PARTES'], false)).get('/api/v1/tramites/mis-expedientes').set('Authorization', `Bearer ${token}`);
    expect(resMp.status).toBe(403);
  });
});
