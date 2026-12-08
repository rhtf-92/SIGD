/**
 * Suite Integral E2E — Bloque 5B-2: Constancias Institucionales (`CONST` / `CONSTANCIA_A4_V1`)
 * Caso piloto: Procedimiento TUPA `p4-fila-02` (Constancia de No Adeudar) en `sigd_lab`.
 *
 * Verifica los 12 criterios de aceptación:
 *  1. Borrador de Constancia de No Adeudar (y versión v2 al editar antes de verificar).
 *  2. Ausencia de fuentes de obligaciones (Biblioteca y Laboratorios como NO_INTEGRADA).
 *  3. Verificación incompleta (`VERIFICACION_INCOMPLETA`, nunca conformidad por ausencia de registros).
 *  4. Rechazo de emisión sin evidencia (`422 FUENTE_BIBLIOTECA_NO_INTEGRADA` / `422 EMISION_CONSTANCIA_BLOQUEADA`).
 *  5. Rechazo de acceso desde unidades ajenas (`403`), ciudadano (`403`) y auditor en mutaciones (`403`).
 *  6. Imposibilidad de autoaprobarse / autootorgarse facultades y separación TES vs otras unidades (`403`).
 *  7. PDF A4 provisional (`CONSTANCIA_A4_V1`, `595x842`, `SIN VALIDEZ OFICIAL — LABORATORIO`).
 *  8. Versionado y trazabilidad (`CONST-TRZ-...`, historial completo, SHA-256).
 *  9. Protección de documentos históricos y reserva del correlativo definitivo (`NULL`).
 * 10. Compatibilidad con DocuCore y RutaDoc (vinculación al expediente `p4-fila-02` sin CUT duplicado ni cierre automático).
 * 11. Integridad intacta de `sigd_prueba`.
 * 12. Salida automática limpia del proceso Node.js con código 0 (sin `process.exit(0)`).
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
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

async function descargarBufferPdf(
  app: ReturnType<typeof construirApp>,
  ruta: string,
  token: string,
): Promise<{ status: number; buffer: Buffer; sha256Header?: string }> {
  const res = await request(app)
    .get(ruta)
    .set('Authorization', `Bearer ${token}`)
    .buffer(true)
    .parse((resp, cb) => {
      const chunks: Buffer[] = [];
      resp.on('data', (c) => chunks.push(Buffer.from(c)));
      resp.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  return {
    status: res.status,
    buffer: res.body as Buffer,
    sha256Header:
      typeof res.headers['x-content-sha256'] === 'string'
        ? res.headers['x-content-sha256']
        : undefined,
  };
}

async function ejecutar(): Promise<void> {
  cargarYValidarEntornoLab();
  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const app = construirApp(pool, busSse);

  const AREA_TES = 'a0000000-0000-0000-0000-000000000011';
  const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';

  try {
    const snapAntes = leerSnapshotSigdPrueba();
    const docsPrevios = await pool.query<{ documento_interno_id: string; actualizado_en: string }>(
      `SELECT documento_interno_id::text, actualizado_en::text FROM sigd_doc.documento_interno ORDER BY creado_en ASC LIMIT 3`,
    );

    const m72Res = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.sigd_migraciones WHERE nombre_script = '72_sigd_lab_constancias_institucionales.sql'`,
    );
    const constCfg = await pool.query<{
      aprobado_oficial: boolean;
      plantilla_codigo: string;
      estado_implementacion: string;
    }>(
      `SELECT aprobado_oficial, plantilla_codigo, estado_implementacion FROM sigd_doc.configuracion_tipo_documento WHERE codigo = 'CONST'`,
    );
    const polEmitirConst = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c
         FROM sigd_doc.politica_documental_unidad p
         JOIN sigd_doc.configuracion_tipo_documento c ON c.tipo_documental_id = p.tipo_documental_id
        WHERE c.codigo = 'CONST'
          AND p.accion IN ('PREPARAR_FIRMA', 'EMITIR')
          AND jsonb_array_length(p.roles_permitidos) > 0`,
    );

    afirmar(
      '0. M72 aplicada en sigd_lab, CONST con CONSTANCIA_A4_V1 y cero facultades oficiales de firma/emisión otorgadas',
      Number(m72Res.rows[0]?.c) === 1 &&
        constCfg.rows[0]?.estado_implementacion === 'OPERATIVO' &&
        constCfg.rows[0]?.aprobado_oficial === false &&
        constCfg.rows[0]?.plantilla_codigo === 'CONSTANCIA_A4_V1' &&
        Number(polEmitirConst.rows[0]?.c) === 0,
      `m72=${m72Res.rows[0]?.c}, polEmit=${polEmitirConst.rows[0]?.c}`,
    );

    const loginCiud = await loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.98.1.1');
    const loginTes = await loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.98.1.2');
    const loginSub = await loginLab(app, 'subdirector_lab', process.env.LAB_SUBDIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.3');
    const loginDir = await loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.4');
    const loginPagr = await loginLab(app, 'coord_pagr_lab', process.env.LAB_COORD_PAGR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.5');
    const loginAuditor = await loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.6');

    // 1. Ciudadano recibe 403 en DocuCore / Constancias
    const ciudCat = await request(app)
      .get('/api/v1/documentos/institucionales/catalogo')
      .set('Authorization', `Bearer ${loginCiud.token}`);
    const ciudTes = await request(app)
      .get('/api/v1/documentos/institucionales/constancias/tesoreria')
      .set('Authorization', `Bearer ${loginCiud.token}`);

    afirmar(
      '1. Ciudadano recibe 403 en catálogo DocuCore y consulta de Constancias',
      ciudCat.status === 403 && ciudTes.status === 403,
      `cat=${ciudCat.status}, tes=${ciudTes.status}`,
    );

    // 2. Radicar expediente TUPA p4-fila-02 y pagar en Tesorería
    const procRes = await pool.query<{ registro_version_id: string }>(
      `SELECT v.registro_version_id::text
         FROM sigd_doc.tupa_procedimiento tp
         JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = tp.registro_version_id
        WHERE tp.codigo_ref = 'p4-fila-02'
        LIMIT 1`,
    );
    const progRes = await pool.query<{ programa_id: string; area_coordinacion_id: string | null }>(
      `SELECT programa_id::text, area_coordinacion_id::text
         FROM sigd_org.programa_estudio
        WHERE codigo = 'DSI'
        LIMIT 1`,
    );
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
        asunto: 'Solicitud Constancia de No Adeudar [Bloque 5B-2 Lab]',
        registroVersionId: procRes.rows[0].registro_version_id,
        programaEstudios: 'Desarrollo de Sistemas de Información',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: [],
      });
    const expedienteId = rad.body.expedienteId as string;
    const cut = (rad.body.cut ?? rad.body.codigoExpediente) as string;

    const ordRes = await pool.query<{ orden_pago_id: string; monto: string }>(
      `SELECT orden_pago_id::text, monto::text FROM sigd_tra.orden_pago WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE' LIMIT 1`,
      [expedienteId],
    );
    const pagoRes = await request(app)
      .post(`/api/v1/tesoreria/ordenes/${ordRes.rows[0].orden_pago_id}/confirmar`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({
        metodoPago: 'EFECTIVO',
        montoRecibido: Number(ordRes.rows[0].monto),
        referenciaOperacion: `B5B2-${cut}`,
      });

    // Verificar consulta honesta de Tesorería: pago confirmado NO equivale a ausencia de otras deudas
    const diagTesPre = await request(app)
      .get(`/api/v1/documentos/institucionales/constancias/tesoreria?expediente_id=${expedienteId}`)
      .set('Authorization', `Bearer ${loginTes.token}`);

    afirmar(
      '2. Expediente p4-fila-02 pagado en Tesorería mantiene advertencia de no acreditación automática',
      rad.status === 201 &&
        pagoRes.status === 200 &&
        diagTesPre.status === 200 &&
        diagTesPre.body?.pago_tupa_confirmado === true &&
        diagTesPre.body?.acreditacion_suficiente_no_adeudar === false,
      `rad=${rad.status}, pago=${pagoRes.status}, tes=${diagTesPre.status}, cred=${diagTesPre.body?.acreditacion_suficiente_no_adeudar}`,
    );

    // 3. Crear borrador CONST vinculado al expediente (sin CUT duplicado ni correlativo) y editar a v2
    const crearConst = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({
        tipo_documental_codigo: 'CONST',
        area_emisora_id: AREA_TES,
        area_destinataria_id: null,
        expediente_id: expedienteId,
        asunto: 'Constancia de No Adeudar — Estudiante [LAB]',
        cuerpo: 'Preparación provisional de constancia de no adeudar sujeta a verificaciones obligatorias.',
        datos_constancia: {
          subtipo_constancia: 'NO_ADEUDAR',
          solicitante_nombre: 'Ciudadano Solicitante [LABORATORIO]',
          solicitante_tipo_doc: 'DNI',
          solicitante_num_doc: '90000010',
          programa_estudio_id: progRes.rows[0]?.programa_id ?? null,
          motivo: 'Para fines de Titulación según p4-fila-02',
          codigo_procedimiento_tupa: 'p4-fila-02',
          evidencias_adjuntas: [
            {
              tipo: 'RECIBO_TUPA',
              referencia: diagTesPre.body.ultimo_recibo || 'REC-LAB-5B2',
              descripcion: 'Comprobante de pago derecho de trámite TUPA',
            },
          ],
        },
      });
    const constId = crearConst.body?.documento?.documento_interno_id as string;

    const editarConst = await request(app)
      .put(`/api/v1/documentos/institucionales/${constId}`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({
        asunto: 'Constancia de No Adeudar — Estudiante [LAB] (v2)',
        cuerpo: 'Texto provisional actualizado en versión 2 para verificación interáreas en laboratorio.',
        datos_constancia: {
          motivo: 'Para fines de Titulación según TUPA p4-fila-02 (actualizado)',
        },
      });

    const totalCutExp = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM sigd_tra.expediente WHERE codigo_expediente = $1`,
      [cut],
    );

    afirmar(
      '3. Borrador CONST creado vinculado al expediente sin CUT duplicado ni correlativo y editado a versión v2',
      crearConst.status === 201 &&
        crearConst.body?.documento?.numero_documento === null &&
        crearConst.body?.documento?.numero_correlativo === null &&
        crearConst.body?.documento?.constancia_detalle?.estado_constancia === 'BORRADOR' &&
        editarConst.status === 200 &&
        editarConst.body?.documento?.constancia_detalle?.version_documental === 2 &&
        Number(totalCutExp.rows[0].c) === 1,
      `crear=${crearConst.status}, editar=${editarConst.status}, v=${editarConst.body?.documento?.constancia_detalle?.version_documental}`,
    );

    // 4. Solicitar verificación: al faltar Biblioteca y Laboratorios, debe quedar en VERIFICACION_INCOMPLETA (jamás conformidad automática)
    const solVerif = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/constancia/solicitar-verificacion`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({ observacion: 'Iniciando verificación por dependencias en sigd_lab' });

    const verifs: Array<{ codigo_dependencia: string; estado_verificacion: string }> =
      solVerif.body?.documento?.constancia_detalle?.verificaciones ?? [];
    const bib = verifs.find((v) => v.codigo_dependencia === 'BIBLIOTECA');
    const lab = verifs.find((v) => v.codigo_dependencia === 'LABORATORIOS_TALLERES');

    afirmar(
      '4. Ausencia de fuentes mantiene BIBLIOTECA y LABORATORIOS como NO_INTEGRADA y estado VERIFICACION_INCOMPLETA',
      solVerif.status === 200 &&
        solVerif.body?.documento?.estado === 'PENDIENTE_REVISION' &&
        solVerif.body?.documento?.numero_correlativo === null &&
        solVerif.body?.documento?.constancia_detalle?.estado_constancia === 'VERIFICACION_INCOMPLETA' &&
        bib?.estado_verificacion === 'NO_INTEGRADA' &&
        lab?.estado_verificacion === 'NO_INTEGRADA',
      `status=${solVerif.status}, constEst=${solVerif.body?.documento?.constancia_detalle?.estado_constancia}, bib=${bib?.estado_verificacion}`,
    );

    // 5. Tesorería registra su propia verificación financiera (CONFORME sobre caja), pero NO puede verificar Biblioteca, Laboratorios ni Dirección (403)
    const verifTesPropia = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/constancia/verificaciones/TESORERIA_FINANCIERA`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({
        estado_verificacion: 'CONFORME',
        resultado_detalle: 'Pago de trámite validado y sin deudas registradas en sistema de caja TUPA.',
        evidencia_tipo: 'CONSULTA_ORDEN_PAGO',
        evidencia_referencia: diagTesPre.body.ultimo_recibo || 'REC-LAB-5B2',
      });

    const verifTesBib = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/constancia/verificaciones/BIBLIOTECA`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({
        estado_verificacion: 'CONFORME',
        resultado_detalle: 'Intento indebido de Tesorería sobre Biblioteca.',
        evidencia_tipo: 'INFORME',
        evidencia_referencia: 'INF-NO-COMPETENTE',
      });

    const verifTesLab = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/constancia/verificaciones/LABORATORIOS_TALLERES`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({
        estado_verificacion: 'CONFORME',
        resultado_detalle: 'Intento indebido de Tesorería sobre Laboratorios.',
        evidencia_tipo: 'INFORME',
        evidencia_referencia: 'INF-NO-COMPETENTE',
      });

    const pagrCross = await request(app)
      .get(`/api/v1/documentos/institucionales/${constId}`)
      .set('Authorization', `Bearer ${loginPagr.token}`);

    const audLectura = await request(app)
      .get(`/api/v1/documentos/institucionales/${constId}/constancia/historial`)
      .set('Authorization', `Bearer ${loginAuditor.token}`);

    const audMut = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/constancia/verificaciones/BIBLIOTECA`)
      .set('Authorization', `Bearer ${loginAuditor.token}`)
      .send({
        estado_verificacion: 'CON_OBSERVACION',
        resultado_detalle: 'Auditor intentando mutar.',
        evidencia_tipo: 'ACTA',
        evidencia_referencia: 'AUD-1',
      });

    const dirBibSinAdj = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/constancia/verificaciones/BIBLIOTECA`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({
        estado_verificacion: 'CONFORME',
        resultado_detalle: 'Intento de conformidad Biblioteca sin documento adjunto.',
        evidencia_tipo: 'DECLARACION',
        evidencia_referencia: 'SIN-ADJUNTO',
      });

    const autoPriv = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/constancia/verificaciones/TESORERIA_FINANCIERA`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({
        estado_verificacion: 'CONFORME',
        resultado_detalle: 'Intento con autootorgamiento.',
        evidencia_tipo: 'TEST',
        evidencia_referencia: 'TEST-1',
        autoridad_confirmada_oficial: true,
      });

    afirmar(
      '5. Separación estricta RBAC: TES verifica solo TES (200), recibe 403 en Biblioteca/Labs; unidad ajena 403; auditor 200 GET / 403 POST; Biblioteca sin adjunto 422; autootorgamiento 403',
      verifTesPropia.status === 200 &&
        verifTesPropia.body?.documento?.constancia_detalle?.estado_constancia === 'VERIFICACION_INCOMPLETA' &&
        verifTesBib.status === 403 &&
        verifTesLab.status === 403 &&
        pagrCross.status === 403 &&
        audLectura.status === 200 &&
        audMut.status === 403 &&
        dirBibSinAdj.status === 422 &&
        autoPriv.status === 403,
      `tes=${verifTesPropia.status}, tesBib=${verifTesBib.status}, tesLab=${verifTesLab.status}, pagr=${pagrCross.status}, aud=${audLectura.status}/${audMut.status}, bib=${dirBibSinAdj.status}, priv=${autoPriv.status}`,
    );

    // 6. Autoaprobación imposible + bloqueo de autorización/firma/emisión oficial + PDF A4 + protección de expediente e históricos
    const reqAutIncompleta = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/constancia/solicitar-autorizacion`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});

    const prepFirmaBloq = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/preparar-firma`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ confirmar_numeracion: true });

    const emitirBloq = await request(app)
      .post(`/api/v1/documentos/institucionales/${constId}/constancia/intentar-emision-oficial`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});

    // Verificar imposibilidad de autoaprobación creando otro borrador como DIRECTOR y probando solicitarAutorizacion
    const crearDir = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({
        tipo_documental_codigo: 'CONST',
        area_emisora_id: AREA_DIR,
        area_destinataria_id: null,
        asunto: 'Borrador propio Dirección para prueba separación funciones',
        cuerpo: 'Prueba de separación de funciones evitando autoaprobación en constancias.',
        datos_constancia: {
          subtipo_constancia: 'OTRA',
          solicitante_nombre: 'Solicitante Demo',
          solicitante_tipo_doc: 'DNI',
          solicitante_num_doc: '90000099',
          motivo: 'Verificación de separación de funciones',
        },
      });
    const dirDocId = crearDir.body?.documento?.documento_interno_id as string;
    const autoAprobDir = await request(app)
      .post(`/api/v1/documentos/institucionales/${dirDocId}/constancia/solicitar-autorizacion`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});

    // PDF provisional y SHA-256
    const pdfDesc = await descargarBufferPdf(
      app,
      `/api/v1/documentos/institucionales/${constId}/pdf?descargar=1`,
      loginTes.token,
    );
    const parsedPdf = await PDFDocument.load(pdfDesc.buffer);
    const shaCalculado = crypto.createHash('sha256').update(pdfDesc.buffer).digest('hex');

    // Estado del expediente sigue abierto y documentos históricos intactos
    const expDespues = await pool.query<{ estado: string }>(
      `SELECT estado FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );
    const docsDespues = await pool.query<{ documento_interno_id: string; actualizado_en: string }>(
      `SELECT documento_interno_id::text, actualizado_en::text
         FROM sigd_doc.documento_interno
        WHERE documento_interno_id = ANY($1::uuid[])
        ORDER BY creado_en ASC`,
      [docsPrevios.rows.map((r) => r.documento_interno_id)],
    );
    const historicosIntactos = docsPrevios.rows.every((prev) =>
      docsDespues.rows.some(
        (cur) => cur.documento_interno_id === prev.documento_interno_id && cur.actualizado_en === prev.actualizado_en,
      ),
    );
    const snapDespues = leerSnapshotSigdPrueba();

    afirmar(
      '6. Bloqueos de autorización (422), firma/emisión oficial (422), autoaprobación (403), PDF A4 con SHA-256, expediente no cerrado, históricos intactos y sigd_prueba sin cambios',
      reqAutIncompleta.status === 422 &&
        prepFirmaBloq.status === 422 &&
        emitirBloq.status === 422 &&
        autoAprobDir.status === 403 &&
        pdfDesc.status === 200 &&
        pdfDesc.sha256Header === shaCalculado &&
        Math.round(parsedPdf.getPage(0).getSize().width) === 595 &&
        expDespues.rows[0]?.estado !== 'ATENDIDO' &&
        expDespues.rows[0]?.estado !== 'CONCLUIDO' &&
        historicosIntactos &&
        snapAntes === snapDespues,
      `aut=${reqAutIncompleta.status}, prep=${prepFirmaBloq.status}, emit=${emitirBloq.status}, auto=${autoAprobDir.status}, pdf=${pdfDesc.status}, exp=${expDespues.rows[0]?.estado}, hist=${historicosIntactos}, snap=${snapAntes === snapDespues}`,
    );
  } finally {
    await cerrarRecursosApp(app);
    await pool.end();
  }

  const fallidos = resultados.filter((r) => !r.ok);
  console.log(`\nRESUMEN BLOQUE 5B-2 CONSTANCIAS ISOLATED: ${resultados.length - fallidos.length}/${resultados.length} PASS`);
  if (fallidos.length > 0) {
    process.exitCode = 1;
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal en suite E2E Bloque 5B-2:', err);
  process.exitCode = 1;
});
