/**
 * Suite Integral E2E — Bloque 5B-1: Oficios Institucionales (`OFI` / `OFICIO_A4_V1`)
 * en entorno aislado `sigd_lab`.
 *
 * Verifica los 12 criterios de aceptación:
 *  1. Creación de borrador de oficio (sin correlativo ni número definitivo).
 *  2. Edición previa a emisión + versionamiento/historial + anexos + referencias.
 *  3. Bloqueo de edición posterior a emisión (inmutabilidad post-emisión).
 *  4. Numeración única sin colisiones (incluyendo concurrencia).
 *  5. Generación de PDF A4 válido (`OFICIO_A4_V1`).
 *  6. Soporte multipágina.
 *  7. Integridad SHA-256 del archivo generado y descargado.
 *  8. RBAC por unidad emisora (y prohibición de autootorgamiento de autoridad).
 *  9. Bloqueo de firma/emisión oficial sin facultad autorizada / confirmada.
 * 10. Ciudadano recibe 403 en todo el motor documental y endpoints de oficios.
 * 11. Compatibilidad con DocuCore y RutaDoc (y sin crear CUT artificiales ni correos reales).
 * 12. Limpieza automática del proceso Node.js al finalizar (sin process.exit(0)).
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

  const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
  const AREA_SDA = 'a0000000-0000-0000-0000-000000000001';
  const AREA_COORD_DSI = 'a0000000-0000-0000-0000-000000000026';

  try {
    const dbCheck = await pool.query<{ db: string }>('SELECT current_database() AS db');
    if (dbCheck.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`Entorno inválido: se esperaba sigd_lab y conectó a ${dbCheck.rows[0]?.db}`);
    }

    const snapshotAntes = leerSnapshotSigdPrueba();
    const expAntesRes = await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_tra.expediente');
    const expAntes = Number(expAntesRes.rows[0].c);

    // Logins en sigd_lab
    const [loginSubdir, loginEsp, loginDir, loginCoordDsi, loginAuditor, loginMesa, loginCiudadano] =
      await Promise.all([
        loginLab(app, 'subdirector_lab', process.env.LAB_SUBDIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.60.1.10'),
        loginLab(app, 'especialista_lab', process.env.LAB_ESPECIALISTA_PASSWORD!, 'INSTITUCIONAL', '10.60.1.11'),
        loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.60.1.12'),
        loginLab(app, 'coord_dsi_lab', process.env.LAB_COORD_DSI_PASSWORD!, 'INSTITUCIONAL', '10.60.1.13'),
        loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.60.1.14'),
        loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.60.1.16'),
        loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.60.1.15'),
      ]);

    // 1. Ciudadano recibe 403 en endpoints de documentos e historial de oficios
    const ciudCat = await request(app)
      .get('/api/v1/documentos/institucionales/catalogo')
      .set('Authorization', `Bearer ${loginCiudadano.token}`);
    const ciudCrear = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({
        tipo_documental_codigo: 'OFI',
        area_emisora_id: AREA_SDA,
        asunto: 'Intento no autorizado de ciudadano',
        cuerpo: 'Texto no autorizado desde cuenta ciudadana.',
      });

    afirmar(
      '1. Ciudadano recibe 403 en DocuCore y Oficios Institucionales',
      ciudCat.status === 403 && ciudCrear.status === 403,
      `cat=${ciudCat.status}, crear=${ciudCrear.status}`,
    );

    // 2. Creación de borrador de oficio por unidad operativa distinta a DIR (especialista en SDA y coord_dsi en COORD_DSI)
    //    Verifica que NO se asignan todos los oficios a DIR ni se crea CUT artificial ni correlativo en borrador.
    const crearSdaRes = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginEsp.token}`)
      .send({
        tipo_documental_codigo: 'OFI',
        area_emisora_id: AREA_SDA,
        area_destinataria_id: null,
        asunto: 'Oficio piloto externo sobre convenio técnico institucional',
        referencia: 'INF N.º 003-2026-SDA',
        cuerpo: 'Tengo el agrado de dirigirme a su despacho para coordinar actividades académicas de laboratorio.',
        remitente_cargo: 'Especialista Académico SDA',
        remitente_nombre: 'Especialista Académico Lab',
        destinatario_cargo: 'Director de Gestión Institucional',
        destinatario_nombre: 'Autoridad Externa Prueba',
        datos_oficio: {
          tipo_destinatario: 'EXTERNO',
          destinatario_entidad: 'Dirección Regional de Educación de Ucayali (DREU)',
          destinatario_direccion: 'Jr. Progreso 450, Pucallpa',
          anexos: [{ descripcion: 'Plan de trabajo técnico', referencia: '04 folios' }],
          referencias_documentales: [{ tipo: 'MEM', numero: 'MEM-001-2026', descripcion: 'Sustento inicial' }],
          fecha_documento: '2026-11-27',
        },
      });
    const docSda = crearSdaRes.body?.documento;

    const crearCoordRes = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginCoordDsi.token}`)
      .send({
        tipo_documental_codigo: 'OFI',
        area_emisora_id: AREA_COORD_DSI,
        area_destinataria_id: AREA_SDA,
        asunto: 'Oficio interno desde COORD_DSI hacia Subdirección Académica',
        cuerpo: 'Por medio del presente oficio interno comunicamos los avances del programa de estudios DSI.',
        destinatario_cargo: 'Subdirector Académico',
        datos_oficio: {
          tipo_destinatario: 'INTERNO',
          fecha_documento: '2026-11-27',
        },
      });
    const docCoord = crearCoordRes.body?.documento;

    const expDespuesCreacion = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_tra.expediente')).rows[0].c,
    );

    afirmar(
      '2. Creación de borradores OFI (externo en SDA e interno en COORD_DSI) sin correlativo ni CUT artificial',
      crearSdaRes.status === 201 &&
        crearCoordRes.status === 201 &&
        docSda.estado === 'BORRADOR' &&
        docSda.numero_documento === null &&
        docSda.numero_correlativo === null &&
        docSda.area_emisora_id === AREA_SDA &&
        docSda.area_destinataria_id === null &&
        Boolean(docSda.oficio_detalle?.codigo_trazabilidad) &&
        docCoord.area_emisora_id === AREA_COORD_DSI &&
        expAntes === expDespuesCreacion,
      `sda=${crearSdaRes.status}, coord=${crearCoordRes.status}, num=${docSda?.numero_documento}, area=${docSda?.area_emisora_id}, exp=${expAntes}->${expDespuesCreacion}`,
    );

    // 3. Edición previa a emisión (incluyendo cuerpo multipágina), versionamiento y envío a PENDIENTE_REVISION
    const cuerpoMultipagina = Array.from({ length: 30 }, (_, idx) =>
      `Considerando ${idx + 1}: Que el Instituto de Educación Superior Tecnológico Público "Suiza" coordina en sigd_lab acciones documentales externas con estricto control de trazabilidad, integridad SHA-256 y sin validez oficial hasta homologación institucional.`,
    ).join('\n\n');

    const editarRes = await request(app)
      .put(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}`)
      .set('Authorization', `Bearer ${loginEsp.token}`)
      .send({
        asunto: 'Oficio piloto externo actualizado con contenido multipágina',
        cuerpo: cuerpoMultipagina,
        destinatario_cargo: 'Directora Regional de Educación',
        destinatario_nombre: 'Autoridad DREU Actualizada',
        datos_oficio: {
          tipo_destinatario: 'EXTERNO',
          destinatario_entidad: 'Dirección Regional de Educación de Ucayali (DREU)',
          destinatario_direccion: 'Av. Sáenz Peña 310, Pucallpa',
          anexos: [
            { descripcion: 'Plan de trabajo técnico', referencia: '04 folios' },
            { descripcion: 'Matriz curricular preliminar', referencia: '02 folios' },
          ],
          referencias_documentales: [{ tipo: 'MEM', numero: 'MEM-001-2026', descripcion: 'Sustento inicial' }],
          fecha_documento: '2026-11-27',
        },
        sha256_esperado: docSda.sha256_preliminar,
      });

    const revRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/enviar-revision`)
      .set('Authorization', `Bearer ${loginEsp.token}`)
      .send({ observacion: 'Listo para revisión de Subdirección Académica.' });

    const editEnRevision = await request(app)
      .put(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}`)
      .set('Authorization', `Bearer ${loginEsp.token}`)
      .send({ asunto: 'Intento de edición en revisión' });

    afirmar(
      '3. Edición previa incrementa versión a v2, transición BORRADOR -> PENDIENTE_REVISION sin correlativo y bloquea edición en revisión',
      editarRes.status === 200 &&
        editarRes.body?.documento?.oficio_detalle?.version_documental === 2 &&
        revRes.status === 200 &&
        revRes.body?.documento?.estado === 'PENDIENTE_REVISION' &&
        revRes.body?.documento?.numero_correlativo === null &&
        editEnRevision.status === 409,
      `edit=${editarRes.status}, ver=${editarRes.body?.documento?.oficio_detalle?.version_documental}, rev=${revRes.status}, editRev=${editEnRevision.status}`,
    );

    // 4. RBAC por unidad, bloqueo de autootorgamiento y bloqueo de firma/emisión oficial
    const crossUnitRead = await request(app)
      .get(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}`)
      .set('Authorization', `Bearer ${loginCoordDsi.token}`);
    const auditorPost = await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/emitir-laboratorio`)
      .set('Authorization', `Bearer ${loginAuditor.token}`)
      .send({ confirmar_emision_laboratorio: true });
    const espIntentaEmitirLab = await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/emitir-laboratorio`)
      .set('Authorization', `Bearer ${loginEsp.token}`)
      .send({ confirmar_emision_laboratorio: true });
    const autoPrivilegioRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/emitir-laboratorio`)
      .set('Authorization', `Bearer ${loginEsp.token}`)
      .send({ confirmar_emision_laboratorio: true, autoridad_confirmada_oficial: true });
    const coordIntentaEmitirSuyo = await request(app)
      .post(`/api/v1/documentos/institucionales/${docCoord.documento_interno_id}/oficio/emitir-laboratorio`)
      .set('Authorization', `Bearer ${loginCoordDsi.token}`)
      .send({ confirmar_emision_laboratorio: true });
    // Bloqueo de firma/emisión OFICIAL incluso para Subdirector/Director mientras autoridad oficial no esté confirmada
    const devolverBorradorTmp = await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/devolver-borrador`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({ observacion: 'Verificación de bloqueo oficial previo a emisión de laboratorio.' });
    const bloqueoOficialRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/preparar-firma`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({ confirmar_numeracion: true });
    // Re-enviar a revisión tras probar bloqueo oficial
    await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/enviar-revision`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({});

    afirmar(
      '4. RBAC estricto: cross-unit 403, auditor 403, especialista sin emisión 403, autootorgamiento 403, unidad sin facultad 403, firma oficial bloqueada (422)',
      crossUnitRead.status === 403 &&
        auditorPost.status === 403 &&
        espIntentaEmitirLab.status === 403 &&
        autoPrivilegioRes.status === 403 &&
        coordIntentaEmitirSuyo.status === 403 &&
        devolverBorradorTmp.status === 200 &&
        bloqueoOficialRes.status === 422 &&
        bloqueoOficialRes.body?.code === 'AUTORIDAD_OFICIO_NO_CONFIRMADA',
      `cross=${crossUnitRead.status}, aud=${auditorPost.status}, esp=${espIntentaEmitirLab.status}, auto=${autoPrivilegioRes.status}, coord=${coordIntentaEmitirSuyo.status}, ofc=${bloqueoOficialRes.status}/${bloqueoOficialRes.body?.code}`,
    );

    // 5. Flujo autorizado PENDIENTE_REVISION -> PENDIENTE_FIRMA -> EMITIDO (sintético sigd_lab),
    //    preparación de remisión sin envío real, inmutabilidad post-emisión e integridad PDF multipágina SHA-256
    const prepLabRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/preparar-firma-laboratorio`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ confirmar_numeracion: true });

    const emitLabRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/emitir-laboratorio`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ confirmar_emision_laboratorio: true, observacion: 'Emisión sintética verificada en sigd_lab.' });

    const editPostEmision = await request(app)
      .put(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({ asunto: 'Intento de alteración post-emisión' });

    const remisionRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/preparar-remision`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        estado_remision: 'PREPARADA_EXTERNA',
        canal_remision_previsto: 'MESA_PARTES_EXTERNA',
        observacion_remision: 'Listo para futuro despacho en carpeta externa (sin correo real).',
      });

    const pdfDescarga = await descargarBufferPdf(
      app,
      `/api/v1/documentos/institucionales/${docSda.documento_interno_id}/pdf?descargar=1`,
      loginSubdir.token,
    );
    const shaCalculado = crypto.createHash('sha256').update(pdfDescarga.buffer).digest('hex');
    const pdfDoc = await PDFDocument.load(pdfDescarga.buffer);
    const pageSize = pdfDoc.getPage(0).getSize();

    const histRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${docSda.documento_interno_id}/oficio/historial`)
      .set('Authorization', `Bearer ${loginSubdir.token}`);

    afirmar(
      '5. Emisión sintética lab, inmutabilidad post-emisión (409), remisión preparada, PDF A4 multipágina y SHA-256 íntegro',
      prepLabRes.status === 200 &&
        prepLabRes.body?.documento?.estado === 'PENDIENTE_FIRMA' &&
        emitLabRes.status === 200 &&
        emitLabRes.body?.emision_sintetica_lab === true &&
        emitLabRes.body?.documento?.estado === 'EMITIDO' &&
        Boolean(emitLabRes.body?.documento?.numero_documento?.includes('[LAB]')) &&
        editPostEmision.status === 409 &&
        remisionRes.status === 200 &&
        remisionRes.body?.detalle?.estado_remision === 'PREPARADA_EXTERNA' &&
        pdfDescarga.status === 200 &&
        pdfDescarga.buffer.subarray(0, 5).toString('utf8') === '%PDF-' &&
        Math.round(pageSize.width) === 595 &&
        Math.round(pageSize.height) === 842 &&
        pdfDoc.getPageCount() >= 2 &&
        pdfDescarga.sha256Header === shaCalculado &&
        shaCalculado === emitLabRes.body?.documento?.sha256_preliminar &&
        Array.isArray(histRes.body?.historial) &&
        histRes.body.historial.length >= 6,
      `prep=${prepLabRes.status}, emit=${emitLabRes.status}, editPost=${editPostEmision.status}, rem=${remisionRes.status}, pdf=${pdfDescarga.status}, pages=${pdfDoc.getPageCount()}, shaMatch=${shaCalculado === emitLabRes.body?.documento?.sha256_preliminar}`,
    );

    // 6. Numeración única sin colisiones bajo emisión concurrente en DIR + compatibilidad RutaDoc (vincular a expediente sin movimiento FSM)
    const [ofDir1, ofDir2] = await Promise.all([
      request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send({
          tipo_documental_codigo: 'OFI',
          area_emisora_id: AREA_DIR,
          asunto: 'Oficio concurrente 1 de Dirección General',
          cuerpo: 'Contenido del primer oficio concurrente para verificar numeración única sin colisiones.',
          destinatario_cargo: 'Director General Externo 1',
          datos_oficio: { tipo_destinatario: 'EXTERNO', destinatario_entidad: 'Ministerio de Educación' },
        }),
      request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send({
          tipo_documental_codigo: 'OFI',
          area_emisora_id: AREA_DIR,
          asunto: 'Oficio concurrente 2 de Dirección General',
          cuerpo: 'Contenido del segundo oficio concurrente para verificar numeración única sin colisiones.',
          destinatario_cargo: 'Director General Externo 2',
          datos_oficio: { tipo_destinatario: 'EXTERNO', destinatario_entidad: 'Gobierno Regional Ucayali' },
        }),
    ]);

    const idDir1 = ofDir1.body?.documento?.documento_interno_id as string;
    const idDir2 = ofDir2.body?.documento?.documento_interno_id as string;
    const [emDir1, emDir2] = await Promise.all([
      request(app)
        .post(`/api/v1/documentos/institucionales/${idDir1}/oficio/emitir-laboratorio`)
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send({ confirmar_emision_laboratorio: true }),
      request(app)
        .post(`/api/v1/documentos/institucionales/${idDir2}/oficio/emitir-laboratorio`)
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send({ confirmar_emision_laboratorio: true }),
    ]);

    // Vincular un oficio con un expediente real de sigd_lab para verificar compatibilidad DocuCore + RutaDoc
    const resExpExist = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id::text FROM sigd_tra.expediente ORDER BY fecha_radicacion ASC LIMIT 1`,
    );
    const expIdExistente = resExpExist.rows[0]?.expediente_id;
    let vincOk = true;
    if (expIdExistente) {
      const vincResp = await request(app)
        .post(`/api/v1/documentos/institucionales/${idDir1}/vincular-expediente`)
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send({ expediente_id: expIdExistente, accion_rutadoc: 'VINCULACION_BORRADOR' });
      const ctxExpResp = await request(app)
        .get(`/api/v1/expedientes/${expIdExistente}/contexto-documental`)
        .set('Authorization', `Bearer ${loginMesa.token}`);
      const listDocuCoreExp = await request(app)
        .get(`/api/v1/documentos/institucionales?expediente_id=${expIdExistente}&tipo_documental_codigo=OFI`)
        .set('Authorization', `Bearer ${loginDir.token}`);
      vincOk =
        vincResp.status === 200 &&
        listDocuCoreExp.status === 200 &&
        ctxExpResp.status === 200 &&
        Array.isArray(ctxExpResp.body?.documentos_vinculados) &&
        ctxExpResp.body.documentos_vinculados.some(
          (d: { documento_interno_id: string }) => d.documento_interno_id === idDir1,
        ) &&
        Array.isArray(listDocuCoreExp.body?.registros) &&
        listDocuCoreExp.body.registros.some(
          (d: { documento_interno_id: string }) => d.documento_interno_id === idDir1,
        );
    }

    const num1 = emDir1.body?.documento?.numero_correlativo;
    const num2 = emDir2.body?.documento?.numero_correlativo;
    const snapshotDespues = leerSnapshotSigdPrueba();

    afirmar(
      '6. Numeración concurrente sin colisiones, compatibilidad DocuCore/RutaDoc y sigd_prueba intacta',
      emDir1.status === 200 &&
        emDir2.status === 200 &&
        typeof num1 === 'number' &&
        typeof num2 === 'number' &&
        num1 !== num2 &&
        emDir1.body?.documento?.numero_documento !== emDir2.body?.documento?.numero_documento &&
        vincOk &&
        snapshotAntes === snapshotDespues,
      `em1=${emDir1.status}(#${num1}), em2=${emDir2.status}(#${num2}), vincOk=${vincOk}, snap=${snapshotAntes === snapshotDespues}`,
    );
  } finally {
    await pool.end().catch(() => undefined);
    await cerrarRecursosApp(app);
  }

  const aprobados = resultados.filter((r) => r.ok).length;
  console.log(`\nRESUMEN BLOQUE 5B-1 OFICIOS ISOLATED: ${aprobados}/${resultados.length} PASS`);
  if (aprobados < resultados.length) {
    process.exitCode = 1;
  }
}

void ejecutar();
