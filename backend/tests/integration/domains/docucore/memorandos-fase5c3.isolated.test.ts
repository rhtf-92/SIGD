/**
 * Suite de Pruebas de Integración Criptográfica, Autorización, WORM e Idempotencia — Fase 5C.3
 * DocuCore: Firma Digital de Memorandos Institucionales con PAdES / DNIe
 *
 * IMPORTANTE — HONESTIDAD DE ALCANCE:
 * - Esta suite verifica el circuito completo sobre base aislada (sigd_test_5c3_isolated),
 *   almacenamiento S3/MinIO real con limpieza posterior y firma PAdES/CMS PKCS#7 real de laboratorio.
 * - NO simula ni reemplaza hardware físico DNIe ni Bit4id miniLector EVO.
 * - NO se ejecuta contra sigd_prueba ni aprueba siglas en la base operativa.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';
import request from 'supertest';
import { S3Client, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { DnieTrustStore } from '../../../../src/domains/docucore/dnieFirma.service.js';
import { MemorandoStorageService } from '../../../../src/domains/docucore/memorandoStorage.service.js';
import {
  CERT_MISMATCH_CIUDADANO_PEM,
  KEY_MISMATCH_CIUDADANO_PEM,
  SIGD_TEST_CA_KEY_PEM,
  SIGD_TEST_CA_PEM,
} from '../../../fixtures/dnie-test-certs.js';
import {
  firmarPdfPadesIncrementalLab,
  generarCertificadoX509Laboratorio,
} from '../../../helpers/labPadesSigner.helper.js';

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_test_5c3_isolated';

const ROLLBACK_CHECK_URL =
  process.env.TEST_ROLLBACK_DATABASE_URL ||
  'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_test_5c3_rollback_check';

const JWT_SECRET =
  process.env.AUTH_JWT_SECRET ||
  'nKqasrFsaaDNEEQoEZ7_9MUcxDisFemA219Yp4mO94UuE-ausA7Eztrpy8P3eMoZKC3Z7-D5_4nM6h8SHfrL2g';

const ID_AREA_SDA = 'a0000000-0000-0000-0000-000000000001';
const ID_AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const ID_AREA_CI = 'a0000000-0000-0000-0000-000000000013';

const ID_USUARIO_ESPECIALISTA_SDA = '008feadd-98f6-4787-b655-a766623ac154'; // especialista_demo
const ID_USUARIO_SECRETARIO_SDA = 'f62b07fa-6257-4d06-be7d-940b7305ae67'; // secretario_demo
const ID_USUARIO_AUTORIZADO_SDA = '8eb2647c-8e24-4cdf-b9c3-b19454772063'; // demo_dual_suiza
const ID_USUARIO_DIRECTOR_DIR = '48b38966-150f-4fe6-8be6-ca9405c379b6'; // director_demo

interface ResultadoTest {
  nombre: string;
  exito: boolean;
  detalle?: string;
}

const resultados: ResultadoTest[] = [];

function afirmar(nombre: string, condicion: boolean, detalle?: string) {
  if (condicion) {
    console.log(`  [PASS] ${nombre}`);
    resultados.push({ nombre, exito: true });
  } else {
    console.error(`  [FAIL] ${nombre}: ${detalle || 'Fallo de aserción'}`);
    resultados.push({ nombre, exito: false, detalle });
  }
}

async function ejecutarSuiteFase5C3() {
  console.log('========================================================================');
  console.log('SIGD — PRUEBAS CRIPTOGRÁFICAS DE LABORATORIO E INTEGRACIÓN: FASE 5C.3');
  console.log('Base de datos aislada:', DATABASE_URL.replace(/(:\/\/[^:]+):([^@]+)@/, '$1:****@'));
  console.log('========================================================================\n');

  process.env.AUTH_JWT_SECRET = JWT_SECRET;
  const dirStorageTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-5c3-storage-'));
  const pool = new Pool({ connectionString: DATABASE_URL, max: 15 });
  const keysS3Limpiar: string[] = [];

  DnieTrustStore.limpiarRoots();
  DnieTrustStore.registrarRootCA(SIGD_TEST_CA_PEM);

  try {
    const resDb = await pool.query<{ current_database: string }>('SELECT current_database()');
    const nombreBd = resDb.rows[0].current_database;
    if (nombreBd === 'sigd_prueba' || nombreBd === 'postgres') {
      throw new Error(`PELIGRO: Prohibido ejecutar esta suite contra ${nombreBd}.`);
    }

    // 0. Verificar que sigd_doc.firma_documento_interno NO existe antes de M59 y preservar conteo histórico
    const resPreM59 = await pool.query<{ existe: boolean }>(
      `SELECT to_regclass('sigd_doc.firma_documento_interno') IS NOT NULL AS existe`,
    );
    afirmar(
      'Base aislada restaurada sin Migración 59 aún aplicada (pre-test)',
      resPreM59.rows[0].existe === false,
    );

    const resHistIni = await pool.query<{
      expedientes: string;
      resoluciones: string;
      firmas: string;
    }>(`
      SELECT
        (SELECT count(*) FROM sigd_tra.expediente)::text AS expedientes,
        (SELECT count(*) FROM sigd_doc.resolucion)::text AS resoluciones,
        (SELECT count(*) FROM sigd_doc.firma_digital_documento)::text AS firmas
    `);
    const histInicial = resHistIni.rows[0];

    // -------------------------------------------------------------------------
    // M59: Aplicar Migración 59 sobre base aislada y validar estructura + rollback
    // -------------------------------------------------------------------------
    const dirMigraciones = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'migraciones');
    const sqlM59 = fs.readFileSync(
      path.join(dirMigraciones, '59_sigd_firma_documento_interno.sql'),
      'utf8',
    );
    const sqlM59Rollback = fs.readFileSync(
      path.join(dirMigraciones, 'rollbacks', '59_sigd_firma_documento_interno_rollback.sql'),
      'utf8',
    );

    await pool.query(sqlM59);
    const resPostM59 = await pool.query<{ existe: boolean; cols: string }>(
      `SELECT to_regclass('sigd_doc.firma_documento_interno') IS NOT NULL AS existe,
              (SELECT count(*) FROM information_schema.columns WHERE table_schema='sigd_doc' AND table_name='firma_documento_interno')::text AS cols`,
    );
    afirmar(
      'Migración 59 aplicada limpiamente en base aislada (sigd_doc.firma_documento_interno)',
      resPostM59.rows[0].existe && Number(resPostM59.rows[0].cols) >= 24,
      `existe=${resPostM59.rows[0].existe}, cols=${resPostM59.rows[0].cols}`,
    );

    // Verificar en una segunda base vacía que M59 + Rollback 59 ejecutan sin error en vacío
    if (process.env.TEST_ROLLBACK_DATABASE_URL) {
      const poolRb = new Pool({ connectionString: ROLLBACK_CHECK_URL, max: 3 });
      try {
        await poolRb.query(sqlM59);
        await poolRb.query(sqlM59Rollback);
        const resAfterRb = await poolRb.query<{ existe: boolean }>(
          `SELECT to_regclass('sigd_doc.firma_documento_interno') IS NOT NULL AS existe`,
        );
        afirmar(
          'Rollback de Migración 59 revierte limpiamente cuando no existen registros',
          resAfterRb.rows[0].existe === false,
        );
      } finally {
        await poolRb.end();
      }
    }

    // -------------------------------------------------------------------------
    // Preparar competencias y persona de laboratorio en base aislada (NO en sigd_prueba)
    // -------------------------------------------------------------------------
    await pool.query(
      `INSERT INTO sigd_org.asignacion_perfil_operativo (
         id_usuario, perfil_id, area_id, scope, estado, vigente_desde, alcance
       ) VALUES ($1::uuid, 2, $2::uuid, 'AREA', 'ACTIVO', now() - interval '1 hour', '{"tiposDocumentales": ["MEM"]}'::jsonb)`,
      [ID_USUARIO_AUTORIZADO_SDA, ID_AREA_SDA],
    );

    // Resolver el DNI real de demo_dual_suiza en la base aislada y emitir certificado de laboratorio para ese DNI exacto
    const resUsrAut = await pool.query<{
      id_persona: string;
      id_documento: string | null;
      nombre_completo: string;
    }>(
      `SELECT p.id_persona::text,
              p.id_documento,
              COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo
         FROM sigd_auth.cuenta_usuario cu
         JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
        WHERE cu.id_usuario = $1::uuid`,
      [ID_USUARIO_AUTORIZADO_SDA],
    );
    const dniFirmanteSda = resUsrAut.rows[0].id_documento?.trim() || '77005533';
    if (!resUsrAut.rows[0].id_documento?.trim()) {
      await pool.query(
        `UPDATE sigd_auth.persona SET id_documento = $2 WHERE id_persona = $1::uuid`,
        [resUsrAut.rows[0].id_persona, dniFirmanteSda],
      );
    }
    const nombreFirmanteSda = resUsrAut.rows[0].nombre_completo;
    const { certPem: certValidoSdaPem, keyPem: keyValidoSdaPem } = generarCertificadoX509Laboratorio({
      caCertPem: SIGD_TEST_CA_PEM,
      caKeyPem: SIGD_TEST_CA_KEY_PEM,
      dni: dniFirmanteSda,
      nombreComun: nombreFirmanteSda,
      validoDesde: new Date('2026-01-01T00:00:00Z'),
      validoHasta: new Date('2028-12-31T23:59:59Z'),
      serialNumber: 550011,
    });

    // Secretario SDA con responsabilidad solo para RD (sin MEM)
    const resCargoDir = await pool.query<{ cargo_id: string }>(
      `SELECT cargo_id::text FROM sigd_org.cargo WHERE vigente = true LIMIT 1`,
    );
    await pool.query(
      `INSERT INTO sigd_org.responsabilidad_temporal (
         tipo_responsabilidad, id_usuario, cargo_id, area_id, estado, vigente_desde, alcance
       ) VALUES (
         'DELEGACION', $1::uuid, $2::uuid, $3::uuid, 'ACTIVO', now() - interval '1 hour',
         '{"facultaFirma": true, "tiposDocumentales": ["RD"]}'::jsonb
       )`,
      [ID_USUARIO_SECRETARIO_SDA, resCargoDir.rows[0].cargo_id, ID_AREA_SDA],
    );

    // Asignar competencia de consulta en Centro de Idiomas a director_demo (trabajador institucional real)
    // para validar lectura en CI solo cuando el memorando alcance EMITIDO
    await pool.query(
      `INSERT INTO sigd_org.asignacion_perfil_operativo (
         id_usuario, perfil_id, area_id, scope, estado, vigente_desde, alcance
       ) VALUES ($1::uuid, 1, $2::uuid, 'AREA', 'ACTIVO', now() - interval '1 hour', '{"tiposDocumentales": ["MEM"]}'::jsonb)
       ON CONFLICT DO NOTHING`,
      [ID_USUARIO_DIRECTOR_DIR, ID_AREA_CI],
    );
    const tokenDestinatarioCi = firmarTokenAcceso({
      sub: ID_USUARIO_DIRECTOR_DIR,
      roles: ['DIRECTOR'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: JWT_SECRET,
    });

    // Habilitar sigla piloto SDA solo en base aislada (nunca en sigd_prueba) para probar numeración -> firma
    await pool.query(
      `UPDATE sigd_doc.sigla_documental_area
          SET aprobado_oficial = true, observaciones = 'Aprobación sintética aislada test 5C.3'
        WHERE area_id = $1::uuid`,
      [ID_AREA_SDA],
    );

    const tokenEspecialistaSda = firmarTokenAcceso({
      sub: ID_USUARIO_ESPECIALISTA_SDA,
      roles: ['ESPECIALISTA'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: JWT_SECRET,
    });
    const tokenSecretarioSda = firmarTokenAcceso({
      sub: ID_USUARIO_SECRETARIO_SDA,
      roles: ['SECRETARIO'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: JWT_SECRET,
    });
    const tokenAutorizadoSda = firmarTokenAcceso({
      sub: ID_USUARIO_AUTORIZADO_SDA,
      roles: ['ESPECIALISTA'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: JWT_SECRET,
    });
    const tokenDirectorDir = firmarTokenAcceso({
      sub: ID_USUARIO_DIRECTOR_DIR,
      roles: ['DIRECTOR'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: JWT_SECRET,
    });

    // Storage híbrido real (S3 MinIO + fallback local temporal)
    const s3Cfg = obtenerConfiguracionS3();
    const s3ClientReal = new S3Client({
      endpoint: s3Cfg.endpoint,
      region: s3Cfg.region,
      credentials: { accessKeyId: s3Cfg.accessKey, secretAccessKey: s3Cfg.secretKey },
      forcePathStyle: s3Cfg.forcePathStyle,
    });
    const storageReal = new MemorandoStorageService(s3ClientReal, {
      dirBase: dirStorageTemp,
    });

    const app = construirApp(pool, {
      memorandosOptions: {
        storage: storageReal,
        ahora: () => new Date('2026-11-20T19:00:00Z'),
      },
    });

    // -------------------------------------------------------------------------
    // T1: Estado del mecanismo de firma (honestidad técnica de hardware/pasarela)
    // -------------------------------------------------------------------------
    const resMec = await request(app)
      .get('/api/v1/documentos/memorandos/firma/estado-mecanismo')
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`);
    afirmar(
      'T1: GET /firma/estado-mecanismo reporta estado real de Bit4id, M59 y pasarela ReFirma',
      resMec.status === 200 &&
        resMec.body.lector_esperado.includes('Bit4id miniLector EVO') &&
        resMec.body.lector_fisico_en_servidor === false &&
        resMec.body.pasarela_refirma_configurada === false &&
        resMec.body.verificador_pades_activo === true &&
        resMec.body.tabla_evidencia_m59_instalada === true,
      `status=${resMec.status}, body=${JSON.stringify(resMec.body)}`,
    );

    // -------------------------------------------------------------------------
    // T2: Crear memorando autónomo SIN expediente_id y llevarlo a PENDIENTE_FIRMA
    // -------------------------------------------------------------------------
    const resCrear = await request(app)
      .post('/api/v1/documentos/memorandos/borradores')
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .send({
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_CI,
        asunto: 'Memorando autónomo 5C.3 — Coordinación de exámenes de suficiencia',
        cuerpo:
          'Se comunica la aprobación interna del cronograma de evaluación de suficiencia 2026-II en el Centro de Idiomas, conforme a los lineamientos de la Subdirección Académica.',
        referencia: 'Informe N.° 042-2026-SDA',
        remitente_cargo: 'Subdirector Académico',
        remitente_nombre: 'Mg. Carlos Alberto Sánchez',
        destinatario_cargo: 'Coordinadora del Centro de Idiomas',
        destinatario_nombre: 'Lic. Rosa Méndez',
      });
    afirmar(
      'T2a: Borrador autónomo creado sin expediente_id',
      resCrear.status === 201 && resCrear.body.memorando?.expediente_id === null,
      `status=${resCrear.status}`,
    );
    const memId1: string = resCrear.body.memorando.documento_interno_id;

    const resPrepNum = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${memId1}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'prep-5c3-num-0001')
      .send({
        confirmar_numeracion: true,
        sha256_esperado: resCrear.body.memorando.sha256_preliminar,
      });
    afirmar(
      'T2b: Memorando autónomo numerado y congelado en PENDIENTE_FIRMA',
      resPrepNum.status === 200 && resPrepNum.body.memorando?.estado === 'PENDIENTE_FIRMA',
      `status=${resPrepNum.status}, estado=${resPrepNum.body.memorando?.estado}`,
    );

    // Registrar claves S3 del memorando para limpieza final
    keysS3Limpiar.push(
      `documentos-internos/borradores/${memId1}.json`,
      `documentos-internos/preparados/${memId1}/contenido-congelado.json`,
      `documentos-internos/preparados/${memId1}/memorando-preparado.pdf`,
      `documentos-internos/firmables/${memId1}/memorando-firmable-cvd.pdf`,
      `documentos-internos/firmados/${memId1}/memorando-firmado.pdf`,
    );

    // -------------------------------------------------------------------------
    // T3: Autorización estricta para preparar paquete / firmar
    // -------------------------------------------------------------------------
    const resAuthEsp = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/preparar`)
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .send({});
    const resAuthSec = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/preparar`)
      .set('Authorization', `Bearer ${tokenSecretarioSda}`)
      .send({});
    const resAuthDir = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/preparar`)
      .set('Authorization', `Bearer ${tokenDirectorDir}`)
      .send({});
    afirmar(
      'T3: Especialista sin facultad (403), Secretario solo-RD (403) y Director de otra unidad (403) bloqueados para firmar',
      resAuthEsp.status === 403 && resAuthSec.status === 403 && resAuthDir.status === 403,
      `statuses=${resAuthEsp.status}/${resAuthSec.status}/${resAuthDir.status}`,
    );

    // -------------------------------------------------------------------------
    // T4: Preparar paquete firmable con reserva previa de CVD + estampado QR/CVD
    // -------------------------------------------------------------------------
    const resPrepFirma = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/preparar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({});
    afirmar(
      'T4a: Preparación de firma reserva CVD, fija firmante por sesión y genera URL paquete PDF',
      resPrepFirma.status === 200 &&
        Boolean(resPrepFirma.body.preparacion_id) &&
        /^CVD-\d{4}-[A-F0-9]{16}$/.test(resPrepFirma.body.cvd_reservado) &&
        resPrepFirma.body.cvd_estado_publico === 'INACTIVO_PENDIENTE_FIRMA_Y_EMISION' &&
        resPrepFirma.body.firmante_autorizado?.dni === dniFirmanteSda,
      `status=${resPrepFirma.status}, cvd=${resPrepFirma.body?.cvd_reservado}`,
    );

    const prepId1: string = resPrepFirma.body.preparacion_id;
    const cvdReservado1: string = resPrepFirma.body.cvd_reservado;
    keysS3Limpiar.push(`memorandos/firmables/${memId1}.pdf`);

    // Descargar bytes binarios exactos del PDF firmable con QR/CVD reservado
    const resPaquete = await request(app)
      .get(`/api/v1/documentos/memorandos/${memId1}/firma/paquete-pdf?preparacion_id=${prepId1}`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const pdfFirmableBuf = resPaquete.body as Buffer;
    const shaFirmableReal = crypto.createHash('sha256').update(pdfFirmableBuf).digest('hex');

    afirmar(
      'T4b: Paquete binario firmable coincide exactamente con sha256_firmable_cvd e incluye prefijo %PDF-',
      resPaquete.status === 200 &&
        pdfFirmableBuf.subarray(0, 5).toString('ascii') === '%PDF-' &&
        shaFirmableReal === resPrepFirma.body.sha256_firmable_cvd &&
        resPaquete.headers['x-sigd-cvd-reservado'] === cvdReservado1,
      `status=${resPaquete.status}, len=${pdfFirmableBuf.length}, match=${shaFirmableReal === resPrepFirma.body.sha256_firmable_cvd}`,
    );

    // Validar que el CVD público está INACTIVO mientras está PENDIENTE_FIRMA
    const resCvdPreFirma = await request(app).get(`/api/v1/validador/cvd/${cvdReservado1}`);
    afirmar(
      'T4c: Validador público CVD rechaza documento PENDIENTE_FIRMA (sin filtración previa)',
      resCvdPreFirma.status === 200 &&
        resCvdPreFirma.body.valido === false &&
        resCvdPreFirma.body.estado === 'PENDIENTE_EMISION',
      `status=${resCvdPreFirma.status}, body=${JSON.stringify(resCvdPreFirma.body)}`,
    );

    // -------------------------------------------------------------------------
    // T5: Pruebas criptográficas negativas (adversariales PAdES / PKCS#7)
    // -------------------------------------------------------------------------
    // T5.1: PDF sin firma digital
    const resNoSig = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: Buffer.concat([pdfFirmableBuf, Buffer.from('\n%sin firma\n%%EOF\n')]).toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T5.1: Rechaza PDF sin diccionario /ByteRange (422 PDF_SIN_FIRMA_CRIPTOGRAFICA)',
      resNoSig.status === 422 && resNoSig.body.code === 'PDF_SIN_FIRMA_CRIPTOGRAFICA',
      `status=${resNoSig.status}, code=${resNoSig.body?.code}`,
    );

    // T5.2: PDF sustituido (contenido original modificado aunque tenga firma válida)
    const pdfSustituido = firmarPdfPadesIncrementalLab(pdfFirmableBuf, {
      certPem: certValidoSdaPem,
      privateKeyPem: keyValidoSdaPem,
      caCertPem: SIGD_TEST_CA_PEM,
      reemplazarPrefijoConOtroTexto: true,
    });
    const resSust = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfSustituido.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T5.2: Rechaza PDF sustituido/alterado respecto al paquete preparado (422 PDF_SUSTITUIDO_O_ALTERADO)',
      resSust.status === 422 && resSust.body.code === 'PDF_SUSTITUIDO_O_ALTERADO',
      `status=${resSust.status}, code=${resSust.body?.code}`,
    );

    // T5.3: Algoritmo débil SHA-1 prohibido
    const pdfSha1 = firmarPdfPadesIncrementalLab(pdfFirmableBuf, {
      certPem: certValidoSdaPem,
      privateKeyPem: keyValidoSdaPem,
      caCertPem: SIGD_TEST_CA_PEM,
      hashAlg: 'sha1',
    });
    const resSha1 = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfSha1.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T5.3: Rechaza firma con algoritmo obsoleto SHA-1 (422 ALGORITMO_FIRMA_DEBIL_PROHIBIDO)',
      resSha1.status === 422 && resSha1.body.code === 'ALGORITMO_FIRMA_DEBIL_PROHIBIDO',
      `status=${resSha1.status}, code=${resSha1.body?.code}`,
    );

    // T5.4: Digest /ByteRange corrompido
    const pdfDigestCorrupto = firmarPdfPadesIncrementalLab(pdfFirmableBuf, {
      certPem: certValidoSdaPem,
      privateKeyPem: keyValidoSdaPem,
      caCertPem: SIGD_TEST_CA_PEM,
      corromperDigest: true,
    });
    const resDigestCorrupto = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfDigestCorrupto.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T5.4: Rechaza messageDigest inconsistente con /ByteRange (422 FIRMA_CRIPTOGRAFICA_INVALIDA)',
      resDigestCorrupto.status === 422 && resDigestCorrupto.body.code === 'FIRMA_CRIPTOGRAFICA_INVALIDA',
      `status=${resDigestCorrupto.status}, code=${resDigestCorrupto.body?.code}`,
    );

    // T5.5: Firma RSA adulterada
    const pdfFirmaCorrupta = firmarPdfPadesIncrementalLab(pdfFirmableBuf, {
      certPem: certValidoSdaPem,
      privateKeyPem: keyValidoSdaPem,
      caCertPem: SIGD_TEST_CA_PEM,
      corromperFirma: true,
    });
    const resFirmaCorrupta = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfFirmaCorrupta.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T5.5: Rechaza firma matemática alterada (422 FIRMA_CRIPTOGRAFICA_INVALIDA)',
      resFirmaCorrupta.status === 422 && resFirmaCorrupta.body.code === 'FIRMA_CRIPTOGRAFICA_INVALIDA',
      `status=${resFirmaCorrupta.status}, code=${resFirmaCorrupta.body?.code}`,
    );

    // T5.6: Bytes no nulos en padding de /Contents
    const pdfPadMalo = firmarPdfPadesIncrementalLab(pdfFirmableBuf, {
      certPem: certValidoSdaPem,
      privateKeyPem: keyValidoSdaPem,
      caCertPem: SIGD_TEST_CA_PEM,
      paddingNoNulo: true,
    });
    const resPadMalo = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfPadMalo.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T5.6: Rechaza padding no nulo sospechoso en /Contents (422 CONTENIDO_FIRMA_MALFORMADO)',
      resPadMalo.status === 422 && resPadMalo.body.code === 'CONTENIDO_FIRMA_MALFORMADO',
      `status=${resPadMalo.status}, code=${resPadMalo.body?.code}`,
    );

    // T5.7: Certificado autofirmado / CA no confiable con MISMO DNI para probar cadena de confianza aislada
    const { publicKey: roguePub, privateKey: roguePriv } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    void roguePub;
    // Emite cert usando otro cert raíz no registrado (usamos clave ajena como falsa CA autofirmada sobre sí misma o clave mismatch como emisor no confiable)
    const certUntrustedMismoDni = generarCertificadoX509Laboratorio({
      caCertPem: CERT_MISMATCH_CIUDADANO_PEM,
      caKeyPem: KEY_MISMATCH_CIUDADANO_PEM,
      dni: dniFirmanteSda,
      nombreComun: nombreFirmanteSda,
      validoDesde: new Date('2026-01-01T00:00:00Z'),
      validoHasta: new Date('2028-01-01T00:00:00Z'),
      serialNumber: 777999,
    });
    void roguePriv;
    const pdfUntrusted = firmarPdfPadesIncrementalLab(pdfFirmableBuf, {
      certPem: certUntrustedMismoDni.certPem,
      privateKeyPem: certUntrustedMismoDni.keyPem,
      caCertPem: CERT_MISMATCH_CIUDADANO_PEM,
    });
    const resUntrusted = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfUntrusted.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T5.7: Rechaza certificado cuya cadena de emisión es ajena al DnieTrustStore (422)',
      resUntrusted.status === 422 &&
        ['CERTIFICADO_NO_CONFIABLE', 'CADENA_CERTIFICADO_INVALIDA', 'CADENA_NO_CONFIABLE'].includes(resUntrusted.body.code),
      `status=${resUntrusted.status}, code=${resUntrusted.body?.code}`,
    );

    // T5.8: Certificado expirado emitido por nuestra CA de laboratorio
    const certExpirado = generarCertificadoX509Laboratorio({
      caCertPem: SIGD_TEST_CA_PEM,
      caKeyPem: SIGD_TEST_CA_KEY_PEM,
      dni: dniFirmanteSda,
      nombreComun: nombreFirmanteSda,
      validoDesde: new Date('2023-01-01T00:00:00Z'),
      validoHasta: new Date('2024-01-01T00:00:00Z'),
    });
    const pdfExpirado = firmarPdfPadesIncrementalLab(pdfFirmableBuf, {
      certPem: certExpirado.certPem,
      privateKeyPem: certExpirado.keyPem,
      caCertPem: SIGD_TEST_CA_PEM,
    });
    const resExpirado = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfExpirado.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T5.8: Rechaza certificado X.509 expirado respecto a fecha actual (422 CERTIFICADO_EXPIRADO)',
      resExpirado.status === 422 && resExpirado.body.code === 'CERTIFICADO_EXPIRADO',
      `status=${resExpirado.status}, code=${resExpirado.body?.code}`,
    );

    // T5.9: Mismatch DNI (certificado de otro DNI intentando firmar por usuario de sesión)
    const pdfMismatch = firmarPdfPadesIncrementalLab(pdfFirmableBuf, {
      certPem: CERT_MISMATCH_CIUDADANO_PEM,
      privateKeyPem: KEY_MISMATCH_CIUDADANO_PEM,
      caCertPem: SIGD_TEST_CA_PEM,
    });
    const resMismatch = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfMismatch.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      `T5.9: Rechaza certificado cuyo DNI titular (99000001) no coincide con usuario de sesión (${dniFirmanteSda})`,
      [403, 422].includes(resMismatch.status) &&
        ['IDENTIDAD_NO_COINCIDE', 'DNI_FIRMANTE_NO_COINCIDE'].includes(resMismatch.body.code),
      `status=${resMismatch.status}, code=${resMismatch.body?.code}`,
    );

    // -------------------------------------------------------------------------
    // T6: Cancelación o error de hardware preserva estado y correlativo
    // -------------------------------------------------------------------------
    const resCancel = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/cancelar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({
        preparacion_id: prepId1,
        codigo_evento: 'DNIE_NO_INSERTADO',
        detalle: 'DNIe retirado del lector antes de completar PIN.',
      });
    afirmar(
      'T6: Cancelación/incidencia de lector auditada preservando PENDIENTE_FIRMA y correlativo',
      resCancel.status === 200 &&
        resCancel.body.registrado === true &&
        resCancel.body.estado_documento === 'PENDIENTE_FIRMA' &&
        resCancel.body.correlativo_preservado === 1,
      `status=${resCancel.status}, body=${JSON.stringify(resCancel.body)}`,
    );

    // -------------------------------------------------------------------------
    // T7: Re-preparar tras cancelación, firma PAdES real de laboratorio + WORM S3 + idempotencia
    // -------------------------------------------------------------------------
    const resRePrep = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/preparar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({});
    const prepId1Final: string = resRePrep.body.preparacion_id;
    const resPaqFinal = await request(app)
      .get(`/api/v1/documentos/memorandos/${memId1}/firma/paquete-pdf?preparacion_id=${prepId1Final}`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const pdfFirmableFinalBuf = resPaqFinal.body as Buffer;

    const pdfFirmadoValido = firmarPdfPadesIncrementalLab(pdfFirmableFinalBuf, {
      certPem: certValidoSdaPem,
      privateKeyPem: keyValidoSdaPem,
      caCertPem: SIGD_TEST_CA_PEM,
    });
    const sha256FirmadoEsperado = crypto.createHash('sha256').update(pdfFirmadoValido).digest('hex');

    const resFirmarOk = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'firma-5c3-lab-0001')
      .send({
        preparacion_id: prepId1Final,
        pdf_firmado_b64: pdfFirmadoValido.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T7a: Firma PAdES válida transiciona PENDIENTE_FIRMA -> FIRMADO (201) y registra evidencia WORM',
      resFirmarOk.status === 201 &&
        resFirmarOk.body.ok === true &&
        resFirmarOk.body.idempotente === false &&
        resFirmarOk.body.memorando?.estado === 'FIRMADO' &&
        resFirmarOk.body.evidencia?.nivel_confianza === 'LABORATORIO_NO_OFICIAL' &&
        resFirmarOk.body.evidencia?.naturaleza_firma === 'PADES_PDF' &&
        resFirmarOk.body.evidencia?.sha256_firmado === sha256FirmadoEsperado &&
        resFirmarOk.body.evidencia?.cvd_estado_publico === 'INACTIVO_NO_EMITIDO',
      `status=${resFirmarOk.status}, body=${JSON.stringify(resFirmarOk.body)}`,
    );

    const s3KeyFirmado1: string | undefined = resFirmarOk.body.evidencia?.s3_key;
    if (s3KeyFirmado1) {
      keysS3Limpiar.push(s3KeyFirmado1);
      const headObj = await s3ClientReal.send(
        new HeadObjectCommand({ Bucket: s3Cfg.bucket, Key: s3KeyFirmado1 }),
      );
      afirmar(
        'T7b: PDF firmado inmutable verificado en almacenamiento MinIO/S3 real',
        headObj.ContentLength === pdfFirmadoValido.length,
        `s3Len=${headObj.ContentLength}, esperado=${pdfFirmadoValido.length}`,
      );
    }

    // Descarga del PDF firmado sin modificación post-firma
    const resDescargaFirmado = await request(app)
      .get(`/api/v1/documentos/memorandos/${memId1}/pdf-firmado`)
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const shaDescargado = crypto.createHash('sha256').update(resDescargaFirmado.body as Buffer).digest('hex');
    afirmar(
      'T7c: GET /pdf-firmado entrega exactamente los bytes firmados intactos (sin alterar firma)',
      resDescargaFirmado.status === 200 && shaDescargado === sha256FirmadoEsperado,
      `status=${resDescargaFirmado.status}, shaMatch=${shaDescargado === sha256FirmadoEsperado}`,
    );

    // Reintento idempotente
    const resIdempOk = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'firma-5c3-lab-0001')
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfFirmadoValido.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    afirmar(
      'T7d: Reintento idempotente con misma clave y PDF devuelve 200 sin duplicar evidencia',
      resIdempOk.status === 200 &&
        resIdempOk.body.idempotente === true &&
        resIdempOk.body.evidencia?.firma_documento_interno_id ===
          resFirmarOk.body.evidencia?.firma_documento_interno_id,
      `status=${resIdempOk.status}`,
    );

    // Reintento con distinto PDF o distinta clave tras ya estar FIRMADO -> 409 Conflict
    const resConflictoFirma = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'firma-5c3-otro-key')
      .send({
        preparacion_id: prepId1,
        pdf_firmado_b64: pdfFirmadoValido.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    const resRePrepararFirmado = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId1}/firma/preparar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({});
    afirmar(
      'T7e: Segundo intento de firma / re-preparación sobre documento ya FIRMADO rechazado con 409 Conflict',
      resConflictoFirma.status === 409 && resRePrepararFirmado.status === 409,
      `statuses=${resConflictoFirma.status}/${resRePrepararFirmado.status}`,
    );

    // -------------------------------------------------------------------------
    // T8: Reglas post-firma (CVD aún inactivo en FIRMADO, destinatario CI aún bloqueado, WORM DB activo)
    // -------------------------------------------------------------------------
    const resCvdEnFirmado = await request(app).get(`/api/v1/validador/cvd/${cvdReservado1}`);
    afirmar(
      'T8a: CVD público permanece INACTIVO en estado FIRMADO antes de emisión oficial',
      resCvdEnFirmado.status === 200 &&
        resCvdEnFirmado.body.valido === false &&
        resCvdEnFirmado.body.estado === 'PENDIENTE_EMISION',
      `body=${JSON.stringify(resCvdEnFirmado.body)}`,
    );

    const resCiAntesEmision = await request(app)
      .get(`/api/v1/documentos/memorandos/${memId1}/pdf-firmado`)
      .set('Authorization', `Bearer ${tokenDestinatarioCi}`);
    afirmar(
      'T8b: Unidad destinataria CI NO puede descargar ni consultar memorando en FIRMADO (antes de EMITIDO)',
      resCiAntesEmision.status === 403,
      `status=${resCiAntesEmision.status}`,
    );

    // Verificar trigger WORM en BD
    let wormBloqueoUpdate = false;
    let wormBloqueoDelete = false;
    try {
      await pool.query(
        `UPDATE sigd_doc.firma_documento_interno SET firmante_nombre = 'ALTERADO' WHERE documento_interno_id = $1::uuid`,
        [memId1],
      );
    } catch {
      wormBloqueoUpdate = true;
    }
    try {
      await pool.query(
        `DELETE FROM sigd_doc.firma_documento_interno WHERE documento_interno_id = $1::uuid`,
        [memId1],
      );
    } catch {
      wormBloqueoDelete = true;
    }
    afirmar(
      'T8c: Trigger WORM de Migración 59 bloquea UPDATE y DELETE sobre sigd_doc.firma_documento_interno',
      wormBloqueoUpdate && wormBloqueoDelete,
      `upd=${wormBloqueoUpdate}, del=${wormBloqueoDelete}`,
    );

    // Verificar fail-closed del script de rollback cuando ya existen evidencias registradas
    let rollbackBloqueadoPorDatos = false;
    try {
      await pool.query(sqlM59Rollback);
    } catch {
      rollbackBloqueadoPorDatos = true;
    }
    afirmar(
      'T8d: Rollback de Migración 59 aplica fail-closed cuando existen firmas registradas',
      rollbackBloqueadoPorDatos,
    );

    // -------------------------------------------------------------------------
    // T9: Concurrencia y compensación ante fallo de almacenamiento en segundo memorando
    // -------------------------------------------------------------------------
    const resCrear2 = await request(app)
      .post('/api/v1/documentos/memorandos/borradores')
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .send({
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_CI,
        asunto: 'Memorando 5C.3 #2 — Compensación y concurrencia',
        cuerpo:
          'Documento de prueba para validar reversión compensatoria de storage y exclusión mutua ante concurrencia en firma PAdES.',
      });
    const memId2: string = resCrear2.body.memorando.documento_interno_id;
    await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${memId2}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'prep-5c3-num-0002')
      .send({ confirmar_numeracion: true });
    keysS3Limpiar.push(
      `documentos-internos/borradores/${memId2}.json`,
      `documentos-internos/preparados/${memId2}/contenido-congelado.json`,
      `documentos-internos/preparados/${memId2}/memorando-preparado.pdf`,
      `documentos-internos/firmables/${memId2}/memorando-firmable-cvd.pdf`,
      `documentos-internos/firmados/${memId2}/memorando-firmado.pdf`,
    );

    const resPrep2 = await request(app)
      .post(`/api/v1/documentos/memorandos/${memId2}/firma/preparar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({});
    const prepId2: string = resPrep2.body.preparacion_id;
    const resPaq2 = await request(app)
      .get(`/api/v1/documentos/memorandos/${memId2}/firma/paquete-pdf?preparacion_id=${prepId2}`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const pdfFirmado2 = firmarPdfPadesIncrementalLab(resPaq2.body as Buffer, {
      certPem: certValidoSdaPem,
      privateKeyPem: keyValidoSdaPem,
      caCertPem: SIGD_TEST_CA_PEM,
    });

    // T9a: App con storage que falla en guardarPdfFirmadoInmutable -> rollback completo
    const storageFallido = Object.create(storageReal) as MemorandoStorageService;
    storageFallido.guardarPdfFirmadoInmutable = async () => {
      throw new Error('Fallo simulado de I/O MinIO S3');
    };
    const appFalloStorage = construirApp(pool, {
      memorandosOptions: { storage: storageFallido },
    });
    const resFalloIo = await request(appFalloStorage)
      .post(`/api/v1/documentos/memorandos/${memId2}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'firma-fallo-io-0001')
      .send({
        preparacion_id: prepId2,
        pdf_firmado_b64: pdfFirmado2.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    const resPostFallo = await request(app)
      .get(`/api/v1/documentos/memorandos/borradores/${memId2}`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`);
    afirmar(
      'T9a: Fallo de almacenamiento en firma revierte estado y mantiene PENDIENTE_FIRMA sin evidencia huérfana',
      resFalloIo.status >= 500 && resPostFallo.body.estado === 'PENDIENTE_FIRMA',
      `errStatus=${resFalloIo.status}, estado=${resPostFallo.body?.estado}`,
    );

    // T9b: Concurrencia real: dos envíos simultáneos con distinta clave -> uno 201 y el otro 409
    const [rConc1, rConc2] = await Promise.all([
      request(app)
        .post(`/api/v1/documentos/memorandos/${memId2}/firma/registrar`)
        .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
        .set('Idempotency-Key', 'conc-key-0001')
        .send({
          preparacion_id: prepId2,
          pdf_firmado_b64: pdfFirmado2.toString('base64'),
          proveedor: 'LAB_CRYPTO_TEST',
        }),
      request(app)
        .post(`/api/v1/documentos/memorandos/${memId2}/firma/registrar`)
        .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
        .set('Idempotency-Key', 'conc-key-0002')
        .send({
          preparacion_id: prepId2,
          pdf_firmado_b64: pdfFirmado2.toString('base64'),
          proveedor: 'LAB_CRYPTO_TEST',
        }),
    ]);
    const concStatuses = [rConc1.status, rConc2.status].sort((a, b) => a - b);
    const s3Key2 = rConc1.body?.evidencia?.s3_key ?? rConc2.body?.evidencia?.s3_key;
    if (s3Key2) keysS3Limpiar.push(s3Key2);
    const resCountF2 = await pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_doc.firma_documento_interno WHERE documento_interno_id = $1::uuid`,
      [memId2],
    );
    afirmar(
      'T9b: Concurrencia en firma garantiza exclusividad mutua (un 201 y un 409, exactamente 1 registro)',
      concStatuses[0] === 201 && concStatuses[1] === 409 && resCountF2.rows[0].total === '1',
      `statuses=${concStatuses.join('/')}, total=${resCountF2.rows[0].total}`,
    );

    // -------------------------------------------------------------------------
    // T10: Verificación de visibilidad cuando un documento alcanza EMITIDO (prueba sintética en base aislada)
    // -------------------------------------------------------------------------
    await pool.query(
      `UPDATE sigd_doc.documento_interno
          SET estado = 'EMITIDO', emitido_en = now(), emitido_por = $2::uuid
        WHERE documento_interno_id = $1::uuid`,
      [memId1, ID_USUARIO_AUTORIZADO_SDA],
    );
    const resCvdEmitido = await request(app).get(`/api/v1/validador/cvd/${cvdReservado1}`);
    const resCiEmitido = await request(app)
      .get(`/api/v1/documentos/memorandos/${memId1}/pdf-firmado`)
      .set('Authorization', `Bearer ${tokenDestinatarioCi}`);
    afirmar(
      'T10: En estado EMITIDO (base aislada), firma de laboratorio permanece inválida para efectos oficiales (valido=false) y CI accede al PDF',
      resCvdEmitido.status === 200 &&
        resCvdEmitido.body.valido === false &&
        resCvdEmitido.body.esFirmaLaboratorio === true &&
        resCvdEmitido.body.naturalezaFirma === 'FIRMA_LABORATORIO' &&
        resCiEmitido.status === 200,
      `cvd=${JSON.stringify(resCvdEmitido.body)}, ciStatus=${resCiEmitido.status}`,
    );

    // -------------------------------------------------------------------------
    // T11: Integridad histórica intacta
    // -------------------------------------------------------------------------
    const resHistFin = await pool.query<{
      expedientes: string;
      resoluciones: string;
      firmas: string;
    }>(`
      SELECT
        (SELECT count(*) FROM sigd_tra.expediente)::text AS expedientes,
        (SELECT count(*) FROM sigd_doc.resolucion)::text AS resoluciones,
        (SELECT count(*) FROM sigd_doc.firma_digital_documento)::text AS firmas
    `);
    afirmar(
      'T11: Tablas históricas (expedientes, resoluciones, firmas legacy) permanecen intactas',
      resHistFin.rows[0].expedientes === histInicial.expedientes &&
        resHistFin.rows[0].resoluciones === histInicial.resoluciones &&
        resHistFin.rows[0].firmas === histInicial.firmas,
    );

    const total = resultados.length;
    const fallidos = resultados.filter((r) => !r.exito);
    console.log('\n========================================================================');
    console.log(`RESUMEN PRUEBAS CRIPTOGRÁFICAS DE LABORATORIO FASE 5C.3: ${total - fallidos.length}/${total} PASS`);
    console.log('========================================================================');

    if (fallidos.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (keysS3Limpiar.length > 0) {
      try {
        const cfgS3 = obtenerConfiguracionS3();
        const s3Clean = new S3Client({
          endpoint: cfgS3.endpoint,
          region: cfgS3.region,
          credentials: { accessKeyId: cfgS3.accessKey, secretAccessKey: cfgS3.secretKey },
          forcePathStyle: cfgS3.forcePathStyle,
        });
        for (const key of keysS3Limpiar) {
          await s3Clean.send(new DeleteObjectCommand({ Bucket: cfgS3.bucket, Key: key })).catch(() => undefined);
        }
      } catch {
        // Ignorar en limpieza
      }
    }
    await pool.end().catch(() => undefined);
    fs.rmSync(dirStorageTemp, { recursive: true, force: true });
    DnieTrustStore.limpiarRoots();
  }
}

void ejecutarSuiteFase5C3();
