import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { DocumentoStorageService } from '../../../../src/core/storage/documento-storage.service.js';

describe('Trámites Interárea — Validación UUID M54, Áreas Vigentes y Autoridad de Origen', () => {
  const AREA_SDA_ID = 'a0000000-0000-0000-0000-000000000001';
  const AREA_DSI_ID = 'a0000000-0000-0000-0000-000000000008';
  const AREA_INACTIVA_ID = 'a0000000-0000-0000-0000-000000000099';
  const USER_DSI_ID = '50000000-0000-4000-8000-000000000008';
  const USER_DIR_ID = '50000000-0000-4000-8000-000000000002';

  const AREAS_DB = new Map<string, { area_id: string; codigo: string; nombre: string; vigente: boolean }>([
    [AREA_SDA_ID, { area_id: AREA_SDA_ID, codigo: 'SDA', nombre: 'Subdirección Académica', vigente: true }],
    [AREA_DSI_ID, { area_id: AREA_DSI_ID, codigo: 'COORD_DSI', nombre: 'Coordinación DSI', vigente: true }],
    [AREA_INACTIVA_ID, { area_id: AREA_INACTIVA_ID, codigo: 'OBS', nombre: 'Área Inactiva', vigente: false }],
  ]);

  let areasUsuario: Record<string, string> = {};

  beforeEach(() => {
    process.env.AUTH_JWT_SECRET =
      process.env.AUTH_JWT_SECRET || 'unit-test-secret-not-for-production-min32chars';

    areasUsuario = {
      [USER_DSI_ID]: AREA_DSI_ID,
      [USER_DIR_ID]: 'a0000000-0000-0000-0000-000000000002',
    };

    vi.restoreAllMocks();
    vi.spyOn(DocumentoStorageService.prototype, 'subirDocumentoPdf').mockImplementation(
      async (params: { s3Key: string; buffer: Buffer }) => ({
        s3Bucket: 'sigd-local',
        s3Key: params.s3Key,
        tamanoBytes: params.buffer.length,
        sha256: 'a'.repeat(64),
        magicBytes: '25504446',
        mimeType: 'application/pdf',
      }),
    );
  });

  function crearMockPool() {
    const queryFn = async (rawSql: string, params: any[] = []) => {
      const sql = String(rawSql).replace(/\s+/g, ' ').trim();
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql.toUpperCase())) {
        return { rowCount: 0, rows: [] };
      }

      if (sql.includes('sigd_auth.sesion_usuario')) {
        return { rowCount: 1, rows: [{ ok: 1 }] };
      }

      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        const uid = String(params[0] ?? '');
        const area = areasUsuario[uid] ?? null;
        return {
          rowCount: 1,
          rows: [{
            id_usuario: uid,
            activo: true,
            nombre_completo: uid === USER_DIR_ID ? 'Director General' : 'Coordinador DSI',
            area_id: area,
          }],
        };
      }

      if (sql.includes('FROM sigd_org.area')) {
        const areaId = String(params[0] ?? '');
        const area = AREAS_DB.get(areaId);
        if (!area) return { rowCount: 0, rows: [] };
        if (sql.includes('vigente = true') && !area.vigente) {
          return { rowCount: 0, rows: [] };
        }
        return { rowCount: 1, rows: [area] };
      }

      if (
        sql.includes('FROM sigd_org.usuario_rol') ||
        sql.includes('FROM sigd_org.asignacion_perfil_operativo') ||
        sql.includes('FROM sigd_org.responsabilidad_temporal')
      ) {
        const uid = String(params[0] ?? '');
        const area = String(params[1] ?? '');
        if (areasUsuario[uid] === area) {
          return { rowCount: 1, rows: [{ '?column?': 1 }] };
        }
        return { rowCount: 0, rows: [] };
      }

      if (sql.includes('INSERT INTO sigd_auth.persona ')) {
        return { rowCount: 1, rows: [{ id_persona: '99999999-0000-4000-8000-000000000001' }] };
      }

      if (sql.includes('fn_generar_cut')) {
        return { rowCount: 1, rows: [{ cut: 'EXP-2026-000120' }] };
      }

      if (sql.includes('sigd_tra.secuencia_cut') || sql.includes('siguiente_cut') || sql.includes('MAX(')) {
        return { rowCount: 1, rows: [{ numero: 120, siguiente: 120, seq: 120 }] };
      }

      if (sql.includes('FROM sigd_doc.tipo_documento')) {
        return { rowCount: 1, rows: [{ tipo_documental_id: '88888888-0000-4000-8000-000000000001' }] };
      }

      if (sql.includes('INSERT INTO sigd_tra.tramite')) {
        expect(sql).toContain("'EN_TRAMITE'");
        return { rowCount: 1, rows: [] };
      }

      if (sql.includes('INSERT INTO sigd_tra.expediente ')) {
        return { rowCount: 1, rows: [{ expediente_id: '77777777-0000-4000-8000-000000000001' }] };
      }

      if (sql.includes('INSERT INTO sigd_doc.documento_adjunto')) {
        return { rowCount: 1, rows: [{ documento_adjunto_id: '66666666-0000-4000-8000-000000000001' }] };
      }

      if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
        return { rowCount: 1, rows: [{ id_movimiento: '55555555-0000-4000-8000-000000000001' }] };
      }

      if (sql.includes('sigd_tra.feriados') || sql.includes('sigd_doc.feriado')) {
        return { rowCount: 0, rows: [] };
      }

      return { rowCount: 1, rows: [] };
    };

    return {
      query: queryFn,
      connect: async () => ({ query: queryFn, release: () => {} }) as unknown as PoolClient,
    } as unknown as Pool;
  }

  function buildApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/v1', crearRouterTramites(crearMockPool()));
    app.use(errorMiddleware);
    return app;
  }

  it('acepta UUIDs estructurales de áreas M54 (a0000000-...-0008 -> ...-0001) cuando el actor pertenece al área origen', async () => {
    const app = buildApp();
    const tokenDsi = firmarTokenAcceso({
      sub: USER_DSI_ID,
      roles: ['SECRETARIO'],
      ctx: 'INSTITUCIONAL',
    });

    const res = await request(app)
      .post('/api/v1/tramites/interarea')
      .set('Authorization', `Bearer ${tokenDsi}`)
      .send({
        tipoFlujo: 'INTERAREA_GENERAL',
        areaOrigenId: AREA_DSI_ID,
        areaDestinoId: AREA_SDA_ID,
        asunto: 'Solicitud de coordinación académica DSI a SDA',
        detalleRequerimiento: 'Se remite requerimiento interárea con UUID M54 válido.',
      });

    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.expedienteId).toBeTruthy();
  });

  it('rechaza UUIDs malformados con HTTP 400', async () => {
    const app = buildApp();
    const tokenDsi = firmarTokenAcceso({
      sub: USER_DSI_ID,
      roles: ['SECRETARIO'],
      ctx: 'INSTITUCIONAL',
    });

    const res = await request(app)
      .post('/api/v1/tramites/interarea')
      .set('Authorization', `Bearer ${tokenDsi}`)
      .send({
        tipoFlujo: 'INTERAREA_GENERAL',
        areaOrigenId: 'uuid-invalido-123',
        areaDestinoId: AREA_SDA_ID,
        asunto: 'Intento con UUID inválido',
        detalleRequerimiento: 'Debe rechazarse por validación de formato UUID.',
      });

    expect(res.status).toBe(400);
  });

  it('rechaza área de origen o destino inexistente o no vigente con HTTP 404', async () => {
    const app = buildApp();
    const tokenDir = firmarTokenAcceso({
      sub: USER_DIR_ID,
      roles: ['DIRECTOR'],
      ctx: 'INSTITUCIONAL',
    });

    const resOrigenInactivo = await request(app)
      .post('/api/v1/tramites/interarea')
      .set('Authorization', `Bearer ${tokenDir}`)
      .send({
        tipoFlujo: 'INTERAREA_GENERAL',
        areaOrigenId: AREA_INACTIVA_ID,
        areaDestinoId: AREA_SDA_ID,
        asunto: 'Origen no vigente',
        detalleRequerimiento: 'Área inactiva no debe permitir radicación.',
      });
    expect(resOrigenInactivo.status).toBe(404);

    const resDestinoInactivo = await request(app)
      .post('/api/v1/tramites/interarea')
      .set('Authorization', `Bearer ${tokenDir}`)
      .send({
        tipoFlujo: 'INTERAREA_GENERAL',
        areaOrigenId: AREA_DSI_ID,
        areaDestinoId: AREA_INACTIVA_ID,
        asunto: 'Destino no vigente',
        detalleRequerimiento: 'Área destino inactiva no debe permitir radicación.',
      });
    expect(resDestinoInactivo.status).toBe(404);
  });

  it('deniega con HTTP 403 cuando un operador de unidad intenta emitir en nombre de un área ajena', async () => {
    const app = buildApp();
    const tokenDsi = firmarTokenAcceso({
      sub: USER_DSI_ID,
      roles: ['SECRETARIO'],
      ctx: 'INSTITUCIONAL',
    });

    const res = await request(app)
      .post('/api/v1/tramites/interarea')
      .set('Authorization', `Bearer ${tokenDsi}`)
      .send({
        tipoFlujo: 'INTERAREA_GENERAL',
        areaOrigenId: AREA_SDA_ID,
        areaDestinoId: AREA_DSI_ID,
        asunto: 'Suplantación de área origen SDA',
        detalleRequerimiento: 'Un operador de COORD_DSI no puede emitir como SDA.',
      });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('BOLA_VIOLATION_AREA_ORIGEN_AJENA');
  });
});
