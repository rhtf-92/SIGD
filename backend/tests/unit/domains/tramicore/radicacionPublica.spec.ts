import express from 'express';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const TRAMITE_ID = '11111111-1111-4111-8111-111111111111';
const PERSONA_PUBLICA_ID = '22222222-2222-4222-8222-222222222222';
const AUTH_USUARIO_ID = '33333333-3333-4333-8333-333333333333';
const AUTH_PERSONA_ID = '44444444-4444-4444-8444-444444444444';
const EXPEDIENTE_ID = '55555555-5555-4555-8555-555555555555';
const ORDEN_ID = '66666666-6666-4666-8666-666666666666';
const AREA_ID = '77777777-7777-4777-8777-777777777777';

interface ConsultaRegistrada {
  sql: string;
  params: unknown[];
}

function crearAppRadicacion(opciones?: { idDocumentoPersona?: string }) {
  const consultasClient: ConsultaRegistrada[] = [];
  const docId = opciones?.idDocumentoPersona ?? '74123456';

  const clientQuery = vi.fn(
    async (sql: string, params: unknown[] = []): Promise<{ rows: unknown[]; rowCount: number }> => {
      consultasClient.push({ sql, params });
      const texto = sql.replace(/\s+/g, ' ').trim();

      if (
        texto === 'BEGIN' ||
        texto === 'COMMIT' ||
        texto === 'ROLLBACK' ||
        texto.startsWith('SAVEPOINT') ||
        texto.startsWith('RELEASE SAVEPOINT') ||
        texto.startsWith('ROLLBACK TO SAVEPOINT')
      ) {
        return { rows: [], rowCount: 0 };
      }

      if (texto.includes('FROM sigd_tupa.tramite_version tv') && texto.includes('requiere_adjuntos')) {
        return {
          rows: [{ tramite_version_id: TRAMITE_ID, requiere_adjuntos: true }],
          rowCount: 1,
        };
      }

      if (texto.includes('FROM sigd_auth.persona WHERE id_persona = $1')) {
        return {
          rows: [{ id_persona: AUTH_PERSONA_ID, id_documento: docId }],
          rowCount: 1,
        };
      }

      if (texto.includes('FROM sigd_auth.persona WHERE tipo = $1 AND id_documento = $2')) {
        return { rows: [], rowCount: 0 };
      }

      if (texto.startsWith('INSERT INTO sigd_auth.persona ')) {
        return { rows: [{ id_persona: PERSONA_PUBLICA_ID }], rowCount: 1 };
      }

      if (
        texto.startsWith('INSERT INTO sigd_auth.persona_natural') ||
        texto.startsWith('INSERT INTO sigd_auth.persona_juridica')
      ) {
        return { rows: [], rowCount: 1 };
      }

      if (texto.includes('FROM sigd_org.calendario_laboral')) {
        return { rows: [], rowCount: 0 };
      }

      if (texto.includes('SELECT id_documento FROM sigd_auth.persona WHERE id_persona = $1')) {
        return { rows: [{ id_documento: docId }], rowCount: 1 };
      }

      if (texto.startsWith('INSERT INTO sigd_tra.expediente')) {
        return {
          rows: [
            {
              expediente_id: EXPEDIENTE_ID,
              cut: 'EXP-2026-000101',
              fecha_radicacion_legal: new Date('2026-11-29T15:00:00.000Z'),
            },
          ],
          rowCount: 1,
        };
      }

      if (texto.startsWith('UPDATE sigd_tra.expediente SET numero = $1')) {
        return { rows: [], rowCount: 1 };
      }

      if (
        texto.startsWith('INSERT INTO sigd_tra.asiento_registro') ||
        texto.startsWith('INSERT INTO sigd_auth.notificacion_casilla') ||
        texto.startsWith('INSERT INTO sigd_rut.movimiento_tramite') ||
        texto.startsWith('INSERT INTO sigd_tes.evento_pago') ||
        texto.startsWith('INSERT INTO sigd_audit.bitacora_auditoria')
      ) {
        return { rows: [], rowCount: 1 };
      }

      if (texto.includes("FROM sigd_org.area WHERE codigo = 'ARE_MPV'")) {
        return { rows: [{ area_id: AREA_ID }], rowCount: 1 };
      }

      if (texto.includes('FROM sigd_tupa.tramite_version tv') && texto.includes('monto_efectivo')) {
        return {
          rows: [{ codigo: '01', denominacion: 'Certificado de estudios', monto_efectivo: '11.00' }],
          rowCount: 1,
        };
      }

      if (texto.includes("nextval('sigd_tes.seq_orden_pago')")) {
        return { rows: [{ seq: '101' }], rowCount: 1 };
      }

      if (texto.startsWith('INSERT INTO sigd_tes.orden_pago')) {
        return {
          rows: [
            {
              orden_pago_id: ORDEN_ID,
              codigo_orden: 'ORD-2026-000101',
              creado_en: new Date('2026-11-29T15:00:00.000Z'),
            },
          ],
          rowCount: 1,
        };
      }

      if (texto.includes('FROM sigd_tes.medio_pago')) {
        return { rows: [], rowCount: 0 };
      }

      return { rows: [], rowCount: 0 };
    },
  );

  const poolQuery = vi.fn(
    async (sql: string): Promise<{ rows: unknown[]; rowCount: number }> => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return { rows: [{ id_persona: AUTH_PERSONA_ID, activo: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  );

  const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
  const pool = { query: poolQuery, connect: vi.fn(async () => client) } as unknown as Pool;

  const app = express();
  app.use(express.json());
  app.use('/api/v1', crearRouterTramites(pool, async () => []));
  app.use(errorMiddleware);

  return { app, consultasClient };
}

function payloadBase(overrides?: Record<string, unknown>) {
  return {
    asunto: 'Solicitud de certificado de estudios superiores completos',
    idTipoTramiteTupa: TRAMITE_ID,
    nombreSolicitante: 'María Elena Vargas Paredes',
    tipoDocumento: 'DNI',
    numeroDocumento: '74123456',
    nombres: 'María Elena',
    apellidos: 'Vargas Paredes',
    telefono: '961987654',
    correo: 'maria.vargas@ejemplo.pe',
    totalFolios: 2,
    documentos: [
      {
        nombreArchivo: 'solicitud.pdf',
        contentType: 'application/pdf',
        tamanoBytes: 12000,
        hashSha256: 'a'.repeat(64),
      },
    ],
    ...overrides,
  };
}

describe('TramiCore · Radicación pública sin iniciar sesión (#14)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('radica sin token con DNI creando persona_natural, omitiendo casilla y usando operador de sistema', async () => {
    const { app, consultasClient } = crearAppRadicacion({ idDocumentoPersona: '74123456' });

    const res = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .send(payloadBase());

    expect(res.status).toBe(201);
    expect(res.body.cut).toBe('EXP-2026-000101');
    expect(res.body.cargoDigital.codigo).toMatch(/^CARGO-/);

    expect(consultasClient.some((q) => q.sql.includes('INSERT INTO sigd_auth.persona_natural'))).toBe(true);
    expect(consultasClient.some((q) => q.sql.includes('INSERT INTO sigd_auth.notificacion_casilla'))).toBe(false);

    const mov = consultasClient.find((q) => q.sql.includes('INSERT INTO sigd_rut.movimiento_tramite'));
    expect(mov).toBeDefined();
    expect(mov!.params[1]).toBe('00000000-0000-0000-0000-000000000001');
  });

  it('radica sin token con RUC registrando persona_juridica', async () => {
    const { app, consultasClient } = crearAppRadicacion({ idDocumentoPersona: '20123456789' });

    const res = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .send(
        payloadBase({
          tipoDocumento: 'RUC',
          numeroDocumento: '20123456789',
          nombreSolicitante: 'Instituto Tecnológico Ejemplo SAC',
          nombres: 'Instituto Tecnológico Ejemplo SAC',
          apellidos: '',
        }),
      );

    expect(res.status).toBe(201);
    expect(consultasClient.some((q) => q.sql.includes('INSERT INTO sigd_auth.persona_juridica'))).toBe(true);
    expect(consultasClient.some((q) => q.sql.includes('INSERT INTO sigd_auth.notificacion_casilla'))).toBe(false);
  });

  it('rechaza con 400 VALIDATION_ERROR si se envía sin token y sin numeroDocumento', async () => {
    const { app } = crearAppRadicacion();
    const { numeroDocumento: _omitido, ...sinDocumento } = payloadBase();

    const res = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .send(sinDocumento);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('mantiene el comportamiento autenticado cuando llega Bearer token válido y registra constancia en casilla', async () => {
    const { app, consultasClient } = crearAppRadicacion();
    const token = firmarTokenAcceso({ sub: AUTH_USUARIO_ID, roles: ['CIUDADANO'] });

    const res = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${token}`)
      .send(payloadBase());

    expect(res.status).toBe(201);
    const casilla = consultasClient.find((q) => q.sql.includes('INSERT INTO sigd_auth.notificacion_casilla'));
    expect(casilla).toBeDefined();
    expect(casilla!.params[0]).toBe(AUTH_USUARIO_ID);
  });
});
