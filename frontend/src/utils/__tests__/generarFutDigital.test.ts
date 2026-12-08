import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generarFutDigitalBase64, generarFutDigitalPdf } from '../generarFutDigital';

describe('generarFutDigital — Línea Sobria Unificada IESTP Suiza (Virtual y Presencial)', () => {
  it('genera FUT Virtual válido en A4 con campos académicos, anexos y hash SHA-256 sin fallar por caracteres WinAnsi', async () => {
    const res = await generarFutDigitalPdf({
      modoCanal: 'VIRTUAL',
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '71234567',
      nombreCompleto: 'SALAS ORMEÑO GERIC ALDAIR',
      nombres: 'GERIC ALDAIR',
      apellidoPaterno: 'SALAS',
      apellidoMaterno: 'ORMEÑO',
      correo: 'geric.salas@iestpsuiza.edu.pe',
      celular: '961234567',
      direccion: 'Av. Túpac Amaru Km 4.2\u202FMz. B Lt. 12 — Callería ✓',
      departamento: 'Ucayali',
      provincia: 'Coronel Portillo',
      distrito: 'Callería',
      procedimientoDenominacion: 'Certificado de Estudios · Egresado ✓',
      codigoProcedimiento: 'TUPA-014',
      asunto: 'Emisión de certificado de estudios modulares del I al VI ciclo.',
      programaEstudios: 'Arquitectura de Plataformas y Servicios de TI',
      ciclo: 'VI',
      turno: 'Nocturno',
      codigoMatricula: 'EST-2024-0192',
      condicionSolicitante: 'ESTUDIANTE',
      cut: 'EXP-2026-000145',
      codigoOrdenCargo: 'ORD-2026-00881',
      modalidadEntrega: 'Casilla Electrónica SIGD',
      anexos: [
        { descripcion: 'Comprobante_Pago_Derecho.pdf', folios: 1, folioInicio: 1, folioFin: 1 },
        { descripcion: 'Copia_DNI_Legalizada.pdf', folios: 2, folioInicio: 2, folioFin: 3 },
      ],
      fechaRecepcionIso: '2026-12-06T19:00:00.000Z',
    });

    expect(res.tamanioBytes).toBeGreaterThan(1200);
    expect(res.hashSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(res.nombreArchivo).toBe('FUT_Digital_71234567.pdf');

    const bytes = Uint8Array.from(atob(res.base64Content), (c) => c.charCodeAt(0));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeCloseTo(595.28, 1);
    expect(height).toBeCloseTo(841.89, 1);
  });

  it('genera FUT Presencial (persona jurídica) y pagina automáticamente cuando los anexos/fundamentación exceden 1 página', async () => {
    const anexosLargos = Array.from({ length: 16 }, (_, idx) => ({
      descripcion: `Documento_Sustentatorio_Numero_${idx + 1}_Expediente_Academico.pdf`,
      folios: 2,
      folioInicio: idx * 2 + 1,
      folioFin: idx * 2 + 2,
    }));

    const res = await generarFutDigitalPdf({
      modoCanal: 'PRESENCIAL',
      tipoPersona: 'JURIDICA',
      tipoDocumento: 'RUC',
      numeroDocumento: '20496155601',
      nombreCompleto: 'CONSORCIO EDUCATIVO UCAYALI S.A.C.',
      razonSocial: 'CONSORCIO EDUCATIVO UCAYALI S.A.C.',
      representanteLegal: 'ORMEÑO PIZANGO GINA ELIZABETH',
      dniRepresentante: '40875440',
      correo: 'mesa.partes@consorcio.pe',
      celular: '961000111',
      direccion: 'Jr. Tarapacá N° 645, Pucallpa',
      procedimientoDenominacion: 'Validación y Visación de Sílabos Institucionales',
      asunto: 'Solicitud de visación oficial.',
      fundamentacion: Array.from(
        { length: 28 },
        (_, i) => `Fundamento ${i + 1}: Solicito la revisión formal de sílabos correspondientes al plan curricular vigente conforme al reglamento institucional.`,
      ).join(' '),
      anexos: anexosLargos,
    });

    expect(res.nombreArchivo).toBe('FUT_Presencial_20496155601.pdf');
    const bytes = Uint8Array.from(atob(res.base64Content), (c) => c.charCodeAt(0));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
  });

  it('mantiene compatibilidad con generarFutDigitalBase64', async () => {
    const base64 = await generarFutDigitalBase64({
      solicitante: 'ROSA VILLACORTA ARÉVALO',
      tipoDocumento: 'DNI',
      numeroDocumento: '44556677',
      correo: 'rosa@gmail.com',
      procedimiento: 'Constancia de Egresado',
      asunto: 'Solicito constancia de egresado.',
      cantidadAnexosDocumentales: 1,
    });

    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });
});
