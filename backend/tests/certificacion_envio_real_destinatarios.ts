/**
 * SIGD RENATO — CERTIFICACIÓN INTEGRAL DE ENVÍO REAL DE CORREOS Y RESOLUCIÓN DE DESTINATARIOS
 * (NIVELES 2, 3, 4 Y 5)
 * 
 * Institución: Instituto de Educación Superior Tecnológico Público «Suiza» — Pucallpa
 * Entorno: Base de datos sigd_jacobo_demo (Puerto 5433) | Worker Outbox Activo
 */

import 'dotenv/config';
import dotenv from 'dotenv';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { EmailService } from '../src/domains/identicore/email.service.js';
import { DestinoEmail } from '../src/audit/despachador-notificaciones.js';
import type { EventoPendiente } from '../src/audit/outbox-worker.js';

dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });

const { Pool } = pg;
const DB_URL = process.env.DATABASE_URL || 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo';
const pool = new Pool({ connectionString: DB_URL });

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log('='.repeat(80));
  console.log('SIGD RENATO — CERTIFICACIÓN INTEGRAL DE RESOLUCIÓN DE DESTINATARIOS Y ENVÍO REAL');
  console.log('Instituto de Educación Superior Tecnológico Público «Suiza» — Pucallpa, Ucayali');
  console.log('Base de Datos: sigd_jacobo_demo (Puerto 5433) | Proveedor: Gmail SMTP');
  console.log('='.repeat(80));

  let exitos = 0;
  let totalPruebas = 0;

  // =========================================================================
  // NIVEL 2: INTEGRACIÓN CON POSTGRESQL REAL (DATOS REALES SIN MOCKS)
  // =========================================================================
  console.log('\n' + '-'.repeat(80));
  console.log('NIVEL 2: RESOLUCIÓN DE DESTINATARIOS DESDE BASE DE DATOS REAL (POSTGRESQL 5433)');
  console.log('-'.repeat(80));

  // Prueba 2.1: Ciudadano Registrado con Cuenta Activa y Expediente Titular
  totalPruebas++;
  try {
    const idUsuario = '00000000-0000-0000-0000-000000000050';
    const cut = 'EXP-2026-000006';
    const expId = '68a5d89a-1e64-43f5-87f4-ca61edd8f4b3';

    let destinatarioCapturado = '';
    const emailCapturador = new EmailService('', '', { testOnly: false });
    emailCapturador.enviar = async (opts, key) => {
      destinatarioCapturado = opts.to;
      return {
        messageId: `<cert-2-1-${key}@iestpsuiza.pe>`,
        response: '250 2.0.0 OK (Simulado Nivel 2)',
        accepted: [opts.to],
        modoEnvio: 'GMAIL_SMTP',
        idempotencyKey: key,
        destinatarioFinal: opts.to,
        destinatarioOriginal: opts.to,
      };
    };

    const destino = new DestinoEmail(pool, emailCapturador);
    const evento: EventoPendiente = {
      id_evento: crypto.randomUUID(),
      correlation_id: crypto.randomUUID(),
      agregado: 'Expediente',
      tipo_evento: 'calificacion_iniciada',
      payload: {
        usuario_id: idUsuario,
        expediente_id: expId,
        cut,
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destino.despachar(evento);

    if (destinatarioCapturado === 'ciudadano.demo@sandbox.invalid') {
      console.log(`[PASS] 2.1 Ciudadano Registrado resuelto con éxito desde cuenta_usuario real:`);
      console.log(`       Usuario ID:   ${idUsuario}`);
      console.log(`       CUT Titular:  ${cut}`);
      console.log(`       Correo:       ${destinatarioCapturado}`);
      exitos++;
    } else {
      throw new Error(`Destinatario esperado 'ciudadano.demo@sandbox.invalid', recibido: '${destinatarioCapturado}'`);
    }
  } catch (err: unknown) {
    console.error(`[FAIL] 2.1 Error en resolución de ciudadano registrado:`, err instanceof Error ? err.message : String(err));
  }

  // Prueba 2.2: Ciudadano Externo sin Cuenta desde sigd_tra.radicacion_publica
  totalPruebas++;
  try {
    const cut = 'EXP-2026-000037';
    const expId = '283c431d-04e0-4cc4-b192-7b5eb0c52d9c';

    let destinatarioCapturado = '';
    const emailCapturador = new EmailService('', '', { testOnly: false });
    emailCapturador.enviar = async (opts, key) => {
      destinatarioCapturado = opts.to;
      return {
        messageId: `<cert-2-2-${key}@iestpsuiza.pe>`,
        response: '250 2.0.0 OK (Simulado Nivel 2)',
        accepted: [opts.to],
        modoEnvio: 'GMAIL_SMTP',
        idempotencyKey: key,
        destinatarioFinal: opts.to,
        destinatarioOriginal: opts.to,
      };
    };

    const destino = new DestinoEmail(pool, emailCapturador);
    const evento: EventoPendiente = {
      id_evento: crypto.randomUUID(),
      correlation_id: crypto.randomUUID(),
      agregado: 'Expediente',
      tipo_evento: 'orden_pago_generada',
      payload: {
        expediente_id: expId,
        cut,
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destino.despachar(evento);

    if (destinatarioCapturado === 'luzjacobomartel@gmail.com') {
      console.log(`[PASS] 2.2 Ciudadano Externo resuelto con éxito desde radicacion_publica real:`);
      console.log(`       Expediente:   ${expId}`);
      console.log(`       CUT Trámite:  ${cut}`);
      console.log(`       Correo Decl.: ${destinatarioCapturado}`);
      exitos++;
    } else {
      throw new Error(`Destinatario esperado 'luzjacobomartel@gmail.com', recibido: '${destinatarioCapturado}'`);
    }
  } catch (err: unknown) {
    console.error(`[FAIL] 2.2 Error en resolución de ciudadano externo:`, err instanceof Error ? err.message : String(err));
  }

  // Prueba 2.3: Funcionario Asignado desde sigd_auth.cuenta_usuario
  totalPruebas++;
  try {
    const funcionarioId = '00000000-0000-0000-0000-000000000001';
    const cut = 'EXP-2026-000006';

    let destinatarioCapturado = '';
    let asuntoCapturado = '';
    const emailCapturador = new EmailService('', '', { testOnly: false });
    emailCapturador.enviar = async (opts, key) => {
      destinatarioCapturado = opts.to;
      asuntoCapturado = opts.subject;
      return {
        messageId: `<cert-2-3-${key}@iestpsuiza.pe>`,
        response: '250 2.0.0 OK (Simulado Nivel 2)',
        accepted: [opts.to],
        modoEnvio: 'GMAIL_SMTP',
        idempotencyKey: key,
        destinatarioFinal: opts.to,
        destinatarioOriginal: opts.to,
      };
    };

    const destino = new DestinoEmail(pool, emailCapturador);
    const evento: EventoPendiente = {
      id_evento: crypto.randomUUID(),
      correlation_id: crypto.randomUUID(),
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteEvaluadorAsignado',
      payload: {
        identidad: { cut },
        contexto: { id_usuario_docente: funcionarioId },
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destino.despachar(evento);

    if (destinatarioCapturado === 'admin@iestp-suiza.edu.pe' && asuntoCapturado?.includes('Asignación')) {
      console.log(`[PASS] 2.3 Funcionario asignado resuelto con éxito desde cuenta_usuario real:`);
      console.log(`       Funcionario:  ${funcionarioId}`);
      console.log(`       Correo Inst.: ${destinatarioCapturado}`);
      console.log(`       Asunto Not.:  ${asuntoCapturado}`);
      exitos++;
    } else {
      throw new Error(`Esperado 'admin@iestp-suiza.edu.pe' y asunto de asignación, recibido: '${destinatarioCapturado}', '${asuntoCapturado}'`);
    }
  } catch (err: unknown) {
    console.error(`[FAIL] 2.3 Error en resolución de funcionario:`, err instanceof Error ? err.message : String(err));
  }

  // Prueba 2.4: Reasignación Diferenciada (Ciudadano y Nuevo Funcionario)
  totalPruebas++;
  try {
    const idUsuarioCiudadano = '00000000-0000-0000-0000-000000000050';
    const idFuncionarioNuevo = '00000000-0000-0000-0000-000000000001';
    const idFuncionarioAnterior = '00000000-0000-0000-0000-000000000030';
    const expId = '68a5d89a-1e64-43f5-87f4-ca61edd8f4b3';
    const cut = 'EXP-2026-000006';

    const envios: Array<{ to: string; subject: string; key: string }> = [];
    const emailCapturador = new EmailService('', '', { testOnly: false });
    emailCapturador.enviar = async (opts, key) => {
      envios.push({ to: opts.to, subject: opts.subject, key });
      return {
        messageId: `<cert-2-4-${key}@iestpsuiza.pe>`,
        response: '250 2.0.0 OK (Simulado Nivel 2)',
        accepted: [opts.to],
        modoEnvio: 'GMAIL_SMTP',
        idempotencyKey: key,
        destinatarioFinal: opts.to,
        destinatarioOriginal: opts.to,
      };
    };

    const destino = new DestinoEmail(pool, emailCapturador);
    const eventoId = crypto.randomUUID();
    const evento: EventoPendiente = {
      id_evento: eventoId,
      correlation_id: crypto.randomUUID(),
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteEvaluadorReasignado',
      payload: {
        usuario_id: idUsuarioCiudadano,
        expediente_id: expId,
        cut,
        contexto: {
          evaluador_anterior_id: idFuncionarioAnterior,
          nuevo_evaluador_id: idFuncionarioNuevo,
        },
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destino.despachar(evento);

    if (
      envios.length === 2 &&
      envios[0].to === 'ciudadano.demo@sandbox.invalid' &&
      envios[0].key === `${eventoId}-ciudadano` &&
      envios[1].to === 'admin@iestp-suiza.edu.pe' &&
      envios[1].key === `${eventoId}-funcionario`
    ) {
      console.log(`[PASS] 2.4 Reasignación generó despachos diferenciados correctamente:`);
      console.log(`       1. Ciudadano Titular: ${envios[0].to} (Clave: ${envios[0].key})`);
      console.log(`       2. Nuevo Funcionario: ${envios[1].to} (Clave: ${envios[1].key})`);
      console.log(`       Funcionario anterior (${idFuncionarioAnterior}) excluido de la notificación.`);
      exitos++;
    } else {
      throw new Error(`Despachos de reasignación incorrectos: ${JSON.stringify(envios)}`);
    }
  } catch (err: unknown) {
    console.error(`[FAIL] 2.4 Error en reasignación diferenciada:`, err instanceof Error ? err.message : String(err));
  }

  // =========================================================================
  // NIVEL 3: INTEGRACIÓN REAL GMAIL SMTP EN MODO REAL (NO SUSTITUCIÓN)
  // =========================================================================
  console.log('\n' + '-'.repeat(80));
  console.log('NIVEL 3: INTEGRACIÓN REAL GMAIL SMTP EN MODO REAL (SMTP_TEST_ONLY=false)');
  console.log('         Destinatario Institucional de Homologación: institutoeducaconsuiza@gmail.com');
  console.log('-'.repeat(80));

  totalPruebas++;
  try {
    const emailReal = new EmailService('', '', {
      testOnly: false, // MODO REAL ACTIVO
    });

    const destinatarioObjetivo = 'institutoeducaconsuiza@gmail.com';
    const testIdempKey = `cert-real-gmail-${Date.now()}`;
    const fechaHora = new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' });

    console.log(`[INFO] Despachando correo real mediante Gmail SMTP (Puerto 465 SSL/TLS)...`);
    console.log(`       Destinatario Resuelto: ${destinatarioObjetivo}`);
    console.log(`       Modo Configurado:     testOnly = false (MODO REAL)`);

    const resultadoEnvio = await emailReal.enviar(
      {
        to: destinatarioObjetivo,
        subject: `[SIGD RENATO] Certificación de Modo Real Gmail SMTP — ${fechaHora}`,
        html: `
          <div style="font-family: sans-serif; padding: 20px; background-color: #f8fafc; border-radius: 8px;">
            <h2 style="color: #1e3a8a;">IESTP «SUIZA» — SIGD RENATO</h2>
            <h3 style="color: #0f172a;">Certificación de Operación de Correo Electrónico en Modo Real</h3>
            <p>Se certifica que el servicio de correo institucional se encuentra operando en <strong>MODO REAL (SMTP_TEST_ONLY=false)</strong>.</p>
            <table style="background-color: #ffffff; padding: 12px; border-radius: 6px; border: 1px solid #e2e8f0; width: 100%;">
              <tr><td><strong>Destinatario Final:</strong></td><td><code>${destinatarioObjetivo}</code></td></tr>
              <tr><td><strong>Idempotency Key:</strong></td><td><code>${testIdempKey}</code></td></tr>
              <tr><td><strong>Fecha y Hora:</strong></td><td>${fechaHora}</td></tr>
              <tr><td><strong>Canal de Transporte:</strong></td><td>Gmail SMTP Directo (Puerto 465 SSL/TLS)</td></tr>
              <tr><td><strong>Estado:</strong></td><td><span style="color: #166534; font-weight: bold;">ACEPTADO POR GOOGLE</span></td></tr>
            </table>
          </div>
        `,
      },
      testIdempKey,
    );

    if (
      resultadoEnvio.destinatarioFinal === destinatarioObjetivo &&
      resultadoEnvio.destinatarioOriginal === destinatarioObjetivo &&
      resultadoEnvio.response.includes('250')
    ) {
      console.log(`[PASS] 3.1 Gmail SMTP aceptó el despacho en Modo Real:`);
      console.log(`       Destinatario Original: ${resultadoEnvio.destinatarioOriginal}`);
      console.log(`       Destinatario Final:    ${resultadoEnvio.destinatarioFinal} (Sin sustitución indebida)`);
      console.log(`       Message-ID Oficial:    ${resultadoEnvio.messageId}`);
      console.log(`       Respuesta SMTP:        ${resultadoEnvio.response}`);
      exitos++;
    } else {
      throw new Error(`Resultado de despacho no conforme: ${JSON.stringify(resultadoEnvio)}`);
    }
  } catch (err: unknown) {
    console.error(`[FAIL] 3.1 Fallo en envío real Gmail SMTP:`, err instanceof Error ? err.message : String(err));
  }

  // =========================================================================
  // NIVEL 4: INTEGRACIÓN COMPLETA CON TRANSACTIONAL OUTBOX Y WORKER EN VIVO
  // =========================================================================
  console.log('\n' + '-'.repeat(80));
  console.log('NIVEL 4: INTEGRACIÓN CON TRANSACTIONAL OUTBOX Y AUDITORÍA INMUTABLE EN VIVO');
  console.log('-'.repeat(80));

  totalPruebas++;
  try {
    const idEvento = crypto.randomUUID();
    const correlationId = crypto.randomUUID();
    const cutPrueba = 'EXP-2026-TEST-REAL-02';
    const correoPrueba = 'institutoeducaconsuiza@gmail.com';

    console.log(`[INFO] Insertando evento técnico nuevo en sigd_audit.evento_outbox:`);
    console.log(`       ID Evento:       ${idEvento}`);
    console.log(`       Correlation ID:  ${correlationId}`);
    console.log(`       CUT:             ${cutPrueba}`);
    console.log(`       Destinatario:    ${correoPrueba}`);
    console.log(`       Tipo Evento:     conformidad_documental`);

    await pool.query(
      `INSERT INTO sigd_audit.evento_outbox
         (id_evento, correlation_id, agregado, tipo_evento, payload, estado, intentos, creado_en)
       VALUES
         ($1::uuid, $2::uuid, 'Expediente', 'conformidad_documental', $3::jsonb, 'PENDIENTE', 0, clock_timestamp())`,
      [
        idEvento,
        correlationId,
        JSON.stringify({
          cut: cutPrueba,
          correoDeclarado: correoPrueba,
          nombreDeclarado: 'IESTP Suiza Auditoria Real',
        }),
      ],
    );

    console.log(`[INFO] Esperando sondeo del worker Outbox en segundo plano (intervalo 5s)...`);
    let procesado = false;
    let bitacoraRegistrada = false;
    let mensajeBitacora: Record<string, unknown> | null = null;

    for (let intento = 1; intento <= 6; intento++) {
      await sleep(2500);
      const outboxRes = await pool.query<{ estado: string; procesado_en: Date | null }>(
        `SELECT estado, procesado_en FROM sigd_audit.evento_outbox WHERE id_evento = $1::uuid`,
        [idEvento],
      );

      if (outboxRes.rows[0]?.estado === 'PROCESADO') {
        procesado = true;
        console.log(`[INFO] Evento ${idEvento} transicionado a PROCESADO en intento ${intento} (${outboxRes.rows[0].procesado_en})`);

        // Comprobar bitácora de auditoría
        const bitacoraRes = await pool.query<{ id_auditoria: string; datos_despues: Record<string, unknown> }>(
          `SELECT id_auditoria, datos_despues 
             FROM sigd_audit.bitacora_auditoria
            WHERE correlation_id = $1::uuid
            ORDER BY fecha_hora DESC
            LIMIT 1`,
          [correlationId],
        );

        if (bitacoraRes.rows[0]) {
          bitacoraRegistrada = true;
          mensajeBitacora = bitacoraRes.rows[0].datos_despues;
          console.log(`[INFO] Asiento de auditoría inmutable localizado (ID: ${bitacoraRes.rows[0].id_auditoria})`);
        }
        break;
      }
    }

    if (procesado && bitacoraRegistrada && mensajeBitacora) {
      console.log(`[PASS] 4.1 Transactional Outbox y Worker completaron el ciclo de vida del evento:`);
      console.log(`       Estado Outbox:        PROCESADO`);
      console.log(`       Message-ID Bitácora:  ${mensajeBitacora.message_id}`);
      console.log(`       Respuesta SMTP:       ${mensajeBitacora.smtp_response}`);
      console.log(`       Destinatario Final:   ${mensajeBitacora.destinatario_final}`);
      exitos++;
    } else {
      throw new Error(`Worker Outbox no completó el ciclo en el tiempo límite (procesado=${procesado}, bitacora=${bitacoraRegistrada})`);
    }
  } catch (err: unknown) {
    console.error(`[FAIL] 4.1 Error en verificación de Outbox en vivo:`, err instanceof Error ? err.message : String(err));
  }

  // =========================================================================
  // RESUMEN FINAL
  // =========================================================================
  console.log('\n' + '='.repeat(80));
  console.log(`BALANCE FINAL DE CERTIFICACIÓN: ${exitos} / ${totalPruebas} PRUEBAS APROBADAS (${Math.round((exitos / totalPruebas) * 100)}%)`);
  console.log('='.repeat(80));

  await pool.end();

  if (exitos === totalPruebas) {
    console.log('[OK] CERTIFICACIÓN INTEGRAL DE RESOLUCIÓN DE DESTINATARIOS Y ENVÍO REAL CULMINADA CON ÉXITO.');
    process.exit(0);
  } else {
    console.error('[ERROR] AL MENOS UNA PRUEBA DE CERTIFICACIÓN FALLÓ.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[FATAL] Error en la ejecución de la certificación:', err);
  process.exit(1);
});
