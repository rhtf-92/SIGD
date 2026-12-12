import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  registrarPersonaConVinculoPendiente,
  verificarEvidenciaVinculo,
  validarVinculoInstitucional,
  cambiarEstadoVinculoInstitucional,
  exigirNoAutoActuacionSobreExpedientePropio,
} from '../../../../src/domains/identicore/identidadInstitucional.service.js';
import { RegistroCiudadanoService } from '../../../../src/domains/identicore/registroCiudadano.service.js';
import type { UbigeoService } from '../../../../src/domains/identicore/ubigeo.service.js';
import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';
import { crearRouterCasilla } from '../../../../src/domains/identicore/casilla.router.js';
import { DestinoCasilla } from '../../../../src/audit/despachador-notificaciones.js';
import type { EventoPendiente } from '../../../../src/audit/outbox-worker.js';
import { ServicioRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.service.js';
import type { RepositorioRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.repository.js';
import { obtenerAutorizacionCuenta } from '../../../../src/core/auth/auth.guard.js';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';
import {
  crearServicioResoluciones,
  type RepositorioProyectoResolucion,
} from '../../../../src/domains/docucore/resoluciones.service.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PERSONA_ID = '55555555-5555-4555-8555-555555555555';
const ADMIN_ID = '99999999-9999-4999-8999-999999999999';
const ADMIN_PERSONA_ID = '66666666-6666-4666-8666-666666666666';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';
const INST_OTRA_ID = '018f9805-51aa-7000-8111-2b00c3f00099';
const VINCULO_1 = '22222222-2222-4222-8222-222222222222';
const VINCULO_2 = '22222222-2222-4222-8222-222222222223';
const EXP_ID = '77777777-7777-4777-8777-777777777777';
const RES_ID = '88888888-8888-4888-8888-888888888888';

describe('Cierre R2.1 e Integración R2.2 — Reglas A1-A5, B3-B4 y Casilla C', () => {
  const prevFlag = process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
  afterEach(() => {
    if (prevFlag === undefined) {
      delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    } else {
      process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = prevFlag;
    }
  });
  it('A1: registra persona sin cuenta ni duplicación de sigd_auth.persona y asocia cuenta posterior sin duplicar ni perder vínculo validado', async () => {
    let existePersona = false;
    const txSql: string[] = [];

    const clientQueryPersona = vi.fn(async (sql: string) => {
      txSql.push(sql);
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM sigd_org.institucion')) return { rows: [{ institucion_id: INST_ID }], rowCount: 1 };
      if (sql.includes('AS misma_institucion')) return { rows: [{ id_persona: ADMIN_PERSONA_ID, misma_institucion: true }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.persona WHERE tipo = $1')) {
        return existePersona ? { rows: [{ id_persona: PERSONA_ID }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (sql.includes('INSERT INTO sigd_auth.persona (')) {
        existePersona = true;
        return { rows: [{ id_persona: PERSONA_ID }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_auth.vinculo_institucional')) {
        return {
          rows: [{
            vinculo_id: VINCULO_1,
            id_persona: PERSONA_ID,
            institucion_id: INST_ID,
            tipo_vinculo: 'ESTUDIANTE',
            estado: 'PENDIENTE_VALIDACION',
            programa_codigo: 'DSI',
            codigo_matricula_o_modular: 'M-2026-10',
            fecha_inicio: '2026-03-01T00:00:00Z',
            fecha_fin: null,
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
      return { rows: [], rowCount: 1 };
    });

    const poolPersona = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) {
          return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => ({ query: clientQueryPersona, release: vi.fn() })),
    } as unknown as Pool;

    const primera = await registrarPersonaConVinculoPendiente(poolPersona, {
      tipoDocumentoCodigo: 'DNI',
      numeroDocumento: '70011223',
      nombres: 'Lucía',
      apellidos: 'Mendoza Ramos',
      vinculo: { tipoVinculo: 'ESTUDIANTE', programaCodigo: 'DSI', codigoMatriculaOModular: 'M-2026-10' },
    }, ADMIN_ID);
    expect(primera.idPersona).toBe(PERSONA_ID);
    expect(primera.personaReutilizada).toBe(false);
    expect(primera.vinculo.idUsuario).toBeNull();

    const segunda = await registrarPersonaConVinculoPendiente(poolPersona, {
      tipoDocumentoCodigo: 'DNI',
      numeroDocumento: '70011223',
      nombres: 'Lucía',
      apellidos: 'Mendoza Ramos',
      vinculo: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'DSI' },
    }, ADMIN_ID);
    expect(segunda.idPersona).toBe(PERSONA_ID);
    expect(segunda.personaReutilizada).toBe(true);
    expect(txSql.filter((s) => s.includes('INSERT INTO sigd_auth.persona ('))).toHaveLength(1);

    // Ahora la misma id_persona registra cuenta ciudadana: reutiliza id_persona y hereda INTERNO_VALIDADO por vínculo ACTIVO previo
    const regQueries: Array<{ sql: string; params?: unknown[] }> = [];
    const txRegClient = vi.fn(async (sql: string, params?: unknown[]) => {
      regQueries.push({ sql, params });
      if (sql.includes('FROM sigd_auth.persona p')) {
        return { rows: [{ id: PERSONA_ID, nombres: 'Lucía', apellidos: 'Mendoza Ramos', correo: null, fecha_nacimiento: '2000-01-01' }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_auth.cuenta_usuario')) return { rows: [{ id: USER_ID }], rowCount: 1 };
      if (sql.includes('FROM sigd_org.institucion')) return { rows: [{ institucion_id: INST_ID }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.vinculo_institucional v')) return { rows: [{ existe: true }], rowCount: 1 };
      if (sql.includes('FROM sigd_auth.usuario_institucion')) return { rows: [{ activo: true }], rowCount: 1 };
      if (sql.includes('FROM sigd_org.rol_sistema')) return { rows: [{ rol_id: 'rol-ciu' }], rowCount: 1 };
      if (sql.includes('FROM sigd_org.usuario_rol ur')) return { rows: [{ id_usuario_rol: 'ur-1' }], rowCount: 1 };
      if (sql.includes('INSERT INTO sigd_auth.notificacion_casilla')) {
        return { rows: [{ id: 'cas-1', cvd: 'CVD-CASILLA-11111111', hash_sha256: 'a'.repeat(64) }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const poolRegistro = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) {
          return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
        }
        if (sql.includes('information_schema')) {
          return {
            rows: ['persona', 'persona_natural', 'persona_juridica', 'cuenta_usuario', 'perfil_usuario', 'consentimiento_datos', 'auditoria_usuarios']
              .map((table_name) => ({ table_name, column_name: 'id' })),
          };
        }
        return { rows: [{ id: '1' }], rowCount: 1 };
      }),
      connect: vi.fn(async () => ({ query: txRegClient, release: vi.fn() })),
    } as unknown as Pool;

    vi.spyOn(Argon2Service, 'hashArgon2id').mockResolvedValueOnce('hash-unitario');
    const regService = new RegistroCiudadanoService(poolRegistro, { contieneDistrito: vi.fn().mockResolvedValue(true) } as unknown as UbigeoService);
    await regService.registrarCiudadano({
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '70011223',
      nombres: 'Lucía',
      apellidoPaterno: 'Mendoza',
      apellidoMaterno: 'Ramos',
      fechaNacimiento: '2000-01-01',
      correo: 'lucia@iestpsuiza.edu.pe',
      celular: '999888777',
      password: 'PasswordValida123!',
      consentimientoDatos: true,
      aceptaNotificaciones: true,
      declaracionJuradaAceptada: true,
    }, null);

    expect(regQueries.some((q) => q.sql.includes('FOR UPDATE OF p'))).toBe(true);
    expect(regQueries.some((q) => q.sql.includes('INSERT INTO sigd_auth.persona_natural'))).toBe(false);
    expect(
      regQueries.some((q) => q.sql.includes('INSERT INTO sigd_auth.usuario_institucion') && q.params?.[2] === 'INTERNO_VALIDADO'),
    ).toBe(true);
  });

  it('A3 y A4: separa evidencia de validación, bloquea ADMIN_USUARIOS sin IDENTIDAD_VINCULO_VALIDAR, autovalidación y cese parcial conserva vínculos restantes', async () => {
    let estadoPermiso: 'SOLO_ADMIN' | 'CON_AUTORIDAD' = 'SOLO_ADMIN';
    let mismaPersona = false;
    let mismaInstitucion = true;
    const queriesTx: Array<{ sql: string; params?: unknown[] }> = [];

    const clientQuery = vi.fn(async (sql: string, params?: unknown[]) => {
      queriesTx.push({ sql, params });
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('AS misma_institucion')) {
        return { rows: [{ id_persona: mismaPersona ? PERSONA_ID : ADMIN_PERSONA_ID, misma_institucion: mismaInstitucion }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('id_persona::text')) {
        return { rows: [{ id_usuario: USER_ID, id_persona: PERSONA_ID, activo: true, institucion_id: INST_ID }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.vinculo_institucional') && sql.includes('FOR UPDATE')) {
        const esVinculoActivo = params?.[0] === VINCULO_2;
        return {
          rows: [{
            vinculo_id: esVinculoActivo ? VINCULO_2 : VINCULO_1,
            id_persona: PERSONA_ID,
            institucion_id: INST_ID,
            tipo_vinculo: 'ADMINISTRATIVO',
            estado: esVinculoActivo ? 'ACTIVO' : 'PENDIENTE_VALIDACION',
            programa_codigo: null,
            codigo_matricula_o_modular: null,
            fecha_inicio: '2026-01-01T00:00:00Z',
            fecha_fin: null,
            evidencia_verificada: esVinculoActivo,
            evidencia_referencia: esVinculoActivo ? 'Constancia' : null,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('SET evidencia_verificada = TRUE')) {
        return {
          rows: [{
            vinculo_id: VINCULO_1,
            id_persona: PERSONA_ID,
            institucion_id: INST_ID,
            tipo_vinculo: 'ADMINISTRATIVO',
            estado: 'PENDIENTE_VALIDACION',
            programa_codigo: null,
            codigo_matricula_o_modular: null,
            fecha_inicio: '2026-01-01T00:00:00Z',
            fecha_fin: null,
            fecha_cese: null,
            motivo_cese: null,
            validado_por: null,
            validado_en: null,
            fuente_validacion: null,
            documento_sustento: null,
            evidencia_verificada: true,
            evidencia_referencia: 'Constancia RRHH-010',
            evidencia_verificada_por: ADMIN_ID,
            evidencia_verificada_en: '2026-11-25T10:00:00Z',
            observaciones: null,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('SET estado = $3')) {
        return {
          rows: [{
            vinculo_id: VINCULO_2,
            id_persona: PERSONA_ID,
            institucion_id: INST_ID,
            tipo_vinculo: 'ADMINISTRATIVO',
            estado: 'CESADO',
            programa_codigo: null,
            codigo_matricula_o_modular: null,
            fecha_inicio: '2026-01-01T00:00:00Z',
            fecha_fin: null,
            fecha_cese: '2026-11-25T12:00:00Z',
            motivo_cese: 'Fin de destaque',
            validado_por: ADMIN_ID,
            validado_en: '2026-02-01T00:00:00Z',
            fuente_validacion: 'RRHH_ADMINISTRACION',
            documento_sustento: 'RD 001',
            evidencia_verificada: true,
            evidencia_referencia: 'Constancia',
            evidencia_verificada_por: ADMIN_ID,
            evidencia_verificada_en: '2026-01-30T00:00:00Z',
            observaciones: null,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('SELECT tipo_vinculo') && sql.includes('FROM sigd_auth.vinculo_institucional')) {
        // Permanece ACTIVO su vínculo de ESTUDIANTE aunque cesó ADMINISTRATIVO
        return { rows: [{ tipo_vinculo: 'ESTUDIANTE' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) {
          return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
        }
        if (sql.includes('AS permisos')) {
          return {
            rows: [{
              roles: estadoPermiso === 'SOLO_ADMIN' ? ['ADMINISTRADOR'] : ['DIRECTOR'],
              permisos: estadoPermiso === 'SOLO_ADMIN'
                ? [{ codigo: 'ADMIN_USUARIOS', ambito: 'GLOBAL', areaId: null }]
                : [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'GLOBAL', areaId: null }],
              unidad_organica_id: null,
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    } as unknown as Pool;

    // Paso 2 evidencia mantiene PENDIENTE_VALIDACION
    const ev = await verificarEvidenciaVinculo(pool, USER_ID, VINCULO_1, {
      evidenciaReferencia: 'Constancia RRHH-010',
    }, ADMIN_ID);
    expect(ev.evidenciaVerificada).toBe(true);
    expect(ev.estado).toBe('PENDIENTE_VALIDACION');

    // ADMIN_USUARIOS sin IDENTIDAD_VINCULO_VALIDAR rechazado
    await expect(
      validarVinculoInstitucional(pool, USER_ID, VINCULO_1, {
        fuenteValidacion: 'RRHH_ADMINISTRACION',
        documentoSustento: 'RD N° 022-2026',
      }, ADMIN_ID),
    ).rejects.toMatchObject({ status: 403, code: 'AUTORIDAD_VALIDACION_NO_CONFIGURADA' });

    // Con autoridad, impide autovalidación y cross-institución
    estadoPermiso = 'CON_AUTORIDAD';
    mismaPersona = true;
    await expect(
      validarVinculoInstitucional(pool, USER_ID, VINCULO_1, {
        fuenteValidacion: 'RRHH_ADMINISTRACION',
        documentoSustento: 'RD N° 022-2026',
      }, ADMIN_ID),
    ).rejects.toMatchObject({ status: 403, code: 'AUTOVALIDACION_PROHIBIDA' });

    mismaPersona = false;
    mismaInstitucion = false;
    await expect(
      validarVinculoInstitucional(pool, USER_ID, VINCULO_1, {
        institucionId: INST_OTRA_ID,
        fuenteValidacion: 'RRHH_ADMINISTRACION',
        documentoSustento: 'RD N° 022-2026',
      }, ADMIN_ID),
    ).rejects.toMatchObject({ status: 403, code: 'ACCESO_ENTRE_INSTITUCIONES_DENEGADO' });

    // A4: Cese parcial conserva ESTUDIANTE y cierra solo roles incompatibles sin revocar sesión si sigue vínculo activo
    mismaInstitucion = true;
    await cambiarEstadoVinculoInstitucional(pool, USER_ID, VINCULO_2, {
      estado: 'CESADO',
      motivoCese: 'Fin de destaque',
    }, ADMIN_ID);

    const cierreRolQuery = queriesTx.find((q) => q.sql.includes('UPDATE sigd_org.usuario_rol ur'));
    expect(cierreRolQuery).toBeDefined();
    const rolesConservados = cierreRolQuery!.params?.[1] as string[];
    expect(rolesConservados).toContain('ESTUDIANTE');
    expect(rolesConservados).toContain('PERSONAL');
    expect(rolesConservados).not.toContain('SECRETARIO');
    expect(queriesTx.some((q) => q.sql.includes('UPDATE sigd_auth.sesion_usuario'))).toBe(true);
    expect(queriesTx.some((q) => q.sql.includes('UPDATE sigd_auth.usuario_institucion ui'))).toBe(false);
  });

  it('Regla C (Casilla + Outbox): bloquea externo sin vínculo con M41 activa y habilita a ESTUDIANTE y DOCENTE validados', async () => {
    process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'true';
    const crearPoolCasilla = (tiposVinculoActivos: string[], membresia: 'EXTERNO_PORTAL' | 'INTERNO_VALIDADO') => {
      const bitacoras: string[] = [];
      const insertsCasilla: string[] = [];
      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('OMISION_CASILLA_EXTERNO_SIN_VINCULO')) {
            bitacoras.push(sql);
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes('INSERT INTO sigd_auth.notificacion_casilla')) {
            insertsCasilla.push(sql);
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
            return {
              rows: [{
                id_usuario: USER_ID,
                activo: true,
                tabla_vinculo: 'sigd_auth.vinculo_institucional',
                col_membresia: true,
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('AS tabla_vinculo')) {
            return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
          }
          if (sql.includes('SELECT to_regclass')) {
            return {
              rows: [{
                existe: 'sigd_auth.notificacion_casilla',
                m41_vinculo: 'sigd_auth.vinculo_institucional',
                m41_membresia: true,
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('id_persona::text')) {
            return { rows: [{ id_usuario: USER_ID, id_persona: PERSONA_ID, activo: true, institucion_id: INST_ID }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_org.institucion')) return { rows: [{ institucion_id: INST_ID }], rowCount: 1 };
          if (sql.includes('FROM sigd_auth.usuario_institucion')) {
            return { rows: [{ tipo_membresia: membresia, clasificado_en: null, motivo_clasificacion: null }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_auth.vinculo_institucional v')) {
            return {
              rows: tiposVinculoActivos.map((tipo, idx) => ({
                vinculo_id: idx === 0 ? VINCULO_1 : VINCULO_2,
                id_persona: PERSONA_ID,
                institucion_id: INST_ID,
                tipo_vinculo: tipo,
                estado: 'ACTIVO',
                programa_codigo: 'DSI',
                codigo_matricula_o_modular: null,
                fecha_inicio: '2026-01-01T00:00:00Z',
                fecha_fin: null,
                fecha_cese: null,
                motivo_cese: null,
                validado_por: ADMIN_ID,
                validado_en: '2026-02-01T00:00:00Z',
                fuente_validacion: 'SECRETARIA_ACADEMICA',
                documento_sustento: 'Nómina',
                evidencia_verificada: true,
                evidencia_referencia: 'Constancia',
                evidencia_verificada_por: ADMIN_ID,
                evidencia_verificada_en: '2026-01-30T00:00:00Z',
                observaciones: null,
              })),
              rowCount: tiposVinculoActivos.length,
            };
          }
          if (sql.includes('SELECT COUNT(*)::text as total')) return { rows: [{ total: '0' }], rowCount: 1 };
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;
      return { pool, bitacoras, insertsCasilla };
    };

    const token = firmarTokenAcceso({ sub: USER_ID });

    // Externo sin vínculo -> 403 CASILLA_SOLO_INTERNO_VALIDADO + Outbox omite casilla
    const ext = crearPoolCasilla([], 'EXTERNO_PORTAL');
    const appExt = express();
    appExt.use('/api/v1', crearRouterCasilla(ext.pool));
    appExt.use(errorMiddleware);
    const resExt = await request(appExt).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${token}`);
    expect(resExt.status).toBe(403);
    expect(resExt.body.code ?? resExt.body.problemDetails?.code).toBe('CASILLA_SOLO_INTERNO_VALIDADO');

    const destino = new DestinoCasilla(ext.pool);
    const evento: EventoPendiente = {
      id_evento: '90000000-0000-4000-8000-000000000001',
      correlation_id: '90000000-0000-4000-8000-000000000002',
      agregado: 'Expediente',
      tipo_evento: 'expediente_observado',
      payload: { usuario_id: USER_ID, expediente_id: EXP_ID, cut: 'EXP-2026-000900', asunto: 'Observación' },
      intentos: 0,
    };
    await destino.despachar(evento);
    expect(ext.bitacoras).toHaveLength(1);
    expect(ext.insertsCasilla).toHaveLength(0);

    // Estudiante validado -> 200
    const est = crearPoolCasilla(['ESTUDIANTE'], 'INTERNO_VALIDADO');
    const appEst = express();
    appEst.use('/api/v1', crearRouterCasilla(est.pool));
    appEst.use(errorMiddleware);
    const resEst = await request(appEst).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${token}`);
    expect(resEst.status).toBe(200);

    // Docente nombrado validado -> 200
    const doc = crearPoolCasilla(['DOCENTE_NOMBRADO'], 'INTERNO_VALIDADO');
    const appDoc = express();
    appDoc.use('/api/v1', crearRouterCasilla(doc.pool));
    appDoc.use(errorMiddleware);
    const resDoc = await request(appDoc).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${token}`);
    expect(resDoc.status).toBe(200);
  });

  it('Regla B3 y B4: Docente sin rol operativo no accede a bandeja general; PERSONAL accede a mis-expedientes y bloquea auto-actuación', async () => {
    const repoMock: RepositorioRutaDoc = {
      listar: vi.fn(async () => ({
        elementos: [],
        siguienteCursor: null,
        tieneMas: false,
        contadores: { PENDIENTES: 0, EN_TRAMITE: 0, DERIVADOS: 0, POR_FIRMAR: 0, ATENDIDOS: 0, ARCHIVADOS: 0 },
      })),
    } as unknown as RepositorioRutaDoc;
    const rutaService = new ServicioRutaDoc(repoMock);

    // B3: Docente puro bloqueado en bandeja administrativa
    await expect(
      rutaService.listar(
        { pestana: 'PENDIENTES', limite: 10 },
        {
          id: USER_ID,
          roles: ['DOCENTE'],
          obtenerAlcanceBandeja: async () => ({ solicitanteId: null, accesoGlobal: false, esOperadorArea: false }),
        },
      ),
    ).rejects.toMatchObject({ status: 403 });

    // B4: PERSONAL bloqueado en bandeja administrativa y resuelto como PERSONAL sin permisos operativos en AuthGuard
    await expect(
      rutaService.listar(
        { pestana: 'PENDIENTES', limite: 10 },
        {
          id: USER_ID,
          roles: ['PERSONAL'],
          obtenerAlcanceBandeja: async () => ({ solicitanteId: PERSONA_ID, accesoGlobal: false, esOperadorArea: false }),
        },
      ),
    ).rejects.toMatchObject({ status: 403 });

    const poolPersonal = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
          return { rows: [{ id_usuario: USER_ID }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario cuenta')) {
          return { rows: [{ id: EXP_ID, cut: 'EXP-2026-000777' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const authPersonal = await obtenerAutorizacionCuenta(poolPersonal, USER_ID, USER_ID);
    expect(authPersonal).toMatchObject({ roles: ['PERSONAL'], permisos: [], contextoActivoId: USER_ID });

    const tokenPersonal = firmarTokenAcceso({ sub: USER_ID, ctx: USER_ID, roles: ['PERSONAL'] });
    const appTramites = express();
    appTramites.use('/api/v1', crearRouterTramites(poolPersonal));
    appTramites.use(errorMiddleware);
    const resPersonal = await request(appTramites)
      .get('/api/v1/tramites/mis-expedientes')
      .set('Authorization', `Bearer ${tokenPersonal}`);
    expect(resPersonal.status).toBe(200);

    // B4: Auto-actuación sobre expediente propio prohibida en helper y en actualización de resoluciones
    const poolPropio = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS es_propio')) return { rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: true }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    await expect(
      exigirNoAutoActuacionSobreExpedientePropio(poolPropio, USER_ID, EXP_ID, 'evaluar'),
    ).rejects.toMatchObject({ status: 403, code: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO' });

    const repoResolucion: RepositorioProyectoResolucion = {
      asignarNumeroAnual: async () => 'RD-2026-000099',
      guardar: async (p) => ({ ...p, id: RES_ID, creadoEn: '2026-11-25T00:00:00Z' }),
      obtenerPorId: async () => ({
        id: RES_ID,
        numero: 'RD-2026-000099',
        tipoResolucion: 'DIRECTORAL_ADMINISTRATIVA',
        expedienteId: EXP_ID,
        estado: 'BORRADOR',
        visto: 'Visto original',
        considerandos: ['Cons'],
        articulos: [{ numero: 1, texto: 'Art' }],
        distribucion: ['Sec'],
        html: '<html/>',
        usuarioId: USER_ID,
        creadoEn: '2026-11-25T00:00:00Z',
      }),
    };
    const resService = crearServicioResoluciones(poolPropio, repoResolucion);
    await expect(
      resService.actualizarProyecto(RES_ID, { visto: 'Autoedición indebida', usuarioId: USER_ID }),
    ).rejects.toMatchObject({ status: 403, code: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO' });
  });

  it('A5: Reversión de Migración 41 bloquea rollback si hay datos, FKs externas o clasificaciones M41 y usa DROP TABLE RESTRICT', () => {
    const rev41 = fs.readFileSync(
      path.resolve(process.cwd(), 'migraciones_reversion/reversion_41_sigd_auth_vinculo_institucional.sql'),
      'utf8',
    );
    expect(rev41).toContain('$rev41_guardia$');
    expect(rev41).toContain('ACCESS EXCLUSIVE MODE');
    expect(rev41).toContain('FROM sigd_auth.vinculo_institucional');
    expect(rev41).toContain('pg_constraint');
    expect(rev41).toContain('pg_depend');
    expect(rev41).toContain("tipo_membresia = 'INTERNO_VALIDADO'");
    expect(rev41).toContain('motivo_clasificacion IS DISTINCT FROM');
    expect(rev41).toContain('DROP TABLE IF EXISTS sigd_auth.vinculo_institucional RESTRICT;');
    expect(rev41).not.toMatch(/DROP TABLE[^\n;]*CASCADE/i);
  });

  it('Cierre puntual M41: exige evidencia verificada al validar ACTIVO, bloquea autovalidación entre cuentas de igual persona y rechaza vínculos vencidos/cesados', async () => {
    const OTRA_CUENTA_MISMA_PERSONA = '11111111-1111-4111-8111-222222222222';
    let evidenciaCompleta = false;
    let mismaPersonaOtraCuenta = false;

    const clientQuery = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('AS misma_institucion')) {
        return {
          rows: [{ id_persona: mismaPersonaOtraCuenta ? PERSONA_ID : ADMIN_PERSONA_ID, misma_institucion: true }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('id_persona::text')) {
        return { rows: [{ id_usuario: USER_ID, id_persona: PERSONA_ID, activo: true, institucion_id: INST_ID }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.vinculo_institucional') && sql.includes('FOR UPDATE')) {
        return {
          rows: [{
            vinculo_id: VINCULO_1,
            id_persona: PERSONA_ID,
            institucion_id: INST_ID,
            tipo_vinculo: 'ADMINISTRATIVO',
            estado: 'PENDIENTE_VALIDACION',
            programa_codigo: null,
            codigo_matricula_o_modular: null,
            fecha_inicio: '2026-01-01T00:00:00Z',
            fecha_fin: null,
            evidencia_verificada: evidenciaCompleta,
            evidencia_referencia: evidenciaCompleta ? 'Acta N° 05-2026' : null,
            evidencia_verificada_por: evidenciaCompleta ? ADMIN_ID : null,
            evidencia_verificada_en: evidenciaCompleta ? '2026-11-25T10:00:00Z' : null,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    });

    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS tabla_vinculo')) {
          return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
        }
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

    // 1. Sin evidencia verificada no se puede activar el vínculo (compatibilidad estricta con chk_vinculo_validacion_activa)
    await expect(
      validarVinculoInstitucional(pool, USER_ID, VINCULO_1, {
        fuenteValidacion: 'RRHH_ADMINISTRACION',
        documentoSustento: 'RD N° 030-2026',
      }, ADMIN_ID),
    ).rejects.toMatchObject({ status: 409, code: 'EVIDENCIA_NO_VERIFICADA' });

    // 2. Otra cuenta vinculada a la misma id_persona (identidad civil) también queda bloqueada por autovalidación
    evidenciaCompleta = true;
    mismaPersonaOtraCuenta = true;
    await expect(
      validarVinculoInstitucional(pool, USER_ID, VINCULO_1, {
        fuenteValidacion: 'RRHH_ADMINISTRACION',
        documentoSustento: 'RD N° 030-2026',
      }, OTRA_CUENTA_MISMA_PERSONA),
    ).rejects.toMatchObject({ status: 403, code: 'AUTOVALIDACION_PROHIBIDA' });

    // 3. Vínculo vencido o cesado no otorga acceso operativo en modo activado
    process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'true';
    const poolVencido = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS permisos')) {
          return {
            rows: [{
              roles: ['SECRETARIO'],
              permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: 'a1' }],
              unidad_organica_id: 'a1',
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('to_regclass')) {
          return { rows: [{ disponible: true }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario cu')) {
          return { rows: [{ compatible: false }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;
    const authSinVigencia = await obtenerAutorizacionCuenta(
      poolVencido,
      USER_ID,
      '99999999-9999-4999-8999-111111111111',
    );
    expect(authSinVigencia).toMatchObject({ contextoRevocado: true, permisos: [], roles: [] });
  });

  it('Bloque A: separa existencia de esquema M41 de activación efectiva (SIGD_IDENTIDAD_MODELO_ACTIVO) y aplica fail-closed ante fallo de BD una vez activado', async () => {
    const token = firmarTokenAcceso({ sub: USER_ID });

    // 1) Regla definitiva IMP-01A.4: existiendo sigd_auth.vinculo_institucional en BD, la casilla exige vínculo
    //    interno vigente incluso cuando SIGD_IDENTIDAD_MODELO_ACTIVO=false (deniega externos sin vínculo con 403).
    delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    const poolPasivo = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
          return { rows: [{ id_usuario: USER_ID, activo: true }], rowCount: 1 };
        }
        if (sql.includes('AS tabla_vinculo')) {
          return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
        }
        if (sql.includes('SELECT COUNT(*)::text as total')) return { rows: [{ total: '0' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;
    const appPasiva = express();
    appPasiva.use('/api/v1', crearRouterCasilla(poolPasivo));
    appPasiva.use(errorMiddleware);
    const resPasivo = await request(appPasiva).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${token}`);
    expect(resPasivo.status).toBe(403);
    expect(resPasivo.body.code ?? resPasivo.body.problemDetails?.code).toBe('CASILLA_SOLO_INTERNO_VALIDADO');

    // 2) Una vez activado SIGD_IDENTIDAD_MODELO_ACTIVO=true, un fallo de consulta/esquema jamás reactiva permisos heredados (fail-closed)
    process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'true';
    const poolFalloDb = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
          return { rows: [{ id_usuario: USER_ID, activo: true }], rowCount: 1 };
        }
        if (sql.includes('AS tabla_vinculo')) {
          throw new Error('connection timeout simulado');
        }
        if (sql.includes('SELECT to_regclass')) {
          return { rows: [{ existe: 'sigd_auth.notificacion_casilla' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const appFailClosed = express();
    appFailClosed.use('/api/v1', crearRouterCasilla(poolFalloDb));
    appFailClosed.use(errorMiddleware);
    const resFailClosed = await request(appFailClosed).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${token}`);
    expect(resFailClosed.status).toBe(503);
    expect(resFailClosed.body.code ?? resFailClosed.body.problemDetails?.code).toBe('IDENTIDAD_ESQUEMA_NO_DISPONIBLE');

    // Outbox tampoco entrega en casilla ante error de esquema cuando el modelo está activado
    const destinoFailClosed = new DestinoCasilla(poolFalloDb);
    const evento: EventoPendiente = {
      id_evento: '90000000-0000-4000-8000-000000000099',
      correlation_id: '90000000-0000-4000-8000-000000000098',
      agregado: 'Expediente',
      tipo_evento: 'expediente_observado',
      payload: { usuario_id: USER_ID, expediente_id: EXP_ID, cut: 'EXP-2026-000999', asunto: 'Prueba fail-closed' },
      intentos: 0,
    };
    await expect(destinoFailClosed.despachar(evento)).rejects.toThrow(/fail-closed/i);

    // AuthGuard tampoco reactiva contexto operativo heredado ante error de esquema cuando está activado
    const poolAuthFallo = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS tabla_vinculo')) throw new Error('esquema caído');
        if (sql.includes('FROM sigd_org.usuario_rol ur')) {
          return {
            rows: [{
              roles: ['SECRETARIO'],
              permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: 'a1' }],
              unidad_organica_id: 'a1',
              contexto_activo_id: 'ctx-sec-1',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;
    const authFailClosed = await obtenerAutorizacionCuenta(poolAuthFallo, USER_ID, 'ctx-sec-1');
    expect(authFailClosed).toBeNull();
  });
});
