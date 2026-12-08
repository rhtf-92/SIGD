/**
 * Suite Integral E2E — Bloque 5A: Certificado de Estudios (TUPA `p4-fila-06`)
 * e Integración Documental Académica en `sigd_lab`.
 *
 * REGLAS:
 * - Exclusiva en `sigd_lab`. JAMÁS modifica `sigd_prueba` ni organigrama/TUPA.
 * - Respeta WORM en RutaDoc (`movimiento_tramite` / `documento_interno_actuacion_vinculo`).
 * - Cierra `pool` y `cerrarRecursosApp(app)` sin `process.exit(0)`.
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';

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
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM public.sigd_migraciones);',
    ],
    { encoding: 'utf8' },
  ).trim();
}

async function crearPdfSimpleB64(texto: string): Promise<string> {
  const doc = await PDFDocument.create();
  const pg = doc.addPage([595, 842]);
  const f = await doc.embedFont(StandardFonts.Helvetica);
  pg.drawText(texto, { x: 50, y: 760, size: 12, font: f });
  return Buffer.from(await doc.save()).toString('base64');
}

async function loginLab(
  app: ReturnType<typeof construirApp>,
  identificador: string,
  password: string,
  contexto: 'INSTITUCIONAL' | 'PERSONAL',
  ip: string,
): Promise<{ token: string; usuarioId: string }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ identificador, password, contexto });
  if (res.status !== 200 || !res.body?.accessToken) {
    throw new Error(`Fallo login ${identificador}: HTTP ${res.status} ${JSON.stringify(res.body)}`);
  }
  return {
    token: res.body.accessToken as string,
    usuarioId: res.body.usuario?.id as string,
  };
}

async function ejecutar(): Promise<void> {
  cargarYValidarEntornoLab();
  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const app = construirApp(pool, busSse);

  const snapshotAntes = leerSnapshotSigdPrueba();

  try {
    console.log('\n===========================================================================');
    console.log(' SIGD — BLOQUE 5A: CERTIFICADO DE ESTUDIOS Y DATOS ACADÉMICOS (sigd_lab)');
    console.log('===========================================================================\n');

    // 0. Verificar M70, políticas SEC_ACAD sin firma y plantillas existentes intactas
    const m70Res = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.sigd_migraciones WHERE nombre_script = '70_sigd_lab_certificado_estudios.sql'`,
    );
    const certTipoRes = await pool.query<{ aprobado_oficial: boolean; plantilla_codigo: string }>(
      `SELECT aprobado_oficial, plantilla_codigo FROM sigd_doc.configuracion_tipo_documento WHERE codigo = 'CERT_ESTUDIOS'`,
    );
    const polSecRes = await pool.query<{ accion: string }>(
      `SELECT pdu.accion FROM sigd_doc.politica_documental_unidad pdu
         JOIN sigd_org.area a ON a.area_id = pdu.area_id
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = pdu.tipo_documental_id
        WHERE a.codigo = 'SEC_ACAD' AND td.codigo = 'CERT_ESTUDIOS' AND pdu.vigente = TRUE`,
    );
    const areaCount = Number((await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_org.area`)).rows[0].c);
    const resAntes = Number((await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_doc.resolucion`)).rows[0].c);
    const firmaAntes = Number((await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento`)).rows[0].c);

    afirmar(
      '0. M70 aplicada en sigd_lab, CERT_ESTUDIOS no oficial, SEC_ACAD solo REDACTAR (sin firma/emisión) y áreas intactas (17)',
      Number(m70Res.rows[0].c) === 1 &&
        certTipoRes.rows[0]?.aprobado_oficial === false &&
        certTipoRes.rows[0]?.plantilla_codigo === 'CERTIFICADO_ESTUDIOS_A4_V1' &&
        polSecRes.rows.length === 1 &&
        polSecRes.rows[0].accion === 'REDACTAR' &&
        areaCount === 17,
      `m70=${m70Res.rows[0].c}, pol=${polSecRes.rows.map((r) => r.accion).join(',')}, areas=${areaCount}`,
    );

    const loginCiud = await loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.97.1.1');
    const loginMesa = await loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.97.1.2');
    const loginTes = await loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.97.1.3');
    const loginSecAcad = await loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.97.1.4');
    const loginDir = await loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.97.1.5');
    const loginPagr = await loginLab(app, 'coord_pagr_lab', process.env.LAB_COORD_PAGR_PASSWORD!, 'INSTITUCIONAL', '10.97.1.6');
    const loginAuditor = await loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.97.1.7');

    // Localizar procedimiento p4-fila-06 y requisito documental
    const procRes = await pool.query<{
      registro_version_id: string;
      sec_acad_id: string;
      id_req_doc: string | null;
    }>(
      `SELECT v.registro_version_id::text,
              (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'SEC_ACAD' LIMIT 1) AS sec_acad_id,
              (SELECT tr.id_requisito::text FROM sigd_doc.tupa_requisito_documental tr
                WHERE (tr.registro_version_id = v.registro_version_id OR tr.id_procedimiento = tp.id_procedimiento)
                  AND tr.tipo_requisito = 'DOCUMENTAL' AND tr.activo = TRUE
                ORDER BY tr.obligatorio DESC, tr.orden ASC LIMIT 1) AS id_req_doc
         FROM sigd_doc.tupa_procedimiento tp
         JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = tp.registro_version_id
        WHERE tp.codigo_ref = 'p4-fila-06'
        LIMIT 1`,
    );
    const metaProc = procRes.rows[0];

    // 1. Ciudadano radica p4-fila-06
    const pdfReq = await crearPdfSimpleB64('Comprobante simulado Bloque 5A');
    const rad = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${loginCiud.token}`)
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '90000010',
        nombres: 'Ciudadano Solicitante',
        apellidoPaterno: '[LABORATORIO]',
        correo: 'ciudadano.lab@sigd-lab.local',
        asunto: 'Certificado de Estudios Superiores [Bloque 5A Lab]',
        registroVersionId: metaProc.registro_version_id,
        programaEstudios: 'Administración de Empresas',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: metaProc.id_req_doc
          ? [
              {
                nombreArchivo: 'comprobante_pago_b5a.pdf',
                mimeType: 'application/pdf',
                base64Content: pdfReq,
                totalPaginas: 1,
                idRequisito: metaProc.id_req_doc,
              },
            ]
          : [],
      });
    const expedienteId = rad.body.expedienteId as string;
    const cut = (rad.body.cut ?? rad.body.codigoExpediente) as string;

    // Antes de pagar: SEC_ACAD no puede preparar borrador (409 PAGO_NO_VALIDADO)
    const prepSinPago = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${expedienteId}/preparar`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({});

    // Tesorería confirma pago
    const ordRes = await pool.query<{ orden_pago_id: string; monto: string }>(
      `SELECT orden_pago_id::text, monto::text FROM sigd_tra.orden_pago WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE' LIMIT 1`,
      [expedienteId],
    );
    const confirmPago = await request(app)
      .post(`/api/v1/tesoreria/ordenes/${ordRes.rows[0].orden_pago_id}/confirmar`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({ metodoPago: 'EFECTIVO', montoRecibido: Number(ordRes.rows[0].monto), referenciaOperacion: `B5A-${cut}` });

    // Ya pagado, pero aún en MP antes de derivar a SEC_ACAD -> debe bloquear con 409 PENDIENTE_RECEPCION_SEC_ACAD
    const prepSinSec = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${expedienteId}/preparar`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({});

    // MP valida requisitos previos y deriva a SEC_ACAD; SEC_ACAD recepciona
    if (metaProc.id_req_doc) {
      await request(app)
        .post(`/api/v1/tramites/expedientes/${expedienteId}/requisitos/${metaProc.id_req_doc}/validar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({ estadoValidacion: 'VALIDADO', observacion: 'Conforme para SEC_ACAD Bloque 5A' });
    }
    const deriv = await request(app)
      .post(`/api/v1/expedientes/${expedienteId}/derivar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({ destinos: [{ area_destino_id: metaProc.sec_acad_id, es_copia: false }], proveido: 'Pase a SEC_ACAD para certificado.' });
    const recep = await request(app)
      .post(`/api/v1/expedientes/${expedienteId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({});

    afirmar(
      '1. Expediente p4-fila-06 radicado, pago validado en Tesorería, bloqueos pre-pago/pre-recepción (409) y recepción SEC_ACAD',
      rad.status === 201 &&
        prepSinPago.status === 409 &&
        confirmPago.status === 200 &&
        prepSinSec.status === 409 &&
        deriv.status === 200 &&
        recep.status === 200,
      `rad=${rad.status}, sinPago=${prepSinPago.status}, pago=${confirmPago.status}, sinSec=${prepSinSec.status}, deriv=${deriv.status}, rec=${recep.status}`,
    );

    // 2. Acceso SEC_ACAD + rechazo unidades ajenas (COORD_PAGR, ciudadano, auditor escritura)
    const ctxSec = await request(app)
      .get(`/api/v1/documentos/certificados-estudios/expediente/${expedienteId}`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`);
    const ctxPagr = await request(app)
      .get(`/api/v1/documentos/certificados-estudios/expediente/${expedienteId}`)
      .set('Authorization', `Bearer ${loginPagr.token}`);
    const ctxCiud = await request(app)
      .get(`/api/v1/documentos/certificados-estudios/expediente/${expedienteId}`)
      .set('Authorization', `Bearer ${loginCiud.token}`);
    const ctxAudGet = await request(app)
      .get(`/api/v1/documentos/certificados-estudios/expediente/${expedienteId}`)
      .set('Authorization', `Bearer ${loginAuditor.token}`);
    const ctxAudPost = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${expedienteId}/preparar`)
      .set('Authorization', `Bearer ${loginAuditor.token}`)
      .send({});

    afirmar(
      '2. SEC_ACAD consulta datos disponibles y faltantes; unidad ajena y ciudadano bloqueados (403); auditor solo lectura',
      ctxSec.status === 200 &&
        ctxSec.body.aplicaCertificadoEstudios === true &&
        ctxSec.body.pagoValidado === true &&
        ctxSec.body.secAcadRecibio === true &&
        ctxSec.body.requiereResolucionDirectoral === false &&
        ctxSec.body.datosDisponibles?.programaEstudioCodigo === 'ADE' &&
        Array.isArray(ctxSec.body.datosFaltantes) &&
        ctxSec.body.datosFaltantes.length >= 5 &&
        ctxPagr.status === 403 &&
        ctxCiud.status === 403 &&
        ctxAudGet.status === 200 &&
        ctxAudPost.status === 403,
      `sec=${ctxSec.status}, pagr=${ctxPagr.status}, ciud=${ctxCiud.status}, audG=${ctxAudGet.status}, audP=${ctxAudPost.status}`,
    );

    // 3. Preparar borrador honesto (NO_INTEGRADO) sin correlativo definitivo ni resolución directoral
    const prepReal = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${expedienteId}/preparar`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({ fuenteDatosAcademicos: 'NO_INTEGRADO', observaciones: 'Falta integración de actas de notas.' });
    const cert1 = prepReal.body?.certificado;

    const vincRes = await pool.query<{ accion_rutadoc: string }>(
      `SELECT accion_rutadoc FROM sigd_doc.documento_interno_actuacion_vinculo WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );

    afirmar(
      '3. Borrador provisional NO_INTEGRADO preparado sin correlativo definitivo, vinculado al expediente sin resolución ficticia',
      prepReal.status === 200 &&
        Boolean(cert1?.certificadoId) &&
        cert1.estadoDocumental === 'PENDIENTE_VALIDACION_INSTITUCIONAL' &&
        cert1.estadoDocumentoInterno === 'BORRADOR' &&
        cert1.numeroDocumento === null &&
        cert1.numeroCorrelativo === null &&
        cert1.fuenteDatosAcademicos === 'NO_INTEGRADO' &&
        vincRes.rows.some((r) => r.accion_rutadoc === 'VINCULACION_BORRADOR'),
      `status=${prepReal.status}, est=${cert1?.estadoDocumental}, num=${cert1?.numeroDocumento}, vinc=${vincRes.rows.length}`,
    );

    // 4. Descarga PDF A4, verificación SHA-256, trazabilidad por código y actualización a modo DEMO sintético v2
    const pdfResp1 = await request(app)
      .get(`/api/v1/documentos/certificados-estudios/${cert1.certificadoId}/pdf`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const sha1Header = pdfResp1.headers['x-content-sha256'];
    const sha1Calc = crypto.createHash('sha256').update(pdfResp1.body as Buffer).digest('hex');
    const docPdf1 = await PDFDocument.load(pdfResp1.body as Buffer);
    const dim1 = docPdf1.getPage(0).getSize();

    const prepDemo = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${expedienteId}/preparar`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({
        fuenteDatosAcademicos: 'DEMO_SINTETICA_LAB',
        periodoAcademico: '2024-I a 2026-II [DEMO LAB]',
        unidadesDidacticas: [
          { semestre: 'I', unidadDidactica: 'Matemática Aplicada [DEMO]', creditos: 3, calificacion: 16 },
        ],
        observaciones: 'Vista previa DEMO sintética exclusivamente en sigd_lab.',
      });
    const cert2 = prepDemo.body?.certificado;

    const trazResp = await request(app)
      .get(`/api/v1/documentos/certificados-estudios/trazabilidad/${cert2.codigoVerificacion}`)
      .set('Authorization', `Bearer ${loginDir.token}`);

    const vistaDocuCoreResp = await request(app)
      .get(`/api/v1/documentos/memorandos/borradores/${cert2.documentoInternoId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    afirmar(
      '4. PDF A4 (595x842) legible, SHA-256 íntegro, vista previa DocuCore 200, versionado DEMO v2 y trazabilidad',
      pdfResp1.status === 200 &&
        (pdfResp1.body as Buffer).subarray(0, 5).toString('ascii') === '%PDF-' &&
        Math.round(dim1.width) === 595 &&
        Math.round(dim1.height) === 842 &&
        sha1Header === sha1Calc &&
        sha1Calc === cert1.sha256Pdf &&
        vistaDocuCoreResp.status === 200 &&
        (vistaDocuCoreResp.body as Buffer).subarray(0, 5).toString('ascii') === '%PDF-' &&
        prepDemo.status === 200 &&
        cert2.versionDocumental === 2 &&
        cert2.esDemoSintetica === true &&
        cert2.numeroCorrelativo === null &&
        cert2.historial?.length === 2 &&
        trazResp.status === 200,
      `pdf=${pdfResp1.status}, docuCore=${vistaDocuCoreResp.status}, sha=${sha1Header === sha1Calc}, demo=${prepDemo.status}, ver=${cert2?.versionDocumental}, traz=${trazResp.status}`,
    );

    // 5. Bloqueo estricto de firma, emisión oficial y entrega oficial sin requisitos institucionales + cero firmas/resoluciones inventadas
    const blkFirma = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/${cert2.certificadoId}/preparar-firma`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});
    const blkEmit = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/${cert2.certificadoId}/emitir-oficial`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({});
    const blkEntr = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/${cert2.certificadoId}/entregar-oficial`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});

    const resDespues = Number((await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_doc.resolucion`)).rows[0].c);
    const firmaDespues = Number((await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento`)).rows[0].c);

    afirmar(
      '5. Rechazo de firma, emisión oficial y entrega sin requisitos (409) y cero resoluciones/firmas falsificadas',
      blkFirma.status === 409 &&
        blkEmit.status === 409 &&
        blkEntr.status === 409 &&
        resAntes === resDespues &&
        firmaAntes === firmaDespues,
      `firma=${blkFirma.status}, emit=${blkEmit.status}, entr=${blkEntr.status}, res=${resAntes}->${resDespues}, firmas=${firmaAntes}->${firmaDespues}`,
    );

    // 6. Integridad absoluta de sigd_prueba
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '6. sigd_prueba permanece 100% intacta después de Bloque 5A',
      snapshotAntes === snapshotDespues,
      `antes=${snapshotAntes}, despues=${snapshotDespues}`,
    );
  } finally {
    await pool.end().catch(() => undefined);
    await cerrarRecursosApp(app);
  }

  const aprobados = resultados.filter((r) => r.ok).length;
  console.log(`\nRESUMEN BLOQUE 5A CERTIFICADO ESTUDIOS ISOLATED: ${aprobados}/${resultados.length} PASS`);
  if (aprobados < resultados.length) {
    process.exitCode = 1;
  }
}

void ejecutar();
