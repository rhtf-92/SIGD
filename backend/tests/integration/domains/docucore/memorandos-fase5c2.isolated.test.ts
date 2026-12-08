/**
 * Suite de Pruebas de Integración, Concurrencia, Idempotencia y Autorización — Fase 5C.2
 * DocuCore: Memorandos Institucionales (Preparación de Emisión, Numeración Atómica y Congelamiento PDF)
 *
 * Se ejecuta exclusivamente sobre base aislada (sigd_test_5c2_isolated),
 * sin modificar sigd_prueba ni aprobar siglas en la base operativa.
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
import { MemorandoStorageService } from '../../../../src/domains/docucore/memorandoStorage.service.js';
import { UUID_MEM_TIPO_DOCUMENTO } from '../../../../src/domains/docucore/memorandos.types.js';

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_test_5c2_isolated';

const JWT_SECRET =
  process.env.AUTH_JWT_SECRET ||
  'nKqasrFsaaDNEEQoEZ7_9MUcxDisFemA219Yp4mO94UuE-ausA7Eztrpy8P3eMoZKC3Z7-D5_4nM6h8SHfrL2g';

function enmascararUrlBd(url: string): string {
  return url.replace(/(:\/\/[^:]+):([^@]+)@/, '$1:****@');
}

const ID_AREA_SDA = 'a0000000-0000-0000-0000-000000000001';
const ID_AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const ID_AREA_CI = 'a0000000-0000-0000-0000-000000000013';

const ID_USUARIO_ESPECIALISTA_SDA = '008feadd-98f6-4787-b655-a766623ac154'; // especialista_demo (solo redacta/revisa en SDA)
const ID_USUARIO_SECRETARIO_SDA = 'f62b07fa-6257-4d06-be7d-940b7305ae67'; // secretario_demo (se le asignará facultad solo para RD)
const ID_USUARIO_AUTORIZADO_SDA = '8eb2647c-8e24-4cdf-b9c3-b19454772063'; // demo_dual_suiza (se le asignará APROBADOR_DIRECCION en SDA)
const ID_USUARIO_DIRECTOR_DIR = '48b38966-150f-4fe6-8be6-ca9405c379b6'; // director_demo (DIR, sin competencia en SDA)
const ID_USUARIO_EXTERNO = 'ff5893d8-440f-4405-b545-144fed75bb1f'; // usuario_b (CIUDADANO / PERSONAL)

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

async function ejecutarSuiteFase5C2() {
  console.log('========================================================================');
  console.log('SIGD — PRUEBAS DE INTEGRACIÓN Y AUTORIZACIÓN: FASE 5C.2 (DOCUCORE)');
  console.log('Base de datos aislada:', enmascararUrlBd(DATABASE_URL));
  console.log('========================================================================\n');

  process.env.AUTH_JWT_SECRET = JWT_SECRET;
  const dirStorageTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-5c2-storage-'));
  const pool = new Pool({ connectionString: DATABASE_URL, max: 15 });
  const keysS3Limpiar: string[] = [];

  try {
    const resDb = await pool.query<{ current_database: string }>('SELECT current_database()');
    const nombreBd = resDb.rows[0].current_database;
    console.log(`Conectado a la base: ${nombreBd}`);
    if (nombreBd === 'sigd_prueba') {
      throw new Error('PELIGRO: Prohibido ejecutar esta suite contra sigd_prueba.');
    }

    // Guardar conteo histórico inicial para verificar conservación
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

    // Configurar competencias en la base aislada (sin tocar sigd_prueba):
    // 1. demo_dual_suiza recibe perfil APROBADOR_DIRECCION (perfil_id=2, tiene FIRMA_FIRMAR) acotado al ÁREA SDA
    await pool.query(
      `INSERT INTO sigd_org.asignacion_perfil_operativo (
         id_usuario, perfil_id, area_id, scope, estado, vigente_desde, alcance
       ) VALUES ($1::uuid, 2, $2::uuid, 'AREA', 'ACTIVO', now() - interval '1 hour', '{"tiposDocumentales": ["MEM"]}'::jsonb)`,
      [ID_USUARIO_AUTORIZADO_SDA, ID_AREA_SDA],
    );

    // 2. secretario_demo recibe responsabilidad temporal con facultaFirma = true pero solo para 'RD' (no 'MEM')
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

    // Tokens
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
    const tokenPersonal = firmarTokenAcceso({
      sub: ID_USUARIO_EXTERNO,
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
      tv: 1,
      secreto: JWT_SECRET,
    });

    const storageLocal = new MemorandoStorageService(undefined, {
      dirBase: dirStorageTemp,
      soloLocal: true,
    });
    const app = construirApp(pool, {
      memorandosOptions: {
        storage: storageLocal,
        ahora: () => new Date('2026-11-20T19:00:00Z'),
      },
    });

    // -------------------------------------------------------------------------
    // T1: Creación de borrador mantiene sigla_emisor y numeración estrictamente NULL
    // -------------------------------------------------------------------------
    const resCrear = await request(app)
      .post('/api/v1/documentos/memorandos/borradores')
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .send({
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_CI,
        asunto: 'Memorando piloto 5C.2 — Programación de certificación académica',
        cuerpo:
          'Por medio del presente documento se coordina el cronograma oficial de evaluaciones de suficiencia académica para el periodo 2026-II entre la Subdirección Académica y el Centro de Idiomas.',
        referencia: 'Oficio N.° 019-2026-IESTP-SUIZA/SDA',
        remitente_cargo: 'Subdirector Académico',
        remitente_nombre: 'Mg. Juan Pérez Calderón',
        destinatario_cargo: 'Coordinadora del Centro de Idiomas',
        destinatario_nombre: 'Lic. María Rojas Meléndez',
      });

    afirmar('T1.1: Creación de borrador exitosa (HTTP 201)', resCrear.status === 201, `Status: ${resCrear.status}`);
    const docId = resCrear.body.memorando?.documento_interno_id as string;
    const shaBorrador = resCrear.body.memorando?.sha256_preliminar as string;

    const resDbBorrador = await pool.query(
      `SELECT estado, sigla_emisor, anio_fiscal, numero_documento, numero_correlativo, emitido_por, emitido_en, cvd
         FROM sigd_doc.documento_interno
        WHERE documento_interno_id = $1::uuid`,
      [docId],
    );
    const filaB = resDbBorrador.rows[0];
    afirmar(
      'T1.2: BORRADOR mantiene sigla_emisor, anio_fiscal, numero, correlativo, emisión y cvd en NULL en BD',
      filaB?.estado === 'BORRADOR' &&
        filaB?.sigla_emisor === null &&
        filaB?.anio_fiscal === null &&
        filaB?.numero_documento === null &&
        filaB?.numero_correlativo === null &&
        filaB?.emitido_por === null &&
        filaB?.emitido_en === null &&
        filaB?.cvd === null,
      JSON.stringify(filaB),
    );

    // -------------------------------------------------------------------------
    // T2: Bloqueo por sigla pendiente de aprobación (aprobado_oficial = false)
    // -------------------------------------------------------------------------
    const resCapNoAprobada = await request(app)
      .get(`/api/v1/documentos/memorandos/capacidades?area_id=${ID_AREA_SDA}`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`);
    afirmar(
      'T2.1: Capacidades reflejan bloqueo por gobernanza mientras aprobado_oficial = false',
      resCapNoAprobada.status === 200 &&
        resCapNoAprobada.body.puede_preparar_firma === true &&
        resCapNoAprobada.body.sigla_aprobada_oficial === false &&
        resCapNoAprobada.body.bloqueado_por_gobernanza === true,
      JSON.stringify(resCapNoAprobada.body),
    );

    const resBloqSigla = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'idem-t2-sigla-no-aprobada')
      .send({ confirmar_numeracion: true, sha256_esperado: shaBorrador });

    afirmar(
      'T2.2: Bloquea preparación para firma si sigla tiene aprobado_oficial = false (HTTP 422)',
      resBloqSigla.status === 422 && resBloqSigla.body.code === 'SIGLA_PENDIENTE_APROBACION_OFICIAL',
      `Status: ${resBloqSigla.status}, code: ${resBloqSigla.body?.code}`,
    );

    const resSecTrasBloq = await pool.query<{ ultimo_correlativo: number }>(
      `SELECT ultimo_correlativo FROM sigd_doc.secuencia_documental_unidad WHERE area_id = $1::uuid AND tipo_documental_id = $2::uuid`,
      [ID_AREA_SDA, UUID_MEM_TIPO_DOCUMENTO],
    );
    afirmar(
      'T2.3: No consume correlativo cuando la sigla no está aprobada',
      (resSecTrasBloq.rows[0]?.ultimo_correlativo ?? 0) === 0,
      `ultimo_correlativo: ${resSecTrasBloq.rows[0]?.ultimo_correlativo ?? 0}`,
    );

    // Aprobación sintética EXCLUSIVA en sigd_test_5c2_isolated para validar flujo completo
    await pool.query(
      `UPDATE sigd_doc.sigla_documental_area
          SET aprobado_oficial = true, observaciones = 'Aprobación sintética aislada test 5C.2'
        WHERE area_id = $1::uuid`,
      [ID_AREA_SDA],
    );

    // -------------------------------------------------------------------------
    // T3-T6: Autorización institucional estricta (Fail-Closed)
    // -------------------------------------------------------------------------
    const resExt = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenPersonal}`)
      .set('Idempotency-Key', 'idem-t3-ext')
      .send({ confirmar_numeracion: true });
    afirmar('T3: Rechaza usuario externo/PERSONAL (HTTP 403)', resExt.status === 403, `Status: ${resExt.status}`);

    const resRedactorSinFirma = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .set('Idempotency-Key', 'idem-t4-redactor')
      .send({ confirmar_numeracion: true });
    afirmar(
      'T4: Bloquea funcionario redactor de la misma área sin facultad de firma (HTTP 403)',
      resRedactorSinFirma.status === 403 && resRedactorSinFirma.body.code === 'SIN_COMPETENCIA_FIRMA_UNIDAD',
      `Status: ${resRedactorSinFirma.status}, code: ${resRedactorSinFirma.body?.code}`,
    );

    const resDirectorOtraArea = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenDirectorDir}`)
      .set('Idempotency-Key', 'idem-t5-otra-area')
      .send({ confirmar_numeracion: true });
    afirmar(
      'T5: Bloquea DIRECTOR de unidad ajena sin competencia sobre SDA (HTTP 403)',
      resDirectorOtraArea.status === 403 && resDirectorOtraArea.body.code === 'SIN_COMPETENCIA_FIRMA_UNIDAD',
      `Status: ${resDirectorOtraArea.status}, code: ${resDirectorOtraArea.body?.code}`,
    );

    const resTipoExcluido = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenSecretarioSda}`)
      .set('Idempotency-Key', 'idem-t6-otro-tipo')
      .send({ confirmar_numeracion: true });
    afirmar(
      'T6: Bloquea funcionario con facultad limitada a RD (excluye MEM) (HTTP 403)',
      resTipoExcluido.status === 403 && resTipoExcluido.body.code === 'SIN_COMPETENCIA_FIRMA_UNIDAD',
      `Status: ${resTipoExcluido.status}, code: ${resTipoExcluido.body?.code}`,
    );

    // -------------------------------------------------------------------------
    // T7: Transición válida BORRADOR -> PENDIENTE_FIRMA
    // -------------------------------------------------------------------------
    const claveIdemT7 = 'idem-t7-preparar-valido';
    const resPreparar = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', claveIdemT7)
      .send({ confirmar_numeracion: true, sha256_esperado: shaBorrador });

    afirmar(
      'T7.1: Transición BORRADOR -> PENDIENTE_FIRMA exitosa (HTTP 200)',
      resPreparar.status === 200 &&
        resPreparar.body.idempotente === false &&
        resPreparar.body.memorando?.estado === 'PENDIENTE_FIRMA',
      `Status: ${resPreparar.status}, body: ${JSON.stringify(resPreparar.body)}`,
    );

    const memoPrep = resPreparar.body.memorando;
    afirmar(
      'T7.2: Asigna correlativo 1 y formato oficial MEMORANDO N.º 000001-2026-IESTP-SUIZA/SDA',
      memoPrep?.numero_correlativo === 1 &&
        memoPrep?.anio_fiscal === 2026 &&
        memoPrep?.sigla_emisor === 'SDA' &&
        memoPrep?.numero_documento === 'MEMORANDO N.º 000001-2026-IESTP-SUIZA/SDA',
      JSON.stringify({ corr: memoPrep?.numero_correlativo, num: memoPrep?.numero_documento }),
    );
    afirmar(
      'T7.3: Mantiene sin firma física, sin emisión oficial ni CVD público',
      memoPrep?.firmado_en === null &&
        memoPrep?.emitido_en === null &&
        memoPrep?.emitido_por === null &&
        memoPrep?.cvd === null,
      JSON.stringify({ firmado: memoPrep?.firmado_en, emitido: memoPrep?.emitido_en, cvd: memoPrep?.cvd }),
    );

    // -------------------------------------------------------------------------
    // T8: Consistencia de PDF preparado congelado y verificación SHA-256
    // -------------------------------------------------------------------------
    const resPdfPrep = await request(app)
      .get(`/api/v1/documentos/memorandos/${docId}/pdf-preparado`)
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .responseType('blob');

    const pdfBuf: Buffer = resPdfPrep.body;
    const shaPdfCalculado = crypto.createHash('sha256').update(pdfBuf).digest('hex');

    afirmar(
      'T8.1: PDF preparado descargable (HTTP 200, application/pdf, %PDF-)',
      resPdfPrep.status === 200 &&
        resPdfPrep.headers['content-type']?.includes('application/pdf') &&
        pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-',
      `Status: ${resPdfPrep.status}, size: ${pdfBuf?.length}`,
    );
    afirmar(
      'T8.2: SHA-256 del PDF preparado coincide exactamente con sha256_preliminar en BD y header X-Content-SHA256',
      shaPdfCalculado === memoPrep.sha256_preliminar &&
        resPdfPrep.headers['x-content-sha256'] === shaPdfCalculado,
      `Calc: ${shaPdfCalculado} vs BD: ${memoPrep.sha256_preliminar}`,
    );

    // Prueba de integridad ante manipulación en disco
    const rutaPdfLocal = path.join(dirStorageTemp, 'preparados', docId, 'memorando-preparado.pdf');
    const bytesOriginales = fs.readFileSync(rutaPdfLocal);
    fs.writeFileSync(rutaPdfLocal, Buffer.concat([bytesOriginales, Buffer.from('TAMPER')]));
    const resPdfAlterado = await request(app)
      .get(`/api/v1/documentos/memorandos/${docId}/pdf-preparado`)
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`);
    afirmar(
      'T8.3: Detecta manipulación del PDF congelado y falla cerrado (HTTP 500 INTEGRIDAD_PDF_COMPROMETIDA)',
      resPdfAlterado.status === 500 && resPdfAlterado.body.code === 'INTEGRIDAD_PDF_COMPROMETIDA',
      `Status: ${resPdfAlterado.status}, code: ${resPdfAlterado.body?.code}`,
    );
    // Restaurar archivo sano
    fs.writeFileSync(rutaPdfLocal, bytesOriginales);

    // -------------------------------------------------------------------------
    // T9: Idempotencia HTTP real y rechazo de payload distinto con misma clave
    // -------------------------------------------------------------------------
    const resRetry = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', claveIdemT7)
      .send({ confirmar_numeracion: true, sha256_esperado: shaBorrador });

    afirmar(
      'T9.1: Reintento con misma clave y mismo payload retorna HTTP 200 idempotente con mismo número',
      resRetry.status === 200 &&
        resRetry.body.idempotente === true &&
        resRetry.body.memorando?.numero_documento === 'MEMORANDO N.º 000001-2026-IESTP-SUIZA/SDA',
      `Status: ${resRetry.status}, idem: ${resRetry.body?.idempotente}`,
    );

    const resSecTrasRetry = await pool.query<{ ultimo_correlativo: number }>(
      `SELECT ultimo_correlativo FROM sigd_doc.secuencia_documental_unidad WHERE area_id = $1::uuid AND tipo_documental_id = $2::uuid`,
      [ID_AREA_SDA, UUID_MEM_TIPO_DOCUMENTO],
    );
    afirmar(
      'T9.2: Reintento idempotente NO incrementa el correlativo (permanece en 1)',
      resSecTrasRetry.rows[0]?.ultimo_correlativo === 1,
      `ultimo_correlativo: ${resSecTrasRetry.rows[0]?.ultimo_correlativo}`,
    );

    const resDiffPayload = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', claveIdemT7)
      .send({ confirmar_numeracion: true, sha256_esperado: '0'.repeat(64) });
    afirmar(
      'T9.3: Rechaza payload diferente con misma Idempotency-Key (HTTP 409 CLAVE_IDEMPOTENCIA_REUTILIZADA)',
      resDiffPayload.status === 409 && resDiffPayload.body.code === 'CLAVE_IDEMPOTENCIA_REUTILIZADA',
      `Status: ${resDiffPayload.status}, code: ${resDiffPayload.body?.code}`,
    );

    // -------------------------------------------------------------------------
    // T10: Imposibilidad de alterar documento congelado
    // -------------------------------------------------------------------------
    const resEditCongelado = await request(app)
      .put(`/api/v1/documentos/memorandos/borradores/${docId}`)
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .send({ asunto: 'Intento de alteración post-numeración' });
    afirmar(
      'T10.1: Impide modificar borrador congelado en PENDIENTE_FIRMA (HTTP 409)',
      resEditCongelado.status === 409 && resEditCongelado.body.code === 'DOCUMENTO_CONGELADO_NO_EDITABLE',
      `Status: ${resEditCongelado.status}, code: ${resEditCongelado.body?.code}`,
    );

    const resRePreparar = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'idem-nueva-sobre-pendiente')
      .send({ confirmar_numeracion: true });
    afirmar(
      'T10.2: Impide re-preparar un documento ya en PENDIENTE_FIRMA con nueva clave (HTTP 409)',
      resRePreparar.status === 409 && resRePreparar.body.code === 'TRANSICION_ESTADO_INVALIDA',
      `Status: ${resRePreparar.status}, code: ${resRePreparar.body?.code}`,
    );

    // -------------------------------------------------------------------------
    // T11: Concurrencia real de numeración (5 solicitudes simultáneas)
    // -------------------------------------------------------------------------
    const idsConcurrencia: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const r = await request(app)
        .post('/api/v1/documentos/memorandos/borradores')
        .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
        .send({
          area_emisora_id: ID_AREA_SDA,
          area_destinataria_id: ID_AREA_CI,
          asunto: `Memorando concurrente #${i + 1}`,
          cuerpo: `Contenido formal de prueba de concurrencia número ${i + 1} para validar secuencia atómica sin colisiones.`,
        });
      idsConcurrencia.push(r.body.memorando.documento_interno_id);
    }

    const resConcurrencia = await Promise.all(
      idsConcurrencia.map((cid, idx) =>
        request(app)
          .post(`/api/v1/documentos/memorandos/borradores/${cid}/preparar-firma`)
          .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
          .set('Idempotency-Key', `idem-conc-${idx}-${Date.now()}`)
          .send({ confirmar_numeracion: true }),
      ),
    );

    const correlativosConc = resConcurrencia
      .map((r) => r.body.memorando?.numero_correlativo as number)
      .sort((a, b) => a - b);
    const todos200 = resConcurrencia.every((r) => r.status === 200);
    const unicos = new Set(correlativosConc);
    afirmar(
      'T11: 5 preparaciones concurrentes asignan correlativos únicos consecutivos [2,3,4,5,6] sin colisiones',
      todos200 && unicos.size === 5 && JSON.stringify(correlativosConc) === '[2,3,4,5,6]',
      `Statuses: ${resConcurrencia.map((r) => r.status).join(',')}, Correlativos: ${JSON.stringify(correlativosConc)}`,
    );

    // -------------------------------------------------------------------------
    // T12: Fallo controlado de almacenamiento S3 + Rollback de correlativo + S3 real en MinIO
    // -------------------------------------------------------------------------
    const resBorrFail = await request(app)
      .post('/api/v1/documentos/memorandos/borradores')
      .set('Authorization', `Bearer ${tokenEspecialistaSda}`)
      .send({
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_CI,
        asunto: 'Memorando para ensayo de fallo controlado S3',
        cuerpo: 'Contenido formal destinado a verificar rollback transaccional ante fallo de repositorio S3.',
      });
    const docIdFail = resBorrFail.body.memorando.documento_interno_id as string;

    const s3FailingMock = {
      send: async (cmd: unknown) => {
        const nombre = (cmd as { constructor?: { name?: string } })?.constructor?.name ?? '';
        if (nombre === 'GetObjectCommand') {
          const e: Error & { name?: string } = new Error('NoSuchKey');
          e.name = 'NoSuchKey';
          throw e;
        }
        if (nombre === 'HeadObjectCommand') {
          const e: Error & { name?: string } = new Error('NotFound');
          e.name = 'NotFound';
          throw e;
        }
        if (nombre === 'PutObjectCommand') {
          throw new Error('ECONNREFUSED simulated MinIO outage');
        }
        return {};
      },
    } as unknown as S3Client;

    const storageConFalloS3 = new MemorandoStorageService(s3FailingMock, {
      dirBase: dirStorageTemp,
    });
    const appFalloStorage = construirApp(pool, {
      memorandosOptions: {
        storage: storageConFalloS3,
        ahora: () => new Date('2026-11-20T19:00:00Z'),
      },
    });

    const resPrepFail = await request(appFalloStorage)
      .post(`/api/v1/documentos/memorandos/borradores/${docIdFail}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'idem-fail-storage-s3')
      .send({ confirmar_numeracion: true });

    afirmar(
      'T12.1: Fallo controlado de S3 retorna HTTP 503 ERROR_ALMACENAMIENTO_S3 sin silencio',
      resPrepFail.status === 503 && resPrepFail.body.code === 'ERROR_ALMACENAMIENTO_S3',
      `Status: ${resPrepFail.status}, code: ${resPrepFail.body?.code}`,
    );

    const resDocPostFail = await pool.query<{ estado: string; numero_documento: string | null }>(
      `SELECT estado, numero_documento FROM sigd_doc.documento_interno WHERE documento_interno_id = $1::uuid`,
      [docIdFail],
    );
    const resSecPostFail = await pool.query<{ ultimo_correlativo: number }>(
      `SELECT ultimo_correlativo FROM sigd_doc.secuencia_documental_unidad WHERE area_id = $1::uuid AND tipo_documental_id = $2::uuid`,
      [ID_AREA_SDA, UUID_MEM_TIPO_DOCUMENTO],
    );
    afirmar(
      'T12.2: Rollback atómico ante fallo de almacenamiento revierte estado a BORRADOR y revierte correlativo a 6',
      resDocPostFail.rows[0]?.estado === 'BORRADOR' &&
        resDocPostFail.rows[0]?.numero_documento === null &&
        resSecPostFail.rows[0]?.ultimo_correlativo === 6,
      `estado=${resDocPostFail.rows[0]?.estado}, corr=${resSecPostFail.rows[0]?.ultimo_correlativo}`,
    );

    // Prueba real contra MinIO en desarrollo (sigd_minio en 127.0.0.1:9000)
    const cfgS3 = obtenerConfiguracionS3();
    const s3Real = new S3Client({
      endpoint: cfgS3.endpoint,
      region: cfgS3.region,
      credentials: { accessKeyId: cfgS3.accessKey, secretAccessKey: cfgS3.secretKey },
      forcePathStyle: cfgS3.forcePathStyle,
    });
    const storageMinioReal = new MemorandoStorageService(s3Real, { dirBase: dirStorageTemp });
    const appMinioReal = construirApp(pool, {
      memorandosOptions: {
        storage: storageMinioReal,
        ahora: () => new Date('2026-11-20T19:00:00Z'),
      },
    });

    const resPrepMinio = await request(appMinioReal)
      .post(`/api/v1/documentos/memorandos/borradores/${docIdFail}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenAutorizadoSda}`)
      .set('Idempotency-Key', 'idem-minio-real-ok')
      .send({ confirmar_numeracion: true });

    const s3KeyPdf = `documentos-internos/preparados/${docIdFail}/memorando-preparado.pdf`;
    const s3KeyJson = `documentos-internos/preparados/${docIdFail}/contenido-congelado.json`;
    const s3KeyBorr = `documentos-internos/borradores/${docIdFail}.json`;
    keysS3Limpiar.push(s3KeyPdf, s3KeyJson, s3KeyBorr);

    const headPdfMinio = await s3Real
      .send(new HeadObjectCommand({ Bucket: cfgS3.bucket, Key: s3KeyPdf }))
      .then((r) => ({ ok: true, len: r.ContentLength ?? 0 }))
      .catch(() => ({ ok: false, len: 0 }));

    afirmar(
      'T12.3: Persistencia dual real en MinIO S3 (sigd-expedientes) y transición exitosa al correlativo 7',
      resPrepMinio.status === 200 &&
        resPrepMinio.body.memorando?.numero_correlativo === 7 &&
        headPdfMinio.ok &&
        headPdfMinio.len > 10000,
      `Status=${resPrepMinio.status}, minioHead=${JSON.stringify(headPdfMinio)}`,
    );

    // -------------------------------------------------------------------------
    // T13: Conservación de documentos históricos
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
    const histFinal = resHistFin.rows[0];
    afirmar(
      'T13: Conservación íntegra de expedientes, resoluciones y firmas históricas',
      histInicial.expedientes === histFinal.expedientes &&
        histInicial.resoluciones === histFinal.resoluciones &&
        histInicial.firmas === histFinal.firmas,
      `Ini=${JSON.stringify(histInicial)} vs Fin=${JSON.stringify(histFinal)}`,
    );

    console.log('\n------------------------------------------------------------------------');
    const exitosas = resultados.filter((r) => r.exito).length;
    const fallidas = resultados.filter((r) => !r.exito).length;
    console.log(`TOTAL PRUEBAS 5C.2: ${resultados.length} | PASARON: ${exitosas} | FALLARON: ${fallidas}`);
    console.log('------------------------------------------------------------------------');
    if (fallidas > 0) {
      process.exitCode = 1;
    }
  } finally {
    // Limpiar objetos de prueba creados en MinIO
    if (keysS3Limpiar.length > 0) {
      try {
        const cfgS3 = obtenerConfiguracionS3();
        const s3Clean = new S3Client({
          endpoint: cfgS3.endpoint,
          region: cfgS3.region,
          credentials: { accessKeyId: cfgS3.accessKey, secretAccessKey: cfgS3.secretKey },
          forcePathStyle: cfgS3.forcePathStyle,
        });
        for (const k of keysS3Limpiar) {
          await s3Clean.send(new DeleteObjectCommand({ Bucket: cfgS3.bucket, Key: k })).catch(() => undefined);
        }
      } catch {
        // Ignorar en limpieza
      }
    }
    fs.rmSync(dirStorageTemp, { recursive: true, force: true });
    await pool.end();
  }
}

ejecutarSuiteFase5C2().catch((err) => {
  console.error('ERROR CATASTRÓFICO EN SUITE 5C.2:', err);
  process.exit(1);
});
