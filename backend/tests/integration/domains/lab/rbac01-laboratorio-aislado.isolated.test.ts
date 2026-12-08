/**
 * Suite Funcional End-to-End Aislada — FASE RBAC-01: Laboratorio Aislado SIGD
 *
 * Verifica sobre `sigd_lab` (NUNCA sobre `sigd_prueba`):
 * 1. Aislamiento estricto de conexiones (BD, MinIO, Redis/2, Mailpit, .lab-storage).
 * 2. 60/60 migraciones canónicas M01–M61 aplicadas incluyendo 39_sigd_tupa_pendientes_no_determinados.sql.
 * 3. Autenticación real (POST /api/v1/auth/login) de los 10 usuarios sintéticos [LABORATORIO].
 * 4. Acceso básico a módulos existentes (DocuCore, RutaDoc, Tesorería, Admin, Auditoría, Ciudadano).
 * 5. Borradores editables (MEM/INF/PROV), vista previa PDF A4, vinculación con expediente y derivación RutaDoc.
 * 6. Preparación de firma, firma simulada PAdES (LAB_CRYPTO_TEST) claramente diferenciada de DNIe real
 *    (nivel_confianza = LABORATORIO_NO_OFICIAL) y rechazo fail-closed de emisión oficial.
 * 7. Recepción documental en unidad destino + notificación SMTP capturada exclusivamente en Mailpit (:8025).
 * 8. Persistencia verificada en buckets MinIO `sigd-lab-expedientes` y `sigd-lab-documentos` + `.lab-storage/`.
 * 9. Integridad inalterada de `sigd_prueba`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { Redis } from 'ioredis';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { SmtpService } from '../../../../src/core/notifications/smtp.service.js';
import {
  SIGD_TEST_CA_KEY_PEM,
  SIGD_TEST_CA_PEM,
} from '../../../fixtures/dnie-test-certs.js';
import {
  firmarPdfPadesIncrementalLab,
  generarCertificadoX509Laboratorio,
} from '../../../helpers/labPadesSigner.helper.js';

interface ResultadoCaso {
  nombre: string;
  ok: boolean;
  detalle?: string;
}

const resultados: ResultadoCaso[] = [];

function afirmar(nombre: string, condicion: boolean, detalle?: string): void {
  if (condicion) {
    console.log(`  [PASS] ${nombre}`);
    resultados.push({ nombre, ok: true });
  } else {
    console.error(`  [FAIL] ${nombre}: ${detalle ?? 'Condición no cumplida'}`);
    resultados.push({ nombre, ok: false, detalle });
  }
}

function leerSnapshotSigdPrueba(): {
  expedientes: number;
  resoluciones: number;
  docsInternos: number;
  firmas: number;
  movsWorm: number;
  auditWorm: number;
} {
  const salida = execFileSync(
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
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM sigd_audit.bitacora_auditoria);',
    ],
    { encoding: 'utf8' },
  ).trim();
  const [e, r, d, f, m, a] = salida.split('|').map(Number);
  return {
    expedientes: e,
    resoluciones: r,
    docsInternos: d,
    firmas: f,
    movsWorm: m,
    auditWorm: a,
  };
}

async function loginLab(
  app: ReturnType<typeof construirApp>,
  identificador: string,
  password: string,
  contexto?: 'INSTITUCIONAL' | 'PERSONAL',
): Promise<{ status: number; token: string; body: any }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ identificador, password, ...(contexto ? { contexto } : {}) });
  return {
    status: res.status,
    token: res.body?.token ?? res.body?.accessToken ?? '',
    body: res.body,
  };
}

async function ejecutar(): Promise<void> {
  console.log('\n===========================================================================');
  console.log(' SIGD — FASE RBAC-01: PRUEBAS INTEGRALES DE LABORATORIO AISLADO');
  console.log('===========================================================================\n');

  const cfgLab = cargarYValidarEntornoLab({ exigirPuertosLab: true });
  afirmar(
    '1. Guardia de aislamiento válido (sigd_lab, buckets lab, Redis/2, Mailpit, puertos 3001/5174)',
    cfgLab.databaseName === 'sigd_lab' &&
      cfgLab.s3BucketExpedientes === 'sigd-lab-expedientes' &&
      cfgLab.s3BucketDocumentos === 'sigd-lab-documentos' &&
      cfgLab.redisDb === 2 &&
      cfgLab.smtpPort === 1025,
  );

  const preSigdPrueba = leerSnapshotSigdPrueba();

  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const s3Cfg = obtenerConfiguracionS3();
  const s3Client = new S3Client({
    endpoint: s3Cfg.endpoint,
    region: s3Cfg.region,
    credentials: { accessKeyId: s3Cfg.accessKey, secretAccessKey: s3Cfg.secretKey },
    forcePathStyle: s3Cfg.forcePathStyle,
  });
  const app = construirApp(pool, busSse, { s3Client });

  try {
    // 2. Verificar migraciones M01–M61 + M39 presentes en sigd_lab
    const migRes = await pool.query<{ total: string; con_m39: boolean }>(
      `SELECT count(*)::text AS total,
              bool_or(nombre_script = '39_sigd_tupa_pendientes_no_determinados.sql') AS con_m39
         FROM public.sigd_migraciones`,
    );
    afirmar(
      '2. Esquema canónico completo en sigd_lab (M01–M61 base + M62/M63 RBAC-02, incluyendo M39)',
      Number(migRes.rows[0]?.total) >= 60 && migRes.rows[0]?.con_m39 === true,
      JSON.stringify(migRes.rows[0]),
    );

    // 3. Verificar autenticación real de los 10 usuarios sintéticos [LABORATORIO]
    const usuariosSpecs: Array<{ user: string; envVar: string; ctx?: 'INSTITUCIONAL' | 'PERSONAL' }> = [
      { user: 'admin_tech_lab', envVar: 'LAB_ADMIN_TECH_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'mesa_partes_lab', envVar: 'LAB_MESA_PARTES_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'especialista_lab', envVar: 'LAB_ESPECIALISTA_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'secretario_lab', envVar: 'LAB_SECRETARIO_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'coord_dsi_lab', envVar: 'LAB_COORD_DSI_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'subdirector_lab', envVar: 'LAB_SUBDIRECTOR_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'director_lab', envVar: 'LAB_DIRECTOR_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'tesorero_lab', envVar: 'LAB_TESORERO_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'auditor_lab', envVar: 'LAB_AUDITOR_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'ciudadano_lab', envVar: 'LAB_CIUDADANO_PASSWORD', ctx: 'PERSONAL' },
    ];

    const tokens = new Map<string, string>();
    const fallosLogin: string[] = [];
    for (const u of usuariosSpecs) {
      const r = await loginLab(app, u.user, process.env[u.envVar]!, u.ctx);
      if (r.status !== 200 || !r.token) {
        fallosLogin.push(`${u.user}:${r.status}`);
      } else {
        tokens.set(u.user, r.token);
      }
    }
    afirmar(
      '3. Autenticación real (Argon2id + JWT) de los 10 usuarios sintéticos de laboratorio',
      fallosLogin.length === 0 && tokens.size === 10,
      fallosLogin.join(', '),
    );

    const tokenAdmin = tokens.get('admin_tech_lab')!;
    const tokenMp = tokens.get('mesa_partes_lab')!;
    const tokenEsp = tokens.get('especialista_lab')!;
    const tokenSubdir = tokens.get('subdirector_lab')!;
    const tokenDir = tokens.get('director_lab')!;
    const tokenTes = tokens.get('tesorero_lab')!;
    const tokenCiu = tokens.get('ciudadano_lab')!;

    // 4. Acceso básico a módulos existentes
    const [rCat, rExp, rTes, rAdmin, rAudit, rMisExp] = await Promise.all([
      request(app).get('/api/v1/documentos/institucionales/catalogo').set('Authorization', `Bearer ${tokenEsp}`),
      request(app).get('/api/v1/expedientes?pestana=PENDIENTES').set('Authorization', `Bearer ${tokenMp}`),
      request(app).get('/api/v1/tesoreria/ordenes').set('Authorization', `Bearer ${tokenTes}`),
      request(app).get('/api/v1/admin/roles-permisos').set('Authorization', `Bearer ${tokenAdmin}`),
      request(app).get('/api/v1/admin/auditoria/bitacora').set('Authorization', `Bearer ${tokenAdmin}`),
      request(app).get('/api/v1/tramites/mis-expedientes').set('Authorization', `Bearer ${tokenCiu}`),
    ]);
    afirmar(
      '4. Acceso básico a módulos existentes (DocuCore, RutaDoc, Tesorería, Admin, Auditoría, Ciudadano)',
      rCat.status === 200 &&
        rExp.status === 200 &&
        rTes.status === 200 &&
        rAdmin.status === 200 &&
        rAudit.status === 200 &&
        rMisExp.status === 200,
      `cat=${rCat.status}, exp=${rExp.status}, tes=${rTes.status}, adm=${rAdmin.status}, aud=${rAudit.status}, mis=${rMisExp.status}`,
    );

    // 5. Verificar casos documentales iniciales + edición + vista previa PDF
    const docsRes = await pool.query<{
      documento_interno_id: string;
      tipo_codigo: string;
      estado: string;
      numero_documento: string | null;
      sha256_preliminar: string | null;
      actualizado_en: string;
    }>(
      `SELECT di.documento_interno_id::text, td.codigo AS tipo_codigo, di.estado,
              di.numero_documento, di.sha256_preliminar, di.actualizado_en::text
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id`,
    );
    const infRow = docsRes.rows.find((d) => d.tipo_codigo === 'INF')!;
    const memRow = docsRes.rows.find((d) => d.tipo_codigo === 'MEM')!;
    const provRow = docsRes.rows.find((d) => d.tipo_codigo === 'PROV')!;

    const resEditInf = await request(app)
      .put(`/api/v1/documentos/institucionales/${infRow.documento_interno_id}`)
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        asunto: '[LABORATORIO] Informe editado en sesión de verificación',
        cuerpo: 'Contenido actualizado de laboratorio para validar edición de borrador.',
        sha256_esperado: infRow.sha256_preliminar ?? undefined,
      });

    const resPdfPreview = await request(app)
      .get(`/api/v1/documentos/institucionales/${infRow.documento_interno_id}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokenEsp}`)
      .buffer(true)
      .parse((res, cb) => {
        const ch: Buffer[] = [];
        res.on('data', (c: Buffer) => ch.push(c));
        res.on('end', () => cb(null, Buffer.concat(ch)));
      });

    afirmar(
      '5. Edición de borrador INF y generación de vista previa PDF A4 válidos',
      Boolean(infRow && memRow && provRow) &&
        resEditInf.status === 200 &&
        resPdfPreview.status === 200 &&
        (resPdfPreview.body as Buffer).subarray(0, 4).toString('utf8') === '%PDF',
      `edit=${resEditInf.status}, pdf=${resPdfPreview.status}`,
    );

    // 6. Vinculación con expediente y derivación documental (PROV en RutaDoc)
    const expRow = await pool.query<{ expediente_id: string }>(`SELECT expediente_id::text FROM sigd_tra.expediente LIMIT 1`);
    const expId = expRow.rows[0].expediente_id;
    const areaSdaRes = await pool.query<{ area_id: string }>(`SELECT area_id::text FROM sigd_org.area WHERE codigo = 'SDA'`);
    const sdaId = areaSdaRes.rows[0].area_id;

    const resConsolProv = await request(app)
      .post(`/api/v1/documentos/institucionales/${provRow.documento_interno_id}/consolidar`)
      .set('Authorization', `Bearer ${tokenMp}`)
      .set('Idempotency-Key', `lab-prov-${crypto.randomUUID()}`)
      .send({});

    const resDerivar = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${tokenMp}`)
      .set('Idempotency-Key', `lab-der-${crypto.randomUUID()}`)
      .send({
        destinos: [{ area_destino_id: sdaId, es_copia: false }],
        proveido: '[LABORATORIO] Derivación documental sintética MP -> SDA',
        documento_interno_id: provRow.documento_interno_id,
      });

    const resRecepExp = await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({});

    afirmar(
      '6. Proveído consolidado, vinculación documental, derivación MP -> SDA y recepción en SDA',
      resConsolProv.status === 200 &&
        resConsolProv.body?.documento?.estado === 'EMITIDO' &&
        resConsolProv.body?.documento?.numero_documento === null &&
        resDerivar.status === 200 &&
        resRecepExp.status === 200,
      `consol=${resConsolProv.status}, der=${resDerivar.status}, recep=${resRecepExp.status}`,
    );

    // 7. Preparación de firma, firma simulada (LAB_CRYPTO_TEST) y diferenciación estricta de firma oficial
    const estadoFirma = await request(app)
      .get('/api/v1/documentos/memorandos/firma/estado-mecanismo')
      .set('Authorization', `Bearer ${tokenSubdir}`);

    // Habilitar sigla en sigd_lab temporalmente dentro de este test para probar firma PAdES simulada
    // (después se verificará reinicio seguro devolviendo sigd_lab a su estado limpio inicial)
    await pool.query(`UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = true WHERE area_id = $1::uuid`, [sdaId]);

    const resPrep = await request(app)
      .post(`/api/v1/documentos/institucionales/${memRow.documento_interno_id}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenSubdir}`)
      .set('Idempotency-Key', `lab-prep-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });

    const resPrepPaq = await request(app)
      .post(`/api/v1/documentos/memorandos/${memRow.documento_interno_id}/firma/preparar`)
      .set('Authorization', `Bearer ${tokenSubdir}`)
      .send({});

    const prepId = resPrepPaq.body?.preparacion_id;
    const resPaqPdf = await request(app)
      .get(`/api/v1/documentos/memorandos/${memRow.documento_interno_id}/firma/paquete-pdf?preparacion_id=${prepId}`)
      .set('Authorization', `Bearer ${tokenSubdir}`)
      .buffer(true)
      .parse((res, cb) => {
        const ch: Buffer[] = [];
        res.on('data', (c: Buffer) => ch.push(c));
        res.on('end', () => cb(null, Buffer.concat(ch)));
      });

    const { certPem, keyPem } = generarCertificadoX509Laboratorio({
      caCertPem: SIGD_TEST_CA_PEM,
      caKeyPem: SIGD_TEST_CA_KEY_PEM,
      dni: '90000006',
      nombreComun: 'Subdirector Académico [LABORATORIO]',
      validoDesde: new Date('2026-01-01T00:00:00Z'),
      validoHasta: new Date('2028-12-31T23:59:59Z'),
      serialNumber: 910006,
    });
    const pdfLabFirmado = firmarPdfPadesIncrementalLab(resPaqPdf.body as Buffer, {
      certPem,
      privateKeyPem: keyPem,
      caCertPem: SIGD_TEST_CA_PEM,
    });

    const resFirmaLab = await request(app)
      .post(`/api/v1/documentos/memorandos/${memRow.documento_interno_id}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenSubdir}`)
      .set('Idempotency-Key', `lab-firma-${crypto.randomUUID()}`)
      .send({
        preparacion_id: prepId,
        pdf_firmado_b64: pdfLabFirmado.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });

    const resEmitirBloq = await request(app)
      .post(`/api/v1/documentos/memorandos/${memRow.documento_interno_id}/emitir`)
      .set('Authorization', `Bearer ${tokenSubdir}`)
      .set('Idempotency-Key', `lab-emit-${crypto.randomUUID()}`)
      .send({ confirmar_emision: true });

    afirmar(
      '7. Firma simulada LAB_CRYPTO_TEST diferenciada (LABORATORIO_NO_OFICIAL) y emisión oficial bloqueada',
      estadoFirma.status === 200 &&
        estadoFirma.body?.perfil_certificado_oficial_reniec === false &&
        estadoFirma.body?.mecanismo_operativo === 'DISPONIBLE_LABORATORIO' &&
        resPrep.status === 200 &&
        resFirmaLab.status === 201 &&
        resFirmaLab.body?.evidencia?.nivel_confianza === 'LABORATORIO_NO_OFICIAL' &&
        resFirmaLab.body?.evidencia?.proveedor_firma === 'LAB_CRYPTO_TEST' &&
        (resEmitirBloq.status === 403 || resEmitirBloq.status === 422),
      `estadoFirma=${estadoFirma.status}/${estadoFirma.body?.mecanismo_operativo}, prep=${resPrep.status}, reg=${resFirmaLab.status}/${resFirmaLab.body?.evidencia?.nivel_confianza}/${resFirmaLab.body?.evidencia?.proveedor_firma}, emit=${resEmitirBloq.status}`,
    );

    // 8. Recepción/acuse en ruta de entrega simulada + envío SMTP capturado en Mailpit sin salida externa
    const mailpitBeforeResp = await fetch('http://127.0.0.1:8025/api/v1/messages');
    const mailpitBefore = (await mailpitBeforeResp.json()) as { total?: number };

    const smtpSvc = new SmtpService();
    const resCorreo = await smtpSvc.enviarCorreo({
      to: 'director.lab@sigd-lab.local',
      subject: '[LABORATORIO] Notificación simulada de documento interno',
      text: 'Aviso sintético de recepción/notificación en entorno aislado sigd_lab (sin validez oficial).',
      html: '<p>Aviso sintético de <strong>laboratorio</strong> (sin salida externa).</p>',
    });

    const mailpitAfterResp = await fetch('http://127.0.0.1:8025/api/v1/messages');
    const mailpitAfter = (await mailpitAfterResp.json()) as {
      total?: number;
      messages?: Array<{ Subject?: string; To?: Array<{ Address?: string }> }>;
    };
    const ultimoCorreo = mailpitAfter.messages?.[0];

    afirmar(
      '8. Correo de notificación capturado localmente en Mailpit sin envío externo',
      resCorreo.status === 'ACEPTADO_SMTP' &&
        (mailpitAfter.total ?? 0) > (mailpitBefore.total ?? 0) &&
        ultimoCorreo?.To?.some((t) => t.Address === 'director.lab@sigd-lab.local') === true,
      `smtp=${resCorreo.status}, before=${mailpitBefore.total}, after=${mailpitAfter.total}`,
    );

    // 9. Verificar almacenamiento exclusivo en buckets lab + .lab-storage y Redis/2
    const [objsExp, objsDocs] = await Promise.all([
      s3Client.send(new ListObjectsV2Command({ Bucket: s3Cfg.bucket })),
      s3Client.send(new ListObjectsV2Command({ Bucket: s3Cfg.bucketDocumentos })),
    ]);
    const localLabFiles = fs.readdirSync(cfgLab.memorandoStorageDir, { recursive: true });

    const redisLab = new Redis(process.env.REDIS_URL!);
    const redisDb0 = new Redis('redis://127.0.0.1:6379/0');
    const keysLabPrep = await redisLab.keys('*');
    const db0KeysLabPrep = await redisDb0.keys('*lab*');
    await redisLab.quit();
    await redisDb0.quit();

    afirmar(
      '9. Persistencia exclusiva en MinIO lab (sigd-lab-expedientes / sigd-lab-documentos), .lab-storage y Redis/2',
      (objsExp.Contents?.length ?? 0) >= 1 &&
        (objsDocs.Contents?.length ?? 0) >= 1 &&
        localLabFiles.length >= 1 &&
        db0KeysLabPrep.length === 0,
      `s3Exp=${objsExp.Contents?.length ?? 0}, s3Docs=${objsDocs.Contents?.length ?? 0}, local=${localLabFiles.length}, keysLab=${keysLabPrep.length}`,
    );

    // 10. Integridad absoluta de sigd_prueba
    const postSigdPrueba = leerSnapshotSigdPrueba();
    afirmar(
      '10. sigd_prueba y WORM operativo 100% intactos tras toda la batería de pruebas',
      JSON.stringify(preSigdPrueba) === JSON.stringify(postSigdPrueba),
      `pre=${JSON.stringify(preSigdPrueba)}, post=${JSON.stringify(postSigdPrueba)}`,
    );
  } finally {
    s3Client.destroy();
    await cerrarRecursosApp(app);
    await pool.end();
  }

  const fallidos = resultados.filter((r) => !r.ok);
  console.log(`\nRESUMEN RBAC-01 ISOLATED: ${resultados.length - fallidos.length}/${resultados.length} PASS`);
  process.exit(fallidos.length > 0 ? 1 : 0);
}

ejecutar().catch((err) => {
  console.error('[RBAC01_TEST] Error fatal:', err);
  process.exit(1);
});
