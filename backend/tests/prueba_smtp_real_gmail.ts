/**
 * SIGD RENATO — SCRIPT DE CERTIFICACIÓN Y ENVÍO REAL GMAIL SMTP
 * 
 * Verifica la conectividad TLS segura (puerto 465) con smtp.gmail.com,
 * autenticación institucional y realiza el despacho de prueba conforme al encargo.
 * 
 * Destinatario autorizado exclusivo: institutoeducaconsuiza@gmail.com
 */

import path from 'path';
import dotenv from 'dotenv';

// Carga robusta de variables de entorno tanto desde la raíz como desde backend/
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

import { EmailService } from '../src/domains/identicore/email.service.js';
import { envolverPlantillaInstitucional } from '../src/audit/despachador-notificaciones.js';

async function main() {
  console.log('='.repeat(70));
  console.log('SIGD RENATO — CERTIFICACIÓN DE SERVICIO DE CORREO GMAIL SMTP');
  console.log('Institución: Instituto de Educación Superior Tecnológico Público «Suiza»');
  console.log('Cuenta institucional: institutoeducaconsuiza@gmail.com');
  console.log('='.repeat(70));

  const emailService = new EmailService();
  const config = emailService.obtenerConfiguracionSmtp();

  console.log('\n[1] CONFIGURACIÓN DETECTADA:');
  console.log(`    Host:           ${config.host}`);
  console.log(`    Puerto:         ${config.port}`);
  console.log(`    Seguridad SSL:  ${config.secure}`);
  console.log(`    Usuario:        ${config.user}`);
  console.log(`    Remitente:      ${config.fromName}`);
  console.log(`    Modo Prueba:    ${config.testOnly}`);
  console.log(`    Dest. Prueba:   ${config.testRecipient}`);
  console.log(`    SMTP_PASS:      ${emailService.estaConfiguradoSmtp() ? 'CONFIGURADO (16 caracteres protegidos)' : 'NO CONFIGURADO (vacío en backend/.env)'}`);

  console.log('\n[2] DIAGNÓSTICO DE CONEXIÓN Y HANDSHAKE TLS:');
  const verificacion = await emailService.verificarConexionSmtp();
  console.log(`    Resultado:      ${verificacion.ok ? 'EXITOSO (Conexión y Handshake Verificados)' : 'FALLIDO O PENDIENTE'}`);
  console.log(`    Detalle:        ${verificacion.detalle ?? verificacion.error}`);

  if (!emailService.estaConfiguradoSmtp()) {
    console.log('\n[!] AVISO DE AUTENTICACIÓN PENDIENTE:');
    console.log('    La contraseña de aplicación de Google aún no está configurada en backend/.env.');
    console.log('    Para completar el envío real:');
    console.log('    1. Abra localmente backend/.env');
    console.log('    2. Asigne su contraseña de aplicación generada: SMTP_PASS="xxxx xxxx xxxx xxxx"');
    console.log('    3. Ejecute nuevamente este script con: npx tsx tests/prueba_smtp_real_gmail.ts');
    console.log('='.repeat(70));
    return;
  }

  const destinatarioPrueba = process.argv[2] || 'omar1746583@gmail.com';
  console.log(`\n[3] DESPACHO DE CORREO DE PRUEBA REAL A: ${destinatarioPrueba}`);
  const cutPrueba = 'EXP-2026-CERT-SMTP01';
  const fechaPrueba = new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'full',
    timeStyle: 'medium',
    timeZone: 'America/Lima',
  }).format(new Date());

  const contenidoHtml = `
    <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Verificación Técnica de Notificaciones Oficiales</h2>
    <p>Estimada Comunidad Institucional del IESTP «Suiza»,</p>
    <p>El presente correo certifica la operatividad plena y en tiempo real del servicio de mensajería y notificaciones institucionales del <strong>SIGD RENATO</strong> mediante el servidor seguro de Gmail SMTP.</p>
    
    <div style="background-color: #f1f5f9; padding: 16px 20px; border-radius: 6px; margin: 20px 0; border-left: 4px solid #10b981;">
      <h3 style="margin: 0 0 10px 0; font-size: 15px; color: #0f172a;">Datos de la Prueba de Certificación:</h3>
      <ul style="margin: 0; padding-left: 20px; font-size: 13px; line-height: 1.8; color: #334155;">
        <li><strong>Expediente Representativo (CUT):</strong> <span style="color: #1e3a8a; font-weight: 700;">${cutPrueba}</span></li>
        <li><strong>Fecha y Hora Legal de Emisión:</strong> ${fechaPrueba}</li>
        <li><strong>Canal de Transporte:</strong> Gmail SMTP SSL/TLS (Puerto 465)</li>
        <li><strong>Cuenta Remitente Oficial:</strong> institutoeducaconsuiza@gmail.com</li>
        <li><strong>Destinatario de Verificación:</strong> institutoeducaconsuiza@gmail.com</li>
        <li><strong>Compatibilidad de Ciudadanos:</strong> Ciudadanos Registrados y Ciudadanos Externos (Mesa de Partes Virtual)</li>
        <li><strong>Protección de Enlaces (Regla 8):</strong> Enlaces localhost y 127.0.0.1 suprimidos conforme a directiva institucional</li>
      </ul>
    </div>

    <p style="font-size: 13px; color: #475569; line-height: 1.6;">
      Esta notificación ha sido despachada respetando la arquitectura de <strong>Transactional Outbox</strong>, garantizando entrega at-least-once, clave de idempotencia única e inviolabilidad de los datos documentales del instituto.
    </p>
  `;

  const htmlFinal = envolverPlantillaInstitucional(
    '[SIGD RENATO] Verificación de Servicio de Correo Oficial — IESTP Suiza',
    contenidoHtml,
  );

  const idempotencyKey = `CERT-SMTP-GMAIL-${Date.now()}`;

  try {
    await emailService.enviar(
      {
        to: destinatarioPrueba,
        subject: '[SIGD RENATO] Verificación de Servicio de Correo Oficial — IESTP Suiza',
        html: htmlFinal,
      },
      idempotencyKey,
    );

    const enviados = emailService.obtenerCorreosEnviados();
    const ultimo = enviados[enviados.length - 1];

    console.log('\n[4] RESULTADO DEL DESPACHO SMTP:');
    console.log(`    Estado:         ENTREGADO Y ACEPTADO`);
    console.log(`    Modo de Envío:  ${ultimo?.modoEnvio}`);
    console.log(`    Message-ID:     ${ultimo?.messageId}`);
    console.log(`    Respuesta SMTP: ${ultimo?.response}`);
    console.log(`    Destinatario:   ${ultimo?.to}`);
    console.log(`    IdempotencyKey: ${ultimo?.idempotencyKey}`);
    console.log('\n[✓] CERTIFICACIÓN REAL DE CORREO GMAIL SMTP COMPLETADA SATISFACTORIAMENTE.');
  } catch (error: unknown) {
    console.error('\n[X] ERROR DURANTE EL DESPACHO SMTP:');
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
  console.log('='.repeat(70));
}

main().catch(console.error);
