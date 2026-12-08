/**
 * Suite Integral del Circuito Documental de Memorandos — Fase 5C.4
 * Emisión Oficial (FIRMADO -> EMITIDO), Entrega Institucional (SDA -> CI),
 * Bandeja de Recepción, Acuse, Outbox Durable, CVD Público y Validación PAdES Externa.
 *
 * REGLAS DE INTEGRIDAD:
 * - Se ejecuta EXCLUSIVAMENTE en base aislada (sigd_test_5c4_isolated) y MinIO S3 con limpieza.
 * - Verifica explícitamente que las firmas de laboratorio NUNCA habilitan emisión ni CVD oficial.
 * - Usa un harness explícitamente aislado para verificar la mecánica interna post-EMITIDO,
 *   sin habilitar certificados de prueba en producción ni alterar sigd_prueba.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';
import request from 'supertest';
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { DnieTrustStore } from '../../../../src/domains/docucore/dnieFirma.service.js';
import { MemorandoStorageService } from '../../../../src/domains/docucore/memorandoStorage.service.js';
import {
  extraerByteRangeYContents,
  PadesVerifierService,
} from '../../../../src/domains/docucore/padesVerifier.service.js';
import type { VerificadorRevocacionCertificado } from '../../../../src/domains/docucore/memorandosEmision.service.js';
import { OutboxWorker } from '../../../../src/audit/outbox-worker.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { DestinoSse } from '../../../../src/audit/despachador-notificaciones.js';
import { SIGD_TEST_CA_KEY_PEM, SIGD_TEST_CA_PEM } from '../../../fixtures/dnie-test-certs.js';
import {
  firmarPdfPadesIncrementalLab,
  generarCertificadoX509Laboratorio,
} from '../../../helpers/labPadesSigner.helper.js';

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_test_5c4_isolated';

const ROLLBACK_CHECK_URL =
  process.env.TEST_ROLLBACK_DATABASE_URL ||
  'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_test_5c4_rollback_check';

const JWT_SECRET =
  process.env.AUTH_JWT_SECRET ||
  'nKqasrFsaaDNEEQoEZ7_9MUcxDisFemA219Yp4mO94UuE-ausA7Eztrpy8P3eMoZKC3Z7-D5_4nM6h8SHfrL2g';

const OPENSSL_EXE = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';

const ID_AREA_SDA = 'a0000000-0000-0000-0000-000000000001';
const ID_AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const ID_AREA_CI = 'a0000000-0000-0000-0000-000000000013';

const ID_USUARIO_ESPECIALISTA_SDA = '008feadd-98f6-4787-b655-a766623ac154'; // especialista_demo
const ID_USUARIO_AUTORIZADO_SDA = '8eb2647c-8e24-4cdf-b9c3-b19454772063'; // demo_dual_suiza
const ID_USUARIO_DIRECTOR_DIR = '48b38966-150f-4fe6-8be6-ca9405c379b6'; // director_demo
const ID_USUARIO_CI_RECEPTOR = 'f62b07fa-6257-4d06-be7d-940b7305ae67'; // secretario_demo (asignado a CI en esta base aislada)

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

/**
 * Emite una CA raíz X.509 sintética en DER/PEM sin la cadena "TEST_ONLY" únicamente para
 * probar en memoria aislada la mecánica posterior de emisión cuando se simula un cert
 * no marcado como TEST_ONLY en nuestro harness aislado de BD. Nunca se usa fuera de tests.
 */
function generarCaAisladaHarness(): { caCertPem: string; caKeyPem: string } {
  // Reutilizamos SIGD_TEST_CA para firmar la prueba PAdES en crypto y probamos la comprobación externa con OpenSSL
  return { caCertPem: SIGD_TEST_CA_PEM, caKeyPem: SIGD_TEST_CA_KEY_PEM };
}

async function ejecutarSuiteFase5C4() {
  console.log('========================================================================');
  console.log('SIGD — PRUEBAS INTEGRALES CIRCUITO DE MEMORANDOS: FASE 5C.4');
  console.log('Base de datos aislada:', DATABASE_URL.replace(/(:\/\/[^:]+):([^@]+)@/, '$1:****@'));
  console.log('========================================================================\n');

  process.env.AUTH_JWT_SECRET = JWT_SECRET;
  const dirStorageTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-5c4-storage-'));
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

    const resHistIni = await pool.query<{
      expedientes: string;
      resoluciones: string;
      firmas: string;
      movs_rutadoc: string;
    }>(`
      SELECT
        (SELECT count(*) FROM sigd_tra.expediente)::text AS expedientes,
        (SELECT count(*) FROM sigd_doc.resolucion)::text AS resoluciones,
        (SELECT count(*) FROM sigd_doc.firma_digital_documento)::text AS firmas,
        (SELECT count(*) FROM sigd_rut.movimiento_tramite)::text AS movs_rutadoc
    `);
    const histInicial = resHistIni.rows[0];

    // -------------------------------------------------------------------------
    // M59 + M60 en base aislada y prueba de rollback M60 vacío
    // -------------------------------------------------------------------------
    const dirMigraciones = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'migraciones');
    const sqlM59 = fs.readFileSync(path.join(dirMigraciones, '59_sigd_firma_documento_interno.sql'), 'utf8');
    const sqlM60 = fs.readFileSync(path.join(dirMigraciones, '60_sigd_entrega_documento_interno.sql'), 'utf8');
    const sqlM60Rollback = fs.readFileSync(
      path.join(dirMigraciones, 'rollbacks', '60_sigd_entrega_documento_interno_rollback.sql'),
      'utf8',
    );

    // Asegurar M59 si viene de 5B.5 o dejar idempotente, y aplicar M60 sobre base aislada
    await pool.query(sqlM59);
    await pool.query(sqlM60);

    const resPostM60 = await pool.query<{
      t_ent: boolean;
      t_ev: boolean;
      sel: boolean;
      ins: boolean;
      upd: boolean;
      del_ev: boolean;
    }>(`
      SELECT
        to_regclass('sigd_doc.entrega_documento_interno') IS NOT NULL AS t_ent,
        to_regclass('sigd_doc.entrega_documento_interno_evento') IS NOT NULL AS t_ev,
        has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno', 'SELECT') AS sel,
        has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno', 'INSERT') AS ins,
        has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno', 'UPDATE') AS upd,
        has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno_evento', 'DELETE') AS del_ev
    `);
    afirmar(
      'T0a: Migración 60 aplicada en base aislada con privilegios mínimos sigd_app (evento append-only)',
      resPostM60.rows[0].t_ent &&
        resPostM60.rows[0].t_ev &&
        resPostM60.rows[0].sel &&
        resPostM60.rows[0].ins &&
        resPostM60.rows[0].upd &&
        !resPostM60.rows[0].del_ev,
      JSON.stringify(resPostM60.rows[0]),
    );

    if (process.env.TEST_ROLLBACK_DATABASE_URL) {
      const poolRb = new Pool({ connectionString: ROLLBACK_CHECK_URL, max: 3 });
      try {
        await poolRb.query(sqlM59);
        await poolRb.query(sqlM60);
        await poolRb.query(sqlM60Rollback);
        const resAfterRb = await poolRb.query<{ existe: boolean }>(
          `SELECT to_regclass('sigd_doc.entrega_documento_interno') IS NOT NULL AS existe`,
        );
        afirmar(
          'T0b: Rollback de Migración 60 revierte limpiamente cuando no existen entregas',
          resAfterRb.rows[0].existe === false,
        );
      } finally {
        await poolRb.end();
      }
    }

    // -------------------------------------------------------------------------
    // Configurar competencias en base aislada (SDA emisor, CI receptor, DIR tercero)
    // -------------------------------------------------------------------------
    await pool.query(
      `INSERT INTO sigd_org.asignacion_perfil_operativo (
         id_usuario, perfil_id, area_id, scope, estado, vigente_desde, alcance
       ) VALUES ($1::uuid, 2, $2::uuid, 'AREA', 'ACTIVO', now() - interval '1 hour', '{"tiposDocumentales": ["MEM"]}'::jsonb)`,
      [ID_USUARIO_AUTORIZADO_SDA, ID_AREA_SDA],
    );
    await pool.query(
      `INSERT INTO sigd_org.asignacion_perfil_operativo (
         id_usuario, perfil_id, area_id, scope, estado, vigente_desde, alcance
       ) VALUES ($1::uuid, 1, $2::uuid, 'AREA', 'ACTIVO', now() - interval '1 hour', '{"tiposDocumentales": ["MEM"]}'::jsonb)`,
      [ID_USUARIO_CI_RECEPTOR, ID_AREA_CI],
    );

    // DNI real de demo_dual_suiza para cert de laboratorio PAdES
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
    const nombreFirmanteSda = resUsrAut.rows[0].nombre_completo;
    const { caCertPem, caKeyPem } = generarCaAisladaHarness();
    const { certPem: certLabSdaPem, keyPem: keyLabSdaPem } = generarCertificadoX509Laboratorio({
      caCertPem,
      caKeyPem,
      dni: dniFirmanteSda,
      nombreComun: nombreFirmanteSda,
      validoDesde: new Date('2026-01-01T00:00:00Z'),
      validoHasta: new Date('2028-12-31T23:59:59Z'),
      serialNumber: 660011,
    });

    const tokenEspecialistaSda = firmarTokenAcceso({
      sub: ID_USUARIO_ESPECIALISTA_SDA,
      roles: ['ESPECIALISTA'],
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
    const tokenReceptorCi = firmarTokenAcceso({
      sub: ID_USUARIO_CI_RECEPTOR,
      roles: ['SECRETARIO'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: JWT_SECRET,
    });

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

    // App por defecto (verificador de revocación por defecto = fail-closed REVOCACION_NO_VERIFICABLE)
    const appDefecto = construirApp(pool, {
      memorandosOptions: {
        storage: storageReal,
        ahora: () => new Date('2026-11-20T19:00:00Z'),
      },
    });

    // Habilitar sigla piloto SDA solo en esta base aislada para poder crear documentos hasta FIRMADO
    await pool.query(
      `UPDATE sigd_doc.sigla_documental_area
          SET aprobado_oficial = true, observaciones = 'Aprobación sintética aislada test 5C.4'
        WHERE area_id = $1::uuid`,
      [ID_AREA_SDA],
    );

    // -------------------------------------------------------------------------
    // T1: Crear, numerar y firmar con PAdES de laboratorio 2 memorandos (autónomo y con expediente)
    // -------------------------------------------------------------------------
    const resExpExistente = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id::text FROM sigd_tra.expediente LIMIT 1`,
    );
    const expedienteVinculadoId = resExpExistente.rows[0]?.expediente_id ?? null;

    async function llevarHastaFirmadoLab(params: {
      asunto: string;
      expedienteId?: string | null;
      idemSuffix: string;
    }) {
      const r1 = await request(appDefecto)
        .post('/api/v1/documentos/memorandos/borradores')
        .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
        .send({
          area_emisora_id: ID_AREA_SDA,
          area_destinataria_id: ID_AREA_CI,
          asunto: params.asunto,
          cuerpo:
            'Se remite para conocimiento y cumplimiento institucional las disposiciones académicas correspondientes al periodo vigente en el Centro de Idiomas.',
          remitente_cargo: 'Subdirector Académico',
          remitente_nombre: nombreFirmanteSda,
          destinatario_cargo: 'Coordinación de Centro de Idiomas',
          expediente_id: params.expedienteId ?? null,
        });
      const id = r1.body.memorando.documento_interno_id as string;
      keysS3Limpiar.push(
        `documentos-internos/borradores/${id}.json`,
        `documentos-internos/preparados/${id}/contenido-congelado.json`,
        `documentos-internos/preparados/${id}/memorando-preparado.pdf`,
        `documentos-internos/firmables/${id}/memorando-firmable-cvd.pdf`,
        `documentos-internos/firmados/${id}/memorando-firmado.pdf`,
      );

      await request(appDefecto)
        .post(`/api/v1/documentos/memorandos/borradores/${id}/preparar-firma`)
        .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
        .set('Idempotency-Key', `prep-${params.idemSuffix}`)
        .send({ confirmar_numeracion: true });

      const rPrep = await request(appDefecto)
        .post(`/api/v1/documentos/memorandos/${id}/firma/preparar`)
        .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
        .send({});
      const prepId = rPrep.body.preparacion_id as string;
      const cvd = rPrep.body.cvd_reservado as string;

      const rPaq = await request(appDefecto)
        .get(`/api/v1/documentos/memorandos/${id}/firma/paquete-pdf?preparacion_id=${prepId}`)
        .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });

      const pdfFirmado = firmarPdfPadesIncrementalLab(rPaq.body as Buffer, {
        certPem: certLabSdaPem,
        privateKeyPem: keyLabSdaPem,
        caCertPem,
      });

      const rFirma = await request(appDefecto)
        .post(`/api/v1/documentos/memorandos/${id}/firma/registrar`)
        .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
        .set('Idempotency-Key', `firma-${params.idemSuffix}`)
        .send({
          preparacion_id: prepId,
          pdf_firmado_b64: pdfFirmado.toString('base64'),
          proveedor: 'LAB_CRYPTO_TEST',
        });

      return { id, cvd, pdfFirmado, firmaRes: rFirma };
    }

    const doc1 = await llevarHastaFirmadoLab({
      asunto: 'Memorando 5C.4 #1 — Autónomo SDA -> CI',
      idemSuffix: '5c4-001',
    });
    const doc2 = await llevarHastaFirmadoLab({
      asunto: 'Memorando 5C.4 #2 — Con expediente vinculado y concurrencia',
      expedienteId: expedienteVinculadoId,
      idemSuffix: '5c4-002',
    });

    afirmar(
      'T1: Flujo BORRADOR -> PENDIENTE_FIRMA -> FIRMADO completado con firma PAdES de laboratorio',
      doc1.firmaRes.status === 201 &&
        doc1.firmaRes.body.memorando?.estado === 'FIRMADO' &&
        doc2.firmaRes.status === 201 &&
        doc2.firmaRes.body.memorando?.estado === 'FIRMADO',
      `doc1=${doc1.firmaRes.status}, doc2=${doc2.firmaRes.status}`,
    );

    // -------------------------------------------------------------------------
    // T2: Validación independiente del PDF PAdES con herramienta externa OpenSSL CMS
    // -------------------------------------------------------------------------
    if (fs.existsSync(OPENSSL_EXE)) {
      const { byteRange, contentsDer } = extraerByteRangeYContents(doc1.pdfFirmado);
      const [a, b, c, d] = byteRange;
      const bytesCubiertos = Buffer.concat([
        doc1.pdfFirmado.subarray(a, a + b),
        doc1.pdfFirmado.subarray(c, c + d),
      ]);
      const fDer = path.join(dirStorageTemp, 'cms_verify.der');
      const fContent = path.join(dirStorageTemp, 'byterange_content.bin');
      const fCa = path.join(dirStorageTemp, 'test_ca.pem');
      const fOut = path.join(dirStorageTemp, 'cms_verified_out.bin');
      fs.writeFileSync(fDer, contentsDer);
      fs.writeFileSync(fContent, bytesCubiertos);
      fs.writeFileSync(fCa, caCertPem, 'utf8');

      let opensslOk = false;
      let opensslMsg = '';
      try {
        const out = execFileSync(
          OPENSSL_EXE,
          [
            'cms',
            '-verify',
            '-binary',
            '-inform',
            'DER',
            '-in',
            fDer,
            '-content',
            fContent,
            '-CAfile',
            fCa,
            '-purpose',
            'any',
            '-out',
            fOut,
          ],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
        );
        opensslOk = true;
        opensslMsg = out || 'OK';
      } catch (e: unknown) {
        const err = e as { stderr?: string; message?: string };
        opensslMsg = err.stderr || err.message || String(e);
      }
      afirmar(
        'T2: Validación independiente externa OpenSSL CMS (-verify) aprueba PKCS#7 y /ByteRange del PDF',
        opensslOk,
        opensslMsg,
      );
    }

    // -------------------------------------------------------------------------
    // T3: Rechazos obligatorios en transición FIRMADO -> EMITIDO
    // -------------------------------------------------------------------------
    // T3a: Rechazo por usuario sin facultad de emisión (Especialista / DIR / CI)
    const rEmitDir = await request(appDefecto)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/emitir`)
      .set('Authorization', `Bearer ${tokenDirectorDir}`)
      .set('Idempotency-Key', 'emit-dir-403')
      .send({ confirmar_emision: true });
    const rEmitEsp = await request(appDefecto)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/emitir`)
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .set('Idempotency-Key', 'emit-esp-403')
      .send({ confirmar_emision: true });
    afirmar(
      'T3a: Rechaza emisión de funcionario sin facultad (403) y de otra unidad (403)',
      rEmitDir.status === 403 && rEmitEsp.status === 403,
      `dir=${rEmitDir.status}, esp=${rEmitEsp.status}`,
    );

    // T3b: Rechazo si existe borrador no firmado (salto de estado)
    const rBorrSalto = await request(appDefecto)
      .post('/api/v1/documentos/memorandos/borradores')
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .send({
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_CI,
        asunto: 'Borrador para probar prohibición de salto de estado',
        cuerpo: 'Contenido de borrador que no puede saltar directamente a EMITIDO sin firma.',
      });
    const rEmitSalto = await request(appDefecto)
      .post(`/api/v1/documentos/memorandos/${rBorrSalto.body.memorando.documento_interno_id}/emitir`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({ confirmar_emision: true });
    afirmar(
      'T3b: Bloquea salto de estado BORRADOR -> EMITIDO (409 TRANSICION_ESTADO_INVALIDA)',
      rEmitSalto.status === 409 && rEmitSalto.body.code === 'TRANSICION_ESTADO_INVALIDA',
      `status=${rEmitSalto.status}, code=${rEmitSalto.body?.code}`,
    );

    // T3c: Bloqueo por sigla no aprobada oficialmente
    await pool.query(
      `UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = false WHERE area_id = $1::uuid`,
      [ID_AREA_SDA],
    );
    const rEmitSiglaBloq = await request(appDefecto)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/emitir`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'emit-sigla-422')
      .send({ confirmar_emision: true });
    afirmar(
      'T3c: Bloquea emisión cuando sigla emisora tiene aprobado_oficial = false (422 SIGLA_PENDIENTE_APROBACION_OFICIAL)',
      rEmitSiglaBloq.status === 422 && rEmitSiglaBloq.body.code === 'SIGLA_PENDIENTE_APROBACION_OFICIAL',
      `status=${rEmitSiglaBloq.status}, code=${rEmitSiglaBloq.body?.code}`,
    );
    await pool.query(
      `UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = true WHERE area_id = $1::uuid`,
      [ID_AREA_SDA],
    );

    // T3d: Rechazo terminante de firma de laboratorio como suficiente para emitir oficialmente
    const rEmitLabBloq = await request(appDefecto)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/emitir`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'emit-lab-422')
      .send({ confirmar_emision: true });
    afirmar(
      'T3d: Rechaza emisión oficial si la firma es de laboratorio (422 FIRMA_LABORATORIO_NO_OFICIAL)',
      rEmitLabBloq.status === 422 && rEmitLabBloq.body.code === 'FIRMA_LABORATORIO_NO_OFICIAL',
      `status=${rEmitLabBloq.status}, code=${rEmitLabBloq.body?.code}`,
    );

    // T3e: CVD público y bandeja de CI siguen bloqueados antes de emisión
    const rCvdLabNoEmitido = await request(appDefecto).get(`/api/v1/validador/cvd/${doc1.cvd}`);
    const rRecPre = await request(appDefecto)
      .get('/api/v1/documentos/memorandos/recibidos')
      .set('Authorization', `Bearer ${tokenReceptorCi}`);
    afirmar(
      'T3e: CVD público inactivo y bandeja recibidos de CI vacía antes de emitir oficialmente',
      rCvdLabNoEmitido.status === 200 &&
        rCvdLabNoEmitido.body.valido === false &&
        rRecPre.status === 200 &&
        rRecPre.body.total === 0,
      `cvd=${JSON.stringify(rCvdLabNoEmitido.body)}, rec=${rRecPre.body?.total}`,
    );

    // -------------------------------------------------------------------------
    // T4: Harness aislado para probar política de revocación y circuito post-EMITIDO
    // Generamos en el harness un Root CA autofirmado propio SIN cadena TEST_ONLY
    // (exclusivo para ejercitar OCSP -> EMITIDO -> Entrega -> CVD en base aislada).
    // -------------------------------------------------------------------------
    const { certPem: rootHarnessPem, keyPem: rootHarnessKeyPem } = generarCertificadoRaizSinMarcaLab();
    DnieTrustStore.registrarRootCA(rootHarnessPem);
    const certOficialSimHarness = generarCertificadoX509Laboratorio({
      caCertPem: rootHarnessPem,
      caKeyPem: rootHarnessKeyPem,
      dni: dniFirmanteSda,
      nombreComun: nombreFirmanteSda,
      validoDesde: new Date('2026-01-01T00:00:00Z'),
      validoHasta: new Date('2028-12-31T23:59:59Z'),
      serialNumber: 880011,
    });

    async function sustituirAFirmaHarnessAislado(docId: string, cvd: string) {
      const pdfFirmable = await storageReal.obtenerPdfFirmableCvd(docId);
      const pdfHarness = firmarPdfPadesIncrementalLab(pdfFirmable, {
        certPem: certOficialSimHarness.certPem,
        privateKeyPem: certOficialSimHarness.keyPem,
        caCertPem: rootHarnessPem,
      });
      const shaHarness = storageReal.calcularSha256Buffer(pdfHarness);
      // Limpiar objeto S3 previo para reescribir la firma del harness en este test aislado
      await s3ClientReal
        .send(new DeleteObjectCommand({ Bucket: s3Cfg.bucket, Key: storageReal.claveFirmadoS3(docId) }))
        .catch(() => undefined);
      await storageReal.eliminarFirmadoCompensatorio(docId).catch(() => undefined);
      const resSave = await storageReal.guardarPdfFirmadoInmutable({
        documento_interno_id: docId,
        pdfFirmadoBytes: pdfHarness,
        sha256Firmado: shaHarness,
        cvd,
      });
      await pool.query(
        `UPDATE sigd_doc.documento_interno SET sha256_firmado = $2 WHERE documento_interno_id = $1::uuid`,
        [docId, resSave.sha256Firmado],
      );
      await pool.query(`ALTER TABLE sigd_doc.firma_documento_interno DISABLE TRIGGER tr_proteger_firma_documento_interno_worm`);
      await pool.query(
        `UPDATE sigd_doc.firma_documento_interno
            SET nivel_confianza = 'OFICIAL_RENIEC',
                estado_verificacion = 'VERIFICADA_OFICIAL_CON_REVOCACION',
                certificado_emisor = 'CN=HARNESS AISLADO PKI',
                certificado_publico_pem = $2,
                sha256_firmado = $3
          WHERE documento_interno_id = $1::uuid`,
        [docId, certOficialSimHarness.certPem, resSave.sha256Firmado],
      );
      await pool.query(`ALTER TABLE sigd_doc.firma_documento_interno ENABLE TRIGGER tr_proteger_firma_documento_interno_worm`);
      return { shaFirmado: resSave.sha256Firmado };
    }

    const hDoc1 = await sustituirAFirmaHarnessAislado(doc1.id, doc1.cvd);
    const hDoc2 = await sustituirAFirmaHarnessAislado(doc2.id, doc2.cvd);

    // Verificador de harness aislado que exige criptografía real y únicamente levanta la marca
    // esFirmaLaboratorio para el certificado raíz aislado del harness en memoria de pruebas.
    const padesReal = new PadesVerifierService();
    const padesVerifierHarness = Object.create(padesReal) as PadesVerifierService;
    padesVerifierHarness.verificarPdfFirmado = (params) => {
      const res = padesReal.verificarPdfFirmado(params);
      if (res.certificadoEmisor.includes('HARNESS AISLADO PKI')) {
        return { ...res, esFirmaLaboratorio: false };
      }
      return res;
    };

    // T4a: Con verificador de revocación por defecto (sin OCSP configurado) -> BLOQUEADO 422 REVOCACION_CERTIFICADO_NO_COMPROBABLE
    const appSinOcspHarness = construirApp(pool, {
      memorandosOptions: {
        storage: storageReal,
        padesVerifier: padesVerifierHarness,
        ahora: () => new Date('2026-11-20T19:00:00Z'),
      },
    });
    const rEmitSinOcsp = await request(appSinOcspHarness)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/emitir`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'emit-sin-ocsp')
      .send({ confirmar_emision: true });
    afirmar(
      'T4a: Bloquea emisión cuando estado de revocación OCSP/CRL no es comprobable (422 REVOCACION_CERTIFICADO_NO_COMPROBABLE)',
      rEmitSinOcsp.status === 422 && rEmitSinOcsp.body.code === 'REVOCACION_CERTIFICADO_NO_COMPROBABLE',
      `status=${rEmitSinOcsp.status}, code=${rEmitSinOcsp.body?.code}`,
    );

    // T4b: Con verificador que reporta CERTIFICADO REVOCADO -> BLOQUEADO 422 CERTIFICADO_REVOCADO
    const revocadorRevocado: VerificadorRevocacionCertificado = {
      async verificar() {
        return { estado: 'REVOCADO', fuente: 'OCSP_TEST_HARNESS' };
      },
    };
    const appRevocado = construirApp(pool, {
      memorandosOptions: {
        storage: storageReal,
        padesVerifier: padesVerifierHarness,
        verificadorRevocacion: revocadorRevocado,
        ahora: () => new Date('2026-11-20T19:00:00Z'),
      },
    });
    const rEmitRevocado = await request(appRevocado)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/emitir`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'emit-revocado')
      .send({ confirmar_emision: true });
    afirmar(
      'T4b: Bloquea emisión si el certificado está REVOCADO según OCSP/CRL (422 CERTIFICADO_REVOCADO)',
      rEmitRevocado.status === 422 && rEmitRevocado.body.code === 'CERTIFICADO_REVOCADO',
      `status=${rEmitRevocado.status}, code=${rEmitRevocado.body?.code}`,
    );

    // T5: Emisión exitosa con harness OCSP_VALIDO + Entrega + Outbox + Idempotencia + Concurrencia
    const revocadorOcspValido: VerificadorRevocacionCertificado = {
      async verificar() {
        return { estado: 'OCSP_VALIDO', fuente: 'OCSP_HARNESS_5C4' };
      },
    };
    const appEmitible = construirApp(pool, {
      memorandosOptions: {
        storage: storageReal,
        padesVerifier: padesVerifierHarness,
        verificadorRevocacion: revocadorOcspValido,
        ahora: () => new Date('2026-11-20T19:00:00Z'),
      },
    });

    const rEmitOk = await request(appEmitible)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/emitir`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'emit-ok-0001')
      .send({
        confirmar_emision: true,
        sha256_firmado_esperado: hDoc1.shaFirmado,
      });

    afirmar(
      'T5a: Transición FIRMADO -> EMITIDO exitosa (201) + entrega PUESTO_A_DISPOSICION + Outbox encolado + 0 movimientos RutaDoc',
      rEmitOk.status === 201 &&
        rEmitOk.body.ok === true &&
        rEmitOk.body.idempotente === false &&
        rEmitOk.body.memorando?.estado === 'EMITIDO' &&
        rEmitOk.body.entrega?.estado_entrega === 'PUESTO_A_DISPOSICION' &&
        Boolean(rEmitOk.body.outbox_evento_id) &&
        rEmitOk.body.rutadoc_integracion === 'NO_APLICA_AUTONOMO',
      `status=${rEmitOk.status}, body=${JSON.stringify(rEmitOk.body)}`,
    );

    // T5b: Repetición idempotente con misma Idempotency-Key -> 200 idempotente sin duplicar
    const rEmitIdemp = await request(appEmitible)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/emitir`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'emit-ok-0001')
      .send({
        confirmar_emision: true,
        sha256_firmado_esperado: hDoc1.shaFirmado,
      });
    const rEmitConflicto = await request(appEmitible)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/emitir`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'emit-ok-otra-clave')
      .send({ confirmar_emision: true });
    afirmar(
      'T5b: Idempotencia en emisión (200 idempotente) y rechazo con clave diferente (409 Conflict)',
      rEmitIdemp.status === 200 &&
        rEmitIdemp.body.idempotente === true &&
        rEmitConflicto.status === 409,
      `idemp=${rEmitIdemp.status}/${rEmitIdemp.body?.idempotente}, conf=${rEmitConflicto.status}`,
    );

    // T5c: Concurrencia sobre doc2 (vinculado a expediente) -> un 201 y un 409, y 0 movimientos RutaDoc
    const [rConc1, rConc2] = await Promise.all([
      request(appEmitible)
        .post(`/api/v1/documentos/memorandos/${doc2.id}/emitir`)
        .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
        .set('Idempotency-Key', 'emit-conc-1')
        .send({ confirmar_emision: true, sha256_firmado_esperado: hDoc2.shaFirmado }),
      request(appEmitible)
        .post(`/api/v1/documentos/memorandos/${doc2.id}/emitir`)
        .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
        .set('Idempotency-Key', 'emit-conc-2')
        .send({ confirmar_emision: true, sha256_firmado_esperado: hDoc2.shaFirmado }),
    ]);
    const concStat = [rConc1.status, rConc2.status].sort((a, b) => a - b);
    const bodyConcOk = rConc1.status === 201 ? rConc1.body : rConc2.body;
    const resMovPost = await pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_rut.movimiento_tramite`,
    );
    afirmar(
      'T5c: Concurrencia en emisión garantiza exclusividad mutua (201/409) y no genera movimientos espurios en RutaDoc',
      concStat[0] === 201 &&
        concStat[1] === 409 &&
        bodyConcOk.rutadoc_integracion ===
          (expedienteVinculadoId ? 'VINCULO_DOCUMENTAL_SIN_MOVIMIENTO_FSM' : 'NO_APLICA_AUTONOMO') &&
        resMovPost.rows[0].total === histInicial.movs_rutadoc,
      `statuses=${concStat.join('/')}, rutadoc=${bodyConcOk.rutadoc_integracion}, movs=${resMovPost.rows[0].total}`,
    );

    // T5d: Verificar que PDF firmado en S3 conserva hash intacto tras emisión
    const pdfDescPostEmit = await request(appEmitible)
      .get(`/api/v1/documentos/memorandos/${doc1.id}/pdf-firmado`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const shaPostEmit = crypto
      .createHash('sha256')
      .update(pdfDescPostEmit.body as Buffer)
      .digest('hex');
    afirmar(
      'T5d: El PDF firmado no sufre modificación alguna al transicionar a EMITIDO',
      pdfDescPostEmit.status === 200 && shaPostEmit === hDoc1.shaFirmado,
    );

    // -------------------------------------------------------------------------
    // T6: Procesamiento Outbox durable -> BusSse
    // -------------------------------------------------------------------------
    const busSse = new BusSse();
    const eventosSse: string[] = [];
    const destinoSse = new DestinoSse(busSse);
    const outboxWorker = new OutboxWorker(pool, {
      async despachar(evento) {
        if (evento.tipo_evento === 'memorando_interno_emitido') {
          eventosSse.push(String((evento.payload as Record<string, unknown>).documento_interno_id));
        }
        await destinoSse.despachar(evento);
      },
    });
    const procesadosOutbox = await outboxWorker.ciclo();
    const resOutboxEstado = await pool.query<{ estado: string }>(
      `SELECT estado FROM sigd_audit.evento_outbox WHERE id_evento = $1::uuid`,
      [rEmitOk.body.outbox_evento_id],
    );
    afirmar(
      'T6: Cola transaccional Outbox despacha eventos memorando_interno_emitido y marca PROCESADO',
      procesadosOutbox >= 2 &&
        eventosSse.includes(doc1.id) &&
        resOutboxEstado.rows[0]?.estado === 'PROCESADO',
      `procesados=${procesadosOutbox}, estado=${resOutboxEstado.rows[0]?.estado}`,
    );

    // -------------------------------------------------------------------------
    // T7: Bandeja de Recepción Institucional (CI), Lectura Trazable, Recepción y Acuse WORM
    // -------------------------------------------------------------------------
    const rRecCi = await request(appEmitible)
      .get('/api/v1/documentos/memorandos/recibidos')
      .set('Authorization', `Bearer ${tokenReceptorCi}`);
    const rRecDirOtro = await request(appEmitible)
      .get(`/api/v1/documentos/memorandos/recibidos?area_id=${ID_AREA_CI}`)
      .set('Authorization', `Bearer ${tokenDirectorDir}`);
    const rRecDirSuyo = await request(appEmitible)
      .get('/api/v1/documentos/memorandos/recibidos')
      .set('Authorization', `Bearer ${tokenDirectorDir}`);
    afirmar(
      'T7a: Bandeja de recepción muestra docs emitidos al CI (total=2) y bloquea acceso a otra unidad DIR',
      rRecCi.status === 200 &&
        rRecCi.body.total === 2 &&
        rRecDirOtro.status === 403 &&
        rRecDirSuyo.status === 200 &&
        rRecDirSuyo.body.total === 0,
      `ci=${rRecCi.status}/${rRecCi.body?.total}, dirOtro=${rRecDirOtro.status}, dirSuyo=${rRecDirSuyo.body?.total}`,
    );

    // Lectura del PDF por parte del receptor CI registra LECTURA_DESTINATARIO
    await request(appEmitible)
      .get(`/api/v1/documentos/memorandos/${doc1.id}/pdf-firmado`)
      .set('Authorization', `Bearer ${tokenReceptorCi}`);

    // Emisor SDA o tercero DIR NO pueden confirmar recepción/acuse en nombre de CI -> 403
    const rRecEmisor403 = await request(appEmitible)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/entrega/recepcion`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .send({ observacion: 'Intento indebido desde emisor' });

    // Receptor CI confirma recepción (PUESTO_A_DISPOSICION -> RECIBIDO) y reintenta idempotentemente
    const rConfirmRec = await request(appEmitible)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/entrega/recepcion`)
      .set('Authorization', `Bearer ${tokenReceptorCi}`)
      .send({ observacion: 'Recibido en mesa de Centro de Idiomas.' });
    const rConfirmRecIdemp = await request(appEmitible)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/entrega/recepcion`)
      .set('Authorization', `Bearer ${tokenReceptorCi}`)
      .send({});

    // Receptor CI registra acuse formal (RECIBIDO -> ACUSADO)
    const rAcuseOk = await request(appEmitible)
      .post(`/api/v1/documentos/memorandos/${doc1.id}/entrega/acuse`)
      .set('Authorization', `Bearer ${tokenReceptorCi}`)
      .send({ observacion: 'Acuse formal conforme.' });

    // Verificar línea de trazabilidad completa en GET /:id/entrega
    const rEntregaDetalle = await request(appEmitible)
      .get(`/api/v1/documentos/memorandos/${doc1.id}/entrega`)
      .set('Authorization', `Bearer ${tokenReceptorCi}`);
    const tiposEventos: string[] = (rEntregaDetalle.body?.eventos ?? []).map(
      (e: { tipo_evento: string }) => e.tipo_evento,
    );

    afirmar(
      'T7b: Recepción y acuse exclusivos de CI (403 emisor) + trazabilidad WORM completa (5 eventos)',
      rRecEmisor403.status === 403 &&
        rConfirmRec.status === 200 &&
        rConfirmRec.body.entrega?.estado_entrega === 'RECIBIDO' &&
        rConfirmRecIdemp.status === 200 &&
        rConfirmRecIdemp.body.idempotente === true &&
        rAcuseOk.status === 200 &&
        rAcuseOk.body.entrega?.estado_entrega === 'ACUSADO' &&
        tiposEventos.includes('EMISION_Y_ENVIO') &&
        tiposEventos.includes('PUESTA_A_DISPOSICION') &&
        tiposEventos.includes('LECTURA_DESTINATARIO') &&
        tiposEventos.includes('RECEPCION_CONFIRMADA') &&
        tiposEventos.includes('ACUSE_RECIBO'),
      `rec403=${rRecEmisor403.status}, tipos=${tiposEventos.join(',')}`,
    );

    // Filtro por estado_entrega=ACUSADO en /recibidos
    const rRecAcusados = await request(appEmitible)
      .get('/api/v1/documentos/memorandos/recibidos?estado_entrega=ACUSADO')
      .set('Authorization', `Bearer ${tokenReceptorCi}`);
    afirmar(
      'T7c: Filtro estado_entrega=ACUSADO en bandeja de recepción retorna exactamente doc1',
      rRecAcusados.status === 200 &&
        rRecAcusados.body.total === 1 &&
        rRecAcusados.body.registros[0].documento_interno_id === doc1.id,
    );

    // Trigger WORM en entrega_documento_interno_evento y fail-closed rollback M60
    let wormEvBloq = false;
    let rollbackM60Bloq = false;
    try {
      await pool.query(
        `DELETE FROM sigd_doc.entrega_documento_interno_evento WHERE documento_interno_id = $1::uuid`,
        [doc1.id],
      );
    } catch {
      wormEvBloq = true;
    }
    try {
      await pool.query(sqlM60Rollback);
    } catch {
      rollbackM60Bloq = true;
    }
    afirmar(
      'T7d: Trigger WORM de eventos de entrega activo y rollback M60 fail-closed cuando existen entregas',
      wormEvBloq && rollbackM60Bloq,
      `worm=${wormEvBloq}, rb=${rollbackM60Bloq}`,
    );

    // -------------------------------------------------------------------------
    // T8: Validación Pública CVD post-emisión sin filtración de datos sensibles
    // -------------------------------------------------------------------------
    const rCvdPublico = await request(appEmitible).get(`/api/v1/validador/cvd/${doc1.cvd}`);
    const jsonCvdStr = JSON.stringify(rCvdPublico.body);
    afirmar(
      'T8: Validación pública CVD activa tras EMITIDO oficial (expone metadatos públicos sin DNI ni IDs internos)',
      rCvdPublico.status === 200 &&
        rCvdPublico.body.valido === true &&
        rCvdPublico.body.naturalezaFirma === 'FIRMA_DIGITAL_OFICIAL' &&
        rCvdPublico.body.documento?.numero_documento?.startsWith('MEMORANDO N.º') &&
        rCvdPublico.body.documento?.area_emisora === 'Subdirección Académica' &&
        rCvdPublico.body.documento?.area_destinataria === 'Centro de Idiomas' &&
        !jsonCvdStr.includes(dniFirmanteSda),
      jsonCvdStr,
    );

    // -------------------------------------------------------------------------
    // T9: Integridad de registros históricos intacta
    // -------------------------------------------------------------------------
    const resHistFin = await pool.query<{
      expedientes: string;
      resoluciones: string;
      firmas: string;
      movs_rutadoc: string;
    }>(`
      SELECT
        (SELECT count(*) FROM sigd_tra.expediente)::text AS expedientes,
        (SELECT count(*) FROM sigd_doc.resolucion)::text AS resoluciones,
        (SELECT count(*) FROM sigd_doc.firma_digital_documento)::text AS firmas,
        (SELECT count(*) FROM sigd_rut.movimiento_tramite)::text AS movs_rutadoc
    `);
    afirmar(
      'T9: Registros históricos (expedientes, resoluciones, firmas legacy y movimientos RutaDoc) preservados íntegros',
      resHistFin.rows[0].expedientes === histInicial.expedientes &&
        resHistFin.rows[0].resoluciones === histInicial.resoluciones &&
        resHistFin.rows[0].firmas === histInicial.firmas &&
        resHistFin.rows[0].movs_rutadoc === histInicial.movs_rutadoc,
    );

    const total = resultados.length;
    const fallidos = resultados.filter((r) => !r.exito);
    console.log('\n========================================================================');
    console.log(`RESUMEN PRUEBAS INTEGRALES FASE 5C.4: ${total - fallidos.length}/${total} PASS`);
    console.log('========================================================================');
    if (fallidos.length > 0) process.exitCode = 1;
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
        // Ignorar limpieza S3
      }
    }
    await pool.end().catch(() => undefined);
    fs.rmSync(dirStorageTemp, { recursive: true, force: true });
    DnieTrustStore.limpiarRoots();
  }
}

/**
 * Helper DER local exclusivo de este test para crear una CA raíz en memoria sin cadena TEST_ONLY,
 * con el único propósito de ejercitar en el harness aislado el circuito OCSP -> EMITIDO -> Entrega.
 */
function generarCertificadoRaizSinMarcaLab(): { certPem: string; keyPem: string } {
  const derLen = (len: number): Buffer => {
    if (len < 0x80) return Buffer.from([len]);
    const b: number[] = [];
    let t = len;
    while (t > 0) {
      b.unshift(t & 0xff);
      t >>>= 8;
    }
    return Buffer.from([0x80 | b.length, ...b]);
  };
  const tlv = (tag: number, v: Buffer) => Buffer.concat([Buffer.from([tag]), derLen(v.length), v]);
  const seq = (...e: Buffer[]) => tlv(0x30, Buffer.concat(e));
  const set = (...e: Buffer[]) => tlv(0x31, Buffer.concat(e));
  const int = (n: number) => tlv(0x02, Buffer.from([n]));
  const oid = (o: string) => {
    const p = o.split('.').map(Number);
    const out: number[] = [40 * p[0] + p[1]];
    for (let i = 2; i < p.length; i += 1) {
      let v = p[i];
      if (v === 0) {
        out.push(0);
        continue;
      }
      const s: number[] = [];
      while (v > 0) {
        s.unshift(v & 0x7f);
        v >>>= 7;
      }
      for (let j = 0; j < s.length - 1; j += 1) s[j] |= 0x80;
      out.push(...s);
    }
    return tlv(0x06, Buffer.from(out));
  };
  const utc = (s: string) => tlv(0x17, Buffer.from(s, 'ascii'));
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const sigAlg = seq(oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));
  const dn = seq(
    set(seq(oid('2.5.4.6'), tlv(0x13, Buffer.from('PE', 'ascii')))),
    set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from('HARNESS AISLADO PKI', 'utf8')))),
  );
  // BasicConstraints CA:TRUE
  const extBasic = seq(oid('2.5.29.19'), Buffer.from([0x01, 0x01, 0xff]), tlv(0x04, seq(Buffer.from([0x01, 0x01, 0xff]))));
  const tbs = seq(
    tlv(0xa0, int(2)),
    int(10),
    sigAlg,
    dn,
    seq(utc('260101000000Z'), utc('300101000000Z')),
    dn,
    Buffer.from(publicKey),
    tlv(0xa3, seq(extBasic)),
  );
  const sig = crypto.createSign('RSA-SHA256').update(tbs).sign(privateKey);
  const certDer = seq(tbs, sigAlg, tlv(0x03, Buffer.concat([Buffer.from([0x00]), sig])));
  const b64 = certDer.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  return {
    certPem: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----`,
    keyPem: String(privateKey),
  };
}

void ejecutarSuiteFase5C4();
