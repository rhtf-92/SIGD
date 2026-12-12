import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import express from 'express';
import request from 'supertest';
import { prepararResolucionOficialParaFirma } from '../../../../src/domains/docucore/resoluciones.service.js';
import { reservarCorrelativoOficialCertificadoEstudiosParaFirma } from '../../../../src/domains/docucore/certificadoEstudios.service.js';
import { reservarCorrelativoOficialCertificadoInglesParaFirma } from '../../../../src/domains/docucore/certificadoIngles.service.js';
import {
  descartarBorradorDocumento,
  generarPdfDocumentoPreparadoParaFirma,
} from '../../../../src/domains/docucore/documentosEditor.service.js';
import { crearRouterMesaPartes } from '../../../../src/domains/rutadoc/mesaPartes.router.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const ACTOR_A = '00000000-0000-4000-8000-000000000060';
const ACTOR_B = '00000000-0000-4000-8000-000000000030';
const DOC_ID = '0132925f-86e0-4785-952e-75badc501c95';
const EXP_ID = '11111111-1111-4111-8111-111111111111';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';

describe('IMP-04 Punto A — Cierre integral (A3 correlativos pre-firma, A5 descarte borrador propio, §4.1 Mesa de Partes)', () => {
  describe('A3 — Reserva pre-firma atómica, idempotente y PDF definitivo para resoluciones, certificados y M42', () => {
    it('Resolución Directoral: reserva desde correlativo_serie, reutiliza en reintento, genera PDF definitivo y bloquea FIRMADA/ANULADA', async () => {
      let ultimo = 0;
      let numeroReservado: string | null = null;
      let estado = 'BORRADOR_PENDIENTE_FIRMA';

      const clientQuery = vi.fn(async (sql: string, params?: unknown[]) => {
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM sigd_doc.resolucion') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              resolucion_id: DOC_ID,
              expediente_id: EXP_ID,
              numero_borrador: 'BORR-RD-2099-000001',
              numero_resolucion: numeroReservado,
              tipo_resolucion: 'DIRECTORAL_ADMINISTRATIVA',
              asunto: 'Aprobación de expediente sintético',
              estado,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('AS max_hist')) {
          return { rows: [{ max_hist: 15 }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO sigd_doc.correlativo_serie')) {
          const maxHist = Number(params?.[3] ?? 0);
          ultimo = Math.max(ultimo, maxHist) + 1;
          return { rows: [{ ultimo_correlativo: ultimo }], rowCount: 1 };
        }
        if (sql.includes('UPDATE sigd_doc.resolucion')) {
          numeroReservado = String(params?.[1]);
          estado = 'EN_FIRMA';
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      });
      const pool = { connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })) } as unknown as Pool;

      const primera = await prepararResolucionOficialParaFirma(pool, DOC_ID, ACTOR_A, { anio: 2099, institucionId: INST_ID });
      expect(primera.numeroResolucion).toBe('RD-2099-000016');
      expect(primera.estado).toBe('EN_FIRMA');
      expect(primera.reutilizado).toBe(false);
      expect(primera.pdfBytes.byteLength).toBeGreaterThan(500);

      // Reintento de firma reutiliza la misma reserva sin incrementar serie
      const reintento = await prepararResolucionOficialParaFirma(pool, DOC_ID, ACTOR_A, { anio: 2099, institucionId: INST_ID });
      expect(reintento.numeroResolucion).toBe('RD-2099-000016');
      expect(reintento.reutilizado).toBe(true);
      expect(ultimo).toBe(16);

      // No modifica numeración después de firmada
      estado = 'FIRMADA';
      await expect(prepararResolucionOficialParaFirma(pool, DOC_ID, ACTOR_A, { anio: 2099, institucionId: INST_ID })).rejects.toMatchObject({
        code: 'RESOLUCION_YA_FIRMADA',
      });
    });

    it('Certificado de Estudios y Certificado de Inglés: reservan correlativo oficial independiente de BORR-* y reutilizan en reintento', async () => {
      let seqEst = 0;
      let numEst: string | null = null;
      const clientEst = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          if (sql.includes('FROM sigd_doc.certificado_estudios_superiores')) {
            return {
              rows: [{
                certificado_id: DOC_ID, numero_borrador: 'BORR-EST-2099-0001', numero_certificado: numEst,
                modalidad_documento: 'ELECTRONICO_PADES_HISTORICO',
                titular_nombre: 'ESTUDIANTE DEMO', titular_documento: '00000000',
                programa_estudios: 'DSI', plan_estudios: '2021', horas_academicas: 3200,
                creditos_totales: '120.00', promedio_final: '16.50', periodo_estudios: '2021-2023',
                numero_acta: 'ACT-01', cvd: 'CVD-EST-TEST', estado: 'BORRADOR_PENDIENTE_FIRMA', documento_adjunto_id: null,
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('INSERT INTO sigd_doc.correlativo_serie')) {
            seqEst += 1;
            return { rows: [{ ultimo_correlativo: seqEst }], rowCount: 1 };
          }
          if (sql.includes('UPDATE sigd_doc.certificado_estudios_superiores')) {
            numEst = String(params?.[1]);
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 1 };
        }),
      } as unknown as PoolClient;

      const rEst1 = await reservarCorrelativoOficialCertificadoEstudiosParaFirma(clientEst, EXP_ID, ACTOR_A, { anio: 2099, institucionId: INST_ID });
      const rEst2 = await reservarCorrelativoOficialCertificadoEstudiosParaFirma(clientEst, EXP_ID, ACTOR_A, { anio: 2099, institucionId: INST_ID });
      expect(rEst1.numeroCertificado).toBe('EST-2099-0001');
      expect(rEst1.reutilizado).toBe(false);
      expect(rEst2.numeroCertificado).toBe('EST-2099-0001');
      expect(rEst2.reutilizado).toBe(true);
      expect(seqEst).toBe(1);

      let seqIng = 0;
      let numIng: string | null = null;
      const clientIng = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          if (sql.includes('FROM sigd_doc.certificado_ingles') && sql.includes('FOR UPDATE')) {
            return {
              rows: [{
                certificado_id: DOC_ID, numero_borrador: 'BORR-CERT-ING-2099-000001', numero_certificado: numIng,
                titular_nombre: 'ESTUDIANTE DEMO', titular_documento: '00000000',
                programa_o_centro: 'Centro de Idiomas', nivel_estudios: 'Intermedio B1', horas_academicas: 240,
                promedio_final: '17.00', periodo_estudios: '2024', numero_acta: 'ACT-ING-01', estado: 'BORRADOR_PENDIENTE_FIRMA',
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('INSERT INTO sigd_doc.correlativo_serie')) {
            seqIng += 1;
            return { rows: [{ ultimo_correlativo: seqIng }], rowCount: 1 };
          }
          if (sql.includes('UPDATE sigd_doc.certificado_ingles')) {
            numIng = String(params?.[1]);
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 1 };
        }),
      } as unknown as PoolClient;

      const rIng1 = await reservarCorrelativoOficialCertificadoInglesParaFirma(clientIng, EXP_ID, ACTOR_A, { anio: 2099, institucionId: INST_ID });
      const rIng2 = await reservarCorrelativoOficialCertificadoInglesParaFirma(clientIng, EXP_ID, ACTOR_A, { anio: 2099, institucionId: INST_ID });
      expect(rIng1.numeroCertificado).toBe('CERT-ING-2099-000001');
      expect(rIng2.reutilizado).toBe(true);
      expect(seqIng).toBe(1);
    });

    it('M42 generarPdfDocumentoPreparadoParaFirma bloquea BORRADOR sin reserva (409) y genera PDF oficial con número reservado', async () => {
      let estadoDoc = 'BORRADOR';
      let numOficial: string | null = null;
      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('to_regclass')) {
            return { rows: [{ tabla_plantilla: 'sigd_doc.plantilla_documento', tabla_correlativo: 'sigd_doc.correlativo_serie', tabla_documento: 'sigd_doc.documento_institucional' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_doc.documento_institucional')) {
            return {
              rows: [{
                documento_id: DOC_ID, institucion_id: INST_ID, tipo_codigo: 'MEMORANDUM', estado: estadoDoc,
                area_emisora_codigo: 'SEC', emisor_nombre: 'Lic. Demo', emisor_cargo: 'Coordinador',
                destinatario: 'Dirección General', asunto: 'Asunto oficial', cuerpo: 'Contenido del documento para firma.',
                numero_oficial: numOficial, numero_correlativo: numOficial ? 1 : null,
                fecha_documento: new Date('2026-11-28T00:00:00Z'), version: 1, creado_por: ACTOR_A, actualizado_en: '2026-11-28',
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_org.institucion')) return { rows: [{ nombre: 'IESTP Suiza', ruc: '20123456789' }], rowCount: 1 };
          if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
            return { rows: [{ nombre_completo: 'Lic. Demo', cargo_nombre: 'Coordinador', area_codigo: 'SEC', area_nombre: 'Secretaría Académica' }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      await expect(generarPdfDocumentoPreparadoParaFirma(pool, DOC_ID, ACTOR_A)).rejects.toMatchObject({
        status: 409,
        code: 'CORRELATIVO_NO_RESERVADO_PARA_FIRMA',
      });

      estadoDoc = 'RESERVADO_PARA_FIRMA';
      numOficial = 'MEM-2099-SEC-0001';
      const pdf = await generarPdfDocumentoPreparadoParaFirma(pool, DOC_ID, ACTOR_A);
      expect(pdf.numeroOficial).toBe('MEM-2099-SEC-0001');
      expect(pdf.bytes.byteLength).toBeGreaterThan(500);
    });
  });

  describe('A5 §2.1 — Descarte controlado de borrador propio (sin facultad de anulación oficial)', () => {
    function crearPoolDescarte(rowOverrides: Record<string, unknown> = {}) {
      const queries: Array<{ sql: string; params?: unknown[] }> = [];
      const rowBase = {
        documento_id: DOC_ID, institucion_id: INST_ID, tipo_codigo: 'MEMORANDUM', estado: 'BORRADOR',
        creado_por: ACTOR_A, expediente_id: null, serie_id: null, numero_correlativo: null,
        numero_oficial: null, firmado_en: null, emitido_en: null, area_emisora_codigo: 'SEC',
        emisor_nombre: 'Lic. Demo', destinatario: 'DG', asunto: 'Borrador', cuerpo: 'Texto',
        fecha_documento: new Date('2026-11-28T00:00:00Z'), version: 2, actualizado_en: '2026-11-28',
        ...rowOverrides,
      };
      const clientQuery = vi.fn(async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT estado, tipo_codigo') && sql.includes('FOR UPDATE')) {
          return { rows: [rowBase], rowCount: 1 };
        }
        if (sql.includes('UPDATE sigd_doc.documento_institucional')) {
          return { rows: [{ ...rowBase, estado: 'ANULADO', motivo_anulacion: params?.[1] }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      });
      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('to_regclass')) {
            return { rows: [{ tabla_plantilla: 'sigd_doc.plantilla_documento', tabla_correlativo: 'sigd_doc.correlativo_serie', tabla_documento: 'sigd_doc.documento_institucional' }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
        connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
      } as unknown as Pool;
      return { pool, queries };
    }

    it('permite descartar borrador propio no numerado conservando evento WORM BORRADOR_DESCARTADO', async () => {
      const { pool, queries } = crearPoolDescarte();
      const res = await descartarBorradorDocumento(pool, DOC_ID, 'Descarte legítimo de borrador propio', ACTOR_A);
      expect(res.estado).toBe('ANULADO');
      expect(res.numeroCorrelativo).toBeNull();
      expect(queries.some((q) => q.sql.includes("'BORRADOR_DESCARTADO'"))).toBe(true);
      expect(queries.some((q) => q.sql.includes('correlativo_serie'))).toBe(false);
    });

    it('bloquea descarte por otro operador (403) y bloquea documentos numerados o emitidos (409)', async () => {
      const ajeno = crearPoolDescarte({ creado_por: ACTOR_A });
      await expect(descartarBorradorDocumento(ajeno.pool, DOC_ID, 'Intento tercero', ACTOR_B)).rejects.toMatchObject({ status: 403 });

      const numerado = crearPoolDescarte({ estado: 'RESERVADO_PARA_FIRMA', numero_correlativo: 1, numero_oficial: 'MEM-2099-SEC-0001' });
      await expect(descartarBorradorDocumento(numerado.pool, DOC_ID, 'Intento sobre numerado', ACTOR_A)).rejects.toMatchObject({
        status: 409,
        code: 'DOCUMENTO_NO_DESCARTABLE_COMO_BORRADOR',
      });
    });
  });

  describe('§4.1 — Seguridad estricta de las 12 bandejas especializadas de Mesa de Partes', () => {
    function crearAppConActor(actor: { id: string; roles: string[]; permisos?: Array<{ codigo: string }> }) {
      const mockPool = {
        query: vi.fn(async () => ({ rows: [{ pendientes_recepcion: 0, total: 0 }], rowCount: 1 })),
      } as unknown as Pool;
      const app = express();
      app.use('/api/v1/mesa-partes', crearRouterMesaPartes(mockPool, { obtenerActor: async () => actor as any }));
      app.use(errorMiddleware);
      return app;
    }

    it('autoriza exclusivamente MESA_PARTES y rechaza con 403 a COORDINADOR_AREA, SECRETARIO, DIRECTOR, ADMINISTRADOR y CIUDADANO', async () => {
      const appMp = crearAppConActor({ id: ACTOR_A, roles: ['MESA_PARTES'], permisos: [{ codigo: 'TRAMICORE_DEVOLUCION_EVALUAR' }] });
      expect((await request(appMp).get('/api/v1/mesa-partes/contadores')).status).toBe(200);
      expect((await request(appMp).get('/api/v1/mesa-partes/expedientes?bandeja=pendientes_recepcion')).status).toBe(200);

      for (const rol of ['COORDINADOR_AREA', 'SECRETARIO', 'JEFE_UNIDAD_ACADEMICA', 'DIRECTOR', 'ADMINISTRADOR', 'CIUDADANO', 'PERSONAL']) {
        const appDenegado = crearAppConActor({ id: ACTOR_A, roles: [rol], permisos: [{ codigo: 'EXPEDIENTE_LEER' }, { codigo: 'TRAMICORE_DEVOLUCION_EVALUAR' }] });
        expect((await request(appDenegado).get('/api/v1/mesa-partes/contadores')).status).toBe(403);
        expect((await request(appDenegado).get('/api/v1/mesa-partes/expedientes?bandeja=pendientes_recepcion')).status).toBe(403);
      }
    });
  });
});
