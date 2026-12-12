import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';
import {
  DestinoEmail,
  EVENTOS_EMAIL,
  EVENTOS_INTERNOS_PROHIBIDOS,
  generarPlantillaNotificacionEmail,
} from '../../../src/audit/despachador-notificaciones.js';
import { EmailService } from '../../../src/domains/identicore/email.service.js';
import type { EventoPendiente } from '../../../src/audit/outbox-worker.js';

const CUT_TEST = 'EXP-2026-TEST-GMAIL-01';
const ID_USUARIO = '11111111-1111-4111-8111-111111111111';
const ID_EXPEDIENTE = '33333333-3333-4333-8333-333333333333';
const EMAIL_TEST = 'institutoeducaconsuiza@gmail.com';

function crearMockPoolConBitacora() {
  const llamadasBitacora: Array<{ sql: string; valores: unknown[] }> = [];

  const query = vi.fn(async (sql: string, valores?: unknown[]) => {
    if (sql.includes('FROM sigd_auth.cuenta_usuario cu')) {
      return {
        rows: [{
          id_usuario: ID_USUARIO,
          id_persona: '22222222-2222-4222-8222-222222222222',
          correo: EMAIL_TEST,
          titular_nombre: 'IESTP Suiza Auditoría',
          activo: true,
        }],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM sigd_doc.expediente e') && sql.includes('es_titular')) {
      return { rows: [{ es_titular: true }], rowCount: 1 };
    }

    if (sql.includes('INSERT INTO sigd_audit.bitacora_auditoria')) {
      llamadasBitacora.push({ sql, valores: valores ?? [] });
      return { rows: [], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  });

  return { query, pool: { query } as unknown as Pool, llamadasBitacora };
}

describe('CERTIFICACIÓN DE LOS 20 ACONTECIMIENTOS INSTITUCIONALES Y AUDITORÍA DE DESPACHO SMTP', () => {
  let emailService: EmailService;

  beforeEach(() => {
    emailService = new EmailService('', '', {
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: 'institutoeducaconsuiza@gmail.com',
      pass: '',
      testOnly: true,
      testRecipient: 'institutoeducaconsuiza@gmail.com',
    });
    emailService.limpiarHistorial();
  });

  const veinteAcontecimientos = [
    { num: 1, tipo: 'radicacion_exitosa', fragmentoAsunto: 'Trámite Radicado Exitosamente' },
    { num: 2, tipo: 'orden_pago_generada', fragmentoAsunto: 'Orden de Pago Generada' },
    { num: 3, tipo: 'recordatorio_pago_pendiente', fragmentoAsunto: 'Recordatorio: Pago Pendiente' },
    { num: 4, tipo: 'pago_confirmado', fragmentoAsunto: 'Pago Verificado' },
    { num: 5, tipo: 'expediente_habilitado_recepcion', fragmentoAsunto: 'Trámite Habilitado para Mesa de Partes' },
    { num: 6, tipo: 'recepcion_formal_mesa_partes', fragmentoAsunto: 'Expediente Recepcionado en Mesa de Partes' },
    { num: 7, tipo: 'calificacion_iniciada', fragmentoAsunto: 'Calificación Documental Iniciada' },
    { num: 8, tipo: 'expediente_observado', fragmentoAsunto: 'Observación Formulada' },
    { num: 9, tipo: 'solicitud_subsanacion', fragmentoAsunto: 'Requerimiento Formal de Subsanación' },
    { num: 10, tipo: 'conformidad_documental', fragmentoAsunto: 'Conformidad Documental Aprobada' },
    { num: 11, tipo: 'ExpedienteDerivado', fragmentoAsunto: 'Trámite Derivado' },
    { num: 12, tipo: 'recepcion_destino', fragmentoAsunto: 'Expediente Recepcionado en Área Competente' },
    { num: 13, tipo: 'expediente_reasignado', fragmentoAsunto: 'Actualización de Trámite' },
    { num: 14, tipo: 'evaluacion_iniciada', fragmentoAsunto: 'Evaluación Técnica en Curso' },
    { num: 15, tipo: 'evaluacion_concluida', fragmentoAsunto: 'Evaluación Técnica Concluida' },
    { num: 16, tipo: 'resolucion_emitida', fragmentoAsunto: 'Resolución Emitida Disponible en Casilla' },
    { num: 17, tipo: 'casilla_notificacion', fragmentoAsunto: 'Notificación Formal de Acto Administrativo en Casilla' },
    { num: 18, tipo: 'expediente_archivado_falta_pago', fragmentoAsunto: 'Trámite Archivado por Falta de Pago' },
    { num: 19, tipo: 'expediente_resuelto', fragmentoAsunto: 'Resolución Emitida Disponible en Casilla' },
    { num: 20, tipo: 'expediente_archivado', fragmentoAsunto: 'Trámite Concluido y Transferido a Archivo Central' },
  ];

  it('1. Valida que los 20 acontecimientos institucionales están registrados en EVENTOS_EMAIL', () => {
    for (const item of veinteAcontecimientos) {
      expect(EVENTOS_EMAIL.has(item.tipo), `Falta evento ${item.tipo} en EVENTOS_EMAIL`).toBe(true);
    }
  });

  it('2. Valida que los 20 acontecimientos generan plantillas con asunto y aviso legal TUO 27444', () => {
    for (const item of veinteAcontecimientos) {
      const plantilla = generarPlantillaNotificacionEmail(
        item.tipo,
        {
          usuario_id: ID_USUARIO,
          cut: CUT_TEST,
          correoDeclarado: EMAIL_TEST,
          nombreDeclarado: 'IESTP Suiza Auditoría',
          cuerpo: { totalFolios: 3, fechaRadicacionLegal: '2026-11-23' },
        },
        'IESTP Suiza Auditoría',
        CUT_TEST,
      );

      expect(plantilla.subject).toContain(item.fragmentoAsunto);
      expect(plantilla.subject).toContain(CUT_TEST);
      expect(plantilla.html).toContain('AVISO LEGAL OBLIGATORIO');
      expect(plantilla.html).toContain('Ley N° 27444');
      expect(plantilla.html).toContain('IESTP «SUIZA»');
    }
  });

  it('3. DestinoEmail.despachar asienta registro en sigd_audit.bitacora_auditoria con operacion DESPACHO_SMTP y detalle DESPACHO_EMAIL_SMTP_ACEPTADO', async () => {
    const { pool, llamadasBitacora } = crearMockPoolConBitacora();
    const destinoEmail = new DestinoEmail(pool, emailService);

    const evento: EventoPendiente = {
      id_evento: '99999999-9999-4999-8999-999999999999',
      correlation_id: '88888888-8888-4888-8888-888888888888',
      agregado: 'Expediente',
      tipo_evento: 'radicacion_exitosa',
      payload: {
        usuario_id: ID_USUARIO,
        expediente_id: ID_EXPEDIENTE,
        cut: CUT_TEST,
        cuerpo: { totalFolios: 3, fechaRadicacionLegal: '2026-11-23T10:00:00Z' },
      },
      intentos: 0,
    };

    await destinoEmail.despachar(evento);

    // Debe haberse enviado mediante EmailService
    const enviados = emailService.obtenerCorreosEnviados();
    expect(enviados).toHaveLength(1);
    expect(enviados[0].to).toBe(EMAIL_TEST);

    // Debe haberse insertado en bitácora de auditoría
    expect(llamadasBitacora).toHaveLength(1);
    const [correlationId, datosAntesStr, datosDespuesStr] = llamadasBitacora[0].valores as [string, string, string];
    expect(correlationId).toBe('88888888-8888-4888-8888-888888888888');

    const datosAntes = JSON.parse(datosAntesStr);
    expect(datosAntes.id_evento).toBe('99999999-9999-4999-8999-999999999999');
    expect(datosAntes.tipo_evento).toBe('radicacion_exitosa');
    expect(datosAntes.cut).toBe(CUT_TEST);
    expect(datosAntes.destinatario_declarado).toBe(EMAIL_TEST);

    const datosDespues = JSON.parse(datosDespuesStr);
    expect(datosDespues.operacion_detalle).toBe('DESPACHO_EMAIL_SMTP_ACEPTADO');
    expect(datosDespues.message_id).toBeDefined();
    expect(datosDespues.smtp_response).toBeDefined();
    expect(datosDespues.idempotency_key).toBe('99999999-9999-4999-8999-999999999999');
    expect(datosDespues.fecha_entrega).toBeDefined();
  });
});
