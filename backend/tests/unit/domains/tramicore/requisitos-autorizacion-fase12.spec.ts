import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import type { AuthorizationService } from '../../../../src/core/auth/authorization.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const EXP_ID = 'fb4f6f72-b80f-4fc1-b970-ce3a51024975';
const AREA_SEC_ACAD_ID = 'a0000000-0000-0000-0000-000000000012';
const USER_SECRETARIO_ID = 'efb49a5d-d0c2-4550-8029-7d3e9513fd9d';
const PERSONA_SECRETARIO_ID = 'e1111111-1111-4111-8111-111111111112';
const USER_ESPECIALISTA_ID = 'e2222222-2222-4222-8222-222222222222';
const PERSONA_ESPECIALISTA_ID = 'p2222222-2222-4222-8222-222222222222';
const USER_CIUDADANO_ID = 'faf2cff4-4691-4990-bae2-564368394f15';
const PERSONA_CIUDADANO_ID = '3a5cabb2-52f3-47f2-9e09-582a5bb4b15c';
const USER_OTRO_ID = '33333333-3333-4333-8333-333333333333';
const PERSONA_OTRO_ID = '44444444-4444-4444-8444-444444444444';
const USER_ADMIN_TECH_ID = '55555555-5555-4555-8555-555555555555';
const PERSONA_ADMIN_TECH_ID = '66666666-6666-4666-8666-666666666666';

function crearMockPoolRequisitos(options?: {
  areaCustodia?: string;
  estado?: string;
  asignadoUsuarioId?: string | null;
  asignadoPersonaId?: string | null;
}) {
  const auditorias: Array<Record<string, unknown>> = [];
  const usuarios: Record<string, { personaId: string; usuario: string }> = {
    [USER_SECRETARIO_ID]: { personaId: PERSONA_SECRETARIO_ID, usuario: 'secretario_lab' },
    [USER_ESPECIALISTA_ID]: { personaId: PERSONA_ESPECIALISTA_ID, usuario: 'especialista_lab' },
    [USER_CIUDADANO_ID]: { personaId: PERSONA_CIUDADANO_ID, usuario: 'ciudadano_lab' },
    [USER_OTRO_ID]: { personaId: PERSONA_OTRO_ID, usuario: 'otro_lab' },
    [USER_ADMIN_TECH_ID]: { personaId: PERSONA_ADMIN_TECH_ID, usuario: 'admin_tech_lab' },
  };

  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM sigd_tra.expediente') && !sql.includes('LEFT JOIN sigd_rut.estado_actual_expediente')) {
        return {
          rows: [
            {
              expediente_id: EXP_ID,
              solicitante_id: PERSONA_CIUDADANO_ID,
              id_usuario_creador: USER_CIUDADANO_ID,
              area_destino_id: AREA_SEC_ACAD_ID,
              estado: options?.estado ?? 'EN_REVISION',
            },
          ],
        };
      }
      if (sql.includes('LEFT JOIN sigd_rut.estado_actual_expediente')) {
        return {
          rows: [
            {
              area_actual_id: options?.areaCustodia ?? AREA_SEC_ACAD_ID,
              estado_nuevo: options?.estado ?? 'EN_REVISION',
              usuario_asignado_id: options?.asignadoUsuarioId ?? null,
              persona_asignada_id: options?.asignadoPersonaId ?? null,
            },
          ],
        };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        const uid = String(params[0] ?? '');
        const u = usuarios[uid];
        return u
          ? { rows: [{ id_persona: u.personaId, usuario: u.usuario, correo: `${u.usuario}@iestpsuiza.edu.pe`, nombre_completo: u.usuario }] }
          : { rows: [] };
      }
      if (sql.includes('INSERT INTO sigd_audit.bitacora_auditoria')) {
        auditorias.push({ usuario_id: params[1], datos: JSON.parse(String(params[2] ?? '{}')) });
        return { rows: [] };
      }
      if (sql.includes('FROM sigd_doc.expediente_tupa_vinculo')) {
        return {
          rows: [
            {
              id_procedimiento: '77777777-7777-4777-8777-777777777777',
              registro_version_id: '77777777-7777-4777-8777-777777777777',
            },
          ],
        };
      }
      if (sql.includes('FROM sigd_doc.tupa_procedimiento')) {
        return {
          rows: [
            {
              id_procedimiento: '77777777-7777-4777-8777-777777777777',
              codigo_ref: 'p4-fila-06',
              denominacion: 'Certificado de Estudios Superiores (6 Semestres)',
              genera_expediente: true,
              registro_version_id: '77777777-7777-4777-8777-777777777777',
            },
          ],
        };
      }
      if (sql.includes('FROM sigd_doc.tupa_requisito')) {
        return {
          rows: [
            {
              id_requisito: '88888888-8888-4888-8888-888888888888',
              id_procedimiento: '77777777-7777-4777-8777-777777777777',
              registro_version_id: '77777777-7777-4777-8777-777777777777',
              codigo: 'REQ-01',
              nombre: 'Solicitud dirigida al Director General (FUT)',
              descripcion: null,
              tipo_requisito: 'DOCUMENTAL',
              es_anexo_digital: false,
              obligatorio: true,
              orden: 1,
              formatos_permitidos: 'PDF',
              activo: true,
              fuente_original: 'TUPA',
              proveniencia: 'CONFIGURACION_PROVISIONAL',
              estado_homologacion: 'PENDIENTE_VALIDACION_INSTITUCIONAL',
              observacion_homologacion: null,
              regla_condicional: {},
              creado_en: new Date('2026-01-01T00:00:00Z'),
              actualizado_en: new Date('2026-01-01T00:00:00Z'),
              anexo_codigo: null,
              anexo_nombre: null,
              anexo_archivo: null,
            },
          ],
        };
      }
      if (sql.includes('FROM sigd_tra.expediente_requisito_evidencia')) {
        return { rows: [] };
      }
      if (sql.includes('FROM sigd_auth.sesion_usuario')) {
        return { rows: [] };
      }
      return { rows: [] };
    }),
  } as unknown as Pool;

  return { pool, auditorias };
}

function crearMockAuthService(): AuthorizationService {
  return {
    autorizar: vi.fn(async (solicitud: {
      usuarioId: string;
      rolesDeclarados?: string[];
      contextoOperacion?: 'PERSONAL' | 'INSTITUCIONAL';
      recurso?: {
        areaCustodiaActualId?: string;
        propietarioPersonaId?: string;
        propietarioUsuarioId?: string;
        expedienteAsignadoAUsuarioId?: string;
      };
    }) => {
      if (solicitud.contextoOperacion === 'PERSONAL') {
        const esPropio =
          solicitud.recurso?.propietarioUsuarioId === solicitud.usuarioId ||
          (solicitud.usuarioId === USER_CIUDADANO_ID &&
            solicitud.recurso?.propietarioPersonaId === PERSONA_CIUDADANO_ID);
        return esPropio
          ? { autorizado: true, perfilAplicado: 'CONTEXTO_PERSONAL:CIUDADANO', scopeAplicado: 'PROPIO' }
          : {
              autorizado: false,
              codigoDenegacion: 'BOLA_VIOLATION_RECURSO_AJENO',
              motivoInterno: 'Solo puede consultar recursos propios en contexto PERSONAL.',
            };
      }

      if (solicitud.usuarioId === USER_ADMIN_TECH_ID) {
        return {
          autorizado: false,
          codigoDenegacion: 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES',
          reglaDenegacion: 'TECNICO_SIN_LECTURA_SUSTANTIVA',
          motivoInterno: 'Administración técnica no accede a expedientes sustantivos.',
        };
      }

      if (
        solicitud.usuarioId === USER_SECRETARIO_ID &&
        solicitud.recurso?.areaCustodiaActualId === AREA_SEC_ACAD_ID
      ) {
        return {
          autorizado: true,
          perfilAplicado: 'SECRETARIA_ACADEMICA',
          fuenteAutoridad: 'CUSTODIA_AREA_SEC_ACAD',
          scopeAplicado: 'AREA',
        };
      }

      if (
        solicitud.recurso?.expedienteAsignadoAUsuarioId &&
        solicitud.recurso.expedienteAsignadoAUsuarioId === solicitud.usuarioId
      ) {
        return {
          autorizado: true,
          perfilAplicado: 'GESTOR_AREA_ACADEMICA',
          fuenteAutoridad: 'ASIGNACION_NOMINAL_BD',
          scopeAplicado: 'EXPEDIENTE_ASIGNADO',
        };
      }

      return {
        autorizado: false,
        codigoDenegacion: 'FUERA_DE_ALCANCE_UNIDAD',
        motivoInterno: 'Sin custodia ni asignación vigente.',
      };
    }),
  } as unknown as AuthorizationService;
}

describe('Fase 1.2 — Autorización contextual de /tramites/expedientes/:expedienteId/requisitos', () => {
  it('permite 200 al secretario con custodia en Secretaría Académica y registra auditoría de lectura', async () => {
    const { pool, auditorias } = crearMockPoolRequisitos({ areaCustodia: AREA_SEC_ACAD_ID });
    const app = express();
    app.use('/api/v1', crearRouterTramites(pool, undefined, undefined, crearMockAuthService()));
    app.use(errorMiddleware);

    const token = firmarTokenAcceso({
      sub: USER_SECRETARIO_ID,
      roles: ['SECRETARIO'],
      ctx: 'INSTITUCIONAL',
    });

    const res = await request(app)
      .get(`/api/v1/tramites/expedientes/${EXP_ID}/requisitos`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Contexto-Operacion', 'INSTITUCIONAL');

    expect(res.status).toBe(200);
    expect(res.body.expedienteId).toBe(EXP_ID);
    expect(res.body.totalRequisitos).toBe(1);
    expect(auditorias).toHaveLength(1);
    expect((auditorias[0].datos as Record<string, unknown>).tipo_evento).toBe(
      'CONSULTA_REQUISITOS_EXPEDIENTE',
    );
  });

  it('permite 200 al especialista con asignación nominal vigente en sigd_rut.expediente_asignacion', async () => {
    const { pool } = crearMockPoolRequisitos({
      areaCustodia: 'a0000000-0000-0000-0000-000000000099',
      asignadoUsuarioId: USER_ESPECIALISTA_ID,
      asignadoPersonaId: PERSONA_ESPECIALISTA_ID,
    });
    const app = express();
    app.use('/api/v1', crearRouterTramites(pool, undefined, undefined, crearMockAuthService()));
    app.use(errorMiddleware);

    const token = firmarTokenAcceso({
      sub: USER_ESPECIALISTA_ID,
      roles: ['ESPECIALISTA'],
      ctx: 'INSTITUCIONAL',
    });

    const res = await request(app)
      .get(`/api/v1/tramites/expedientes/${EXP_ID}/requisitos`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Contexto-Operacion', 'INSTITUCIONAL');

    expect(res.status).toBe(200);
  });

  it('permite 200 al ciudadano titular sobre su propio expediente en contexto PERSONAL', async () => {
    const { pool } = crearMockPoolRequisitos();
    const app = express();
    app.use('/api/v1', crearRouterTramites(pool, undefined, undefined, crearMockAuthService()));
    app.use(errorMiddleware);

    const token = firmarTokenAcceso({
      sub: USER_CIUDADANO_ID,
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
    });

    const res = await request(app)
      .get(`/api/v1/tramites/expedientes/${EXP_ID}/requisitos`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
  });

  it('rechaza con 403 al secretario si opera en contexto PERSONAL sobre expediente ajeno', async () => {
    const { pool } = crearMockPoolRequisitos({ areaCustodia: AREA_SEC_ACAD_ID });
    const app = express();
    app.use('/api/v1', crearRouterTramites(pool, undefined, undefined, crearMockAuthService()));
    app.use(errorMiddleware);

    const token = firmarTokenAcceso({
      sub: USER_SECRETARIO_ID,
      roles: ['SECRETARIO'],
      ctx: 'INSTITUCIONAL',
    });

    const res = await request(app)
      .get(`/api/v1/tramites/expedientes/${EXP_ID}/requisitos`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Contexto-Operacion', 'PERSONAL');

    expect(res.status).toBe(403);
  });

  it('rechaza con 403 al secretario sobre expediente bajo custodia de otra área sin asignación', async () => {
    const { pool } = crearMockPoolRequisitos({
      areaCustodia: 'a0000000-0000-0000-0000-000000000013',
    });
    const app = express();
    app.use('/api/v1', crearRouterTramites(pool, undefined, undefined, crearMockAuthService()));
    app.use(errorMiddleware);

    const token = firmarTokenAcceso({
      sub: USER_SECRETARIO_ID,
      roles: ['SECRETARIO'],
      ctx: 'INSTITUCIONAL',
    });

    const res = await request(app)
      .get(`/api/v1/tramites/expedientes/${EXP_ID}/requisitos`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Contexto-Operacion', 'INSTITUCIONAL');

    expect(res.status).toBe(403);
  });

  it('rechaza con 403 al administrador técnico y a un ciudadano no titular', async () => {
    const { pool } = crearMockPoolRequisitos({ areaCustodia: AREA_SEC_ACAD_ID });
    const app = express();
    app.use('/api/v1', crearRouterTramites(pool, undefined, undefined, crearMockAuthService()));
    app.use(errorMiddleware);

    const tokenAdminTech = firmarTokenAcceso({
      sub: USER_ADMIN_TECH_ID,
      roles: ['ADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
    });
    const resAdmin = await request(app)
      .get(`/api/v1/tramites/expedientes/${EXP_ID}/requisitos`)
      .set('Authorization', `Bearer ${tokenAdminTech}`)
      .set('X-Contexto-Operacion', 'INSTITUCIONAL');
    expect(resAdmin.status).toBe(403);

    const tokenOtroCiudadano = firmarTokenAcceso({
      sub: USER_OTRO_ID,
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
    });
    const resOtro = await request(app)
      .get(`/api/v1/tramites/expedientes/${EXP_ID}/requisitos`)
      .set('Authorization', `Bearer ${tokenOtroCiudadano}`);
    expect(resOtro.status).toBe(403);
  });
});
