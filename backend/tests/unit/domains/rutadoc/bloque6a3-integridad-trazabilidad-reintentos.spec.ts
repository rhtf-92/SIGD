import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import express from 'express';
import request from 'supertest';
import { RepositorioPostgresTrazabilidadRutaDoc } from '../../../../src/domains/rutadoc/trazabilidad.repository.js';
import {
  consultarReintentoIdempotenteDerivacion,
  resolverOperadorBigInt,
} from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearRouterDerivaciones } from '../../../../src/domains/rutadoc/derivaciones.controller.js';
import { ForbiddenError } from '../../../../src/shared/domain/errors/index.js';

const EXP_ID = '22222222-2222-4222-8222-222222222015';
const MOV_ID = '33333333-3333-4333-8333-333333333015';
const DOC_INF_ID = '55555555-5555-4555-8555-555555555015';
const AREA_MP = 'a0000000-0000-4000-8000-000000000010';
const AREA_SEC_ACAD = 'a0000000-0000-4000-8000-000000000012';
const AREA_SDA = 'a0000000-0000-4000-8000-000000000001';
const USER_ORIG = '11111111-1111-4111-8111-111111111012';
const USER_COLISION_HEX = '11111111-1111-4111-9999-999999999999'; // Mismos 15 primeros hex dígitos -> mismo BigInt
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

describe('Bloque 6A-3 — Coherencia histórica/actual en trazabilidad y seguridad de reintentos idempotentes', () => {
  it('Trazabilidad distingue estado histórico al vincular, estado actual, versión vinculada/actual y usa NO DETERMINADO si falta historial', async () => {
    const queryMock = vi.fn(async () => ({
      rows: [
        {
          movimiento_id: MOV_ID,
          codigo_expediente: 'EXP-2026-000015',
          secuencia: '6',
          fecha_hora: new Date('2026-11-28T05:25:31.354Z'),
          estado_anterior: 'EN_REVISION',
          evento: 'DERIVACION',
          estado_nuevo: 'DERIVADO',
          usuario_operador_id: resolverOperadorBigInt(USER_ORIG),
          usuario_responsable_nombre: 'Secretario Lab',
          area_anterior_id: AREA_SEC_ACAD,
          area_anterior_nombre: 'Secretaría Académica',
          area_anterior_codigo: 'SEC_ACAD',
          area_destino_id: AREA_SDA,
          remitente: null,
          destinatario: null,
          proveido: 'Pase con INF v2',
          datos_asociados: {
            areaId: AREA_SDA,
            areaOrigenId: AREA_SEC_ACAD,
            proveido: 'Pase con INF v2',
            version_documental_sustento: 2,
            sha256_documento_sustento: SHA_A,
          },
          tipo_actuacion: 'NORMAL',
          area_destino_nombre: 'Subdirección Académica',
          area_destino_codigo: 'SDA',
          documento_relacionado: '[INF] Informe Técnico',
          documento_interno_id: DOC_INF_ID,
          documento_interno_tipo: 'INF',
          documento_interno_numero: null,
          documento_interno_asunto: 'Informe Técnico',
          documento_interno_estado: 'BORRADOR',
          documento_interno_estado_historico: 'BORRADOR',
          documento_interno_estado_actual: 'EMITIDO',
          documento_interno_version: 2,
          documento_interno_version_actual: 3,
          documento_interno_sha256: SHA_A,
          documento_interno_area_codigo: 'SEC_ACAD',
          documento_interno_estado_revision_historico: 'REVISION_CONFORME',
          documento_interno_estado_revision_actual: 'REVISION_CONFORME',
          siguiente_evento: null,
        },
        {
          movimiento_id: '33333333-3333-4333-8333-333333333099',
          codigo_expediente: 'EXP-2026-000015',
          secuencia: '7',
          fecha_hora: new Date('2026-11-28T05:30:00.000Z'),
          estado_anterior: 'EN_REVISION',
          evento: 'DERIVACION',
          estado_nuevo: 'DERIVADO',
          usuario_operador_id: resolverOperadorBigInt(USER_ORIG),
          usuario_responsable_nombre: 'Secretario Lab',
          area_anterior_id: AREA_SDA,
          area_anterior_nombre: 'Subdirección Académica',
          area_anterior_codigo: 'SDA',
          area_destino_id: AREA_MP,
          remitente: null,
          destinatario: null,
          proveido: 'Movimiento legado sin vínculo histórico',
          datos_asociados: { areaId: AREA_MP, areaOrigenId: AREA_SDA, proveido: 'Legado' },
          tipo_actuacion: 'NORMAL',
          area_destino_nombre: 'Mesa de Partes',
          area_destino_codigo: 'MP',
          documento_relacionado: '[INF] Legado',
          documento_interno_id: DOC_INF_ID,
          documento_interno_tipo: 'INF',
          documento_interno_numero: null,
          documento_interno_asunto: 'Legado',
          documento_interno_estado: 'NO DETERMINADO',
          documento_interno_estado_historico: 'NO DETERMINADO',
          documento_interno_estado_actual: 'EMITIDO',
          documento_interno_version: null,
          documento_interno_version_actual: 3,
          documento_interno_sha256: null,
          documento_interno_area_codigo: 'SEC_ACAD',
          documento_interno_estado_revision_historico: 'NO DETERMINADO',
          documento_interno_estado_revision_actual: 'REVISION_CONFORME',
          siguiente_evento: null,
        },
      ],
    }));

    const repo = new RepositorioPostgresTrazabilidadRutaDoc({ query: queryMock } as unknown as Pool);
    const lista = await repo.listar(EXP_ID);

    expect(lista[0].documentoInternoEstado).toBe('BORRADOR');
    expect(lista[0].documentoInternoEstadoHistorico).toBe('BORRADOR');
    expect(lista[0].documentoInternoEstadoActual).toBe('EMITIDO');
    expect(lista[0].documentoInternoVersion).toBe(2);
    expect(lista[0].documentoInternoVersionActual).toBe(3);
    expect(lista[0].documentoInternoEstadoRevisionHistorico).toBe('REVISION_CONFORME');
    expect(lista[1].documentoInternoEstadoHistorico).toBe('NO DETERMINADO');
    expect(lista[1].documentoInternoEstadoRevisionHistorico).toBe('NO DETERMINADO');
    expect(queryMock.mock.calls[0][0]).toContain("COALESCE(NULLIF(cand.estado_documento_al_vincular, ''), 'NO DETERMINADO') AS estado_historico");
  });

  it('Trazabilidad hace fallback seguro ante 42P01 (entorno sigd_prueba sin M74)', async () => {
    const queryMock = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('relation "sigd_doc.informe_tecnico_detalle" does not exist'), { code: '42P01' }))
      .mockResolvedValueOnce({ rows: [] });
    const repo = new RepositorioPostgresTrazabilidadRutaDoc({ query: queryMock } as unknown as Pool);
    const res = await repo.listar(EXP_ID);
    expect(res).toEqual([]);
    expect(queryMock).toHaveBeenCalledTimes(2);
    expect(String(queryMock.mock.calls[1][0])).not.toContain('informe_tecnico_detalle');
  });

  it('consultarReintentoIdempotenteDerivacion detecta colisión de UUID en outbox, cambio de SHA-256, versión sobre null, copias y evento distinto', async () => {
    const buildClient = (opts?: {
      evento?: string;
      datos?: Record<string, unknown>;
      actorOutbox?: string;
      conCopia?: boolean;
    }) =>
      ({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('WHERE clave_idempotencia = $1')) {
            return {
              rowCount: 1,
              rows: [
                {
                  id_movimiento: MOV_ID,
                  expediente_id: EXP_ID,
                  evento: opts?.evento ?? 'DERIVACION',
                  estado_anterior: 'EN_REVISION',
                  usuario_operador_id: resolverOperadorBigInt(USER_ORIG),
                  datos: opts?.datos ?? {
                    areaId: AREA_SDA,
                    areaOrigenId: AREA_SEC_ACAD,
                    proveido: 'Pase idéntico',
                    es_copia: false,
                    es_correccion: false,
                    justificacion_desviacion: 'Motivo válido TUPA',
                    documento_interno_id: DOC_INF_ID,
                    version_documental_sustento: 2,
                    sha256_documento_sustento: SHA_A,
                  },
                },
              ],
            };
          }
          if (sql.includes('FROM sigd_audit.evento_outbox')) {
            return {
              rowCount: 1,
              rows: [{ usuario_actor_id: opts?.actorOutbox ?? USER_ORIG }],
            };
          }
          if (sql.includes('AS existe')) {
            return { rows: [{ existe: Boolean(opts?.conCopia) }], rowCount: 1 };
          }
          if (sql.includes("clave_idempotencia LIKE $2")) {
            return opts?.conCopia
              ? { rowCount: 1, rows: [{ clave_idempotencia: 'k1:copia:1', datos: { areaId: AREA_MP, es_copia: true } }] }
              : { rowCount: 0, rows: [] };
          }
          return { rows: [], rowCount: 0 };
        }),
      }) as unknown as PoolClient;

    // 1. Mismo actor y misma carga completa -> retorna idempotente
    const ok = await consultarReintentoIdempotenteDerivacion(buildClient(), EXP_ID, USER_ORIG, {
      clave_idempotencia: 'k1',
      destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
      proveido: 'Pase idéntico',
      documento_interno_id: DOC_INF_ID,
      version_documental_esperada: 2,
      sha256_documento_esperado: SHA_A,
      justificacion_desviacion: 'Motivo válido TUPA',
    });
    expect(ok?.id_movimiento).toBe(MOV_ID);

    // 2. Otro UUID que colisiona en primeros 60 bits -> 409 IDEMPOTENCY_CONFLICT
    await expect(
      consultarReintentoIdempotenteDerivacion(buildClient({ actorOutbox: USER_ORIG }), EXP_ID, USER_COLISION_HEX, {
        clave_idempotencia: 'k1',
        destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
        proveido: 'Pase idéntico',
        documento_interno_id: DOC_INF_ID,
        version_documental_esperada: 2,
        sha256_documento_esperado: SHA_A,
        justificacion_desviacion: 'Motivo válido TUPA',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

    // 3. SHA-256 distinto -> 409 IDEMPOTENCY_CONFLICT
    await expect(
      consultarReintentoIdempotenteDerivacion(buildClient(), EXP_ID, USER_ORIG, {
        clave_idempotencia: 'k1',
        destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
        proveido: 'Pase idéntico',
        documento_interno_id: DOC_INF_ID,
        version_documental_esperada: 2,
        sha256_documento_esperado: SHA_B,
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

    // 4. Versión solicitada cuando original no registró versión -> 409 IDEMPOTENCY_CONFLICT
    await expect(
      consultarReintentoIdempotenteDerivacion(
        buildClient({ datos: { areaId: AREA_SDA, proveido: 'Pase idéntico', documento_interno_id: null } }),
        EXP_ID,
        USER_ORIG,
        {
          clave_idempotencia: 'k1',
          destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
          proveido: 'Pase idéntico',
          documento_interno_id: null,
          version_documental_esperada: 2,
        },
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

    // 5. Destinos con copia adicional que no existía en la original -> 409 IDEMPOTENCY_CONFLICT
    await expect(
      consultarReintentoIdempotenteDerivacion(buildClient(), EXP_ID, USER_ORIG, {
        clave_idempotencia: 'k1',
        destinos: [
          { area_destino_id: AREA_SDA, es_copia: false },
          { area_destino_id: AREA_MP, es_copia: true },
        ],
        proveido: 'Pase idéntico',
        documento_interno_id: DOC_INF_ID,
        version_documental_esperada: 2,
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

    // 6. Clave usada originalmente en RECEPCION -> 409 IDEMPOTENCY_CONFLICT
    await expect(
      consultarReintentoIdempotenteDerivacion(buildClient({ evento: 'RECEPCION' }), EXP_ID, USER_ORIG, {
        clave_idempotencia: 'k1',
        destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
        proveido: 'Pase idéntico',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('handlerDerivar bloquea con 403 a roles sin facultad documental (AUDITOR / ADMINISTRADOR) antes de consultar la clave idempotente', async () => {
    const queryClientMock = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const mockPool = {
      connect: vi.fn(async () => ({
        query: queryClientMock,
        release: vi.fn(),
      })),
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = {
        id: '99999999-9999-4999-8999-999999999001',
        roles: ['AUDITOR_INSTITUCIONAL'],
        contextoOperacion: 'INSTITUCIONAL',
        unidadOrganicaId: AREA_MP,
      };
      next();
    });
    app.use('/api/v1/expedientes', crearRouterDerivaciones(mockPool));
    app.use((err: any, _req: any, res: any, _next: any) => {
      const status = err instanceof ForbiddenError ? 403 : err?.statusCode || 500;
      res.status(status).json({ error: err?.code ?? 'ERR', detail: err?.detail ?? err?.message });
    });

    const res = await request(app)
      .post(`/api/v1/expedientes/${EXP_ID}/derivar`)
      .send({
        destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
        proveido: 'Intento de sonda con clave ajena',
        clave_idempotencia: 'clave-secreta-ajena',
      });

    expect(res.status).toBe(403);
    const consultoClave = queryClientMock.mock.calls.some((c) =>
      String(c[0]).includes('WHERE clave_idempotencia = $1'),
    );
    expect(consultoClave).toBe(false);
  });
});
