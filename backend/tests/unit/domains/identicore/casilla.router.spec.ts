import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { crearRouterCasilla } from '../../../../src/domains/identicore/casilla.router.js';
import { firmarTokenAcceso, secretoJwt } from '../../../../src/core/auth/jwt.service.js';

const usuarioId = '11111111-1111-4111-8111-111111111111';
const notificacionId = '22222222-2222-4222-8222-222222222222';
function crearNotificacion() {
  const fecha = new Date('2026-06-10T12:00:00.000Z');
  return {
    id: notificacionId,
    usuario_id: usuarioId,
    correo_destinatario: 'ana@example.edu.pe',
    cut: 'EXP-2026-000123',
    asunto: 'Solicitud de constancia',
    tipo_acto: 'Cargo de Recepcion Virtual',
    numero_documento: 'CARGO-ABCDEF012345',
    cuerpo: { cut: 'EXP-2026-000123', canal: 'MESA_VIRTUAL' },
    referencia: null,
    estado: 'NO_LEIDO' as const,
    fecha_deposito: fecha,
    fecha_lectura: null,
    hash_sha256: 'a'.repeat(64),
    cvd: 'A'.repeat(24),
    id_acuse: null,
    acuse_hash_sha256: null,
    acuse_sellado_tiempo: null,
    documento_url: null,
    creado_en: fecha,
  };
}

function crearApp(pool: Pool) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', crearRouterCasilla(pool));
  return app;
}

function tokenAcceso() {
  return firmarTokenAcceso({ sub: usuarioId, secreto: secretoJwt() });
}

describe('Casilla router para cargos de radicación', () => {
  it('incluye la notificación de cargo del usuario autenticado en su bandeja', async () => {
    const notificacion = crearNotificacion();
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('COUNT(*)::text as total')) {
        return { rows: [{ total: '1' }] };
      }
      if (sql.includes('ORDER BY fecha_deposito DESC')) {
        return { rows: [notificacion] };
      }
      return { rows: [] };
    });
    const app = crearApp({ query } as unknown as Pool);

    const respuesta = await request(app)
      .get('/api/v1/casilla/notificaciones')
      .set('Authorization', `Bearer ${tokenAcceso()}`);

    expect(respuesta.status).toBe(200);
    expect(respuesta.body.data).toHaveLength(1);
    expect(respuesta.body.data[0]).toMatchObject({
      cut: 'EXP-2026-000123',
      tipo: 'CONSTANCIA',
      actoAdministrativo: {
        tipoActo: 'Cargo de Recepcion Virtual',
        numeroDocumento: 'CARGO-ABCDEF012345',
      },
    });
    expect(query.mock.calls[0][0]).toContain('n.usuario_id IS NULL');
  });

  it('devuelve el acuse que quedó persistido al emitirlo', async () => {
    const notificacion = crearNotificacion();
    const fechaAcuse = new Date('2026-06-10T12:01:00.000Z');
    const hashAcuse = 'b'.repeat(64);
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT * FROM sigd_auth.notificacion_casilla')) {
        return { rows: [notificacion] };
      }
      if (sql.includes('UPDATE sigd_auth.notificacion_casilla')) {
        return {
          rows: [{
            id_acuse: 'ACU-2026-22222222',
            acuse_hash_sha256: hashAcuse,
            acuse_sellado_tiempo: fechaAcuse,
          }],
        };
      }
      return { rows: [] };
    });
    const app = crearApp({ query } as unknown as Pool);

    const respuesta = await request(app)
      .post(`/api/v1/casilla/notificaciones/${notificacionId}/acuse`)
      .set('Authorization', `Bearer ${tokenAcceso()}`)
      .send({ confirmacionAdministrado: true });

    expect(respuesta.status).toBe(201);
    expect(respuesta.body.data).toMatchObject({
      idAcuse: 'ACU-2026-22222222',
      hashSha256Acuse: hashAcuse,
      timestampGeneracionIso: fechaAcuse.toISOString(),
    });
    expect(query.mock.calls[1][0]).toContain('RETURNING id_acuse, acuse_hash_sha256, acuse_sellado_tiempo');
  });
});
