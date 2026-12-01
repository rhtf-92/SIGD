import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generarBoletaPagoA5PdfBytes, sanitizarWinAnsi } from '../generarBoletaPagoA5Pdf';

describe('generarBoletaPagoA5Pdf — Generación segura de Boleta de Pago A5 en PDF', () => {
  it('sanitizarWinAnsi elimina caracteres incompatibles con WinAnsi como checks Unicode y espacios estrechos', () => {
    const crudo = 'ESTADO: CANCELADO ✓ · •••••948 · 04:04:04\u202Fp.\u00A0m. — IESTP «Suiza»';
    const limpio = sanitizarWinAnsi(crudo);
    expect(limpio).not.toContain('✓');
    expect(limpio).not.toContain('\u202F');
    expect(limpio).toContain('VERIFICADO');
  });

  it('genera un binario PDF válido de 1 página en formato Hoja A5 (419.53 x 595.28 pt) sin lanzar errores de codificación', async () => {
    const bytes = await generarBoletaPagoA5PdfBytes({
      codigoRecibo: 'REC-2026-000027',
      codigoPago: 'PAG-2026-000030',
      codigoExpediente: 'EXP-2026-000030',
      solicitanteNombre: 'BRAYAN ALEXIS AZAÑERO VILLAR',
      documentoEnmascarado: '•••••948',
      concepto: 'Venta de Mangos (Ciento) — Certificado ✓',
      codigoTupa: 'p2-fila-09',
      monto: 15,
      metodoPago: 'EFECTIVO',
      montoRecibido: 20,
      vuelto: 5,
      tesoreroNombre: 'Módulo Tesorería y Caja',
      fechaPago: '2026-11-27T21:04:04.000Z',
    });

    expect(bytes.byteLength).toBeGreaterThan(1000);
    const pdfCargado = await PDFDocument.load(bytes);
    expect(pdfCargado.getPageCount()).toBe(1);
    const { width, height } = pdfCargado.getPage(0).getSize();
    expect(width).toBeCloseTo(419.53, 1);
    expect(height).toBeCloseTo(595.28, 1);
  });
});
