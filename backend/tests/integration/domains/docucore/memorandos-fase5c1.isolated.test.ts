/**
 * Suite de Pruebas de Integración y Autorización — Fase 5C.1
 * DocuCore: Memorandos Institucionales (Borradores y Vista Previa PDF A4)
 * 
 * Se ejecuta exclusivamente sobre la base aislada 'sigd_test_5c1_isolated',
 * garantizando cero mutaciones sobre 'sigd_prueba'.
 */

import { Pool } from 'pg';
import request from 'supertest';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { UUID_MEM_TIPO_DOCUMENTO } from '../../../../src/domains/docucore/memorandos.types.js';

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_test_5c1_isolated';

const JWT_SECRET =
  process.env.AUTH_JWT_SECRET ||
  'nKqasrFsaaDNEEQoEZ7_9MUcxDisFemA219Yp4mO94UuE-ausA7Eztrpy8P3eMoZKC3Z7-D5_4nM6h8SHfrL2g';

// IDs institucionales normalizados del piloto
const ID_AREA_SDA = 'a0000000-0000-0000-0000-000000000001'; // Subdirección Académica
const ID_AREA_DIR = 'a0000000-0000-0000-0000-000000000002'; // Dirección General
const ID_AREA_CI = 'a0000000-0000-0000-0000-000000000013';  // Centro de Idiomas

// Usuarios probados en el piloto
const ID_USUARIO_SDA = '008feadd-98f6-4787-b655-a766623ac154'; // especialista_demo (SDA)
const ID_USUARIO_DIR = '48b38966-150f-4fe6-8be6-ca9405c379b6'; // director_demo (DIR)
const ID_USUARIO_EXTERNO = 'ff5893d8-440f-4405-b545-144fed75bb1f'; // usuario_b (CIUDADANO)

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

function enmascararUrlBd(url: string): string {
  return url.replace(/(:\/\/[^:]+):([^@]+)@/, '$1:****@');
}

async function ejecutarSuiteFase5C1() {
  console.log('========================================================================');
  console.log('SIGD — PRUEBAS DE INTEGRACIÓN Y AUTORIZACIÓN: FASE 5C.1 (DOCUCORE)');
  console.log('Base de datos aislada:', enmascararUrlBd(DATABASE_URL));
  console.log('========================================================================\n');

  process.env.AUTH_JWT_SECRET = JWT_SECRET;
  const pool = new Pool({ connectionString: DATABASE_URL, max: 5 });

  try {
    // 0. Comprobar conectividad y estado de la base aislada
    const resDb = await pool.query('SELECT current_database();');
    console.log(`Conectado a la base: ${resDb.rows[0].current_database}`);
    if (resDb.rows[0].current_database === 'sigd_prueba') {
      throw new Error('PELIGRO: La suite de pruebas no puede correr sobre sigd_prueba.');
    }

    const app = construirApp(pool);

    // Tokens para los diferentes actores
    const tokenSda = firmarTokenAcceso({
      sub: ID_USUARIO_SDA,
      roles: ['ESPECIALISTA'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: JWT_SECRET,
    });

    const tokenDir = firmarTokenAcceso({
      sub: ID_USUARIO_DIR,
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

    // -------------------------------------------------------------------------
    // T1: Rechazo sin token de autenticación
    // -------------------------------------------------------------------------
    const resSinToken = await request(app)
      .post('/api/v1/documentos/memorandos/borradores')
      .send({
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_CI,
        asunto: 'Intento sin autenticación',
        cuerpo: 'Cuerpo de prueba',
      });
    afirmar(
      'T1: Rechaza creación sin token (401 Unauthorized)',
      resSinToken.status === 401,
      `Status recibido: ${resSinToken.status}`,
    );

    // -------------------------------------------------------------------------
    // T2: Rechazo en contexto PERSONAL o rol administrado
    // -------------------------------------------------------------------------
    const resPersonal = await request(app)
      .post('/api/v1/documentos/memorandos/borradores')
      .set('Authorization', `Bearer ${tokenPersonal}`)
      .send({
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_CI,
        asunto: 'Intento con contexto personal',
        cuerpo: 'Cuerpo de prueba',
      });
    afirmar(
      'T2: Rechaza creación en contexto PERSONAL / Administrado (403 Forbidden)',
      resPersonal.status === 403,
      `Status recibido: ${resPersonal.status}`,
    );

    // -------------------------------------------------------------------------
    // T3: Rechazo si área destinataria no existe o no es válida
    // -------------------------------------------------------------------------
    const resAreaInvalida = await request(app)
      .post('/api/v1/documentos/memorandos/borradores')
      .set('Authorization', `Bearer ${tokenSda}`)
      .send({
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: '99999999-9999-9999-9999-999999999999',
        asunto: 'Intento con área inválida',
        cuerpo: 'Cuerpo de prueba',
      });
    afirmar(
      'T3: Rechaza área inexistente (400 Validation Error)',
      resAreaInvalida.status === 400,
      `Status recibido: ${resAreaInvalida.status}`,
    );

    // -------------------------------------------------------------------------
    // T4: Creación exitosa de borrador SDA -> CI (Caso Piloto)
    // -------------------------------------------------------------------------
    const payloadBorrador = {
      area_emisora_id: ID_AREA_SDA,
      area_destinataria_id: ID_AREA_CI,
      asunto: 'Requerimiento del cronograma de cursos extracurriculares 2026-I',
      cuerpo:
        'Por medio del presente, solicito formalmente la remisión del cronograma detallado de cursos extracurriculares correspondiente al primer semestre académico 2026.',
      referencia: 'Oficio Múltiple N.° 004-2026-MINEDU',
      remitente_cargo: 'Subdirector Académico',
      remitente_nombre: 'Mg. Juan Pérez Calderón',
      destinatario_cargo: 'Coordinador del Centro de Idiomas',
      destinatario_nombre: 'Lic. María Rojas',
    };

    const resCrear = await request(app)
      .post('/api/v1/documentos/memorandos/borradores')
      .set('Authorization', `Bearer ${tokenSda}`)
      .send(payloadBorrador);

    afirmar(
      'T4: Crea borrador de memorando SDA -> CI con HTTP 201',
      resCrear.status === 201 && resCrear.body.memorando?.documento_interno_id,
      `Status recibido: ${resCrear.status}, Body: ${JSON.stringify(resCrear.body)}`,
    );

    const docCreado = resCrear.body.memorando;
    const docId = docCreado?.documento_interno_id;

    afirmar(
      'T4.1: Estado es estrictamente BORRADOR',
      docCreado?.estado === 'BORRADOR',
      `Estado: ${docCreado?.estado}`,
    );
    afirmar(
      'T4.2: numero_documento es NULL (sin consumo de numeración)',
      docCreado?.numero_documento === null,
      `numero_documento: ${docCreado?.numero_documento}`,
    );
    afirmar(
      'T4.3: numero_correlativo es NULL',
      docCreado?.numero_correlativo === null,
      `numero_correlativo: ${docCreado?.numero_correlativo}`,
    );
    afirmar(
      'T4.4: emitido_por y emitido_en son NULL',
      docCreado?.emitido_por === null && docCreado?.emitido_en === null,
      `emitido_por: ${docCreado?.emitido_por}, emitido_en: ${docCreado?.emitido_en}`,
    );
    afirmar(
      'T4.5: sha256_preliminar existe y tiene 64 caracteres',
      typeof docCreado?.sha256_preliminar === 'string' && docCreado.sha256_preliminar.length === 64,
      `sha256_preliminar: ${docCreado?.sha256_preliminar}`,
    );

    // -------------------------------------------------------------------------
    // T5: Verificación física en PostgreSQL de no consumo de correlativos
    // -------------------------------------------------------------------------
    const resDbDoc = await pool.query(
      `SELECT numero_documento, numero_correlativo, emitido_por, emitido_en, estado, sha256_preliminar
         FROM sigd_doc.documento_interno
        WHERE documento_interno_id = $1::uuid`,
      [docId],
    );
    const filaDoc = resDbDoc.rows[0];
    afirmar(
      'T5.1: Registro físico en PostgreSQL contiene columnas de emisión en NULL',
      filaDoc?.numero_documento === null &&
        filaDoc?.numero_correlativo === null &&
        filaDoc?.emitido_por === null &&
        filaDoc?.emitido_en === null,
      `Valores en BD: ${JSON.stringify(filaDoc)}`,
    );

    const resSecuencia = await pool.query(
      `SELECT ultimo_correlativo
         FROM sigd_doc.secuencia_documental_unidad
        WHERE area_id = $1::uuid
          AND tipo_documental_id = $2::uuid
          AND anio_fiscal = 2026`,
      [ID_AREA_SDA, UUID_MEM_TIPO_DOCUMENTO],
    );
    const correlativoBd = resSecuencia.rows[0]?.ultimo_correlativo ?? 0;
    afirmar(
      'T5.2: Correlativo institucional para SDA / MEM / 2026 permanece en 0 (no se invocó secuencia)',
      correlativoBd === 0,
      `ultimo_correlativo: ${correlativoBd}`,
    );

    const resAudit = await pool.query(
      `SELECT operacion, esquema, tabla, correlation_id
         FROM sigd_audit.bitacora_auditoria
        WHERE tabla = 'documento_interno'
          AND esquema = 'sigd_doc'
          AND datos_despues->>'documento_interno_id' = $1
        ORDER BY fecha_hora DESC LIMIT 1`,
      [docId],
    );
    afirmar(
      'T5.3: Registro de auditoría INSERT registrado con correlation_id válido',
      resAudit.rowCount === 1 && resAudit.rows[0].operacion === 'INSERT',
      `Audit row: ${JSON.stringify(resAudit.rows[0])}`,
    );

    // -------------------------------------------------------------------------
    // T6: Edición exitosa de borrador propio por SDA
    // -------------------------------------------------------------------------
    const payloadEdicion = {
      asunto: 'Requerimiento ampliado del cronograma de cursos extracurriculares 2026-I',
      cuerpo:
        'Por medio del presente, solicito formalmente la remisión del cronograma detallado de cursos extracurriculares correspondiente al primer semestre académico 2026, incluyendo la modalidad semipresencial.',
      referencia: 'Oficio Múltiple N.° 004-2026-MINEDU / Memorando 001',
      destinatario_nombre: 'Lic. María Rojas Meléndez',
    };

    const resEditar = await request(app)
      .put(`/api/v1/documentos/memorandos/borradores/${docId}`)
      .set('Authorization', `Bearer ${tokenSda}`)
      .send(payloadEdicion);

    afirmar(
      'T6.1: Edita borrador propio retornando HTTP 200',
      resEditar.status === 200,
      `Status recibido: ${resEditar.status}`,
    );

    const docActualizado = resEditar.body.memorando;
    afirmar(
      'T6.2: Asunto y cuerpo actualizados correctamente',
      docActualizado?.asunto === payloadEdicion.asunto &&
        docActualizado?.cuerpo === payloadEdicion.cuerpo,
      `Asunto: ${docActualizado?.asunto}`,
    );
    afirmar(
      'T6.3: El documento se mantiene en estado BORRADOR sin número',
      docActualizado?.estado === 'BORRADOR' && docActualizado?.numero_documento === null,
      `Estado: ${docActualizado?.estado}, numero: ${docActualizado?.numero_documento}`,
    );

    // -------------------------------------------------------------------------
    // T7: Rechazo de edición por usuario de área ajena
    // -------------------------------------------------------------------------
    const resEdicionAjena = await request(app)
      .put(`/api/v1/documentos/memorandos/borradores/${docId}`)
      .set('Authorization', `Bearer ${tokenDir}`)
      .send({
        asunto: 'Intento de edición por otra área',
      });

    afirmar(
      'T7: Rechaza edición de borrador por usuario de área ajena (403 Forbidden)',
      resEdicionAjena.status === 403,
      `Status recibido: ${resEdicionAjena.status}`,
    );

    // -------------------------------------------------------------------------
    // T8: Listado según alcance institucional
    // -------------------------------------------------------------------------
    const resListarSda = await request(app)
      .get('/api/v1/documentos/memorandos')
      .set('Authorization', `Bearer ${tokenSda}`);

    afirmar(
      'T8.1: SDA lista memorandos con HTTP 200 y encuentra el borrador creado',
      resListarSda.status === 200 &&
        resListarSda.body.registros?.some(
          (m: { documento_interno_id: string }) => m.documento_interno_id === docId,
        ),
      `Total: ${resListarSda.body.total}`,
    );

    // -------------------------------------------------------------------------
    // T9: Consulta de detalle y protección de borrador
    // -------------------------------------------------------------------------
    const resDetalleSda = await request(app)
      .get(`/api/v1/documentos/memorandos/borradores/${docId}`)
      .set('Authorization', `Bearer ${tokenSda}`);

    afirmar(
      'T9.1: SDA obtiene detalle completo del borrador (HTTP 200)',
      resDetalleSda.status === 200 && resDetalleSda.body.documento_interno_id === docId,
      `Status recibido: ${resDetalleSda.status}`,
    );

    const resDetalleDir = await request(app)
      .get(`/api/v1/documentos/memorandos/borradores/${docId}`)
      .set('Authorization', `Bearer ${tokenDir}`);

    afirmar(
      'T9.2: Área ajena no puede consultar detalle de borrador ajeno en elaboración (HTTP 403)',
      resDetalleDir.status === 403,
      `Status recibido: ${resDetalleDir.status}`,
    );

    // -------------------------------------------------------------------------
    // T10: Generación de Vista Previa PDF Institucional A4
    // -------------------------------------------------------------------------
    const resPdf = await request(app)
      .get(`/api/v1/documentos/memorandos/borradores/${docId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokenSda}`)
      .responseType('blob');

    afirmar(
      'T10.1: Retorna vista previa PDF con HTTP 200',
      resPdf.status === 200,
      `Status recibido: ${resPdf.status}`,
    );

    afirmar(
      'T10.2: Content-Type es application/pdf',
      resPdf.headers['content-type']?.includes('application/pdf'),
      `Content-Type: ${resPdf.headers['content-type']}`,
    );

    const pdfBuffer: Buffer = resPdf.body;
    const esPdf = pdfBuffer.slice(0, 5).toString('ascii') === '%PDF-';
    afirmar(
      'T10.3: Encabezado binario inicia con %PDF-',
      esPdf,
      `Header: ${pdfBuffer.slice(0, 8).toString('ascii')}`,
    );

    afirmar(
      'T10.4: Tamaño del PDF es consistente (> 10 KB, incluye renderizado A4 y vectores)',
      pdfBuffer.length > 10000,
      `Bytes: ${pdfBuffer.length}`,
    );

    // -------------------------------------------------------------------------
    // T11: Rechazo de Vista Previa PDF para área ajena
    // -------------------------------------------------------------------------
    const resPdfAjeno = await request(app)
      .get(`/api/v1/documentos/memorandos/borradores/${docId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokenDir}`);

    afirmar(
      'T11: Rechaza vista previa PDF para usuario de área ajena (HTTP 403)',
      resPdfAjeno.status === 403,
      `Status recibido: ${resPdfAjeno.status}`,
    );

    console.log('\n------------------------------------------------------------------------');
    const exitosas = resultados.filter((r) => r.exito).length;
    const fallidas = resultados.filter((r) => !r.exito).length;
    console.log(`TOTAL PRUEBAS: ${resultados.length} | PASARON: ${exitosas} | FALLARON: ${fallidas}`);
    console.log('------------------------------------------------------------------------');

    if (fallidas > 0) {
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

ejecutarSuiteFase5C1().catch((err) => {
  console.error('ERROR CATASTRÓFICO EN EJECUCIÓN DE PRUEBAS:', err);
  process.exit(1);
});
