import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import express from 'express';
import request from 'supertest';
import {
  devolverExpedienteControlado,
  evaluarRutasDevolucionPermitidas,
  registrarObservacionInterna,
  responderObservacionInterna,
  verificarObservacionInterna,
} from '../../../../src/domains/rutadoc/observacionesInternas.service.js';
import { validarSustentoDocumentalParaActuacion } from '../../../../src/domains/docucore/motorDocumental.service.js';
import { crearRouterCasilla } from '../../../../src/domains/identicore/casilla.router.js';
import { verificarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { validarEstadoSesionJwt } from '../../../../src/core/auth/session-revocation.guard.js';

vi.mock('../../../../src/core/auth/jwt.service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/core/auth/jwt.service.js')>();
  return {
    ...actual,
    extraerTokenBearer: vi.fn((h?: string) => (h?.startsWith('Bearer ') ? h.slice(7) : null)),
    verificarTokenAcceso: vi.fn(() => ({ sub: '99999999-9999-4999-8999-999999999001', roles: ['CIUDADANO'] })),
  };
});

vi.mock('../../../../src/core/auth/session-revocation.guard.js', () => ({
  validarEstadoSesionJwt: vi.fn(async () => undefined),
}));

const EXP_ID = '22222222-2222-4222-8222-222222222040';
const AREA_MP = 'a0000000-0000-0000-0000-000000000010';
const AREA_SEC_ACAD = 'a0000000-0000-0000-0000-000000000012';
const AREA_SDA = 'a0000000-0000-0000-0000-000000000001';
const USER_SEC = '11111111-1111-4111-8111-111111111012';
const USER_MP = '11111111-1111-4111-8111-111111111010';
const OBS_ID = '66666666-6666-4666-8666-666666666001';
const DOC_BORRADOR_ID = '55555555-5555-4555-8555-555555555404';
const SHA_VALIDO = 'a'.repeat(64);

describe('Bloque 6A-4 — Observaciones y Devoluciones Internas (Reglas, Seguridad y Casilla)', () => {
  it('validarSustentoDocumentalParaActuacion rechaza borradores sin conformidad en OBSERVAR_INTERNA, DEVOLVER_INTERNA y RESPONDER_OBSERVACION_INTERNA', async () => {
    const buildClientBorrador = () =>
      ({
        query: vi.fn(async (sql: string) => {
          if (sql.includes("to_regclass('sigd_doc.configuracion_tipo_documento')")) {
            return { rows: [{ cfg: 'ok', pol: 'ok', reg: 'ok', vinc: 'ok' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_doc.documento_interno di')) {
            return {
              rowCount: 1,
              rows: [
                {
                  documento_interno_id: DOC_BORRADOR_ID,
                  tipo_documental_codigo: 'MEM',
                  area_emisora_id: AREA_SEC_ACAD,
                  area_destinataria_id: AREA_MP,
                  expediente_id: EXP_ID,
                  estado: 'BORRADOR',
                  numero_documento: null,
                  sha256_preliminar: SHA_VALIDO,
                  sha256_firmado: null,
                },
              ],
            };
          }
          if (sql.includes('FROM sigd_doc.configuracion_tipo_documento')) {
            return {
              rowCount: 1,
              rows: [{ codigo: 'MEM', es_operativo: true, admite_expediente: true, firma_requerida: true }],
            };
          }
          if (sql.includes('AS existe')) return { rows: [{ existe: true }], rowCount: 1 };
          if (sql.includes('SELECT r.modo_sustento')) return { rows: [{ modo_sustento: 'OPCIONAL' }], rowCount: 1 };
          if (sql.includes('SELECT exige_estado_minimo')) return { rows: [{ exige_estado_minimo: 'EMITIDO' }], rowCount: 1 };
          return { rows: [], rowCount: 0 };
        }),
      }) as unknown as PoolClient;

    for (const accion of [
      'OBSERVAR_INTERNA',
      'DEVOLVER_INTERNA',
      'RESPONDER_OBSERVACION_INTERNA',
    ] as const) {
      await expect(
        validarSustentoDocumentalParaActuacion(buildClientBorrador(), {
          expedienteId: EXP_ID,
          accionRutaDoc: accion,
          areaOrigenId: AREA_SEC_ACAD,
          documentoInternoId: DOC_BORRADOR_ID,
        }),
      ).rejects.toMatchObject({ code: 'DOCUMENTO_SUSTENTO_NO_CONSOLIDADO' });
    }
  });

  it('evaluarRutasDevolucionPermitidas bloquea salto directo SDA -> MP cuando el remitente inmediato fue SEC_ACAD', async () => {
    const mockDb = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_rut.movimiento_tramite')) {
          return {
            rows: [
              { id_movimiento: 'mov-2', secuencia: '5', area_origen_id: AREA_SEC_ACAD, area_destino_id: AREA_SDA, es_devolucion: false },
              { id_movimiento: 'mov-1', secuencia: '3', area_origen_id: AREA_MP, area_destino_id: AREA_SEC_ACAD, es_devolucion: false },
            ],
          };
        }
        if (sql.includes("WHERE codigo = 'MP'")) {
          return { rows: [{ area_id: AREA_MP }] };
        }
        if (sql.includes('FROM sigd_org.area WHERE area_id = ANY')) {
          return {
            rows: [
              { area_id: AREA_SEC_ACAD, codigo: 'SEC_ACAD', nombre: 'Secretaría Académica' },
              { area_id: AREA_MP, codigo: 'MP', nombre: 'Mesa de Partes' },
            ],
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const enrutabilidadStub = {
      evaluarEnrutabilidadAreas: vi.fn(async () =>
        new Map([
          [AREA_SEC_ACAD, { existe: true, vigente: true, enrutable: true, nombre: 'Secretaría Académica' }],
          [AREA_MP, { existe: true, vigente: true, enrutable: true, nombre: 'Mesa de Partes' }],
        ]),
      ),
    } as any;
    const tupaStub = {
      resolverDestinoTupa: vi.fn(async () => ({ unidadResponsableId: AREA_SEC_ACAD })),
    } as any;

    const res = await evaluarRutasDevolucionPermitidas(mockDb, EXP_ID, AREA_SDA, enrutabilidadStub, tupaStub);
    const rutaSec = res.rutas.find((r) => r.areaId === AREA_SEC_ACAD);
    const rutaMp = res.rutas.find((r) => r.areaId === AREA_MP);

    expect(rutaSec?.permitida).toBe(true);
    expect(rutaMp?.permitida).toBe(false);
    expect(rutaMp?.motivo).toContain('Mesa de Partes');

    // Intento de devolver directamente SDA -> MP debe fallar con DEVOLUCION_DESTINO_NO_PERMITIDO
    const mockClientDev = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("to_regclass('sigd_rut.observacion_interna_expediente')")) {
          return { rows: [{ obs: 'ok', resp: 'ok' }], rowCount: 1 };
        }
        return mockDb.query(sql);
      }),
    } as unknown as PoolClient;

    await expect(
      devolverExpedienteControlado(mockClientDev, {
        expedienteId: EXP_ID,
        cut: 'EXP-2026-000040',
        estadoActual: 'EN_REVISION',
        areaActualId: AREA_SDA,
        usuarioActorId: USER_SEC,
        personaActorId: USER_SEC,
        datos: {
          area_destino_id: AREA_MP,
          motivo: 'Intento de devolver saltando a Mesa de Partes directamente.',
          documentos_faltantes: [],
          anexos_referencias: [],
        },
        enrutabilidadSvc: enrutabilidadStub,
        tupaDestinoSvc: tupaStub,
      }),
    ).rejects.toMatchObject({ code: 'DEVOLUCION_DESTINO_NO_PERMITIDO' });
  });

  it('verificarObservacionInterna exige SoD (no permite auto-aprobar respuesta del mismo usuario) y BOLA de unidad', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("to_regclass('sigd_rut.observacion_interna_expediente')")) {
          return { rows: [{ obs: 'ok', resp: 'ok' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_rut.observacion_interna_expediente') && sql.includes('FOR UPDATE')) {
          return {
            rowCount: 1,
            rows: [
              {
                observacion_interna_id: OBS_ID,
                expediente_id: EXP_ID,
                numero_observacion: 1,
                estado: 'RESPONDIDA_PENDIENTE_VERIFICACION',
                area_emisora_id: AREA_SEC_ACAD,
                area_destino_id: AREA_MP,
              },
            ],
          };
        }
        if (sql.includes("tipo_actuacion = 'RESPUESTA_INTERNA'")) {
          return { rows: [{ usuario_actor_id: USER_SEC }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as PoolClient;

    await expect(
      verificarObservacionInterna(client, {
        expedienteId: EXP_ID,
        cut: 'EXP-2026-000040',
        observacionId: OBS_ID,
        usuarioActorId: USER_SEC,
        personaActorId: USER_SEC,
        tienePertenenciaEmisora: true,
        datos: { resultado: 'CONFORME', detalle: 'Autoaprobación indebida' },
      }),
    ).rejects.toMatchObject({ code: 'SOD_VERIFICACION_OBSERVACION_INTERNA' });

    await expect(
      responderObservacionInterna(client, {
        expedienteId: EXP_ID,
        cut: 'EXP-2026-000040',
        estadoActual: 'EN_REVISION',
        areaActualId: AREA_SEC_ACAD,
        observacionId: OBS_ID,
        usuarioActorId: USER_SEC,
        personaActorId: USER_SEC,
        actorUnidadOrganicaId: AREA_SEC_ACAD,
        tienePertenenciaDestino: false,
        datos: { detalle: 'Intento de responder observación dirigida a MP.', anexos: [] },
      }),
    ).rejects.toMatchObject({ code: 'BOLA_OBSERVACION_UNIDAD_AJENA' });
  });

  it('Casilla Electrónica ciudadana excluye explícitamente avisos internos de RutaDoc', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('COUNT(*)')) {
        return { rows: [{ total: '0', no_leidas: '0', con_acuse: '0' }] };
      }
      return { rows: [] };
    });
    const app = express();
    app.use('/api/v1', crearRouterCasilla({ query: queryMock } as unknown as Pool));

    const res = await request(app)
      .get('/api/v1/casilla/notificaciones')
      .set('Authorization', 'Bearer token-ciudadano');

    expect(res.status).toBe(200);
    expect(verificarTokenAcceso).toHaveBeenCalled();
    expect(validarEstadoSesionJwt).toHaveBeenCalled();
    expect(String(queryMock.mock.calls[0][0])).toContain("'OBSERVACION_INTERNA_EXPEDIENTE'");
    expect(String(queryMock.mock.calls[0][0])).toContain("'DEVOLUCION_INTERNA_EXPEDIENTE'");
    expect(String(queryMock.mock.calls[0][0])).toContain("'RESPUESTA_OBSERVACION_INTERNA'");
  });

  it('registrarObservacionInterna rechaza dirigir observación a la misma unidad en custodia', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("to_regclass('sigd_rut.observacion_interna_expediente')")) {
          return { rows: [{ obs: 'ok', resp: 'ok' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as PoolClient;

    await expect(
      registrarObservacionInterna(client, {
        expedienteId: EXP_ID,
        cut: 'EXP-2026-000040',
        estadoActual: 'EN_REVISION',
        areaActualId: AREA_SEC_ACAD,
        usuarioActorId: USER_SEC,
        personaActorId: USER_MP,
        datos: {
          area_destino_id: AREA_SEC_ACAD,
          motivo: 'Observación dirigida erróneamente a la misma unidad actual.',
          documentos_faltantes: [],
          anexos_referencias: [],
        },
        enrutabilidadSvc: {} as any,
        tupaDestinoSvc: {} as any,
      }),
    ).rejects.toMatchObject({ code: 'OBSERVACION_MISMA_UNIDAD_NO_PERMITIDA' });
  });
});
