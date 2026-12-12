import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  generarBytesOrdenPagoPdf,
  normalizarCodigoOrdenPag,
} from '../../../../src/domains/tesoreria/ordenPagoPdf.service.js';

function decodificarLiteralesPdf(raw: string): string {
  const partes: string[] = [];
  for (const m of raw.matchAll(/<([0-9A-Fa-f]+)>|\(([^()]*)\)/g)) {
    if (m[1]) {
      const buf = Buffer.from(m[1], 'hex');
      partes.push(buf.toString('latin1'));
    } else if (m[2]) {
      partes.push(m[2]);
    }
  }
  return `${raw}\n${partes.join(' ')}`;
}

function extraerTextoYColoresContenidoPdf(pdf: PDFDocument): { textoRaw: string; coloresNoGrises: string[]; tieneImagen: boolean } {
  let textoRaw = '';
  const coloresNoGrises: string[] = [];
  let tieneImagen = false;

  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const subtype = obj.dict.get(PDFName.of('Subtype'));
      if (subtype && subtype.toString() === '/Image') {
        tieneImagen = true;
        continue;
      }
      const filter = obj.dict.get(PDFName.of('Filter'));
      let decoded: string;
      if (filter && filter.toString().includes('FlateDecode')) {
        decoded = zlib.inflateSync(Buffer.from(obj.contents)).toString('latin1');
      } else {
        decoded = Buffer.from(obj.contents).toString('latin1');
      }
      textoRaw += `\n${decodificarLiteralesPdf(decoded)}`;
      const rgMatches = decoded.matchAll(/(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+(?:rg|RG)\b/g);
      for (const m of rgMatches) {
        const r = Number(m[1]);
        const g = Number(m[2]);
        const b = Number(m[3]);
        if (Math.abs(r - g) > 0.001 || Math.abs(g - b) > 0.001) {
          coloresNoGrises.push(m[0]);
        }
      }
    }
  }
  return { textoRaw, coloresNoGrises, tieneImagen };
}

describe('Plantilla monocromática de Orden de Pago PDF (PAG-2026-...)', () => {
  it('normaliza prefijos OP- y códigos UUID a formato institucional PAG-2026-...', () => {
    expect(normalizarCodigoOrdenPag('OP-2026-000066', 'EXP-2026-000066')).toBe('PAG-2026-000066');
    expect(normalizarCodigoOrdenPag('PAG-2026-000067', 'EXP-2026-000067')).toBe('PAG-2026-000067');
    expect(
      normalizarCodigoOrdenPag('OP-12345678-1234-4123-8123-1234567890AB', 'EXP-2026-000070'),
    ).toBe('PAG-2026-000070');
  });

  it('genera PDF A4 monocromático con logo del Suiza, monto TUPA, código PAG y vencimiento', async () => {
    const bytes = await generarBytesOrdenPagoPdf({
      ordenId: '11111111-1111-4111-8111-111111111111',
      codigoOrden: 'OP-2026-000066',
      cut: 'EXP-2026-000066',
      concepto: 'Certificado Modular (I, II, III y IV) - por cada modulo',
      procedimiento: 'SUZ26-005 · Certificado Modular (I, II, III y IV) — por cada módulo',
      solicitanteNombre: 'Camila Andrea Rojas Huaman',
      solicitanteDocumento: '74918203',
      importe: '100.00',
      moneda: 'PEN',
      fechaEmision: new Date('2026-12-12T01:20:00Z'),
      fechaVencimiento: new Date('2027-01-04T17:00:00Z'),
      estado: 'PENDIENTE',
    });

    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe('%PDF-');
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe('Orden de Pago PAG-2026-000066 - EXP-2026-000066');

    const { textoRaw, coloresNoGrises, tieneImagen } = extraerTextoYColoresContenidoPdf(pdf);
    expect(tieneImagen).toBe(true);
    expect(coloresNoGrises).toEqual([]);
    expect(textoRaw).toContain('PAG-2026-000066');
    expect(textoRaw).toContain('EXP-2026-000066');
    expect(textoRaw).toContain('S/ 100.00');
    expect(textoRaw).toContain('4 de enero de 2027');
    expect(textoRaw).toContain('20154572873');
  });
});
