/**
 * Verificación Aislada E2E en `sigd_lab` — Continuidad: Canal de Entrega para Ciudadanos sin Cuenta
 *
 * REGLAS:
 * - Solo rama `B_GERIC` y BD `sigd_lab`.
 * - CERO correos reales enviados (usa servidor SMTP loopback local 127.0.0.1 para probar flujo OTP/enlace).
 * - Todas las escrituras en BD corren dentro de `BEGIN ... SAVEPOINT ... ROLLBACK`.
 * - Limpia objetos temporales en MinIO creados durante la prueba y conserva `EXP-2026-000018` + `sigd_prueba` intactos.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import { PDFDocument } from 'pdf-lib';
import type { Pool, PoolClient } from 'pg';
import request from 'supertest';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { EntregaExternaService } from '../../../../src/domains/tramicore/entregaExterna.service.js';
import { VinculacionHistoricaService } from '../../../../src/domains/tramicore/vinculacionHistorica.service.js';
import { ConsultaPublicaService } from '../../../../src/domains/tramicore/consultaPublica.service.js';
import { prevalidacionArchivo, type ActorRutaDoc } from '../../../../src/domains/rutadoc/prevalidacionArchivo.service.js';

interface Caso {
  nombre: string;
  ok: boolean;
  detalle?: string;
}

const casos: Caso[] = [];

function afirmar(nombre: string, condicion: boolean, detalle?: string): void {
  if (condicion) {
    console.log(`  [PASS] ${nombre}`);
    casos.push({ nombre, ok: true });
  } else {
    console.error(`  [FAIL] ${nombre}: ${detalle ?? 'Condición no cumplida'}`);
    casos.push({ nombre, ok: false, detalle });
  }
}

function leerSnapshotSigdPrueba(): string {
  return execFileSync(
    'docker',
    [
      'exec',
      'sigd_postgres',
      'psql',
      '-U',
      'postgres',
      '-d',
      'sigd_prueba',
      '-t',
      '-A',
      '-F',
      '|',
      '-c',
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM public.sigd_migraciones), (SELECT count(*) FROM sigd_doc.tupa_procedimiento);',
    ],
    { encoding: 'utf8' },
  ).trim();
}

function iniciarSmtpLoopback(): Promise<{
  port: number;
  mensajes: Array<{ to: string[]; raw: string }>;
  cerrar: () => Promise<void>;
}> {
  const mensajes: Array<{ to: string[]; raw: string }> = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let enData = false;
    let currentTo: string[] = [];
    let dataBuffer = '';

    socket.write('220 sigd-lab-loopback.local ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (true) {
        if (enData) {
          const endIdx = buffer.indexOf('\r\n.\r\n');
          if (endIdx === -1) break;
          dataBuffer += buffer.slice(0, endIdx);
          buffer = buffer.slice(endIdx + 5);
          enData = false;
          mensajes.push({ to: currentTo, raw: dataBuffer });
          socket.write('250 2.0.0 Ok\r\n');
          dataBuffer = '';
          currentTo = [];
          continue;
        }
        const lineIdx = buffer.indexOf('\r\n');
        if (lineIdx === -1) break;
        const line = buffer.slice(0, lineIdx);
        buffer = buffer.slice(lineIdx + 2);
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-sigd-lab-loopback.local\r\n250 OK\r\n');
        } else if (upper.startsWith('MAIL FROM:')) {
          socket.write('250 2.1.0 Ok\r\n');
        } else if (upper.startsWith('RCPT TO:')) {
          const m = line.match(/<([^>]+)>/);
          if (m) currentTo.push(m[1]);
          socket.write('250 2.1.5 Ok\r\n');
        } else if (upper === 'DATA') {
          enData = true;
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (upper === 'QUIT') {
          socket.write('221 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 OK\r\n');
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        mensajes,
        cerrar: () =>
          new Promise<void>((res) => {
            server.closeAllConnections?.();
            server.close(() => res());
          }),
      });
    });
  });
}

async function crearPdfBase64(): Promise<{ base64: string; buffer: Buffer }> {
  const doc = await PDFDocument.create();
  doc.addPage([420, 595]);
  const bytes = await doc.save();
  const buffer = Buffer.from(bytes);
  return { base64: buffer.toString('base64'), buffer };
}

async function ejecutar(): Promise<void> {
  cargarYValidarEntornoLab();

  const smtp = await iniciarSmtpLoopback();
  const prevSmtp = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_SECURE: process.env.SMTP_SECURE,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASSWORD: process.env.SMTP_PASSWORD,
    SMTP_FROM: process.env.SMTP_FROM,
  };
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = 'lab-noreply@sigd.local';
  process.env.SMTP_PASSWORD = '';
  process.env.SMTP_FROM = 'SIGD Lab <lab-noreply@sigd.local>';

  const realPool = crearPool(process.env.DATABASE_URL!);
  const txClient: PoolClient = await realPool.connect();
  const expedientesCreados: string[] = [];
  const s3KeysExtras: string[] = [];
  const busSse = new BusSse();

  const cfgS3 = obtenerConfiguracionS3();
  const s3 = new S3Client({
    endpoint: cfgS3.endpoint,
    region: cfgS3.region,
    credentials: { accessKeyId: cfgS3.accessKey, secretAccessKey: cfgS3.secretKey },
    forcePathStyle: cfgS3.forcePathStyle,
  });

  try {
    const dbRes = await txClient.query<{ db: string }>('SELECT current_database() AS db');
    if (dbRes.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`Se esperaba sigd_lab y conectó a ${dbRes.rows[0]?.db}`);
    }

    const snapshotAntes = leerSnapshotSigdPrueba();
    await txClient.query('BEGIN');

    // Pool transaccional serializado con SAVEPOINT para aislar múltiples requests dentro del mismo ROLLBACK
    let qChain: Promise<any> = Promise.resolve();
    const savepoints: string[] = [];
    let spCounter = 0;

    const runQuery = (sql: any, params?: any) => {
      const next = qChain.then(async () => {
        if (typeof sql === 'string') {
          const trimmed = sql.trim().toUpperCase();
          if (trimmed === 'BEGIN') {
            const sp = `sp_app_${++spCounter}`;
            savepoints.push(sp);
            return txClient.query(`SAVEPOINT ${sp}`);
          }
          if (trimmed === 'COMMIT') {
            const sp = savepoints.pop();
            if (sp) return txClient.query(`RELEASE SAVEPOINT ${sp}`);
            return { rows: [], rowCount: 0 };
          }
          if (trimmed === 'ROLLBACK') {
            const sp = savepoints.pop();
            if (sp) return txClient.query(`ROLLBACK TO SAVEPOINT ${sp}`);
            return { rows: [], rowCount: 0 };
          }
        }
        return txClient.query(sql, params);
      });
      qChain = next.catch(() => undefined);
      return next;
    };

    const txPool = {
      query: (sql: any, params?: any) => runQuery(sql, params),
      connect: async () => ({
        query: (sql: any, params?: any) => runQuery(sql, params),
        release: () => undefined,
      }),
    } as unknown as Pool;

    const app = construirApp(txPool, { busSse, s3Client: s3 });
    const entregaService = new EntregaExternaService(txPool, undefined, s3);
    const vinculacionService = new VinculacionHistoricaService(txPool);
    const consultaService = new ConsultaPublicaService(txPool, s3);

    // 0. Resolver TUPA válido (p4-fila-06 o equivalente aprobado sin requisitos obligatorios bloqueantes / o primer aprobado) y actores
    const tupaRes = await txPool.query<{ registro_version_id: string }>(
      `SELECT v.registro_version_id::text
         FROM sigd_doc.tupa_registro_version v
         JOIN sigd_doc.tupa_procedimiento p ON p.registro_version_id = v.registro_version_id
        WHERE v.estado_validacion = 'APROBADO'
          AND p.activo = TRUE
          AND p.genera_expediente = TRUE
          AND COALESCE(p.codigo_ref, v.codigo_externo, '') = 'p4-fila-06'
        LIMIT 1`,
    );
    const registroVersionId =
      tupaRes.rows[0]?.registro_version_id ??
      (
        await txPool.query<{ registro_version_id: string }>(
          `SELECT v.registro_version_id::text
             FROM sigd_doc.tupa_registro_version v
             JOIN sigd_doc.tupa_procedimiento p ON p.registro_version_id = v.registro_version_id
            WHERE v.estado_validacion = 'APROBADO' AND p.activo = TRUE AND p.genera_expediente = TRUE
            LIMIT 1`,
        )
      ).rows[0]?.registro_version_id;

    // Resolver requisitos obligatorios documentales para armar adjuntos válidos si el TUPA piloto los pide
    const reqDocsRes = await txPool.query<{ id_requisito: string }>(
      `SELECT id_requisito::text
         FROM sigd_doc.tupa_requisito_documental
        WHERE registro_version_id = $1::uuid
          AND activo = TRUE
          AND obligatorio = TRUE
          AND (es_anexo_digital = TRUE OR tipo_requisito IN ('DOCUMENTAL', 'CONDICIONAL'))
          AND COALESCE(estado_homologacion, '') NOT IN ('PENDIENTE_HOMOLOGACION', 'HISTORICO', 'ANULADO')`,
      [registroVersionId],
    );

    const { base64: pdfBase64, buffer: pdfBuffer } = await crearPdfBase64();
    const documentosTupa = reqDocsRes.rows.map((r, i) => ({
      idRequisito: r.id_requisito,
      nombreArchivo: `requisito_${i + 1}.pdf`,
      mimeType: 'application/pdf',
      base64Content: pdfBase64,
      totalPaginas: 1,
    }));

    // Crear personas/actores de prueba dentro de la transacción aislada
    const dniSinCuentaEmail = '79001101';
    const dniSinCuentaPres = '79001102';
    const dniCiudadanoCta = '79001103';
    const dniOperadorMp = '79001104';

    const persCiudadano = (
      await txPool.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona::text`,
        [dniCiudadanoCta],
      )
    ).rows[0].id_persona;
    await txPool.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, 'Ciudadano', 'Cuenta Prueba', 'Ciudadano Cuenta Prueba', 'ciud.cta@sigd-lab.local')`,
      [persCiudadano],
    );
    const usrCiudadano = (
      await txPool.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (
           id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
         ) VALUES (
           $1::uuid, 'ciud_canal_lab', 'ciud.cta@sigd-lab.local', '$argon2id$v=19$m=65536,t=3,p=4$c2lnZHRlc3RzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
           TRUE, 'EXTERNO', 'ACTIVA', 1
         ) RETURNING id_usuario::text`,
        [persCiudadano],
      )
    ).rows[0].id_usuario;

    const persOperador = (
      await txPool.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona::text`,
        [dniOperadorMp],
      )
    ).rows[0].id_persona;
    await txPool.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, 'Operador', 'Mesa Lab', 'Operador Mesa Lab', 'op.mp.lab@iestp-suiza.edu.pe')`,
      [persOperador],
    );
    const usrOperador = (
      await txPool.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (
           id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
         ) VALUES (
           $1::uuid, 'op_mp_canal_lab', 'op.mp.lab@iestp-suiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$c2lnZHRlc3RzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
           TRUE, 'INTERNO', 'ACTIVA', 1
         ) RETURNING id_usuario::text`,
        [persOperador],
      )
    ).rows[0].id_usuario;

    const rolMpId = (
      await txPool.query<{ rol_id: string }>(`SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'MESA_PARTES' LIMIT 1`)
    ).rows[0].rol_id;
    const areaMpId = (
      await txPool.query<{ area_id: string }>(`SELECT area_id::text FROM sigd_org.area WHERE codigo IN ('MP', 'SDA') LIMIT 1`)
    ).rows[0]?.area_id ?? null;
    await txPool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
       VALUES ($1::uuid, $2::uuid, $3::uuid, now())`,
      [usrOperador, rolMpId, areaMpId],
    );
    const rolCiudId = (
      await txPool.query<{ rol_id: string }>(`SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'CIUDADANO' LIMIT 1`)
    ).rows[0]?.rol_id;
    if (rolCiudId) {
      await txPool.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
         VALUES ($1::uuid, $2::uuid, NULL, now()) ON CONFLICT DO NOTHING`,
        [usrCiudadano, rolCiudId],
      );
    }

    const tokenCiudadano = firmarTokenAcceso({ sub: usrCiudadano, roles: ['CIUDADANO'] });
    const tokenOperador = firmarTokenAcceso({ sub: usrOperador, roles: ['MESA_PARTES'] });

    console.log('\n================================================================================');
    console.log('PRUEBA AISLADA EN sigd_lab — CANAL DE ENTREGA PARA CIUDADANOS SIN CUENTA (14 CASOS)');
    console.log('================================================================================');

    // CASO 1: Sin cuenta + correo válido (OTP local loopback) -> DIGITAL_EMAIL verificado, sin cuenta_usuario ni CASILLA_CUENTA
    const resOtpSol = await request(app)
      .post('/api/v1/tramites/contacto/correo/solicitar-codigo')
      .send({ correo: 'externo.valido@example.com', documentoIdentidad: dniSinCuentaEmail });
    const otpMail = smtp.mensajes.at(-1)?.raw ?? '';
    const matchOtp = otpMail.match(/\b(\d{6})\b/);
    const resOtpConf = await request(app)
      .post('/api/v1/tramites/contacto/correo/confirmar-codigo')
      .send({
        verificacionId: resOtpSol.body?.verificacionId,
        correo: 'externo.valido@example.com',
        documentoIdentidad: dniSinCuentaEmail,
        codigo: matchOtp?.[1] ?? '000000',
      });
    const resCaso1 = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: dniSinCuentaEmail,
        nombres: 'Rosa',
        apellidoPaterno: 'Paredes',
        apellidoMaterno: 'Vega',
        correo: 'externo.valido@example.com',
        celular: '987111222',
        asunto: 'Solicitud sin cuenta con correo verificado DIGITAL_EMAIL',
        registroVersionId,
        programaEstudios: 'CONTABILIDAD',
        modalidadEntrega: 'DIGITAL_EMAIL',
        verificacionCorreoId: resOtpConf.body?.verificacionId,
        tokenVerificacionCorreo: resOtpConf.body?.tokenVerificacion,
        documentos: documentosTupa,
      });
    if (resCaso1.body?.expedienteId) expedientesCreados.push(resCaso1.body.expedienteId);
    const cuentasCaso1 = await txPool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_auth.cuenta_usuario cu JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona WHERE p.id_documento = $1`,
      [dniSinCuentaEmail],
    );
    afirmar(
      '1. Sin cuenta + correo válido (OTP) persiste DIGITAL_EMAIL verificado sin crear cuenta_usuario',
      resCaso1.status === 201 &&
        resCaso1.body?.modalidadEntrega === 'DIGITAL_EMAIL' &&
        resCaso1.body?.correoVerificado === true &&
        Number(cuentasCaso1.rows[0]?.total ?? 0) === 0,
      `status=${resCaso1.status}, body=${JSON.stringify(resCaso1.body)}`,
    );

    // CASO 2: Sin cuenta + SIN correo en Mesa Digital y Ventanilla Presencial -> RECOJO_PRESENCIAL, correo_destino = NULL
    const resCaso2Mpd = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: dniSinCuentaPres,
        nombres: 'Pedro',
        apellidoPaterno: 'Rojas',
        correo: '',
        celular: '987111333',
        asunto: 'Solicitud digital sin cuenta ni correo electrónico',
        registroVersionId,
        programaEstudios: 'CONTABILIDAD',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: documentosTupa,
      });
    if (resCaso2Mpd.body?.expedienteId) expedientesCreados.push(resCaso2Mpd.body.expedienteId);

    const resCaso2Vent = await request(app)
      .post('/api/v1/tramites/ventanilla-presencial')
      .set('Authorization', `Bearer ${tokenOperador}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: '79001109',
        datosRemitente: 'Lucia Torres Morales',
        nombres: 'Lucia',
        apellidos: 'Torres Morales',
        correo: '',
        asunto: 'Recepción presencial sin correo electrónico',
        foliosTotales: 2,
      });
    if (resCaso2Vent.body?.expedienteId) expedientesCreados.push(resCaso2Vent.body.expedienteId);

    const cfgCaso2Mpd = await txPool.query<{ modalidad: string; correo_destino: string | null; correo_verificado: boolean }>(
      `SELECT modalidad, correo_destino, correo_verificado FROM sigd_tra.expediente_entrega_configuracion WHERE expediente_id = $1::uuid`,
      [resCaso2Mpd.body?.expedienteId],
    );
    const cfgCaso2Vent = await txPool.query<{ modalidad: string; correo_destino: string | null; correo_verificado: boolean }>(
      `SELECT modalidad, correo_destino, correo_verificado FROM sigd_tra.expediente_entrega_configuracion WHERE expediente_id = $1::uuid`,
      [resCaso2Vent.body?.expedienteId],
    );
    afirmar(
      '2. Sin cuenta y sin correo (Mesa Digital + Ventanilla Presencial) persisten RECOJO_PRESENCIAL con correo_destino = NULL',
      resCaso2Mpd.status === 201 &&
        resCaso2Vent.status === 201 &&
        cfgCaso2Mpd.rows[0]?.modalidad === 'RECOJO_PRESENCIAL' &&
        cfgCaso2Mpd.rows[0]?.correo_destino === null &&
        cfgCaso2Vent.rows[0]?.modalidad === 'RECOJO_PRESENCIAL' &&
        cfgCaso2Vent.rows[0]?.correo_destino === null,
      `mpdStatus=${resCaso2Mpd.status}, ventStatus=${resCaso2Vent.status}`,
    );

    // CASO 3: Sin cuenta con correo válido PERO sin OTP si pide DIGITAL_EMAIL -> rechazado; si pide RECOJO_PRESENCIAL con correo -> correo_verificado = false
    const resCaso3SinOtp = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: dniSinCuentaPres,
        nombres: 'Pedro',
        apellidoPaterno: 'Rojas',
        correo: 'sin.otp@example.com',
        celular: '987111333',
        asunto: 'Intento DIGITAL_EMAIL sin OTP',
        registroVersionId,
        programaEstudios: 'CONTABILIDAD',
        modalidadEntrega: 'DIGITAL_EMAIL',
        documentos: documentosTupa,
      });
    const resCaso3PresCorreo = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: dniSinCuentaPres,
        nombres: 'Pedro',
        apellidoPaterno: 'Rojas',
        correo: 'opcional.pres@example.com',
        celular: '987111333',
        asunto: 'Solicitud RECOJO_PRESENCIAL con correo declarativo opcional',
        registroVersionId,
        programaEstudios: 'CONTABILIDAD',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: documentosTupa,
      });
    if (resCaso3PresCorreo.body?.expedienteId) expedientesCreados.push(resCaso3PresCorreo.body.expedienteId);
    afirmar(
      '3. DIGITAL_EMAIL exige OTP (rechaza 400 sin OTP) y RECOJO_PRESENCIAL conserva correo opcional sin marcar correoVerificado',
      resCaso3SinOtp.status === 400 &&
        resCaso3PresCorreo.status === 201 &&
        resCaso3PresCorreo.body?.modalidadEntrega === 'RECOJO_PRESENCIAL' &&
        resCaso3PresCorreo.body?.correoVerificado === false,
      `sinOtp=${resCaso3SinOtp.status}, presConCorreo=${resCaso3PresCorreo.status}`,
    );

    // CASO 4: Sin cuenta rechaza intento explícito de CASILLA_CUENTA (fail-closed)
    const resCaso4 = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: dniSinCuentaPres,
        nombres: 'Pedro',
        apellidoPaterno: 'Rojas',
        correo: 'no.casilla@example.com',
        celular: '987111333',
        asunto: 'Intento indebido de CASILLA_CUENTA sin cuenta',
        registroVersionId,
        programaEstudios: 'CONTABILIDAD',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: documentosTupa,
      });
    afirmar(
      '4. Rechaza CASILLA_CUENTA para ciudadano sin cuenta en Mesa de Partes Digital (400)',
      resCaso4.status === 400,
      `status=${resCaso4.status}`,
    );

    // CASO 5: Solicitud con cuenta ciudadana autenticada (Mesa Digital + Radicación Virtual) -> CASILLA_CUENTA
    const resCaso5Mpd = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .set('x-contexto-operacion', 'PERSONAL')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: dniCiudadanoCta,
        nombres: 'Ciudadano',
        apellidoPaterno: 'Cuenta',
        apellidoMaterno: 'Prueba',
        correo: 'ciud.cta@sigd-lab.local',
        celular: '987111444',
        asunto: 'Solicitud con cuenta ciudadana en Mesa Digital',
        registroVersionId,
        programaEstudios: 'CONTABILIDAD',
        documentos: documentosTupa,
      });
    if (resCaso5Mpd.body?.expedienteId) expedientesCreados.push(resCaso5Mpd.body.expedienteId);

    const hashRadVirtual = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
    const resCaso5Virtual = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .send({
        asunto: 'Solicitud con cuenta ciudadana en Radicación Virtual',
        idPersona: persCiudadano,
        nombreSolicitante: 'Ciudadano Cuenta Prueba',
        correo: 'ciud.cta@sigd-lab.local',
        totalFolios: 1,
        documentos: [
          {
            nombreArchivo: 'solicitud_virtual.pdf',
            contentType: 'application/pdf',
            tamanoBytes: pdfBuffer.length,
            hashSha256: hashRadVirtual,
          },
        ],
      });
    if (resCaso5Virtual.body?.expedienteId) expedientesCreados.push(resCaso5Virtual.body.expedienteId);
    afirmar(
      '5. Solicitud con cuenta ciudadana (Mesa Digital y Radicación Virtual) persiste CASILLA_CUENTA',
      resCaso5Mpd.status === 201 &&
        resCaso5Mpd.body?.modalidadEntrega === 'CASILLA_CUENTA' &&
        resCaso5Virtual.status === 201 &&
        resCaso5Virtual.body?.modalidadEntrega === 'CASILLA_CUENTA',
      `mpd=${resCaso5Mpd.status}/${resCaso5Mpd.body?.modalidadEntrega}, rv=${resCaso5Virtual.status}/${resCaso5Virtual.body?.modalidadEntrega}`,
    );

    // CASO 6: Ventanilla Presencial rechaza CASILLA_CUENTA si ciudadano no tiene cuenta activa
    const resCaso6 = await request(app)
      .post('/api/v1/tramites/ventanilla-presencial')
      .set('Authorization', `Bearer ${tokenOperador}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: '79001188',
        datosRemitente: 'Sin Cuenta Ventanilla',
        nombres: 'Sin',
        apellidos: 'Cuenta Ventanilla',
        asunto: 'Intento de casilla sin cuenta desde ventanilla',
        foliosTotales: 1,
        modalidadEntrega: 'CASILLA_CUENTA',
      });
    afirmar(
      '6. Ventanilla Presencial rechaza CASILLA_CUENTA cuando el ciudadano no tiene cuenta activa (400)',
      resCaso6.status === 400,
      `status=${resCaso6.status}`,
    );

    // CASO 7: Solicitud histórica sin cuenta vinculada posteriormente a una cuenta -> mantiene integridad y permite optar por CASILLA_CUENTA
    const resCaso7Rad = await request(app)
      .post('/api/v1/tramites/ventanilla-presencial')
      .set('Authorization', `Bearer ${tokenOperador}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: dniCiudadanoCta,
        solicitanteId: persCiudadano,
        datosRemitente: 'Ciudadano Cuenta Prueba',
        correo: '',
        asunto: 'Trámite presencial previo a vinculación con cuenta',
        foliosTotales: 1,
      });
    const expHistId = resCaso7Rad.body?.expedienteId as string;
    const cutHist = resCaso7Rad.body?.cut as string;
    if (expHistId) expedientesCreados.push(expHistId);

    const solVinc = await vinculacionService.solicitarVinculacion({
      idUsuario: usrCiudadano,
      idPersona: persCiudadano,
      cut: cutHist,
      motivo: 'Vincular expediente presencial previo a mi cuenta',
    });
    await vinculacionService.resolverSolicitud(solVinc.idSolicitud, usrOperador, { decision: 'APROBADA' });

    const resCaso7Cambio = await request(app)
      .post(`/api/v1/tramites/expedientes/${expHistId}/modalidad-entrega`)
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .set('x-contexto-operacion', 'PERSONAL')
      .send({ modalidad: 'CASILLA_CUENTA' });
    afirmar(
      '7. Solicitud histórica vinculada a cuenta permite cambiar modalidad autorizada a CASILLA_CUENTA',
      resCaso7Cambio.status === 200 && resCaso7Cambio.body?.modalidad === 'CASILLA_CUENTA',
      `status=${resCaso7Cambio.status}, body=${JSON.stringify(resCaso7Cambio.body)}`,
    );

    // CASO 8: Rechaza cambio de modalidad a CASILLA_CUENTA si expediente NO está vinculado a una cuenta
    let rechazoSinCuentaOk = false;
    try {
      await entregaService.actualizarModalidadConAutorizacion({
        expedienteId: resCaso2Mpd.body.expedienteId,
        modalidad: 'CASILLA_CUENTA',
        autorizadoPor: 'OPERADOR_INSTITUCIONAL',
      });
    } catch {
      rechazoSinCuentaOk = true;
    }
    afirmar(
      '8. Rechaza cambiar a CASILLA_CUENTA un expediente sin cuenta ciudadana vinculada',
      rechazoSinCuentaOk,
    );

    // CASO 9: Consulta Pública identifica modalidad antes de llegar a resolución
    const c1 = await consultaService.consultarPorCut({ cut: resCaso1.body.cut, documento: dniSinCuentaEmail });
    const c2 = await consultaService.consultarPorCut({ cut: resCaso2Mpd.body.cut, documento: dniSinCuentaPres });
    const c7 = await consultaService.consultarPorCut({ cut: cutHist, documento: dniCiudadanoCta });
    afirmar(
      '9. Consulta Pública muestra modalidadEntrega (DIGITAL_EMAIL, RECOJO_PRESENCIAL, CASILLA_CUENTA) antes de resolución',
      c1?.resultadoPublico?.modalidadEntrega === 'DIGITAL_EMAIL' &&
        c1?.resultadoPublico?.correoVerificado === true &&
        c2?.resultadoPublico?.modalidadEntrega === 'RECOJO_PRESENCIAL' &&
        c7?.resultadoPublico?.modalidadEntrega === 'CASILLA_CUENTA',
      `c1=${c1?.resultadoPublico?.modalidadEntrega}, c2=${c2?.resultadoPublico?.modalidadEntrega}, c7=${c7?.resultadoPublico?.modalidadEntrega}`,
    );

    // CASO 10: Compatibilidad con EntregaExternaService al emitir resolución (DIGITAL_EMAIL enlace temporal + RECOJO_PRESENCIAL ticket)
    const keyResEmail = `firmados/lab-canal-email-${crypto.randomUUID()}.pdf`;
    const keyResPres = `firmados/lab-canal-pres-${crypto.randomUUID()}.pdf`;
    s3KeysExtras.push(keyResEmail, keyResPres);
    await s3.send(new PutObjectCommand({ Bucket: cfgS3.bucket, Key: keyResEmail, Body: pdfBuffer, ContentType: 'application/pdf' }));
    await s3.send(new PutObjectCommand({ Bucket: cfgS3.bucket, Key: keyResPres, Body: pdfBuffer, ContentType: 'application/pdf' }));
    const shaPdf = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

    const resIdEmail = crypto.randomUUID();
    const resIdPres = crypto.randomUUID();
    const sufijo = Date.now();
    await txPool.query(
      `INSERT INTO sigd_doc.resolucion (
         resolucion_id, expediente_id, expediente_tra_id, numero_borrador, numero_resolucion,
         tipo_resolucion, asunto, estado, fecha_proyeccion, proyectado_por,
         firmado_por, firmado_en, hash_pades, creado_en
       ) VALUES
         ($1::uuid, NULL, $2::uuid, $3, $4, 'DIRECTORAL_ADMINISTRATIVA', 'Resolución Digital', 'NOTIFICADA', now(), $5::uuid, $5::uuid, now(), $10, now()),
         ($6::uuid, NULL, $7::uuid, $8, $9, 'DIRECTORAL_ADMINISTRATIVA', 'Resolución Presencial', 'NOTIFICADA', now(), $5::uuid, $5::uuid, now(), $10, now())`,
      [
        resIdEmail, resCaso1.body.expedienteId, `BOR-EM-${sufijo}`, `RES-LAB-EM-${sufijo}`, usrOperador,
        resIdPres, resCaso2Mpd.body.expedienteId, `BOR-PR-${sufijo}`, `RES-LAB-PR-${sufijo}`, shaPdf,
      ],
    );
    const tipoDocResId = (
      await txPool.query<{ tipo_documental_id: string }>(`SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento LIMIT 1`)
    ).rows[0].tipo_documental_id;
    await txPool.query(
      `INSERT INTO sigd_doc.documento_adjunto (
         documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
         s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por, creado_en
       ) VALUES
         ($1::uuid, $2::uuid, $3::uuid, 'res_email.pdf', $4, $5, $6, $7, 'application/pdf', '25504446', $8::uuid, now()),
         ($9::uuid, $10::uuid, $3::uuid, 'res_pres.pdf', $4, $11, $6, $7, 'application/pdf', '25504446', $8::uuid, now())`,
      [
        resIdEmail, resCaso1.body.expedienteId, tipoDocResId, cfgS3.bucket, keyResEmail, shaPdf, pdfBuffer.length, usrOperador,
        resIdPres, resCaso2Mpd.body.expedienteId, keyResPres,
      ],
    );
    await txPool.query(
      `INSERT INTO sigd_doc.firma_digital_documento (
         documento_id, cvd, sha256_firmado, firmante, fecha_sello_tsa, s3_bucket, s3_key, estado,
         fecha_registro, algoritmo_firma, persona_id, cuenta_usuario_id, proveedor_firma, documento_version
       ) VALUES
         ($1::uuid, $2, $3, 'Operador Mesa Lab', now(), $4, $5, 'FIRMADO_DIGITALMENTE', now(), 'SHA256withRSA', $6::uuid, $7::uuid, 'LAB_CRYPTO_TEST', 1),
         ($8::uuid, $9, $3, 'Operador Mesa Lab', now(), $4, $10, 'FIRMADO_DIGITALMENTE', now(), 'SHA256withRSA', $6::uuid, $7::uuid, 'LAB_CRYPTO_TEST', 1)`,
      [
        resIdEmail, `CVD-EM-${sufijo}`, shaPdf, cfgS3.bucket, keyResEmail, persOperador, usrOperador,
        resIdPres, `CVD-PR-${sufijo}`, keyResPres,
      ],
    );

    await entregaService.procesarResultadoFinalParaEntrega({
      idEvento: crypto.randomUUID(),
      expedienteId: resCaso1.body.expedienteId,
      cut: resCaso1.body.cut,
    });
    await entregaService.procesarResultadoFinalParaEntrega({
      idEvento: crypto.randomUUID(),
      expedienteId: resCaso2Mpd.body.expedienteId,
      cut: resCaso2Mpd.body.cut,
    });

    const enlaceRes = await txPool.query<{ correo_destino: string }>(
      `SELECT correo_destino FROM sigd_tra.entrega_enlace_temporal WHERE expediente_id = $1::uuid AND revocada_en IS NULL`,
      [resCaso1.body.expedienteId],
    );
    const ticketPresRes = await txPool.query<{ ticket_id: string; codigo_recojo: string; estado: string }>(
      `SELECT ticket_id::text, codigo_recojo, estado FROM sigd_tra.ticket_recojo_presencial WHERE expediente_id = $1::uuid`,
      [resCaso2Mpd.body.expedienteId],
    );
    afirmar(
      '10. EntregaExternaService genera enlace temporal SMTP para DIGITAL_EMAIL y ticket presencial para RECOJO_PRESENCIAL',
      enlaceRes.rows[0]?.correo_destino === 'externo.valido@example.com' &&
        ticketPresRes.rows[0]?.estado === 'DISPONIBLE_RECOJO' &&
        Boolean(ticketPresRes.rows[0]?.codigo_recojo),
      `enlace=${enlaceRes.rows.length}, ticket=${ticketPresRes.rows[0]?.estado}`,
    );

    // CASO 11: Compatibilidad con prevalidacionArchivo (ACEPTADO_SMTP para DIGITAL_EMAIL; ENTREGADO para RECOJO_PRESENCIAL; EXP-2026-000018 sigue bloqueado)
    const dirRolUser = await txPool.query<{ id_usuario: string; id_persona: string; area_id: string | null }>(
      `SELECT u.id_usuario::text, u.id_persona::text, ur.area_id::text
         FROM sigd_auth.cuenta_usuario u
         JOIN sigd_org.usuario_rol ur ON ur.id_usuario = u.id_usuario AND ur.vigente_hasta IS NULL
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE r.codigo = 'DIRECTOR' AND u.activo = TRUE
        ORDER BY CASE WHEN u.usuario = 'director_lab' THEN 0 ELSE 1 END,
                 CASE WHEN ur.area_id = 'a0000000-0000-0000-0000-000000000002'::uuid THEN 0 ELSE 1 END
        LIMIT 1`,
    );
    const dirActor: ActorRutaDoc = {
      id: dirRolUser.rows[0].id_usuario,
      idPersona: dirRolUser.rows[0].id_persona,
      roles: ['DIRECTOR'],
      unidadOrganicaId: dirRolUser.rows[0].area_id ?? 'a0000000-0000-0000-0000-000000000002',
      contextoOperacion: 'INSTITUCIONAL',
      puedeVerExpediente: async () => true,
    };

    const prevEmail = await prevalidacionArchivo(txPool as unknown as Pool, {
      expedienteId: resCaso1.body.expedienteId,
      actor: dirActor,
      contextoOperacion: 'INSTITUCIONAL',
    });
    const prevPresSinEntregar = await prevalidacionArchivo(txPool as unknown as Pool, {
      expedienteId: resCaso2Mpd.body.expedienteId,
      actor: dirActor,
      contextoOperacion: 'INSTITUCIONAL',
    });
    await txPool.query(
      `UPDATE sigd_tra.ticket_recojo_presencial SET estado = 'ENTREGADO', fecha_entrega = now() WHERE ticket_id = $1::uuid`,
      [ticketPresRes.rows[0].ticket_id],
    );
    const prevPresEntregado = await prevalidacionArchivo(txPool as unknown as Pool, {
      expedienteId: resCaso2Mpd.body.expedienteId,
      actor: dirActor,
      contextoOperacion: 'INSTITUCIONAL',
    });
    const notifCondEmail = prevEmail.condiciones.find((c) => c.codigo === 'EVIDENCIA_NOTIFICACION_CANAL');
    const notifCondPresAntes = prevPresSinEntregar.condiciones.find((c) => c.codigo === 'EVIDENCIA_NOTIFICACION_CANAL');
    const notifCondPresDesp = prevPresEntregado.condiciones.find((c) => c.codigo === 'EVIDENCIA_NOTIFICACION_CANAL');
    afirmar(
      '11. prevalidacionArchivo valida EVIDENCIA_NOTIFICACION_CANAL según canal (SMTP aceptado y ticket ENTREGADO)',
      notifCondEmail?.estado === 'CUMPLIDA' &&
        notifCondPresAntes?.estado === 'NO_VERIFICABLE' &&
        notifCondPresDesp?.estado === 'CUMPLIDA',
      `email=${notifCondEmail?.estado}, presAntes=${notifCondPresAntes?.estado}, presDesp=${notifCondPresDesp?.estado}`,
    );

    // CASO 12: Esquemas rechazan correo inválido o DIGITAL_EMAIL sin correo
    const resCaso12 = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: dniSinCuentaPres,
        nombres: 'Pedro',
        apellidoPaterno: 'Rojas',
        correo: 'mal-formato',
        celular: '987111333',
        asunto: 'Correo inválido en RECOJO_PRESENCIAL',
        registroVersionId,
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [],
      });
    afirmar('12. Rechaza correo malformado incluso cuando se envía como opcional (400)', resCaso12.status === 400);

    // CASO 13: EXP-2026-000018 sigue intacto y bloqueado en prevalidacionArchivo
    const exp18 = (
      await txPool.query<{ expediente_id: string }>(
        `SELECT expediente_id::text FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000018'`,
      )
    ).rows[0];
    const prev18 = await prevalidacionArchivo(txPool as unknown as Pool, {
      expedienteId: exp18.expediente_id,
      actor: dirActor,
      contextoOperacion: 'INSTITUCIONAL',
    });
    afirmar(
      '13. EXP-2026-000018 permanece intacto y bloqueado con NOTIFICACION_NO_VERIFICABLE',
      prev18.elegible === false && prev18.codigoBloqueoPrincipal === 'NOTIFICACION_NO_VERIFICABLE',
      `elegible=${prev18.elegible}, bloqueo=${prev18.codigoBloqueoPrincipal}`,
    );

    // Capturar claves MinIO generadas para borrarlas al salir
    if (expedientesCreados.length > 0) {
      const s3Res = await txPool.query<{ s3_key: string; s3_bucket: string }>(
        `SELECT DISTINCT s3_key, s3_bucket FROM sigd_doc.documento_adjunto WHERE expediente_tra_id = ANY($1::uuid[])`,
        [expedientesCreados],
      );
      for (const r of s3Res.rows) {
        if (r.s3_key) s3KeysExtras.push(r.s3_key);
      }
    }

    await txClient.query('ROLLBACK');

    // CASO 14: Verificar sigd_prueba intacta después de toda la suite
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '14. sigd_prueba intacta sin cambios ni contaminaciones',
      snapshotAntes === snapshotDespues,
      `antes=${snapshotAntes}, despues=${snapshotDespues}`,
    );

    console.log('\nResumen:', `${casos.filter((c) => c.ok).length}/${casos.length} casos PASS`);
    if (casos.some((c) => !c.ok)) {
      process.exitCode = 1;
    }
  } finally {
    await Promise.allSettled(
      s3KeysExtras.map((Key) => s3.send(new DeleteObjectCommand({ Bucket: cfgS3.bucket, Key })).catch(() => undefined)),
    );
    await txClient.query('ROLLBACK').catch(() => undefined);
    txClient.release();
    await cerrarRecursosApp().catch(() => undefined);
    await realPool.end();
    await smtp.cerrar();
    for (const [k, v] of Object.entries(prevSmtp)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

void ejecutar()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error('Error fatal en prueba aislada:', err);
    process.exit(1);
  });
