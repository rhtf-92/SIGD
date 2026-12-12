import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generarOrdenPagoPdf } from '../../../../src/domains/tesoreria/ordenPagoPdf.helper.js';
import { clasificarDocumentoExpediente } from '../../../../src/domains/docucore/clasificacionDocumental.util.js';

describe('Orden de Pago PDF institucional y clasificación', () => {
  it('genera un PDF válido de 1 página para orden PENDIENTE con acentos', async () => {
    const buffer = await generarOrdenPagoPdf({
      codigoPago: 'PAG-2026-000005',
      cut: 'EXP-2026-000007',
      estado: 'PENDIENTE',
      monto: 124,
      moneda: 'PEN',
      concepto: 'Certificado de Estudios Superiores (6 Semestres)',
      codigoTupa: 'p1-fila-01',
      tipoOrden: 'PRINCIPAL',
      fechaEmision: new Date('2026-12-10T15:00:00Z'),
      fechaVencimiento: new Date('2026-12-12T15:00:00Z'),
      solicitanteNombre: 'Laura Pezo Flores',
      solicitanteDocumento: '87777777',
      solicitanteTipoDoc: 'DNI',
      urlConsulta: 'https://sigd-suiza.duckdns.org/consulta/EXP-2026-000007',
    });

    expect(buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(2000);
    const parsed = await PDFDocument.load(buffer);
    expect(parsed.getPageCount()).toBe(1);
    expect(parsed.getTitle()).toContain('Orden de Pago PAG-2026-000005');
  });

  it('genera PDF válido para orden CONFIRMADO adicional con motivo', async () => {
    const buffer = await generarOrdenPagoPdf({
      codigoPago: 'PAG-2026-000001',
      cut: 'EXP-2026-000001',
      estado: 'CONFIRMADO',
      monto: 300,
      moneda: 'PEN',
      concepto: 'Alquiler de Auditorio Institucional',
      codigoTupa: 'p2-fila-06',
      tipoOrden: 'ADICIONAL',
      motivoAdicional: 'Ampliación de jornada en horario vespertino',
      fechaEmision: new Date('2026-12-10T15:00:00Z'),
      fechaVencimiento: new Date('2026-12-12T15:00:00Z'),
      fechaPago: new Date('2026-12-10T16:15:00Z'),
      codigoRecibo: 'REC-2026-000001',
      solicitanteNombre: 'Andrea Milagros Torres Pezo',
      solicitanteDocumento: '72458913',
      solicitanteTipoDoc: 'DNI',
    });

    expect(buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(2000);
  });

  it('clasifica Orden_Pago_PAG-2026-000001_EXP-2026-000001.pdf como ORDEN_PAGO del sistema', () => {
    const res = clasificarDocumentoExpediente({
      fuenteTabla: 'documento_adjunto',
      tipoCodigoCatalogo: 'CONST',
      tipoNombreCatalogo: 'Constancia Institucional',
      nombreArchivo: 'Orden_Pago_PAG-2026-000001_EXP-2026-000001.pdf',
      s3Key: 'expedientes/a43bcdea-eed6-40aa-b3a3-a6ade9b6b07e/ordenes-pago/123.pdf',
    });

    expect(res.categoriaDocumental).toBe('ORDEN_PAGO');
    expect(res.origenDocumental).toBe('GENERADO_SISTEMA');
    expect(res.etiquetaTipo).toBe('Orden de Pago');
  });
});
