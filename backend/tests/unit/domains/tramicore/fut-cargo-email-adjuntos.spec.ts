import { describe, it, expect, vi, afterEach } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Pool } from 'pg';
import {
  generarFutOficialPdf,
  estamparSelloPagoVerificadoEnFutPdf,
} from '../../../../src/domains/tramicore/futPdf.helper.js';
import { DestinoEmail } from '../../../../src/audit/despachador-notificaciones.js';
import { EntregaExternaService } from '../../../../src/domains/tramicore/entregaExterna.service.js';
import { DocumentoStorageService } from '../../../../src/core/storage/documento-storage.service.js';
import type { EventoPendiente } from '../../../../src/audit/outbox-worker.js';

describe('FUT Digital con Sello de Cargo en servidor, Sello de Pago Tesorería y envío por correo', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. generarFutOficialPdf genera PDF A4 con Sello Digital de Cargo, QR y metadatos de franja de pago', async () => {
    const buffer = await generarFutOficialPdf({
      cut: 'EXP-2026-000123',
      codigoOrdenCargo: 'CARGO-9F11AA22',
      fechaRecepcion: new Date('2026-12-06T16:15:00-05:00'),
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '71234567',
      nombreCompleto: 'ALUMNO PRUEBA SUIZA',
      nombres: 'Alumno',
      apellidoPaterno: 'Prueba',
      apellidoMaterno: 'Suiza',
      correo: 'alumno@iestp-suiza.edu.pe',
      celular: '961000111',
      direccion: 'Av. Centenario Km 5 — Pucallpa',
      procedimientoDenominacion: 'Certificado de Estudios Superiores (6 Semestres)',
      codigoProcedimiento: 'p4-fila-06',
      asunto: 'Solicito emisión de certificado de estudios superiores completos.',
      programaEstudios: 'Desarrollo de Sistemas de Información',
      unidadReceptora: 'Mesa de Partes',
      areaResponsable: 'Secretaría Académica',
      responsableTramite: 'Secretario Académico',
      modalidadEntrega: 'Correo electrónico verificado',
      urlConsulta: 'https://sigd.iestp-suiza.edu.pe/consulta/EXP-2026-000123',
      estadoPago: 'PENDIENTE',
      montoPago: 124,
      codigoOrdenPago: 'OP-2026-000011',
      anexos: [
        {
          descripcion: 'DNI_Anverso_Reverso.pdf',
          folios: 1,
          folioInicio: 1,
          folioFin: 1,
        },
      ],
    });

    expect(buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const doc = await PDFDocument.load(buffer);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(doc.getKeywords() ?? '').toContain('SIGD_FUT_PAY_STAMP:');
  });

  it('2. estamparSelloPagoVerificadoEnFutPdf estampa sello de pago verificado sin perder páginas ni validez PDF', async () => {
    const baseFut = await generarFutOficialPdf({
      cut: 'EXP-2026-000124',
      codigoOrdenCargo: 'CARGO-1A2B3C4D',
      fechaRecepcion: new Date('2026-12-06T16:15:00-05:00'),
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '71234568',
      nombreCompleto: 'MARIA LOPEZ',
      correo: 'maria@iestp-suiza.edu.pe',
      procedimientoDenominacion: 'Certificado de Inglés',
      codigoProcedimiento: 'p1-fila-06',
      asunto: 'Solicito Certificado de Inglés',
      areaResponsable: 'Centro de Idiomas',
      urlConsulta: 'https://sigd.iestp-suiza.edu.pe/consulta/EXP-2026-000124',
      estadoPago: 'PENDIENTE',
      montoPago: 100,
    });

    const pagadoBuf = await estamparSelloPagoVerificadoEnFutPdf(baseFut, {
      codigoRecibo: 'REC-2026-000010',
      codigoPago: 'OP-2026-000010',
      monto: 100,
      metodoPago: 'EFECTIVO',
      fechaPago: '2026-12-06T19:40:00-05:00',
    });

    expect(pagadoBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const docBase = await PDFDocument.load(baseFut);
    const docPagado = await PDFDocument.load(pagadoBuf);
    expect(docPagado.getPageCount()).toBe(docBase.getPageCount());
    expect(pagadoBuf.length).toBeGreaterThan(baseFut.length);
  });

  it('3. generarCargoPdf conserva compatibilidad para Ventanilla Presencial con área y responsable asignado', async () => {
    const storage = new DocumentoStorageService();
    const buf = await storage.generarCargoPdf({
      cut: 'EXP-2026-000555',
      fechaHora: new Date('2026-12-06T15:00:00-05:00'),
      nombreSolicitante: 'MARIA LOPEZ',
      documentoEnmascarado: '71***567',
      asunto: 'Certificado de Estudios',
      folios: 1,
      operadorMesa: 'Mesa de Partes Digital',
      canalRecepcion: 'MESA_PARTES_DIGITAL',
      codigoOrdenCargo: 'CARGO-AABBCCDD',
      areaDestinoCodigo: 'MP',
      areaDestinoNombre: 'Mesa de Partes',
      areaResponsableCodigo: 'SEC_ACAD',
      areaResponsableNombre: 'Secretaría Académica',
      responsableReceptor: 'Secretario Académico',
      codigoTupa: 'p4-fila-06',
      denominacionTupa: 'Certificado de Estudios Superiores (6 Semestres)',
      costoTupa: 124,
    });

    expect(buf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const doc = await PDFDocument.load(buf);
    expect(doc.getPageCount()).toBe(1);
  });

  it('4. DestinoEmail en ExpedienteRadicado unificado no duplica Cargo si fut_s3_key === cargo_s3_key y adjunta ambos si difieren', async () => {
    process.env.SMTP_HOST = 'smtp.test.local';
    process.env.SMTP_PORT = '1025';
    process.env.SMTP_FROM = 'sigd@iestp-suiza.edu.pe';

    const enviadoSpy = vi
      .spyOn(EntregaExternaService.prototype, 'enviarCorreoAvisoProcesal')
      .mockResolvedValue(undefined);

    const mockPool = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
    } as unknown as Pool;

    const destino = new DestinoEmail(mockPool);

    // A) Unificado: fut_s3_key === cargo_s3_key
    await destino.despachar({
      id_evento: '11111111-1111-4111-8111-111111111111',
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteRadicado',
      correlation_id: 'corr-1',
      intentos: 0,
      payload: {
        expediente_id: '22222222-2222-4222-8222-222222222222',
        cut: 'EXP-2026-000900',
        codigo_cargo: 'CARGO-11223344',
        correo_destinatario: 'ciudadano@test.pe',
        solicitante_nombre: 'Juan Perez <Demo>',
        asunto: 'Certificado de Estudios <6 Sem>',
        procedimiento_tupa: 'Certificado de Estudios Superiores (6 Semestres)',
        area_destino_nombre: 'Mesa de Partes',
        area_responsable_nombre: 'Secretaría Académica',
        responsable_receptor: 'Secretario Académico',
        fut_s3_bucket: 'sigd-docs',
        fut_s3_key: 'expedientes/222/cargos/fut-cargo.pdf',
        fut_sha256: 'abc',
        fut_nombre: 'FUT_CARGO_EXP-2026-000900.pdf',
        cargo_s3_bucket: 'sigd-docs',
        cargo_s3_key: 'expedientes/222/cargos/fut-cargo.pdf',
        cargo_sha256: 'abc',
        adjuntos_s3: [
          {
            bucket: 'sigd-docs',
            key: 'expedientes/222/presentados/dni.pdf',
            sha256: 'ghi',
            filename: 'Copia_DNI.pdf',
          },
        ],
      },
    } as EventoPendiente);

    const llamadaUnificada = enviadoSpy.mock.calls.find(
      (c) => c[0].tipoCorreo === 'CARGO_RADICACION',
    )?.[0];
    expect(llamadaUnificada).toBeDefined();
    expect(llamadaUnificada!.adjuntosS3?.map((a) => a.filename)).toEqual([
      'FUT_CARGO_EXP-2026-000900.pdf',
      'Copia_DNI.pdf',
    ]);
    expect(llamadaUnificada!.text).toContain('Secretario Académico (Secretaría Académica)');
    expect(llamadaUnificada!.html).toContain('Juan Perez &lt;Demo&gt;');

    // B) Retrocompatibilidad: si cargo_s3_key difiere de fut_s3_key, adjunta ambos
    enviadoSpy.mockClear();
    await destino.despachar({
      id_evento: '11111111-1111-4111-8111-111111111112',
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteRadicado',
      correlation_id: 'corr-2',
      intentos: 0,
      payload: {
        expediente_id: '22222222-2222-4222-8222-222222222222',
        cut: 'EXP-2026-000901',
        correo_destinatario: 'ciudadano@test.pe',
        fut_s3_key: 'expedientes/222/presentados/fut.pdf',
        fut_nombre: 'FUT_EXP-2026-000901.pdf',
        cargo_s3_key: 'expedientes/222/cargos/cargo.pdf',
        adjuntos_s3: [],
      },
    } as EventoPendiente);

    const llamadaLegacy = enviadoSpy.mock.calls[0]?.[0];
    expect(llamadaLegacy!.adjuntosS3?.map((a) => a.filename)).toEqual([
      'FUT_EXP-2026-000901.pdf',
      'Cargo_Mesa_Digital_EXP-2026-000901.pdf',
    ]);
  });

  it('5. DestinoEmail en PAGO_CONFIRMADO descarga FUT, estampa sello PAGO VERIFICADO y reenvía por correo', async () => {
    process.env.SMTP_HOST = 'smtp.test.local';
    process.env.SMTP_PORT = '1025';
    process.env.SMTP_FROM = 'sigd@iestp-suiza.edu.pe';

    const futPendienteBuf = await generarFutOficialPdf({
      cut: 'EXP-2026-000900',
      codigoOrdenCargo: 'CARGO-11223344',
      fechaRecepcion: new Date('2026-12-06T16:15:00-05:00'),
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '71234567',
      nombreCompleto: 'ALUMNO PRUEBA SUIZA',
      correo: 'ciudadano@test.pe',
      procedimientoDenominacion: 'Certificado de Inglés',
      asunto: 'Certificado de Inglés',
      urlConsulta: 'https://sigd.iestp-suiza.edu.pe/consulta/EXP-2026-000900',
      estadoPago: 'PENDIENTE',
      montoPago: 100,
    });

    vi.spyOn(EntregaExternaService.prototype, 'obtenerBufferPdfS3').mockResolvedValue(futPendienteBuf);
    const subirSpy = vi
      .spyOn(DocumentoStorageService.prototype, 'subirDocumentoPdf')
      .mockImplementation(async (params) => {
        expect(params.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
        expect(params.buffer.length).toBeGreaterThan(futPendienteBuf.length);
        return {
          s3Bucket: 'sigd-lab-expedientes',
          s3Key: params.s3Key,
          sha256: 'f'.repeat(64),
          tamanoBytes: params.buffer.length,
          magicBytes: '%PDF-',
          mimeType: 'application/pdf',
        };
      });
    const enviadoSpy = vi
      .spyOn(EntregaExternaService.prototype, 'enviarCorreoAvisoProcesal')
      .mockResolvedValue(undefined);

    const mockPool = {
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('expediente_entrega_configuracion')) {
          return {
            rows: [{ correo: 'ciudadano@test.pe', area_nombre: null, correo_observador: null }],
          };
        }
        if (sql.includes('FROM sigd_tra.expediente e') && sql.includes('orden_pago')) {
          return {
            rows: [
              {
                cut: 'EXP-2026-000900',
                solicitante_nombre: 'ALUMNO PRUEBA SUIZA',
                procedimiento_tupa: 'Certificado de Inglés',
                codigo_orden_pago: 'OP-2026-000010',
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.documento_adjunto')) {
          return {
            rows: [
              {
                documento_adjunto_id: '33333333-3333-4333-8333-333333333333',
                nombre_archivo: 'FUT_CARGO_EXP-2026-000900.pdf',
                s3_bucket: 'sigd-lab-expedientes',
                s3_key: 'expedientes/222/cargos/fut-cargo.pdf',
                sha256: 'a'.repeat(64),
                tipo_documental_id: '44444444-4444-4444-8444-444444444444',
                subido_por: '55555555-5555-4555-8555-555555555555',
              },
            ],
          };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const destino = new DestinoEmail(mockPool);
    await destino.despachar({
      id_evento: '66666666-6666-4666-8666-666666666666',
      agregado: 'TESORERIA',
      tipo_evento: 'PAGO_CONFIRMADO',
      correlation_id: 'corr-pago',
      intentos: 0,
      payload: {
        ordenPagoId: '77777777-7777-4777-8777-777777777777',
        expedienteId: '22222222-2222-4222-8222-222222222222',
        codigoPago: 'OP-2026-000010',
        codigoRecibo: 'REC-2026-000010',
        monto: 100,
        metodoPago: 'EFECTIVO',
        fechaPago: '2026-12-06T19:45:00-05:00',
      },
    } as EventoPendiente);

    expect(subirSpy).toHaveBeenCalledTimes(1);
    expect(enviadoSpy).toHaveBeenCalledTimes(1);
    const emailArg = enviadoSpy.mock.calls[0][0];
    expect(emailArg.tipoCorreo).toBe('CARGO_RADICACION');
    expect(emailArg.correoDestino).toBe('ciudadano@test.pe');
    expect(emailArg.subject).toContain('REC-2026-000010');
    expect(emailArg.subject).toContain('EXP-2026-000900');
    expect(emailArg.adjuntosS3?.map((a) => a.filename)).toEqual([
      'FUT_CARGO_PAGADO_EXP-2026-000900.pdf',
    ]);
  });

  it('6. enviarCorreoAvisoProcesal omite anexos que excedan el tope seguro de 18 MB sin perder FUT', async () => {
    const mockPool = { query: vi.fn().mockResolvedValue({ rows: [] }) } as unknown as Pool;
    const svc = new EntregaExternaService(mockPool);

    const futBuf = Buffer.from('%PDF-1.4 FUT_CARGO');
    const giganteBuf = Buffer.alloc(18 * 1024 * 1024 + 100, 0x25); // > 18 MB

    vi.spyOn(svc as any, 'descargarBufferPdfMinio').mockImplementation(async (_b: any, key: any) => {
      if (String(key).includes('fut')) return futBuf;
      return giganteBuf;
    });
    const sendIdempSpy = vi
      .spyOn(svc as any, 'enviarCorreoIdempotente')
      .mockResolvedValue(undefined);

    await svc.enviarCorreoAvisoProcesal({
      idempotencyKey: 'test-size-cap',
      expedienteId: '22222222-2222-4222-8222-222222222222',
      tipoCorreo: 'CARGO_RADICACION',
      correoDestino: 'ciudadano@test.pe',
      subject: 'Prueba tope tamaño',
      text: 'Texto',
      html: '<p>Html</p>',
      adjuntosS3: [
        { key: 'expedientes/1/cargos/fut.pdf', filename: 'FUT_CARGO.pdf' },
        { key: 'expedientes/1/presentados/gigante.pdf', filename: 'AnexoPesado.pdf' },
      ],
    });

    expect(sendIdempSpy).toHaveBeenCalledTimes(1);
    const att = sendIdempSpy.mock.calls[0][0].attachments;
    expect(att.map((a: any) => a.filename)).toEqual(['FUT_CARGO.pdf']);
  });
});
