import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import express from 'express';
import request from 'supertest';
import {
  AutoridadesDelegacionesService,
  FACULTADES_NO_DELEGABLES,
  verificarMismaPersona,
} from '../../../../src/domains/organicore/autoridadesDelegaciones.service.js';
import {
  cambiarEstadoVinculoInstitucional,
  exigirCompetenciaValidacionVinculo,
  registrarVinculoSchema,
  TIPOS_VINCULO_INTERNO_CON_CASILLA,
} from '../../../../src/domains/identicore/identidadInstitucional.service.js';
import { exigirAutoridadIdentidadVinculo } from '../../../../src/domains/organicore/usuariosAdmin.routes.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';
const ADMIN_ID = '00000000-0000-0000-0000-000000000010';
const AUTORIDAD_A = '11111111-1111-4111-8111-111111111111';
const DELEGADO_B = '22222222-2222-4222-8222-222222222222';
const CUENTA_ALT_A = '33333333-3333-4333-8333-333333333333';
const PERSONA_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSONA_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AREA_SEC = '2b147b0d-7c8f-434f-b75a-598a1ccb855b';
const AREA_OTRA = '56723b82-c8df-4991-a8ad-86ba1c192ad4';
const EXP_1 = '1833bd1c-cc36-485b-8413-62a4d9b01de9';
const EXP_AJENO = '82351273-4e49-44dd-a388-45d051e53ae8';
const SES_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

describe('IMP-03 — Autoridades, Delegaciones, Participantes Temporales y Validador por Capacidad', () => {
  describe('03A — Autoridad validadora mediante capacidad acotada (sin ADMIN_USUARIOS global)', () => {
    it('autoriza a un validador con capacidad VALIDADOR_VINCULOS_ACADEMICOS y rechaza a quien carece de IDENTIDAD_VINCULO_VALIDAR', async () => {
      const poolConCap = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          const s = sql.replace(/\s+/g, ' ');
          if (s.includes('FROM sigd_auth.sesion_usuario')) {
            return { rows: [{ revocado_en: null, expira_en: new Date(Date.now() + 3600_000) }] };
          }
          if (s.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
            return { rows: [{ id_usuario: params?.[0], token_version: '1' }] };
          }
          if (s.includes('sigd_org.usuario_capacidad')) {
            return { rows: [{ autorizado: params?.[0] === AUTORIDAD_A }] };
          }
          return { rows: [] };
        }),
      } as unknown as Pool;

      const app = express();
      app.get('/validar-check', exigirAutoridadIdentidadVinculo(poolConCap, 'VALIDACION_AUTORIZADA'), (_req, res) => {
        res.json({ ok: true });
      });
      app.use(errorMiddleware);

      const tokVal = firmarTokenAcceso({ sub: AUTORIDAD_A, roles: ['SECRETARIO'], sid: SES_ID, tv: 1 });
      const tokSin = firmarTokenAcceso({ sub: ADMIN_ID, roles: ['ADMINISTRADOR'], sid: SES_ID, tv: 1 });

      const ok = await request(app).get('/validar-check').set('Authorization', `Bearer ${tokVal}`);
      expect(ok.status).toBe(200);

      const denied = await request(app).get('/validar-check').set('Authorization', `Bearer ${tokSin}`);
      expect(denied.status).toBe(403);
      expect(denied.body.code ?? denied.body.problemDetails?.code).toBe('AUTORIDAD_VALIDACION_NO_CONFIGURADA');
    });
  });

  describe('03D / 03F — Delegaciones de facultades, prohibición de no-delegables, subdelegación, alcance y conflicto por persona', () => {
    it('detecta identidad por persona incluso entre cuentas distintas de una misma persona', async () => {
      const db = {
        query: vi.fn(async () => ({
          rows: [
            { id_usuario: AUTORIDAD_A, id_persona: PERSONA_A },
            { id_usuario: CUENTA_ALT_A, id_persona: PERSONA_A },
          ],
        })),
      } as unknown as Pool;
      expect(await verificarMismaPersona(db, AUTORIDAD_A, CUENTA_ALT_A)).toBe(true);
    });

    it('rechaza facultades no delegables, autodelegación entre cuentas de misma persona, subdelegación y ampliación de alcance', async () => {
      const basePool = (opts: { subdelegacion?: boolean; ambitoPropio?: string; areaPropia?: string | null; mismaPersona?: boolean }) =>
        ({
          query: vi.fn(async (sql: string) => {
            const s = sql.replace(/\s+/g, ' ');
            if (s.includes("to_regclass('sigd_org.delegacion_facultad')")) return { rows: [{ del: true, part: true }] };
            if (s.includes('FROM sigd_auth.usuario_institucion')) return { rows: [{ institucion_id: INST_ID }] };
            if (s.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario = ANY')) {
              return {
                rows: [
                  { id_usuario: AUTORIDAD_A, id_persona: PERSONA_A },
                  { id_usuario: opts.mismaPersona ? CUENTA_ALT_A : DELEGADO_B, id_persona: opts.mismaPersona ? PERSONA_A : PERSONA_B },
                ],
              };
            }
            if (s.includes('FROM sigd_org.permiso_sistema WHERE codigo')) return { rows: [{ codigo: 'EXPEDIENTE_ASIGNAR' }] };
            if (s.includes('FROM sigd_org.usuario_rol ur')) {
              if (opts.subdelegacion) return { rows: [] };
              return { rows: [{ ambito: opts.ambitoPropio ?? 'AREA', area_id: opts.areaPropia ?? AREA_SEC }] };
            }
            if (s.includes('FROM sigd_org.delegacion_facultad')) {
              return { rows: opts.subdelegacion ? [{ '?column?': 1 }] : [] };
            }
            return { rows: [] };
          }),
        }) as unknown as Pool;

      const future = new Date(Date.now() + 86400_000).toISOString();

      // 1. Facultad no delegable (ADMIN_USUARIOS, IDENTIDAD_VINCULO_VALIDAR, RESOLUCION_FIRMAR)
      expect(FACULTADES_NO_DELEGABLES.has('IDENTIDAD_VINCULO_VALIDAR')).toBe(true);
      await expect(
        new AutoridadesDelegacionesService(basePool({})).crearDelegacion(ADMIN_ID, {
          autoridadDeleganteId: AUTORIDAD_A,
          usuarioDelegadoId: DELEGADO_B,
          areaId: AREA_SEC,
          codigoFacultad: 'IDENTIDAD_VINCULO_VALIDAR',
          documentoSustento: 'MEMO-01-2026',
          motivo: 'Intento de delegar facultad prohibida',
          vigenteHasta: future,
        }),
      ).rejects.toMatchObject({ code: 'FACULTAD_NO_DELEGABLE' });

      // 2. Autodelegación entre dos cuentas de la misma persona
      await expect(
        new AutoridadesDelegacionesService(basePool({ mismaPersona: true })).crearDelegacion(ADMIN_ID, {
          autoridadDeleganteId: AUTORIDAD_A,
          usuarioDelegadoId: CUENTA_ALT_A,
          areaId: AREA_SEC,
          codigoFacultad: 'EXPEDIENTE_ASIGNAR',
          documentoSustento: 'MEMO-02-2026',
          motivo: 'Intento autodelegacion cuenta alterna',
          vigenteHasta: future,
        }),
      ).rejects.toMatchObject({ code: 'AUTODELEGACION_PROHIBIDA' });

      // 3. Subdelegación prohibida
      await expect(
        new AutoridadesDelegacionesService(basePool({ subdelegacion: true })).crearDelegacion(ADMIN_ID, {
          autoridadDeleganteId: AUTORIDAD_A,
          usuarioDelegadoId: DELEGADO_B,
          areaId: AREA_SEC,
          codigoFacultad: 'EXPEDIENTE_ASIGNAR',
          documentoSustento: 'MEMO-03-2026',
          motivo: 'Intento de subdelegar facultad recibida',
          vigenteHasta: future,
        }),
      ).rejects.toMatchObject({ code: 'SUBDELEGACION_PROHIBIDA' });

      // 4. Ampliación de alcance (delegante de AREA_SEC intenta delegar sobre AREA_OTRA)
      await expect(
        new AutoridadesDelegacionesService(basePool({ ambitoPropio: 'AREA', areaPropia: AREA_SEC })).crearDelegacion(ADMIN_ID, {
          autoridadDeleganteId: AUTORIDAD_A,
          usuarioDelegadoId: DELEGADO_B,
          areaId: AREA_OTRA,
          codigoFacultad: 'EXPEDIENTE_ASIGNAR',
          documentoSustento: 'MEMO-04-2026',
          motivo: 'Intento de ampliar alcance a otra area',
          vigenteHasta: future,
        }),
      ).rejects.toMatchObject({ code: 'ALCANCE_DELEGACION_EXCEDIDO' });
    });

    it('al revocar una delegación dispara revocación M47 (sesiones + token_version)', async () => {
      const queries: string[] = [];
      const client = {
        query: vi.fn(async (sql: string) => {
          queries.push(sql.replace(/\s+/g, ' ').trim());
          if (sql.includes('FOR UPDATE')) {
            return { rows: [{ delegacion_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', usuario_delegado_id: DELEGADO_B, revocado_en: null }] };
          }
          if (sql.includes('information_schema.columns')) return { rows: [{ existe: true }] };
          return { rows: [], rowCount: 1 };
        }),
        release: vi.fn(),
      };
      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes("to_regclass('sigd_org.delegacion_facultad')")) return { rows: [{ del: true, part: true }] };
          if (sql.includes('FROM sigd_auth.usuario_institucion')) return { rows: [{ institucion_id: INST_ID }] };
          return { rows: [] };
        }),
        connect: vi.fn(async () => client),
      } as unknown as Pool;

      const res = await new AutoridadesDelegacionesService(pool).revocarDelegacion(
        ADMIN_ID,
        'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        { motivo: 'Fin de delegación temporal por retorno de titular' },
      );
      expect(res.estado).toBe('REVOCADA');
      expect(queries.some((q) => q.includes('UPDATE sigd_auth.sesion_usuario SET revocado_en = now()'))).toBe(true);
      expect(queries.some((q) => q.includes('SET token_version = COALESCE(token_version, 1) + 1'))).toBe(true);
    });
  });

  describe('03E — Participantes temporales (Evaluador, Jurado, Comisión) acotados a expediente', () => {
    it('autoriza al participante sobre su expediente vigente y bloquea expedientes ajenos o designaciones vencidas', async () => {
      const pool = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          if (sql.includes("to_regclass('sigd_org.delegacion_facultad')")) return { rows: [{ del: true, part: true }] };
          if (sql.includes('FROM sigd_org.participante_temporal')) {
            if (params?.[1] === EXP_1) {
              return { rows: [{ tipo_participacion: 'JURADO', facultad_alcance: 'JURADO_TITULACION' }] };
            }
            return { rows: [] };
          }
          return { rows: [] };
        }),
      } as unknown as Pool;

      const svc = new AutoridadesDelegacionesService(pool);
      const ok = await svc.verificarAccesoParticipanteExpediente(DELEGADO_B, EXP_1);
      expect(ok).toEqual({ autorizado: true, tipoParticipacion: 'JURADO', facultadAlcance: 'JURADO_TITULACION' });

      const ajeno = await svc.verificarAccesoParticipanteExpediente(DELEGADO_B, EXP_AJENO);
      expect(ajeno).toEqual({ autorizado: false });
    });

    it('responde fail-closed 503 MIGRACION_48_PENDIENTE si M48 aún no fue aplicada en BD', async () => {
      const pool = {
        query: vi.fn(async () => ({ rows: [{ del: false, part: false }] })),
      } as unknown as Pool;
      await expect(
        new AutoridadesDelegacionesService(pool).designarParticipanteTemporal(ADMIN_ID, {
          expedienteId: EXP_1,
          usuarioId: DELEGADO_B,
          tipoParticipacion: 'EVALUADOR',
          facultadAlcance: 'EXPEDIENTE_EVALUAR',
          documentoSustento: 'OFICIO-01-2026',
          autoridadDesignanteId: AUTORIDAD_A,
        }),
      ).rejects.toMatchObject({ status: 503, code: 'MIGRACION_48_PENDIENTE' });
    });
  });

  describe('03A / 03B — Competencias diferenciadas de validadores y consolidación del Director vs multicontexto', () => {
    it('diferencia estrictamente VALIDADOR_VINCULOS_LABORALES (PER/ADM) y VALIDADOR_VINCULOS_DIRECTIVOS (DG)', async () => {
      const dbArea = (codigoArea: string) =>
        ({ query: vi.fn(async () => ({ rows: [{ codigo: codigoArea }] })) }) as unknown as Pool;

      const labAuth = {
        roles: ['VALIDADOR_VINCULOS_LABORALES'],
        permisos: [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'AREA' as const, areaId: AREA_SEC }],
        unidadOrganicaId: AREA_SEC,
      };
      await expect(exigirCompetenciaValidacionVinculo(dbArea('PER'), labAuth, 'DOCENTE_NOMBRADO')).resolves.toBeUndefined();
      await expect(exigirCompetenciaValidacionVinculo(dbArea('PER'), labAuth, 'ADMINISTRATIVO')).resolves.toBeUndefined();
      await expect(exigirCompetenciaValidacionVinculo(dbArea('PER'), labAuth, 'ESTUDIANTE')).rejects.toMatchObject({
        code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
      });
      await expect(exigirCompetenciaValidacionVinculo(dbArea('PER'), labAuth, 'DIRECTIVO')).rejects.toMatchObject({
        code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
      });

      const dirValAuth = {
        roles: ['VALIDADOR_VINCULOS_DIRECTIVOS'],
        permisos: [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'AREA' as const, areaId: AREA_OTRA }],
        unidadOrganicaId: AREA_OTRA,
      };
      await expect(exigirCompetenciaValidacionVinculo(dbArea('DG'), dirValAuth, 'DIRECTIVO')).resolves.toBeUndefined();
      await expect(exigirCompetenciaValidacionVinculo(dbArea('DG'), dirValAuth, 'DOCENTE_NOMBRADO')).rejects.toMatchObject({
        code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
      });
    });

    it('consolida DIRECTOR:GLOBAL + DIRECTOR:DG sin ampliar permisos y no concatena contextos realmente distintos', async () => {
      const makePool = (rolesRows: Array<Record<string, unknown>>) =>
        ({
          query: vi.fn(async (sql: string) => {
            const s = sql.replace(/\s+/g, ' ');
            if (s.includes('FROM sigd_auth.usuario_institucion')) return { rows: [{ institucion_id: INST_ID }] };
            if (s.includes("to_regclass('sigd_org.delegacion_facultad')")) return { rows: [{ del: false, part: false }] };
            if (s.includes('FROM sigd_auth.cuenta_usuario cu JOIN sigd_org.usuario_rol ur')) return { rows: rolesRows };
            if (s.includes('FROM sigd_org.usuario_capacidad uc')) return { rows: [] };
            if (s.includes('FROM sigd_org.unidad_encargatura')) return { rows: [] };
            return { rows: [] };
          }),
        }) as unknown as Pool;

      const poolDir = makePool([
        {
          id_asignacion: '11111111-1111-4111-8111-111111111101',
          codigo: 'DIRECTOR',
          nombre: 'Director General',
          area_id: null,
          area_codigo: null,
          area_nombre: null,
          vigente_desde: new Date(0).toISOString(),
          vigente_hasta: null,
          activo: true,
          permisos: [
            { codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null },
            { codigo: 'FIRMA_FIRMAR', ambito: 'GLOBAL', areaId: null },
          ],
        },
        {
          id_asignacion: '11111111-1111-4111-8111-111111111102',
          codigo: 'DIRECTOR',
          nombre: 'Director General',
          area_id: AREA_OTRA,
          area_codigo: 'DG',
          area_nombre: 'Dirección General',
          vigente_desde: new Date(0).toISOString(),
          vigente_hasta: null,
          activo: true,
          permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: AREA_OTRA }],
        },
      ]);
      const resDir = await new AutoridadesDelegacionesService(poolDir).resolverFacultadesEfectivasUsuario(ADMIN_ID, AUTORIDAD_A);
      expect(resDir.requiereSeleccionContexto).toBe(false);
      expect(resDir.contextosConsolidados).toHaveLength(1);
      expect(resDir.facultades.map((f) => f.codigo)).toEqual(['EXPEDIENTE_LEER', 'FIRMA_FIRMAR']);
      expect(resDir.facultades.some((f) => f.codigo === 'ADMIN_USUARIOS' || f.codigo === 'IDENTIDAD_VINCULO_VALIDAR')).toBe(false);

      const poolMulti = makePool([
        {
          id_asignacion: '22222222-2222-4222-8222-222222222201',
          codigo: 'SECRETARIO',
          nombre: 'Secretario Académico',
          area_id: AREA_SEC,
          area_codigo: 'SEC',
          area_nombre: 'Secretaría Académica',
          vigente_desde: new Date(0).toISOString(),
          vigente_hasta: null,
          activo: true,
          permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: AREA_SEC }],
        },
        {
          id_asignacion: '22222222-2222-4222-8222-222222222202',
          codigo: 'TESORERO',
          nombre: 'Tesorero',
          area_id: AREA_OTRA,
          area_codigo: 'DG',
          area_nombre: 'Dirección General',
          vigente_desde: new Date(0).toISOString(),
          vigente_hasta: null,
          activo: true,
          permisos: [{ codigo: 'TESORERIA_COBRAR', ambito: 'AREA', areaId: AREA_OTRA }],
        },
      ]);
      const resMulti = await new AutoridadesDelegacionesService(poolMulti).resolverFacultadesEfectivasUsuario(ADMIN_ID, DELEGADO_B);
      expect(resMulti.requiereSeleccionContexto).toBe(true);
      expect(resMulti.contextosConsolidados).toHaveLength(2);
      expect(resMulti.facultades.filter((f) => f.origen === 'PROPIA')).toHaveLength(0);
    });
  });

  describe('DEC-003A y DEC-003B — Egresado, Titulado y Practicante Interno diferenciado por modalidad', () => {
    it('DEC-003A: habilita EGRESADO y TITULADO solo en SEC (académico) y los excluye de elegibilidad directa de casillero', async () => {
      const dbArea = (codigoArea: string) =>
        ({ query: vi.fn(async () => ({ rows: [{ codigo: codigoArea }] })) }) as unknown as Pool;
      const acadAuth = {
        roles: ['VALIDADOR_VINCULOS_ACADEMICOS'],
        permisos: [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'AREA' as const, areaId: AREA_SEC }],
        unidadOrganicaId: AREA_SEC,
      };
      const labAuth = {
        roles: ['VALIDADOR_VINCULOS_LABORALES'],
        permisos: [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'AREA' as const, areaId: AREA_OTRA }],
        unidadOrganicaId: AREA_OTRA,
      };

      await expect(exigirCompetenciaValidacionVinculo(dbArea('SEC'), acadAuth, 'EGRESADO')).resolves.toBeUndefined();
      await expect(exigirCompetenciaValidacionVinculo(dbArea('SEC'), acadAuth, 'TITULADO')).resolves.toBeUndefined();
      await expect(exigirCompetenciaValidacionVinculo(dbArea('PER'), labAuth, 'EGRESADO')).rejects.toMatchObject({
        code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
      });
      await expect(exigirCompetenciaValidacionVinculo(dbArea('PER'), labAuth, 'TITULADO')).rejects.toMatchObject({
        code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
      });
      expect(TIPOS_VINCULO_INTERNO_CON_CASILLA.has('EGRESADO')).toBe(false);
      expect(TIPOS_VINCULO_INTERNO_CON_CASILLA.has('TITULADO')).toBe(false);
      expect(TIPOS_VINCULO_INTERNO_CON_CASILLA.has('PRACTICANTE_INTERNO')).toBe(true);
    });

    it('DEC-003B: valida esquema estricto de PRACTICANTE_INTERNO y separa estrictamente modalidades ACADEMICA vs ADMINISTRATIVA', async () => {
      const ahora = new Date();
      const fin = new Date(ahora.getTime() + 86400_000 * 30).toISOString();
      const inicio = ahora.toISOString();

      // Faltantes obligatorios rechazados
      expect(registrarVinculoSchema.safeParse({ tipoVinculo: 'PRACTICANTE_INTERNO', fechaInicio: inicio, fechaFin: fin }).success).toBe(false);
      expect(registrarVinculoSchema.safeParse({ tipoVinculo: 'PRACTICANTE_INTERNO', modalidadPractica: 'INVALIDA', areaReceptoraId: AREA_SEC, supervisorId: AUTORIDAD_A, fechaInicio: inicio, fechaFin: fin }).success).toBe(false);
      expect(registrarVinculoSchema.safeParse({ tipoVinculo: 'PRACTICANTE_INTERNO', modalidadPractica: 'ACADEMICA', areaReceptoraId: AREA_SEC, supervisorId: AUTORIDAD_A, fechaFin: fin }).success).toBe(false);
      expect(registrarVinculoSchema.safeParse({ tipoVinculo: 'PRACTICANTE_INTERNO', modalidadPractica: 'ACADEMICA', areaReceptoraId: AREA_SEC, supervisorId: AUTORIDAD_A, fechaInicio: fin, fechaFin: inicio }).success).toBe(false);

      // Payload completo válido
      expect(registrarVinculoSchema.safeParse({
        tipoVinculo: 'PRACTICANTE_INTERNO', modalidadPractica: 'ACADEMICA', areaReceptoraId: AREA_SEC, supervisorId: AUTORIDAD_A, fechaInicio: inicio, fechaFin: fin, programaCodigo: 'DSI',
      }).success).toBe(true);

      const dbArea = (codigoArea: string) =>
        ({ query: vi.fn(async () => ({ rows: [{ codigo: codigoArea }] })) }) as unknown as Pool;
      const acadAuth = {
        roles: ['VALIDADOR_VINCULOS_ACADEMICOS'],
        permisos: [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'AREA' as const, areaId: AREA_SEC }],
        unidadOrganicaId: AREA_SEC,
      };
      const labAuth = {
        roles: ['VALIDADOR_VINCULOS_LABORALES'],
        permisos: [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'AREA' as const, areaId: AREA_OTRA }],
        unidadOrganicaId: AREA_OTRA,
      };

      await expect(exigirCompetenciaValidacionVinculo(dbArea('SEC'), acadAuth, 'PRACTICANTE_INTERNO', 'ACADEMICA')).resolves.toBeUndefined();
      await expect(exigirCompetenciaValidacionVinculo(dbArea('PER'), labAuth, 'PRACTICANTE_INTERNO', 'ADMINISTRATIVA')).resolves.toBeUndefined();
      await expect(exigirCompetenciaValidacionVinculo(dbArea('SEC'), acadAuth, 'PRACTICANTE_INTERNO', 'ADMINISTRATIVA')).rejects.toMatchObject({
        code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
      });
      await expect(exigirCompetenciaValidacionVinculo(dbArea('PER'), labAuth, 'PRACTICANTE_INTERNO', 'ACADEMICA')).rejects.toMatchObject({
        code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
      });
      await expect(exigirCompetenciaValidacionVinculo(dbArea('SEC'), acadAuth, 'PRACTICANTE_INTERNO', null)).rejects.toMatchObject({
        code: 'MODALIDAD_PRACTICA_REQUERIDA',
      });
    });
  });

  describe('Regresión institucional §1.2 — Revocación selectiva por dependencia causal al cesar/suspender vínculos', () => {
    function crearPoolCeseVinculo(opts: {
      estadoAnterior: 'PENDIENTE_VALIDACION' | 'ACTIVO' | 'SUSPENDIDO';
      tipoVinculoAnterior: 'EGRESADO' | 'ESTUDIANTE' | 'ADMINISTRATIVO' | 'PRACTICANTE_INTERNO';
      modalidadAnterior?: 'ACADEMICA' | 'ADMINISTRATIVA' | null;
      vinculosRestantes?: string[];
    }) {
      const ejecutadas: Array<{ sql: string; params?: unknown[] }> = [];
      const VINC_ID = '99999999-9999-4999-8999-999999999001';
      const OBJETIVO_ID = '99999999-9999-4999-8999-999999999002';
      const PERSONA_OBJ = '99999999-9999-4999-8999-999999999003';
      const PERSONA_ACT = '99999999-9999-4999-8999-999999999004';
      const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';
      const query = vi.fn(async (sql: string, params?: unknown[]) => {
        ejecutadas.push({ sql, params });
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
        if (sql.includes('AS misma_institucion')) {
          return { rows: [{ id_persona: PERSONA_ACT, misma_institucion: true }], rowCount: 1 };
        }
        if (sql.includes('information_schema.columns') && sql.includes('token_version')) {
          return { rows: [{ existe: true }], rowCount: 1 };
        }
        if (sql.includes('to_regclass')) return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
        if (sql.includes('FROM sigd_org.area WHERE area_id')) {
          const areaCod = opts.tipoVinculoAnterior === 'ADMINISTRATIVO' ? 'PER' : 'SEC';
          return { rows: [{ codigo: areaCod }], rowCount: 1 };
        }
        if (sql.includes('AS permisos')) {
          const cap = opts.tipoVinculoAnterior === 'ADMINISTRATIVO' ? 'VALIDADOR_VINCULOS_LABORALES' : 'VALIDADOR_VINCULOS_ACADEMICOS';
          const aId = opts.tipoVinculoAnterior === 'ADMINISTRATIVO' ? AREA_OTRA : AREA_SEC;
          return {
            rows: [{
              roles: [cap],
              permisos: [{ codigo: 'IDENTIDAD_VINCULO_VALIDAR', ambito: 'AREA', areaId: aId }],
              unidad_organica_id: aId,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario') && !sql.includes('UPDATE')) {
          if (params?.[0] === AUTORIDAD_A) return { rows: [{ id_persona: PERSONA_ACT, id_documento: '11111111' }], rowCount: 1 };
          return { rows: [{ id_usuario: OBJETIVO_ID, id_persona: PERSONA_OBJ, id_documento: '22222222' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_auth.usuario_institucion')) return { rows: [{ institucion_id: INST_ID }], rowCount: 1 };
        if (sql.includes('FROM sigd_auth.vinculo_institucional') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              vinculo_id: VINC_ID, id_persona: PERSONA_OBJ, institucion_id: INST_ID,
              tipo_vinculo: opts.tipoVinculoAnterior, estado: opts.estadoAnterior,
              modalidad_practica: opts.modalidadAnterior ?? null,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('UPDATE sigd_auth.vinculo_institucional')) {
          return {
            rows: [{
              vinculo_id: VINC_ID, id_persona: PERSONA_OBJ, institucion_id: INST_ID,
              tipo_vinculo: opts.tipoVinculoAnterior, estado: 'CESADO',
              fecha_inicio: new Date().toISOString(), fecha_fin: null, fecha_cese: new Date().toISOString(),
              motivo_cese: 'Prueba selectiva', validado_por: null, validado_en: null, fuente_validacion: null,
              documento_sustento: null, evidencia_verificada: false, evidencia_referencia: null,
              evidencia_verificada_por: null, evidencia_verificada_en: null, observaciones: null,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT tipo_vinculo') && sql.includes('FROM sigd_auth.vinculo_institucional')) {
          return { rows: (opts.vinculosRestantes ?? []).map((t) => ({ tipo_vinculo: t })), rowCount: (opts.vinculosRestantes ?? []).length };
        }
        return { rows: [{ id_auditoria: 'a1' }], rowCount: 1 };
      });
      const pool = { query, connect: vi.fn(async () => ({ query, release: vi.fn() })) } as unknown as Pool;
      return { pool, ejecutadas, VINC_ID, OBJETIVO_ID };
    }

    it('caso 1a (incidente operador.demo): cesar EGRESADO en PENDIENTE_VALIDACION NO cierra SECRETARIO:SEC ni asignaciones', async () => {
      const { pool, ejecutadas, VINC_ID, OBJETIVO_ID } = crearPoolCeseVinculo({
        estadoAnterior: 'PENDIENTE_VALIDACION',
        tipoVinculoAnterior: 'EGRESADO',
        vinculosRestantes: [],
      });
      await cambiarEstadoVinculoInstitucional(pool, OBJETIVO_ID, VINC_ID, {
        estado: 'CESADO', motivoCese: 'Limpieza vínculo pendiente', cerrarAsignacionesOperativasSiSinVinculoLaboral: true,
      }, AUTORIDAD_A);
      expect(ejecutadas.some((q) => q.sql.includes('UPDATE sigd_org.usuario_rol'))).toBe(false);
      expect(ejecutadas.some((q) => q.sql.includes('UPDATE sigd_org.usuario_capacidad'))).toBe(false);
      expect(ejecutadas.some((q) => q.sql.includes('UPDATE sigd_org.asignacion_personal'))).toBe(false);
    });

    it('caso 1b y 2: cesar/suspender vínculo académico ACTIVO (EGRESADO) conserva SECRETARIO:SEC y asignacion_personal, pero revoca M47', async () => {
      const { pool, ejecutadas, VINC_ID, OBJETIVO_ID } = crearPoolCeseVinculo({
        estadoAnterior: 'ACTIVO',
        tipoVinculoAnterior: 'EGRESADO',
        vinculosRestantes: [],
      });
      await cambiarEstadoVinculoInstitucional(pool, OBJETIVO_ID, VINC_ID, {
        estado: 'SUSPENDIDO', motivoCese: 'Suspensión vínculo académico EGRESADO', cerrarAsignacionesOperativasSiSinVinculoLaboral: true,
      }, AUTORIDAD_A);
      expect(ejecutadas.some((q) => q.sql.includes('UPDATE sigd_org.usuario_rol'))).toBe(false);
      expect(ejecutadas.some((q) => q.sql.includes('UPDATE sigd_org.usuario_capacidad'))).toBe(false);
      expect(ejecutadas.some((q) => q.sql.includes('UPDATE sigd_org.asignacion_personal'))).toBe(false);
      expect(ejecutadas.some((q) => q.sql.includes('UPDATE sigd_auth.sesion_usuario'))).toBe(true);
      expect(ejecutadas.some((q) => q.sql.includes('token_version = COALESCE(token_version, 1) + 1'))).toBe(true);
    });

    it('caso 3 y 4: cesar ADMINISTRATIVO ACTIVO retira únicamente roles/capacidades dependientes y asignacion_personal; si coexiste DIRECTIVO conserva roles compatibles', async () => {
      const sinRespaldo = crearPoolCeseVinculo({
        estadoAnterior: 'ACTIVO',
        tipoVinculoAnterior: 'ADMINISTRATIVO',
        vinculosRestantes: [],
      });
      await cambiarEstadoVinculoInstitucional(sinRespaldo.pool, sinRespaldo.OBJETIVO_ID, sinRespaldo.VINC_ID, {
        estado: 'CESADO', motivoCese: 'Cese laboral sin otro vínculo', cerrarAsignacionesOperativasSiSinVinculoLaboral: true,
      }, AUTORIDAD_A);
      const updRol = sinRespaldo.ejecutadas.find((q) => q.sql.includes('UPDATE sigd_org.usuario_rol'));
      expect(updRol).toBeDefined();
      expect(updRol?.sql).toContain('AND r.codigo = ANY($3::text[])');
      expect((updRol?.params?.[2] as string[])).toContain('SECRETARIO');
      expect((updRol?.params?.[2] as string[])).not.toContain('ESTUDIANTE');
      expect(sinRespaldo.ejecutadas.some((q) => q.sql.includes('UPDATE sigd_org.asignacion_personal'))).toBe(true);

      const conDirectivo = crearPoolCeseVinculo({
        estadoAnterior: 'ACTIVO',
        tipoVinculoAnterior: 'ADMINISTRATIVO',
        vinculosRestantes: ['DIRECTIVO'],
      });
      await cambiarEstadoVinculoInstitucional(conDirectivo.pool, conDirectivo.OBJETIVO_ID, conDirectivo.VINC_ID, {
        estado: 'CESADO', motivoCese: 'Cese administrativo manteniendo directivo', cerrarAsignacionesOperativasSiSinVinculoLaboral: true,
      }, AUTORIDAD_A);
      expect(conDirectivo.ejecutadas.some((q) => q.sql.includes('UPDATE sigd_org.usuario_rol'))).toBe(false);
      expect(conDirectivo.ejecutadas.some((q) => q.sql.includes('UPDATE sigd_org.asignacion_personal'))).toBe(false);
    });
  });
});
