import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/domains/docucore/verificadorPadesServidor.service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/domains/docucore/verificadorPadesServidor.service.js')>();
  return {
    ...actual,
    verificarPdfPadesEnServidor: vi.fn((pdfFirmado: Buffer, pdfOriginal: Buffer, shaOriginal: string) => ({
      valido: true,
      esPdfValido: true,
      contieneFirmaPades: true,
      byteRangePresente: true,
      byteRangeValido: true,
      byteRange: [0, pdfOriginal.length, pdfOriginal.length + 100, 100] as [number, number, number, number],
      cubreTodoElArchivo: true,
      subFilter: 'ETSI.CAdES.detached',
      sha256PdfOriginalVerificado: shaOriginal,
      sha256PdfFirmado: createHash('sha256').update(pdfFirmado).digest('hex'),
      prefijoOriginalIntegro: true,
      modificacionesPosterioresDetectadas: false,
      firmaCriptograficaVerificadaServidor: true,
      todasFirmasAnterioresPreservadas: true,
      certificadoAutofirmado: false,
      cmsTamanoBytes: 1200,
      nombreTitularCertificado: 'FIRMANTE PRUEBA MULTIDNIE',
      dniCertificadoExtraido: '70000001',
      dniCertificadoEnmascarado: '****0001',
      emisorCertificado: 'CN=RENIEC',
      emisorCertificadoLegible: 'RENIEC',
      sujetoCertificado: 'CN=FIRMANTE PRUEBA MULTIDNIE',
      validoDesdeCertificado: '2026-01-01T00:00:00Z',
      validoHastaCertificado: '2030-01-01T00:00:00Z',
      titularCertificadoCoincideFirmante: false,
      identidadInstitucionalAcreditada: false,
      revocacionComprobada: false,
      selloTiempoConfiable: false,
      emisionOficialBloqueada: true,
      totalFirmasEnPdf: 1,
      firmasDetalle: [
        {
          indice: 1,
          nombreTitular: 'FIRMANTE PRUEBA MULTIDNIE',
          dniCertificadoExtraido: '70000001',
          emisor: 'RENIEC',
          subFilter: 'ETSI.CAdES.detached',
          byteRange: [0, pdfOriginal.length, pdfOriginal.length + 100, 100] as [number, number, number, number],
          cubreIncremental: true,
          cmsTamanoBytes: 1200,
        },
      ],
      todasLasFirmasConservadas: true,
      errores: [],
    })),
  };
});

import crearFirmaRouter from '../../../../src/domains/docucore/firma.controller.js';
import { ServicioFirmaService } from '../../../../src/domains/docucore/firma.service.js';
import { InMemoryFirmaSessionStore } from '../../../../src/domains/docucore/firmaSession.store.js';
import { InMemoryAlmacenDocumentosFirmables } from '../../../../src/domains/docucore/documentoFirmable.store.js';
import { RefirmaGatewayService } from '../../../../src/domains/docucore/refirmaGateway.service.js';

const USER_DIR = '00000000-0000-0000-0000-000000000011';
const RES_ID = 'f22fe11d-2e9a-4717-a772-e2557840bc6e';
const EXP_ID = 'd82575d1-858f-4f25-b122-5ce7c1b79df7';
const ADJ_ID = '4bd688b2-841b-4c86-aeb6-4ef39e6ce33a';

describe('DocuCore · recepción PDF firmado de Resolución Directoral (SIGD Signer)', () => {
  it('firma.controller.ts no usa ON CONFLICT (clave_idempotencia) sobre la tabla particionada movimiento_tramite', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/domains/docucore/firma.controller.ts'),
      'utf8',
    );
    expect(src).not.toMatch(/ON\s+CONFLICT\s*\(\s*clave_idempotencia\s*\)/i);
  });

  it.each([
    { nombre: 'con documento_adjunto_id existente', adjuntoInicial: ADJ_ID },
    { nombre: 'sin documento_adjunto_id previo (resuelve/crea adjunto válido sin violar FK)', adjuntoInicial: null },
  ])('procesa recibir-pdf-firmado ($nombre) y transiciona expediente EN_FIRMA -> RESUELTO sin 42P10', async ({ adjuntoInicial }) => {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]);
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    page.drawText('RESOLUCION DIRECTORAL N RD-2026-000007', { x: 40, y: 760, size: 12, font });
    const pdfOriginal = Buffer.from(await pdfDoc.save({ useObjectStreams: false }));
    const shaOriginal = createHash('sha256').update(pdfOriginal).digest('hex');
    const pdfFirmado = Buffer.concat([pdfOriginal, Buffer.from('\n% signed-bytes\n')]);

    const sesiones = new InMemoryFirmaSessionStore();
    const almacen = new InMemoryAlmacenDocumentosFirmables(sesiones);
    const pasarela = new RefirmaGatewayService({
      hostsPermitidos: ['127.0.0.1', 'localhost'],
      exigirHttps: false,
    });
    const firmaService = new ServicioFirmaService({ sesiones, pasarela, almacen });

    await firmaService.registrarDocumentoFirmable({
      id: RES_ID,
      nombreArchivo: 'RD-2026-000007.pdf',
      mimeType: 'application/pdf',
      bytes: pdfOriginal,
      sha256: shaOriginal,
    });

    const consultasTx: Array<{ sql: string; params?: unknown[] }> = [];

    const txClient = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        consultasTx.push({ sql, params });
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM sigd_doc.documento_adjunto') && sql.trim().startsWith('SELECT')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('INSERT INTO sigd_doc.documento_adjunto')) {
          return { rows: [{ documento_adjunto_id: ADJ_ID }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_tra.expediente e') && sql.includes('FOR UPDATE OF e')) {
          return {
            rows: [{ estado_actual: 'EN_FIRMA', area_actual_id: '8b6a1f6a-6c7f-4d62-9599-484c35e49994' }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_auth.operador_identidad')) {
          return { rows: [{ operador_id: '990000002' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_rut.movimiento_identidad')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('cuenta_usuario')) {
          return {
            rows: [{ usuario_id: null, cut: 'EXP-2026-000065', correo: null }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 1 };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;

    const mockPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_institucional')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM sigd_doc.certificado_estudios_superiores')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM sigd_doc.resolucion r')) {
          return {
            rows: [
              {
                resolucion_id: RES_ID,
                expediente_id: EXP_ID,
                numero_resolucion: 'RD-2026-000007',
                numero_borrador: 'BORR-RD-2026-000007',
                estado: 'EN_FIRMA',
                documento_adjunto_id: adjuntoInicial,
                cvd: null,
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
          return {
            rows: [
              {
                usuario: 'geric.firma.demo',
                correo: 'geric.firma.demo@iestpsuiza.edu.pe',
                cargo: 'Director General',
                area: 'Dirección General',
                rol: 'DIRECTOR',
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_tra.expediente')) {
          return { rows: [{ codigo_expediente: 'EXP-2026-000065', es_demo: true }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => txClient),
    } as unknown as Pool;

    const custodiaMock = {
      persistir: vi.fn(async (s3Key: string) => ({
        guardado: true,
        bucket: 'sigd-expedientes',
        s3Key,
      })),
      descargar: vi.fn(async () => null),
    };

    const app = express();
    app.use(express.json({ limit: '20mb' }));
    app.use('/api/v1/firma', crearFirmaRouter(firmaService, mockPool, undefined as never, custodiaMock));

    const ses = await firmaService.invocarRefirma({
      documentoId: RES_ID,
      firmante: { id: USER_DIR, nombre: 'Firmante DEMO DNIe Físico', documento: '00000001' },
      hostPublico: 'http://127.0.0.1:3008',
      versionAprobada: 1,
      numeroOficial: 'RD-2026-000007',
      origenDocumento: 'RESOLUCION',
    });

    const res = await request(app)
      .post(`/api/v1/firma/docucore/${RES_ID}/recibir-pdf-firmado`)
      .query({ token: ses.token })
      .send({ pdfBase64: pdfFirmado.toString('base64') });

    expect(res.status).toBe(200);
    expect(res.body.recibido).toBe(true);
    expect(res.body.estadoDocumento).toBe('FIRMADA');
    expect(res.body.numeroOficial).toBe('RD-2026-000007');

    const insFirma = consultasTx.find((q) => q.sql.includes('INSERT INTO sigd_doc.firma_digital_documento'));
    expect(insFirma).toBeDefined();
    expect(insFirma!.params?.[0]).toBe(ADJ_ID);

    const checkIdentidad = consultasTx.find((q) => q.sql.includes('FROM sigd_rut.movimiento_identidad'));
    const insMov = consultasTx.find((q) => q.sql.includes('INSERT INTO sigd_rut.movimiento_tramite'));
    expect(checkIdentidad).toBeDefined();
    expect(insMov).toBeDefined();
    expect(insMov!.sql).not.toMatch(/ON\s+CONFLICT/i);
    expect(consultasTx.at(-1)?.sql).toBe('COMMIT');
  });
});
