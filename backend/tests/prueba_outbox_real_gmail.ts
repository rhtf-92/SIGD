/**
 * SIGD RENATO — CERTIFICACIÓN REAL DE INTEGRACIÓN OUTBOX + GMAIL SMTP (NIVEL 2)
 * 
 * Inserta exactamente un único evento técnico en sigd_audit.evento_outbox
 * y verifica que el worker Outbox real en ejecución lo procese, despachando
 * una notificación por Gmail SMTP y asentando la bitácora forense de auditoría.
 */

import 'dotenv/config';
import crypto from 'node:crypto';
import pg from 'pg';
import { cifrarSecreto } from '../src/shared/crypto/cifradoOutbox.js';
import { obtenerFrontendUrl } from '../src/audit/despachador-notificaciones.js';

const { Pool } = pg;
const DB_URL = process.env.DATABASE_URL || 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo';
const pool = new Pool({ connectionString: DB_URL });

async function main() {
  console.log('='.repeat(75));
  console.log('SIGD RENATO — CERTIFICACIÓN E2E DE TRANSACTIONAL OUTBOX + GMAIL SMTP');
  console.log('Institución: Instituto de Educación Superior Tecnológico Público «Suiza»');
  console.log('Entorno: Base sigd_jacobo_demo (Puerto 5433) | Worker Outbox Activo');
  console.log('='.repeat(75));

  const testIdEvento = crypto.randomUUID();
  const testCorrelationId = crypto.randomUUID();
  const testCut = 'EXP-2026-TEST-GMAIL-01';
  const testCorreo = 'institutoeducaconsuiza@gmail.com';
  const testNombre = 'IESTP Suiza Auditoria';

  // 1. Generación de Token Seguro y Enlace Cifrado conforme a DDL 38
  const rawToken = crypto.randomBytes(32).toString('hex');
  const frontendUrl = obtenerFrontendUrl();
  const urlOriginal = `${frontendUrl}/tramites/consulta-publica/${testCut}#token=${rawToken}`;
  const enlaceSeguroCifrado = cifrarSecreto(urlOriginal);

  const payload = {
    cut: testCut,
    correoDeclarado: testCorreo,
    nombreDeclarado: testNombre,
    cuerpo: {
      totalFolios: 3,
      fechaRadicacionLegal: new Date().toISOString(),
      enlaceSeguroCifrado,
    },
  };

  console.log('\n[1] INSERTANDO EVENTO TÉCNICO EN TRANSACTIONAL OUTBOX:');
  console.log(`    ID Evento:       ${testIdEvento}`);
  console.log(`    Correlation ID:  ${testCorrelationId}`);
  console.log(`    CUT Declarado:   ${testCut}`);
  console.log(`    Destinatario:    ${testCorreo}`);
  console.log(`    Tipo Evento:     radicacion_exitosa`);

  await pool.query(
    `INSERT INTO sigd_audit.evento_outbox
       (id_evento, correlation_id, agregado, tipo_evento, payload, estado, intentos, creado_en)
     VALUES
       ($1::uuid, $2::uuid, 'Expediente', 'radicacion_exitosa', $3::jsonb, 'PENDIENTE', 0, clock_timestamp())`,
    [testIdEvento, testCorrelationId, JSON.stringify(payload)],
  );

  console.log('    -> Evento registrado exitosamente en estado PENDIENTE.');

  // 2. Espera del procesamiento por el worker Outbox real en segundo plano
  console.log('\n[2] ESPERANDO DESPACHO POR WORKER OUTBOX REAL EN SEGUNDO PLANO...');
  let procesado = false;
  let filaEvento: any = null;
  const timeoutMs = 25000;
  const inicio = Date.now();

  while (Date.now() - inicio < timeoutMs) {
    const res = await pool.query(
      `SELECT id_evento, estado, intentos, creado_en, procesado_en
         FROM sigd_audit.evento_outbox
        WHERE id_evento = $1::uuid`,
      [testIdEvento],
    );

    filaEvento = res.rows[0];
    if (filaEvento && filaEvento.estado !== 'PENDIENTE') {
      procesado = true;
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, 1500));
    process.stdout.write('.');
  }
  console.log('');

  if (!procesado || !filaEvento) {
    console.error('\n❌ TIEMPO DE ESPERA AGOTADO: El worker Outbox no procesó el evento en 25 segundos.');
    process.exitCode = 1;
    await pool.end();
    return;
  }

  console.log('\n[3] ESTADO DEL EVENTO EN OUTBOX TRAS PROCESAMIENTO:');
  console.log(`    Estado:          ${filaEvento.estado}`);
  console.log(`    Intentos:        ${filaEvento.intentos}`);
  console.log(`    Creado en:       ${filaEvento.creado_en}`);
  console.log(`    Procesado en:    ${filaEvento.procesado_en}`);

  if (filaEvento.estado !== 'PROCESADO') {
    console.error(`\n❌ ERROR: El evento terminó en estado ${filaEvento.estado} en lugar de PROCESADO.`);
    process.exitCode = 1;
    await pool.end();
    return;
  }

  // 3. Verificación de Auditoría en sigd_audit.bitacora_auditoria
  console.log('\n[4] CONSULTANDO REGISTRO PERMANENTE EN BITÁCORA DE AUDITORÍA:');
  const resAuditoria = await pool.query(
    `SELECT id_auditoria, correlation_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora
       FROM sigd_audit.bitacora_auditoria
      WHERE correlation_id = $1::uuid
         OR (datos_antes->>'id_evento' = $2::text)
      ORDER BY fecha_hora DESC
      LIMIT 1`,
    [testCorrelationId, testIdEvento],
  );

  const filaAuditoria = resAuditoria.rows[0];
  if (!filaAuditoria) {
    console.error('\n❌ ERROR: No se encontró el registro de auditoría para el evento en bitacora_auditoria.');
    process.exitCode = 1;
    await pool.end();
    return;
  }

  console.log(`    ID Auditoría:    ${filaAuditoria.id_auditoria}`);
  console.log(`    Operación SQL:   ${filaAuditoria.operacion}`);
  console.log(`    Esquema / Tabla: ${filaAuditoria.esquema}.${filaAuditoria.tabla}`);
  console.log(`    Fecha / Hora:    ${filaAuditoria.fecha_hora}`);
  console.log(`    Datos Antes:     ${JSON.stringify(filaAuditoria.datos_antes)}`);
  console.log(`    Datos Después:   ${JSON.stringify(filaAuditoria.datos_despues, null, 2)}`);

  const datosDespues = filaAuditoria.datos_despues;
  const operacionOk = datosDespues.operacion === 'DESPACHO_EMAIL_SMTP_ACEPTADO';
  const modoEnvioOk = datosDespues.modo_envio === 'GMAIL_SMTP';
  const messageIdOk = Boolean(datosDespues.message_id && datosDespues.message_id.includes('@'));
  const smtpResponseOk = Boolean(datosDespues.smtp_response && datosDespues.smtp_response.includes('250'));
  const destinatarioOk = datosDespues.destinatario_final === testCorreo;

  console.log('\n[5] VERIFICACIÓN DE CRITERIOS DE CERTIFICACIÓN GMAIL SMTP:');
  console.log(`    1. Operación 'DESPACHO_EMAIL_SMTP_ACEPTADO': ${operacionOk ? '✅ SÍ' : '❌ NO'}`);
  console.log(`    2. Modo de Envío 'GMAIL_SMTP':              ${modoEnvioOk ? '✅ SÍ' : '❌ NO'}`);
  console.log(`    3. Message-ID Oficial de Google:            ${messageIdOk ? '✅ SÍ (' + datosDespues.message_id + ')' : '❌ NO'}`);
  console.log(`    4. Respuesta SMTP Gmail (250 2.0.0 OK):     ${smtpResponseOk ? '✅ SÍ (' + datosDespues.smtp_response + ')' : '❌ NO'}`);
  console.log(`    5. Destinatario Autorizado Verificado:      ${destinatarioOk ? '✅ SÍ (' + datosDespues.destinatario_final + ')' : '❌ NO'}`);

  if (operacionOk && modoEnvioOk && messageIdOk && smtpResponseOk && destinatarioOk) {
    console.log('\n' + '='.repeat(75));
    console.log('✅ CERTIFICACIÓN EXITOSA: INTEGRACIÓN DEFINITIVA OUTBOX + GMAIL SMTP VERIFICADA');
    console.log('='.repeat(75));
  } else {
    console.error('\n❌ FALLO EN ALGUNO DE LOS CRITERIOS DE CERTIFICACIÓN.');
    process.exitCode = 1;
  }

  await pool.end();
}

main().catch((err) => {
  console.error('Error fatal:', err);
  process.exit(1);
});
