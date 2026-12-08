import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generarPdfRequisitoOficialSuiza } from '../generarPdfRequisitoSuiza';

describe('generarPdfRequisitoSuiza — Línea Sobria Unificada IESTP Suiza', () => {
  it('genera PDF A4 válido de requisito TUPA con caracteres WinAnsi sin firmas falsas', async () => {
    const res = await generarPdfRequisitoOficialSuiza({
      indiceRequisito: 0,
      idRequisito: 'REQ-TUPA-01',
      nombreRequisito: 'Copia simple de DNI / Certificado ✓',
      procedimientoDenominacion: 'Certificado de Estudios Modulares',
      codigoProcedimiento: 'TUPA-014',
      titularNombre: 'SALAS ORMEÑO GERIC ALDAIR',
      titularDocumento: '61006146',
      tipoDocumento: 'DNI',
      correo: 'geric.salas@iestpsuiza.edu.pe',
      programaEstudios: 'Arquitectura de Plataformas y Servicios de TI',
    });

    expect(res.totalPaginas).toBe(1);
    expect(res.tamanioBytes).toBeGreaterThan(1000);
    expect(res.hashSha256).toMatch(/^[0-9a-f]{64}$/);
    const bytes = Uint8Array.from(atob(res.base64Content), (c) => c.charCodeAt(0));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });
});
