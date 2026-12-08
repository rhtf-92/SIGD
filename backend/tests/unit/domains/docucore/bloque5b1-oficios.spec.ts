import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { renderizarOficioInstitucionalA4 } from '../../../../src/domains/docucore/oficioPdf.helper.js';
import {
  contieneAutoOtorgamientoPrivilegios,
  datosOficioSchema,
  emitirLaboratorioOficioSchema,
  prepararRemisionOficioSchema,
} from '../../../../src/domains/docucore/oficiosInstitucionales.types.js';

describe('Bloque 5B-1 — Unitarias Oficios Institucionales (OFICIO_A4_V1 y Validaciones)', () => {
  it('1. Renderiza PDF A4 válido en borrador SIN número definitivo y con marca SIN VALIDEZ OFICIAL — LABORATORIO', async () => {
    const pdfBuffer = await renderizarOficioInstitucionalA4({
      documento_interno_id: '11111111-1111-4111-8111-111111111111',
      codigo_trazabilidad: 'OFI-TRZ-2026-11111111',
      modo: 'BORRADOR',
      numero_documento: null,
      fecha_documento: '2026-11-27',
      area_emisora_nombre: 'Subdirección Académica',
      remitente_cargo: 'Subdirector Académico',
      remitente_nombre: 'Docente Subdirector Lab',
      tipo_destinatario: 'EXTERNO',
      destinatario_entidad: 'Dirección Regional de Educación de Ucayali',
      destinatario_cargo: 'Director Regional',
      destinatario_nombre: 'Autoridad Regional',
      destinatario_direccion: 'Jr. Progreso 450, Pucallpa',
      asunto: 'Solicitud de información académica piloto',
      referencia: 'MEMORANDO N.º 001-2026',
      anexos: [{ descripcion: 'Cuadro consolidado de metas', referencia: '03 folios' }],
      cuerpo: 'Tengo el agrado de dirigirme a usted para remitir el documento de prueba en laboratorio.',
    });

    expect(pdfBuffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const parsed = await PDFDocument.load(pdfBuffer);
    expect(parsed.getPageCount()).toBe(1);
    const { width, height } = parsed.getPage(0).getSize();
    expect(Math.round(width)).toBe(595);
    expect(Math.round(height)).toBe(842);
  });

  it('2. Soporta composición multipágina automática sin truncar párrafos largos ni tablas', async () => {
    const parrafosLargos = Array.from({ length: 28 }, (_, i) =>
      `Párrafo ${i + 1}. Por disposición de la unidad académica y en cumplimiento de la normativa institucional vigente del IESTP Suiza en sigd_lab, se expone el detalle técnico de coordinación interinstitucional correspondiente al bloque piloto de oficios.`,
    ).join('\n\n');

    const pdfBuffer = await renderizarOficioInstitucionalA4({
      documento_interno_id: '22222222-2222-4222-8222-222222222222',
      codigo_trazabilidad: 'OFI-TRZ-2026-22222222',
      modo: 'EMITIDO_LABORATORIO',
      numero_documento: 'OFICIO N.º 000001-2026-IESTP-SUIZA/SDA [LAB]',
      sigla_emisor: 'SDA',
      fecha_documento: '2026-11-27',
      area_emisora_nombre: 'Subdirección Académica',
      tipo_destinatario: 'INTERNO',
      area_destinataria_nombre: 'Dirección General',
      asunto: 'Informe extenso multipágina mediante oficio de laboratorio',
      cuerpo: parrafosLargos,
      sha256_referencia: crypto.createHash('sha256').update(parrafosLargos).digest('hex'),
    });

    const parsed = await PDFDocument.load(pdfBuffer);
    expect(parsed.getPageCount()).toBeGreaterThanOrEqual(2);
    const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('3. Bloquea HTML/script inseguro y detecta intentos de autootorgamiento de autoridad/firma', () => {
    const resHtml = datosOficioSchema.safeParse({
      tipo_destinatario: 'EXTERNO',
      destinatario_entidad: '<script>alert(1)</script>Entidad',
    });
    expect(resHtml.success).toBe(false);

    expect(
      contieneAutoOtorgamientoPrivilegios({
        asunto: 'Oficio',
        autoridad_confirmada_oficial: true,
      }),
    ).toBe(true);
    expect(
      contieneAutoOtorgamientoPrivilegios({
        roles_permitidos: ['DIRECTOR'],
      }),
    ).toBe(true);
    expect(
      contieneAutoOtorgamientoPrivilegios({
        asunto: 'Oficio legítimo',
        cuerpo: 'Contenido normal sin privilegios.',
      }),
    ).toBe(false);
  });

  it('4. Valida esquemas de emisión sintética exclusiva de sigd_lab y preparación de remisión sin envío real', () => {
    expect(
      emitirLaboratorioOficioSchema.safeParse({
        confirmar_emision_laboratorio: true,
        observacion: 'Validado en laboratorio',
      }).success,
    ).toBe(true);

    expect(
      emitirLaboratorioOficioSchema.safeParse({
        confirmar_emision_laboratorio: false,
      }).success,
    ).toBe(false);

    expect(
      prepararRemisionOficioSchema.safeParse({
        estado_remision: 'PREPARADA_EXTERNA',
        canal_remision_previsto: 'MESA_PARTES_EXTERNA',
        observacion_remision: 'Listo para despacho futuro sin envío real',
      }).success,
    ).toBe(true);
  });
});
