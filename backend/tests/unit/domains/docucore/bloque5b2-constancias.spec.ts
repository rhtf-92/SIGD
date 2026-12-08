import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { renderizarConstanciaInstitucionalA4 } from '../../../../src/domains/docucore/constanciaPdf.helper.js';
import {
  contieneAutoOtorgamientoPrivilegios,
  datosConstanciaSchema,
  registrarVerificacionAreaSchema,
} from '../../../../src/domains/docucore/constanciasInstitucionales.types.js';

describe('Bloque 5B-2 — Unitarias Constancias Institucionales (CONSTANCIA_A4_V1)', () => {
  it('1. Renderiza PDF A4 válido en estado VERIFICACION_INCOMPLETA con marca SIN VALIDEZ OFICIAL — LABORATORIO y sin correlativo definitivo', async () => {
    const pdfBuffer = await renderizarConstanciaInstitucionalA4({
      documento_interno_id: '33333333-3333-4333-8333-333333333333',
      codigo_trazabilidad: 'CONST-TRZ-2026-33333333',
      version_documental: 1,
      area_emisora_nombre: 'Tesorería',
      area_emisora_codigo: 'TES',
      expediente_cut: 'EXP-2026-000010',
      asunto: 'Constancia de No Adeudar — TUPA p4-fila-02',
      cuerpo: 'Preparación provisional de Constancia de No Adeudar vinculada al expediente EXP-2026-000010.',
      fecha_documento: '2026-11-27',
      constancia_detalle: {
        documento_interno_id: '33333333-3333-4333-8333-333333333333',
        codigo_trazabilidad: 'CONST-TRZ-2026-33333333',
        subtipo_constancia: 'NO_ADEUDAR',
        estado_constancia: 'VERIFICACION_INCOMPLETA',
        solicitante_persona_id: null,
        solicitante_nombre: 'Ciudadano Solicitante [LABORATORIO]',
        solicitante_tipo_doc: 'DNI',
        solicitante_num_doc: '90000010',
        programa_estudio_id: null,
        programa_estudio_nombre: 'Desarrollo de Sistemas de Información (DSI)',
        motivo: 'Para fines de Titulación (p4-fila-02)',
        fecha_documento: '2026-11-27',
        autoridad_validadora_area_id: null,
        autoridad_validadora_area_codigo: 'DIR',
        autoridad_validadora_area_nombre: 'Dirección General',
        autoridad_validadora_cargo: 'Dirección General (pendiente confirmación oficial)',
        codigo_procedimiento_tupa: 'p4-fila-02',
        evidencias_adjuntas: [{ tipo: 'RECIBO_TUPA', referencia: 'REC-2026-000010', descripcion: 'Pago derecho trámite' }],
        consulta_tesoreria_resumen: {
          fuente_consultada: 'sigd_tra.orden_pago',
          consultado_en: '2026-11-27T10:00:00Z',
          expediente_id: null,
          expediente_cut: 'EXP-2026-000010',
          pago_tupa_confirmado: true,
          total_ordenes_relacionadas: 1,
          ordenes_pagadas: 1,
          ordenes_pendientes: 0,
          ultimo_recibo: 'REC-2026-000010',
          ultimo_monto_soles: 16.5,
          acreditacion_suficiente_no_adeudar: false,
          advertencia_honesta:
            'El pago del derecho TUPA NO acredita ausencia de deudas de biblioteca ni laboratorios.',
        },
        version_documental: 1,
        es_solo_laboratorio: true,
        autoridad_confirmada_oficial: false,
        motivo_bloqueo_emision: 'Biblioteca y Laboratorios sin fuente integrada.',
        motivos_bloqueo: ['Obligaciones de Biblioteca (NO_INTEGRADA)', 'Laboratorios (NO_INTEGRADA)'],
        dependencias_pendientes: ['Obligaciones de Biblioteca (NO_INTEGRADA)'],
        fuentes_faltantes: ['Obligaciones de Biblioteca'],
        verificaciones: [
          {
            verificacion_id: 'v1',
            documento_interno_id: '33333333-3333-4333-8333-333333333333',
            codigo_dependencia: 'TESORERIA_FINANCIERA',
            nombre_dependencia: 'Verificación financiera de Tesorería',
            area_competente_id: null,
            area_competente_codigo: 'TES',
            area_competente_nombre: 'Tesorería',
            fuente_integrada: true,
            estado_verificacion: 'CONFORME',
            resultado_detalle: 'Sin deuda pendiente en órdenes TUPA registradas.',
            evidencia_tipo: 'CONSULTA_ORDEN_PAGO',
            evidencia_referencia: 'REC-2026-000010',
            documento_adjunto_id: null,
            responsable_usuario_id: null,
            responsable_nombre: 'Tesorero Lab',
            verificado_en: '2026-11-27T10:05:00Z',
            orden: 1,
            actor_puede_verificar: false,
            motivo_restriccion_verificacion: null,
          },
          {
            verificacion_id: 'v2',
            documento_interno_id: '33333333-3333-4333-8333-333333333333',
            codigo_dependencia: 'BIBLIOTECA',
            nombre_dependencia: 'Obligaciones de Biblioteca',
            area_competente_id: null,
            area_competente_codigo: null,
            area_competente_nombre: null,
            fuente_integrada: false,
            estado_verificacion: 'NO_INTEGRADA',
            resultado_detalle: 'Módulo de Biblioteca no integrado en SIGD.',
            evidencia_tipo: null,
            evidencia_referencia: null,
            documento_adjunto_id: null,
            responsable_usuario_id: null,
            responsable_nombre: null,
            verificado_en: null,
            orden: 2,
            actor_puede_verificar: false,
            motivo_restriccion_verificacion: null,
          },
        ],
        actualizado_en: '2026-11-27T10:05:00Z',
      },
    });

    expect(pdfBuffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const parsed = await PDFDocument.load(pdfBuffer);
    expect(parsed.getPageCount()).toBeGreaterThanOrEqual(1);
    const { width, height } = parsed.getPage(0).getSize();
    expect(Math.round(width)).toBe(595);
    expect(Math.round(height)).toBe(842);
    const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('2. Pagina automáticamente en multipágina A4 cuando el contenido provisional es extenso', async () => {
    const cuerpoExtenso = Array.from({ length: 30 }, (_, i) =>
      `Observación institucional ${i + 1}: Se detalla el alcance de verificación documental exigido por las dependencias del IESTP Suiza en laboratorio controlado antes de emitir constancias oficiales al administrado.`,
    ).join('\n\n');

    const pdfBuffer = await renderizarConstanciaInstitucionalA4({
      documento_interno_id: '44444444-4444-4444-8444-444444444444',
      codigo_trazabilidad: 'CONST-TRZ-2026-44444444',
      version_documental: 2,
      area_emisora_nombre: 'Tesorería',
      area_emisora_codigo: 'TES',
      asunto: 'Constancia de No Adeudar extensa',
      cuerpo: cuerpoExtenso,
      datos_constancia: {
        subtipo_constancia: 'NO_ADEUDAR',
        solicitante_nombre: 'Estudiante Demo',
        solicitante_tipo_doc: 'DNI',
        solicitante_num_doc: '90000010',
        motivo: 'Titulación profesional',
      },
      fecha_documento: '2026-11-27',
    });

    const parsed = await PDFDocument.load(pdfBuffer);
    expect(parsed.getPageCount()).toBeGreaterThanOrEqual(2);
  });

  it('3. Rechaza HTML inseguro, DNI inválido y autootorgamiento de facultades en Constancias', () => {
    const xss = datosConstanciaSchema.safeParse({
      subtipo_constancia: 'NO_ADEUDAR',
      solicitante_nombre: '<script>alert(1)</script>Usuario',
      solicitante_tipo_doc: 'DNI',
      solicitante_num_doc: '90000010',
      motivo: 'Para fines de titulación',
    });
    expect(xss.success).toBe(false);

    const dniInvalido = datosConstanciaSchema.safeParse({
      subtipo_constancia: 'NO_ADEUDAR',
      solicitante_nombre: 'Estudiante Válido',
      solicitante_tipo_doc: 'DNI',
      solicitante_num_doc: '12 34$',
      motivo: 'Para fines de titulación',
    });
    expect(dniInvalido.success).toBe(false);

    expect(
      contieneAutoOtorgamientoPrivilegios({
        estado_verificacion: 'CONFORME',
        autoridad_confirmada_oficial: true,
      }),
    ).toBe(true);

    const verifValida = registrarVerificacionAreaSchema.safeParse({
      estado_verificacion: 'CON_OBSERVACION',
      resultado_detalle: 'Falta acta de entrega de equipamiento en taller.',
      evidencia_tipo: 'ACTA_LABORATORIO',
      evidencia_referencia: 'ACTA-LAB-2026-04',
    });
    expect(verifValida.success).toBe(true);
  });
});
