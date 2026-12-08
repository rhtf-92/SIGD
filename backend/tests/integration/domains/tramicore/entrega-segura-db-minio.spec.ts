import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import supertest from 'supertest';
import type { Express } from 'express';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';

describe('Integración Real PostgreSQL + MinIO — Entrega Segura de Resultado y Consulta Pública', () => {
  let basePool: Pool;
  let txClient: PoolClient;
  let pool: Pool;
  let s3: S3Client;
  let app: Express;
  let bucket: string;

  const secret = process.env.AUTH_JWT_SECRET || 'int_secret_entrega_segura_32_chars!';
  process.env.AUTH_JWT_SECRET = secret;

  const tag = Date.now().toString().slice(-6);
  const rand4 = tag.slice(-4);
  const dniTitular = `99${tag}`;
  const cutConPdf = `EXP-2099-91${rand4}`;
  const cutSinPdf = `EXP-2099-92${rand4}`;
  const cutSinCuenta = `EXP-2099-93${rand4}`;

  const personaId = crypto.randomUUID();
  const usuarioId = crypto.randomUUID();
  const terceroId = crypto.randomUUID();
  const personaTerceroId = crypto.randomUUID();

  const expConPdfId = crypto.randomUUID();
  const expSinPdfId = crypto.randomUUID();
  const expSinCuentaId = crypto.randomUUID();

  const resConPdfId = crypto.randomUUID();
  const resSinPdfId = crypto.randomUUID();

  const notifConPdfId = crypto.randomUUID();
  const cvdConPdf = `CVD-2099-IT${tag}01`;
  const cvdSinPdf = `CVD-2099-IT${tag}02`;
  const s3KeyReal = `firmados/it-prueba-${tag}.pdf`;
  const s3KeyFaltante = `firmados/it-faltante-${tag}.pdf`;

  let s3Disponible = false;
  let tipoDocId: string;

  const anteriorSmtpEnv: Record<string, string | undefined> = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_SECURE: process.env.SMTP_SECURE,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASSWORD: process.env.SMTP_PASSWORD,
    SMTP_FROM: process.env.SMTP_FROM,
  };

  const limpiarEnvSmtpEnMemoria = () => {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_SECURE;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASSWORD;
    delete process.env.SMTP_FROM;
  };

  const loadEnvIfMissing = () => {
    if (process.env.DATABASE_URL && process.env.S3_ACCESS_KEY) return;
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m && !process.env[m[1]]) {
          process.env[m[1]] = m[2].trim();
        }
      }
    }
  };

  beforeAll(async () => {
    loadEnvIfMissing();
    // Aislar la suite de cualquier SMTP real configurado en backend/.env sin modificar el archivo
    limpiarEnvSmtpEnMemoria();
    const databaseUrl = process.env.DATABASE_URL!;
    basePool = new Pool({ connectionString: databaseUrl });
    txClient = await basePool.connect();
    await txClient.query('BEGIN');

    // Proxy transaccional sobre 1 sola conexión para respetar triggers WORM y revertir todo al final con ROLLBACK
    pool = {
      query: (text: any, values?: any) => txClient.query(text, values),
      connect: async () => ({
        query: (text: any, values?: any) => txClient.query(text, values),
        release: () => undefined,
      }),
    } as unknown as Pool;

    const cfg = obtenerConfiguracionS3();
    bucket = cfg.bucket;
    s3 = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
      forcePathStyle: cfg.forcePathStyle,
    });

    const pdfMinimal = Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
    );
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: s3KeyReal,
          Body: pdfMinimal,
          ContentType: 'application/pdf',
        }),
      );
      s3Disponible = true;
    } catch {
      s3Disponible = false;
    }

    app = construirApp(pool, { s3Client: s3 });

    const tdRes = await pool.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id FROM sigd_doc.tipo_documento LIMIT 1`,
    );
    tipoDocId = tdRes.rows[0].tipo_documental_id;

    // 1. Personas y cuentas sintéticas
    await pool.query(
      `INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento)
       VALUES ($1::uuid, 'NATURAL', $2), ($3::uuid, 'NATURAL', $4)`,
      [personaId, dniTitular, personaTerceroId, `88${tag}`],
    );
    await pool.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, 'Ciudadano', 'Prueba Integracion', 'Ciudadano Prueba Integracion', $2),
              ($3::uuid, 'Tercero', 'Ajeno Integracion', 'Tercero Ajeno Integracion', $4)`,
      [personaId, `titular.${tag}@test.local`, personaTerceroId, `tercero.${tag}@test.local`],
    );
    await pool.query(
      `INSERT INTO sigd_auth.cuenta_usuario (id_usuario, id_persona, usuario, correo, password_hash, activo)
       VALUES ($1::uuid, $2::uuid, $3, $4, '$argon2id$v=19$m=65536,t=3,p=4$c2lnZHRlc3RzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', TRUE),
              ($5::uuid, $6::uuid, $7, $8, '$argon2id$v=19$m=65536,t=3,p=4$c2lnZHRlc3RzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', TRUE)`,
      [
        usuarioId, personaId, `it_tit_${tag}`, `titular.${tag}@test.local`,
        terceroId, personaTerceroId, `it_ter_${tag}`, `tercero.${tag}@test.local`,
      ],
    );

    // 2. Expedientes sintéticos (con cuenta, sin MinIO, y sin cuenta)
    for (const item of [
      { id: expConPdfId, cut: cutConPdf, creator: usuarioId, num: 990101 },
      { id: expSinPdfId, cut: cutSinPdf, creator: usuarioId, num: 990102 },
      { id: expSinCuentaId, cut: cutSinCuenta, creator: null, num: 990103 },
    ]) {
      await pool.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante,
           tipo_documental_id, solicitante_id, id_usuario_creador, estado, fecha_radicacion
         ) VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6::uuid, $7::uuid, 'RESUELTO', now())`,
        [item.id, item.cut, `99${tag}${item.num}`, dniTitular, tipoDocId, personaId, item.creator],
      );
      await pool.query(
        `INSERT INTO sigd_tra.tramite (expediente_id, asunto)
         VALUES ($1::uuid, $2)`,
        [item.id, `Trámite sintético ${item.cut}`],
      );
      await pool.query(
        `INSERT INTO sigd_tra.orden_pago (
           expediente_id, codigo_pago, solicitante_id, concepto, monto, moneda,
           estado, metodo_pago, codigo_recibo, fecha_vencimiento, fecha_pago
         ) VALUES ($1::uuid, $2, $3::uuid, 'Certificado de Inglés', 100.00, 'PEN', 'CONFIRMADO', 'EFECTIVO', $4, now() + interval '7 days', now())`,
        [item.id, `PAG-2099-${tag}-${item.num}`, personaId, `REC-2099-${tag}-${item.num}`],
      );
    }

    // 3. Resoluciones + Firmas digitales (una con PDF real en MinIO, otra con s3_key inexistente)
    await pool.query(
      `INSERT INTO sigd_doc.resolucion (
         resolucion_id, expediente_tra_id, numero_borrador, numero_resolucion, tipo_resolucion, asunto, estado, fecha_proyeccion, firmado_en
       ) VALUES
         ($1::uuid, $2::uuid, $3, $4, 'DIRECTORAL_ADMINISTRATIVA', 'Resolución Test Con PDF', 'NOTIFICADA', CURRENT_DATE, now()),
         ($5::uuid, $6::uuid, $7, $8, 'DIRECTORAL_ADMINISTRATIVA', 'Resolución Test Sin MinIO', 'NOTIFICADA', CURRENT_DATE, now())`,
      [
        resConPdfId, expConPdfId, `BORR-2099-${tag}1`, `RD-2099-${tag}1`,
        resSinPdfId, expSinPdfId, `BORR-2099-${tag}2`, `RD-2099-${tag}2`,
      ],
    );
    const hashPdf = crypto.createHash('sha256').update(pdfMinimal).digest('hex');
    await pool.query(
      `INSERT INTO sigd_doc.documento_adjunto (
         documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
         s3_bucket, s3_key, sha256, tamano_bytes, mime_type
       ) VALUES
         ($1::uuid, $2::uuid, $3::uuid, 'res-ok.pdf', $4, $5, $6, $7, 'application/pdf'),
         ($8::uuid, $9::uuid, $3::uuid, 'res-miss.pdf', $4, $10, $11, 100, 'application/pdf')`,
      [
        resConPdfId, expConPdfId, tipoDocId, bucket, s3KeyReal, hashPdf, pdfMinimal.length,
        resSinPdfId, expSinPdfId, s3KeyFaltante, 'c'.repeat(64),
      ],
    );
    await pool.query(
      `INSERT INTO sigd_doc.firma_digital_documento (
         documento_id, cvd, sha256_firmado, firmante, s3_bucket, s3_key, estado, proveedor_firma, fecha_sello_tsa
       ) VALUES
         ($1::uuid, $2, $3, 'DIRECTOR TEST', $4, $5, 'FIRMADO_DIGITALMENTE', 'MOCK_TEST', now()),
         ($6::uuid, $7, $8, 'DIRECTOR TEST', $4, $9, 'FIRMADO_DIGITALMENTE', 'MOCK_TEST', now())`,
      [resConPdfId, cvdConPdf, hashPdf, bucket, s3KeyReal, resSinPdfId, cvdSinPdf, 'c'.repeat(64), s3KeyFaltante],
    );

    // 4. Notificación en Casilla
    await pool.query(
      `INSERT INTO sigd_auth.notificacion_casilla (
         id, usuario_id, persona_id, correo_destinatario, cut, asunto, tipo_acto,
         numero_documento, cuerpo, estado, hash_sha256, cvd, documento_url, idempotency_key
       ) VALUES (
         $1::uuid, $2::uuid, $3::uuid, $4, $5, 'Resolución Lista', 'RESOLUCION',
         $6, '{"resultado_resumen":"Aprobado en integración"}'::jsonb,
         'PUESTA_A_DISPOSICION', $7, $8, $9, $10
       )`,
      [
        notifConPdfId, usuarioId, personaId, `titular.${tag}@test.local`, cutConPdf,
        `RD-2099-${tag}1`, hashPdf, cvdConPdf, s3KeyReal, `it-idem-${tag}`,
      ],
    );
  });

  afterAll(async () => {
    try {
      if (s3Disponible) {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: s3KeyReal })).catch(() => undefined);
      }
      if (txClient) {
        await txClient.query('ROLLBACK').catch(() => undefined);
        txClient.release();
      }
    } finally {
      Object.entries(anteriorSmtpEnv).forEach(([k, v]) => {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      });
      await basePool?.end().catch(() => undefined);
    }
  });

  it('verifica en PostgreSQL + MinIO real: consulta pública POST, descarga titular, ausencia física en MinIO y ciclo LECTURA->DESCARGADA->ACUSE', async () => {
    if (!s3Disponible) {
      throw new Error('MinIO local no está disponible para la prueba de integración real.');
    }

    const tokenTitular = firmarTokenAcceso({ sub: usuarioId, roles: ['CIUDADANO'], secreto: secret });
    const tokenTercero = firmarTokenAcceso({ sub: terceroId, roles: ['CIUDADANO'], secreto: secret });

    // 1. Consulta pública de expediente con PDF real
    const pubOk = await supertest(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutConPdf, documento: dniTitular });
    expect(pubOk.status).toBe(200);
    expect(pubOk.body.estadoPago).toBe('CONFIRMADO');
    expect(pubOk.body.resultadoPublico.resolucionEmitida).toBe(true);
    expect(pubOk.body.resultadoPublico.archivoDisponible).toBe(true);
    expect(pubOk.body.resultadoPublico.cvd).toBe(cvdConPdf);

    // 2. Consulta pública de expediente sin PDF en MinIO -> archivoDisponible=false
    const pubMissing = await supertest(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutSinPdf, documento: dniTitular });
    expect(pubMissing.status).toBe(200);
    expect(pubMissing.body.resultadoPublico.resolucionEmitida).toBe(true);
    expect(pubMissing.body.resultadoPublico.archivoDisponible).toBe(false);

    // 3. Descarga directa fallida por falta física en MinIO
    const descMissing = await supertest(app)
      .get(`/api/v1/tramites/expedientes/${expSinPdfId}/resolucion/descargar`)
      .set('Authorization', `Bearer ${tokenTitular}`);
    expect(descMissing.status).toBe(404);

    // 4. Tercero bloqueado (Anti-BOLA)
    const descTercero = await supertest(app)
      .get(`/api/v1/tramites/expedientes/${expConPdfId}/resolucion/descargar`)
      .set('Authorization', `Bearer ${tokenTercero}`);
    expect(descTercero.status).toBe(403);

    // 5. Titular descarga vía Mis Expedientes y verifica tamaño real en MinIO
    const descOk = await supertest(app)
      .get(`/api/v1/tramites/expedientes/${expConPdfId}/resolucion/descargar`)
      .set('Authorization', `Bearer ${tokenTitular}`);
    expect(descOk.status).toBe(200);
    expect(descOk.body.tamanoBytes).toBeGreaterThan(0);

    // 6. Ciclo completo en Casilla: lectura -> descarga -> acuse -> validador CVD
    const rLect = await supertest(app)
      .patch(`/api/v1/casilla/notificaciones/${notifConPdfId}/lectura`)
      .set('Authorization', `Bearer ${tokenTitular}`);
    expect(rLect.status).toBe(200);
    expect(rLect.body.notificacion.estadoDetallado).toBe('LEIDA');

    const rDesc = await supertest(app)
      .post(`/api/v1/casilla/notificaciones/${notifConPdfId}/descarga`)
      .set('Authorization', `Bearer ${tokenTitular}`);
    expect(rDesc.status).toBe(200);
    expect(rDesc.body.estadoDetallado).toBe('DESCARGADA');

    const rAcuse = await supertest(app)
      .post(`/api/v1/casilla/notificaciones/${notifConPdfId}/acuse`)
      .set('Authorization', `Bearer ${tokenTitular}`)
      .send({ confirmacionAdministrado: true });
    expect(rAcuse.status).toBe(201);
    expect(rAcuse.body.notificacionActualizada.estadoDetallado).toBe('ACUSE_CONFIRMADO');

    const rCvd = await supertest(app).get(`/api/v1/validador/cvd/${cvdConPdf}`);
    expect(rCvd.status).toBe(200);
    expect(rCvd.body.valido).toBe(true);

    // 7. Consulta pública expediente sin cuenta: sin SMTP configurado (entorno aislado) orienta vinculación o presencial;
    // con configuración SMTP simulada en memoria reconoce canalCorreoVerificable = true sin enviar correos reales.
    const pubSinCuenta = await supertest(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutSinCuenta, documento: dniTitular });
    expect(pubSinCuenta.status).toBe(200);
    expect(pubSinCuenta.body.resultadoPublico.canalCorreoVerificable).toBe(false);
    expect(pubSinCuenta.body.resultadoPublico.canalEntregaDisponible).toBe('VINCULACION_O_VENTANILLA');

    process.env.SMTP_HOST = 'smtp-simulado.local';
    process.env.SMTP_FROM = 'SIGD Simulado <no-reply@smtp-simulado.local>';
    const pubConSmtpSimulado = await supertest(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutSinCuenta, documento: dniTitular });
    expect(pubConSmtpSimulado.status).toBe(200);
    expect(pubConSmtpSimulado.body.resultadoPublico.canalCorreoVerificable).toBe(true);
    limpiarEnvSmtpEnMemoria();
  });
});
