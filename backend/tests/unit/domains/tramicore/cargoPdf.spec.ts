import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generarCargoPdf } from '../../../../src/domains/tramicore/cargoPdf.util.js';

describe('generarCargoPdf', () => {
  it('genera un PDF de una pagina con las columnas de fechas y folios', async () => {
    const pdf = await generarCargoPdf({
      cut: 'EXP-2026-000123',
      codigoCargo: 'CARGO-ABCDEF123456',
      asunto: 'Solicitud de constancia de estudios',
      solicitante: 'Ana Quispe',
      documento: '12345678',
      tipoTramite: 'Constancia de estudios',
      areaResponsable: 'Secretaria Academica',
      canal: 'Mesa de Partes Virtual',
      fechaRecepcion: new Date('2026-11-24T18:05:00.000Z'),
      fechaLimite: new Date('2026-12-05T18:05:00.000Z'),
      folios: 3,
      hashSha256: 'a'.repeat(64),
      qrUrlSeguimiento: 'http://10.37.7.188:5173/consulta/EXP-2026-000123',
    });

    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const cargado = await PDFDocument.load(pdf);
    expect(cargado.getPageCount()).toBe(1);
    expect(cargado.getPage(0).getWidth()).toBeGreaterThan(500);
  });
});
