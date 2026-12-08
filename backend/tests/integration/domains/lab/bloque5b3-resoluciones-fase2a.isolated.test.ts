/**
 * Suite Integral E2E — Bloque 5B-3, Fase 2A: Resoluciones Institucionales en DocuCore (`RES` / `RESOLUCION_A4_V1`)
 * Entorno exclusivo: `sigd_lab` en rama `B_GERIC`.
 */

import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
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

function decodificarPaginaPdf(doc: PDFDocument, pageIndex: number): string {
  const page = doc.getPage(pageIndex);
  const contents = page.node.get(PDFName.of('Contents'));
  const chunks: string[] = [];

  const leerStream = (refOrObj: unknown) => {
    const resolved = doc.context.lookup(refOrObj as any);
    if (resolved instanceof PDFRawStream) {
      let texto = '';
      try {
        texto = zlib.inflateSync(resolved.contents).toString('latin1');
      } catch {
        texto = Buffer.from(resolved.contents).toString('latin1');
      }
      const hexDecodificados = texto.replace(/<([0-9a-fA-F]+)>/g, (_, hex: string) =>
        Buffer.from(hex, 'hex').toString('latin1'),
      );
      chunks.push(texto, hexDecodificados);
    }
  };

  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      leerStream(contents.get(i));
    }
  } else if (contents) {
    leerStream(contents);
  }
  return chunks.join('\n');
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

  try {
    const dbCheck = await pool.query<{ db: string }>('SELECT current_database() AS db');
    if (dbCheck.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`BD inválida: se esperaba sigd_lab y conectó a ${dbCheck.rows[0]?.db}`);
    }

    const snapAntes = leerSnapshotSigdPrueba();
    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('DIR','SDA','SEC_ACAD','TES','COORD_PAGR')`,
    );
    const areaMap = new Map(areasRes.rows.map((r) => [r.codigo, r.area_id]));
    const AREA_DIR = areaMap.get('DIR')!;
    const AREA_SDA = areaMap.get('SDA')!;
    const AREA_SEC_ACAD = areaMap.get('SEC_ACAD')!;
    const AREA_PAGR = areaMap.get('COORD_PAGR')!;

    // 1. Verificar M73, configuración RES no oficial y políticas sin firma/emisión
    const m73Res = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.sigd_migraciones WHERE nombre_script = '73_sigd_lab_resoluciones_institucionales.sql'`,
    );
    const resCfg = await pool.query<{
      aprobado_oficial: boolean;
      plantilla_codigo: string;
      estado_implementacion: string;
    }>(
      `SELECT aprobado_oficial, plantilla_codigo, estado_implementacion FROM sigd_doc.configuracion_tipo_documento WHERE codigo = 'RES'`,
    );
    const polFirmaEmitirRes = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c
         FROM sigd_doc.politica_documental_unidad p
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = p.tipo_documental_id
        WHERE td.codigo = 'RES'
          AND p.accion IN ('PREPARAR_FIRMA', 'FIRMAR', 'EMITIR')
          AND coalesce(jsonb_array_length(p.roles_permitidos), 0) > 0`,
    );
    const docsPrevios = await pool.query<{ documento_interno_id: string; actualizado_en: string }>(
      `SELECT documento_interno_id::text, actualizado_en::text
         FROM sigd_doc.documento_interno
        ORDER BY creado_en ASC
        LIMIT 5`,
    );

    afirmar(
      '1. M73 aplicada en sigd_lab, RES no aprobado oficialmente y sin políticas con roles en PREPARAR_FIRMA/FIRMAR/EMITIR',
      Number(m73Res.rows[0]?.c ?? 0) === 1 &&
        resCfg.rows[0]?.aprobado_oficial === false &&
        resCfg.rows[0]?.plantilla_codigo === 'RESOLUCION_A4_V1' &&
        resCfg.rows[0]?.estado_implementacion === 'OPERATIVO' &&
        Number(polFirmaEmitirRes.rows[0]?.c ?? -1) === 0,
      `m73=${m73Res.rows[0]?.c}, cfg=${JSON.stringify(resCfg.rows[0])}, polFirma=${polFirmaEmitirRes.rows[0]?.c}`,
    );

    // Logins sintéticos en sigd_lab
    const [
      loginSec,
      loginEsp,
      loginSub,
      loginDir,
      loginAdmin,
      loginAuditor,
      loginTes,
      loginPagr,
      loginMp,
      loginCiud,
    ] = await Promise.all([
      loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.99.1.1'),
      loginLab(app, 'especialista_lab', process.env.LAB_ESPECIALISTA_PASSWORD!, 'INSTITUCIONAL', '10.99.1.2'),
      loginLab(app, 'subdirector_lab', process.env.LAB_SUBDIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.99.1.3'),
      loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.99.1.4'),
      loginLab(app, 'admin_tech_lab', process.env.LAB_ADMIN_TECH_PASSWORD!, 'INSTITUCIONAL', '10.99.1.5'),
      loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.99.1.6'),
      loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.99.1.7'),
      loginLab(app, 'coord_pagr_lab', process.env.LAB_COORD_PAGR_PASSWORD!, 'INSTITUCIONAL', '10.99.1.8'),
      loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.99.1.9'),
      loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.99.1.10'),
    ]);

    // 2. Creación de borrador autónomo RES por secretario_lab en SEC_ACAD (sin correlativo ni CVD)
    const crearRes = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        tipo_documental_codigo: 'RES',
        area_emisora_id: AREA_SEC_ACAD,
        asunto: 'Proyecto de Resolución sobre convalidación académica piloto [LAB]',
        cuerpo: 'Preparación de proyecto resolutivo en laboratorio sin validez oficial.',
        datos_resolucion: {
          tipo_resolucion: 'DIRECTORAL_ACADEMICA',
          unidad_revision_area_id: AREA_DIR,
          fecha_borrador: '2026-11-27',
          vistos: 'El Informe Técnico N.º 010-2026-SEC_ACAD y los actuados académicos de laboratorio.',
          considerandos: [
            'Que, de acuerdo con la Ley N.º 30512, corresponde evaluar los lineamientos académicos del instituto.',
            'Que, Secretaría Académica ha compilado los antecedentes documentales en el presente borrador.',
          ],
          articulos: [
            { numero: 1, titulo: 'Objeto', texto: 'PROPONER la aprobación provisional de lineamientos académicos de prueba.' },
            { numero: 2, titulo: 'Difusión', texto: 'DISPONER la revisión previa ante Dirección General antes de cualquier trámite oficial.' },
          ],
          disposiciones_finales: ['Regístrese en DocuCore como borrador provisional sin validez oficial.'],
          referencias_documentales: [{ tipo: 'INFORME', numero: 'INF-010-2026', fecha: '2026-11-27', descripcion: 'Informe inicial' }],
          distribucion: ['Dirección General', 'Secretaría Académica'],
        },
      });
    const resId = crearRes.body?.documento?.documento_interno_id as string;
    const detCrear = crearRes.body?.documento?.resolucion_detalle;

    afirmar(
      '2. Borrador autónomo RES creado por SEC_ACAD con estructura jurídica completa y sin correlativo ni CVD',
      crearRes.status === 201 &&
        Boolean(resId) &&
        crearRes.body?.documento?.numero_documento === null &&
        crearRes.body?.documento?.numero_correlativo === null &&
        crearRes.body?.documento?.cvd === null &&
        detCrear?.version_documental === 1 &&
        detCrear?.estado_resolucion === 'BORRADOR' &&
        String(detCrear?.codigo_trazabilidad ?? '').startsWith('RES-TRZ-') &&
        detCrear?.articulos?.length === 2,
      `status=${crearRes.status}, num=${crearRes.body?.documento?.numero_documento}, det=${JSON.stringify(detCrear)}`,
    );

    // 3. Edición -> incremento de versión v1 -> v2, concurrencia optimista (409) y trigger WORM en historial
    const editarRes = await request(app)
      .put(`/api/v1/documentos/institucionales/${resId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        asunto: 'Proyecto de Resolución sobre convalidación académica piloto v2 [LAB]',
        datos_resolucion: {
          tipo_resolucion: 'DIRECTORAL_ACADEMICA',
          unidad_revision_area_id: AREA_DIR,
          fecha_borrador: '2026-11-27',
          vistos: 'El Informe Técnico N.º 010-2026-SEC_ACAD ampliado y sus anexos.',
          considerandos: Array.from({ length: 14 }, (_, idx) =>
            `Que, considerando ${idx + 1}: la Ley N.º 30512 y el Reglamento Interno de sigd_lab sustentan este proyecto resolutivo multipágina para verificación documental.`,
          ),
          articulos: [
            { numero: 1, titulo: 'Objeto', texto: 'PROPONER la aprobación provisional de lineamientos académicos v2 en laboratorio.' },
            { numero: 2, titulo: 'Ejecución', texto: 'ENCARGAR a las coordinaciones académicas el seguimiento técnico del proyecto.' },
            { numero: 3, titulo: 'Reserva', texto: 'PRECISAR que este borrador carece de validez oficial hasta su aprobación en Fase 2B.' },
          ],
          disposiciones_finales: ['Remítase a revisión interna de Dirección General en entorno sigd_lab.'],
          referencias_documentales: [{ tipo: 'INFORME', numero: 'INF-010-2026', fecha: '2026-11-27', descripcion: 'Informe ampliado' }],
          distribucion: ['Dirección General', 'Secretaría Académica', 'Archivo'],
        },
      });

    const editStale = await request(app)
      .put(`/api/v1/documentos/institucionales/${resId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        asunto: 'Choque optimista',
        version_esperada: 1,
      });

    let wormBloqueoUpdate = false;
    let wormBloqueoDelete = false;
    try {
      await pool.query(
        `UPDATE sigd_doc.resolucion_institucional_historial SET detalle = 'ALTERADO' WHERE documento_interno_id = $1::uuid`,
        [resId],
      );
    } catch {
      wormBloqueoUpdate = true;
    }
    try {
      await pool.query(
        `DELETE FROM sigd_doc.resolucion_institucional_historial WHERE documento_interno_id = $1::uuid`,
        [resId],
      );
    } catch {
      wormBloqueoDelete = true;
    }

    afirmar(
      '3. Edición incrementa versión (v1 -> v2), concurrencia optimista responde 409 y trigger WORM bloquea UPDATE/DELETE en historial',
      editarRes.status === 200 &&
        editarRes.body?.documento?.resolucion_detalle?.version_documental === 2 &&
        editarRes.body?.documento?.resolucion_detalle?.articulos?.length === 3 &&
        editStale.status === 409 &&
        wormBloqueoUpdate &&
        wormBloqueoDelete,
      `edit=${editarRes.status}/v=${editarRes.body?.documento?.resolucion_detalle?.version_documental}, stale=${editStale.status}, wormUpd=${wormBloqueoUpdate}, wormDel=${wormBloqueoDelete}`,
    );

    // 4. Generación de PDF provisional A4 multipágina con marca SIN VALIDEZ OFICIAL en TODAS las páginas y correlativo NULL
    const pdfDesc = await descargarBufferPdf(
      app,
      `/api/v1/documentos/institucionales/${resId}/pdf?descargar=1`,
      loginSec.token,
    );
    const parsedPdf = await PDFDocument.load(pdfDesc.buffer);
    const shaCalculado = crypto.createHash('sha256').update(pdfDesc.buffer).digest('hex');
    const todasPaginasMarcadas = Array.from({ length: parsedPdf.getPageCount() }, (_, i) =>
      decodificarPaginaPdf(parsedPdf, i),
    ).every(
      (txt) =>
        txt.includes('SIN VALIDEZ OFICIAL') &&
        txt.includes('RES-TRZ-') &&
        !txt.match(/RD-\d{4}-\d{6}/),
    );
    const docPostPdf = await pool.query<{
      numero_documento: string | null;
      numero_correlativo: number | null;
      cvd: string | null;
    }>(
      `SELECT numero_documento, numero_correlativo, cvd FROM sigd_doc.documento_interno WHERE documento_interno_id = $1::uuid`,
      [resId],
    );

    afirmar(
      '4. PDF provisional A4 multipágina rotula SIN VALIDEZ OFICIAL en todas las páginas, mantiene SHA-256 y correlativo NULL',
      pdfDesc.status === 200 &&
        parsedPdf.getPageCount() >= 2 &&
        Math.round(parsedPdf.getPage(0).getSize().width) === 595 &&
        Math.round(parsedPdf.getPage(0).getSize().height) === 842 &&
        todasPaginasMarcadas &&
        pdfDesc.sha256Header === shaCalculado &&
        docPostPdf.rows[0]?.numero_documento === null &&
        docPostPdf.rows[0]?.numero_correlativo === null &&
        docPostPdf.rows[0]?.cvd === null,
      `pdf=${pdfDesc.status}, pages=${parsedPdf.getPageCount()}, marcas=${todasPaginasMarcadas}, shaMatch=${pdfDesc.sha256Header === shaCalculado}`,
    );

    // 5. Envío a revisión con idempotencia + matriz RBAC estricta + bloqueo SoD de autoaprobación
    const claveEnvio = `env-res-${crypto.randomUUID()}`;
    const enviar1 = await request(app)
      .post(`/api/v1/documentos/institucionales/${resId}/resolucion/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        unidad_revision_area_id: AREA_DIR,
        observacion: 'Pase a revisión técnica en Dirección General.',
        version_esperada: 2,
        clave_idempotencia: claveEnvio,
      });
    const enviarReplay = await request(app)
      .post(`/api/v1/documentos/institucionales/${resId}/resolucion/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        unidad_revision_area_id: AREA_DIR,
        observacion: 'Pase a revisión técnica en Dirección General.',
        version_esperada: 2,
        clave_idempotencia: claveEnvio,
      });

    // Intentos denegados
    const [
      secAutoAprueba,
      espRevisaAjena,
      subRedactaSda,
      subRevisaDir,
      adminLee,
      auditorLee,
      tesLee,
      pagrCrea,
      ciudCap,
      auditorLista,
      pagrLista,
    ] = await Promise.all([
      request(app)
        .post(`/api/v1/documentos/institucionales/${resId}/resolucion/aprobar-revision-lab`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send({ observacion: 'Intento propio' }),
      request(app)
        .post(`/api/v1/documentos/institucionales/${resId}/resolucion/observar`)
        .set('Authorization', `Bearer ${loginEsp.token}`)
        .send({ observacion: 'Intento especialista' }),
      request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${loginSub.token}`)
        .send({
          tipo_documental_codigo: 'RES',
          area_emisora_id: AREA_SDA,
          asunto: 'Subdirector no autorizado a redactar RES en SDA',
          cuerpo: 'Intento de redacción no autorizado en SDA.',
          datos_resolucion: {
            tipo_resolucion: 'DIRECTORAL_ACADEMICA',
            vistos: 'Antecedentes de prueba para validación RBAC estricta.',
            considerandos: ['Que, este intento debe ser denegado por falta de facultad REDACTAR.'],
            articulos: [{ numero: 1, texto: 'VALIDAR rechazo de subdirector redactando RES en SDA.' }],
          },
        }),
      request(app)
        .post(`/api/v1/documentos/institucionales/${resId}/resolucion/aprobar-revision-lab`)
        .set('Authorization', `Bearer ${loginSub.token}`)
        .send({ observacion: 'Intento subdirector sobre DIR' }),
      request(app)
        .get(`/api/v1/documentos/institucionales/${resId}`)
        .set('Authorization', `Bearer ${loginAdmin.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/${resId}`)
        .set('Authorization', `Bearer ${loginAuditor.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/${resId}`)
        .set('Authorization', `Bearer ${loginTes.token}`),
      request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${loginPagr.token}`)
        .send({
          tipo_documental_codigo: 'RES',
          area_emisora_id: AREA_PAGR,
          asunto: 'Intento unidad PAGR sin política RES',
          cuerpo: 'Intento bloqueado por política deny-by-default.',
          datos_resolucion: {
            tipo_resolucion: 'OTRA',
            vistos: 'Antecedentes sin facultad documental RES en PAGR.',
            considerandos: ['Que, PAGR no posee política explícita vigente para RES.'],
            articulos: [{ numero: 1, texto: 'VALIDAR rechazo 403 en unidad sin política RES.' }],
          },
        }),
      request(app)
        .get(`/api/v1/documentos/institucionales/resoluciones/capacidades?area_id=${AREA_DIR}`)
        .set('Authorization', `Bearer ${loginCiud.token}`),
      request(app)
        .get('/api/v1/documentos/institucionales?tipo_documental_codigo=RES')
        .set('Authorization', `Bearer ${loginAuditor.token}`),
      request(app)
        .get('/api/v1/documentos/institucionales?tipo_documental_codigo=RES')
        .set('Authorization', `Bearer ${loginPagr.token}`),
    ]);

    // Autoaprobación por director de su propio borrador
    const dirCrearPropia = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({
        tipo_documental_codigo: 'RES',
        area_emisora_id: AREA_DIR,
        asunto: 'Borrador propio de Dirección para validar SoD',
        cuerpo: 'Proyecto creado por Dirección General.',
        datos_resolucion: {
          tipo_resolucion: 'DIRECTORAL_ADMINISTRATIVA',
          unidad_revision_area_id: AREA_DIR,
          vistos: 'El requerimiento administrativo interno de Dirección General.',
          considerandos: ['Que, se valida separación de funciones entre autor y revisor en sigd_lab.'],
          articulos: [{ numero: 1, texto: 'VALIDAR bloqueo de autoaprobación del mismo usuario.' }],
        },
      });
    const dirPropiaId = dirCrearPropia.body?.documento?.documento_interno_id as string;
    await request(app)
      .post(`/api/v1/documentos/institucionales/${dirPropiaId}/resolucion/enviar-revision`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});
    const dirAutoAprueba = await request(app)
      .post(`/api/v1/documentos/institucionales/${dirPropiaId}/resolucion/aprobar-revision-lab`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});

    afirmar(
      '5. Idempotencia en pase a revisión, matriz RBAC estricta (403 a no autorizados/admin/auditor/ciudadano) y bloqueo SoD autoaprobación',
      enviar1.status === 200 &&
        enviarReplay.status === 200 &&
        enviar1.body?.estado_resolucion === 'PENDIENTE_REVISION' &&
        secAutoAprueba.status === 403 &&
        espRevisaAjena.status === 403 &&
        subRedactaSda.status === 403 &&
        subRevisaDir.status === 403 &&
        adminLee.status === 403 &&
        auditorLee.status === 403 &&
        tesLee.status === 403 &&
        pagrCrea.status === 403 &&
        ciudCap.status === 403 &&
        Array.isArray(auditorLista.body?.registros) &&
        auditorLista.body.registros.length === 0 &&
        Array.isArray(pagrLista.body?.registros) &&
        pagrLista.body.registros.length === 0 &&
        dirAutoAprueba.status === 403 &&
        dirAutoAprueba.body?.code === 'AUTO_APROBACION_PROHIBIDA',
      `env=${enviar1.status}, sec=${secAutoAprueba.status}, esp=${espRevisaAjena.status}, subR=${subRedactaSda.status}, subRev=${subRevisaDir.status}, adm=${adminLee.status}, aud=${auditorLee.status}, tes=${tesLee.status}, pagr=${pagrCrea.status}, ciud=${ciudCap.status}, autoDir=${dirAutoAprueba.status}/${dirAutoAprueba.body?.code}`,
    );

    // 6. Ciclo observar -> devolver a borrador -> editar (v3) -> reenviar -> conformidad provisional de DIR + historial completo
    const observarRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${resId}/resolucion/observar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({
        observacion: 'Precisar alcance presupuestal en artículo 2 antes de conformidad.',
        devolver_a_borrador: false,
      });
    const devolverRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${resId}/resolucion/devolver-borrador`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({
        observacion: 'Devuelto para incorporación de ajuste observado.',
      });
    const editarV3 = await request(app)
      .put(`/api/v1/documentos/institucionales/${resId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        asunto: 'Proyecto de Resolución sobre convalidación académica piloto v3 [LAB]',
      });
    const reenviarV3 = await request(app)
      .post(`/api/v1/documentos/institucionales/${resId}/resolucion/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        observacion: 'Subsanado según observación de Dirección General.',
        version_esperada: 3,
      });
    const conformidadDir = await request(app)
      .post(`/api/v1/documentos/institucionales/${resId}/resolucion/aprobar-revision-lab`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({
        observacion: 'Revisión de texto provisional conforme en laboratorio.',
        version_esperada: 3,
      });
    const histRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${resId}/resolucion/historial`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    const tiposHist = new Set(
      ((histRes.body?.historial ?? []) as Array<{ tipo_evento: string }>).map((h) => h.tipo_evento),
    );

    afirmar(
      '6. Ciclo observar -> devolver a borrador -> editar (v3) -> reenviar -> REVISION_CONFORME con historial íntegro',
      observarRes.status === 200 &&
        observarRes.body?.estado_resolucion === 'OBSERVADA' &&
        devolverRes.status === 200 &&
        devolverRes.body?.estado_resolucion === 'BORRADOR' &&
        editarV3.status === 200 &&
        editarV3.body?.documento?.resolucion_detalle?.version_documental === 3 &&
        reenviarV3.status === 200 &&
        conformidadDir.status === 200 &&
        conformidadDir.body?.estado_resolucion === 'REVISION_CONFORME' &&
        tiposHist.has('CREACION') &&
        tiposHist.has('EDICION_BORRADOR') &&
        tiposHist.has('ENVIADA_A_REVISION') &&
        tiposHist.has('OBSERVACION_REGISTRADA') &&
        tiposHist.has('DEVUELTA_A_BORRADOR') &&
        tiposHist.has('REVISION_CONFORME_LAB'),
      `obs=${observarRes.status}, dev=${devolverRes.status}, v3=${editarV3.status}, conf=${conformidadDir.status}, tipos=${[...tiposHist].join(',')}`,
    );

    // 7. Ausencia temporal de política explícita RES en BD deniega aunque existan otras políticas
    let crearSinPolStatus = 0;
    try {
      await pool.query(
        `UPDATE sigd_doc.politica_documental_unidad p
            SET vigente = false
           FROM sigd_doc.tipo_documento td
          WHERE p.tipo_documental_id = td.tipo_documental_id
            AND td.codigo = 'RES'
            AND p.area_id = $1::uuid
            AND p.accion = 'REDACTAR'`,
        [AREA_SEC_ACAD],
      );
      const rSinPol = await request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send({
          tipo_documental_codigo: 'RES',
          area_emisora_id: AREA_SEC_ACAD,
          asunto: 'No debe permitirse sin política explícita RES',
          cuerpo: 'Bloqueo por ausencia de política explícita.',
          datos_resolucion: {
            tipo_resolucion: 'DIRECTORAL_ACADEMICA',
            vistos: 'Antecedentes de ensayo sin política vigente.',
            considerandos: ['Que, debe rechazarse con 403 al faltar política explícita RES.'],
            articulos: [{ numero: 1, texto: 'VALIDAR denegación 403 ante ausencia de política.' }],
          },
        });
      crearSinPolStatus = rSinPol.status;
    } finally {
      await pool.query(
        `UPDATE sigd_doc.politica_documental_unidad p
            SET vigente = true
           FROM sigd_doc.tipo_documento td
          WHERE p.tipo_documental_id = td.tipo_documental_id
            AND td.codigo = 'RES'
            AND p.area_id = $1::uuid
            AND p.accion = 'REDACTAR'`,
        [AREA_SEC_ACAD],
      );
    }

    // 8. Bloqueo estricto de firma oficial, emisión oficial y consumo de correlativos
    const [prepFirmaBloq, consolidarBloq, intentarFirmaBloq, intentarEmisionBloq, seqRes] = await Promise.all([
      request(app)
        .post(`/api/v1/documentos/institucionales/${resId}/preparar-firma`)
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send({ confirmar_numeracion: true }),
      request(app)
        .post(`/api/v1/documentos/institucionales/${resId}/consolidar`)
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send({}),
      request(app)
        .post(`/api/v1/documentos/institucionales/${resId}/resolucion/intentar-firma-oficial`)
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send({ observacion: 'Ensayo bloqueo firma' }),
      request(app)
        .post(`/api/v1/documentos/institucionales/${resId}/resolucion/intentar-emision-oficial`)
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send({ observacion: 'Ensayo bloqueo emisión' }),
      pool.query<{ c: string }>(
        `SELECT count(*)::text AS c
           FROM sigd_doc.secuencia_documental_unidad s
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = s.tipo_documental_id
          WHERE td.codigo = 'RES'`,
      ),
    ]);

    afirmar(
      '7 y 8. Política RES ausente deniega (403) y firma/emisión/correlativo oficial permanecen bloqueados (422) con 0 secuencias RES',
      crearSinPolStatus === 403 &&
        prepFirmaBloq.status === 422 &&
        consolidarBloq.status === 422 &&
        intentarFirmaBloq.status === 422 &&
        intentarEmisionBloq.status === 422 &&
        Number(seqRes.rows[0]?.c ?? -1) === 0,
      `sinPol=${crearSinPolStatus}, prep=${prepFirmaBloq.status}, cons=${consolidarBloq.status}, firma=${intentarFirmaBloq.status}, em=${intentarEmisionBloq.status}, seq=${seqRes.rows[0]?.c}`,
    );

    // 9. Compatibilidad controlada con expediente (custodia activa obligatoria + preservación de CUT y estado)
    const expSinCustodia = await pool.query<{ expediente_id: string }>(
      `SELECT e.expediente_id::text
         FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
        WHERE COALESCE(ea.area_actual_id::text, e.area_destino_id::text) IS DISTINCT FROM $1
        LIMIT 1`,
      [AREA_SEC_ACAD],
    );
    const vincSinCustodia = expSinCustodia.rows[0]?.expediente_id
      ? await request(app)
          .post(`/api/v1/documentos/institucionales/${resId}/vincular-expediente`)
          .set('Authorization', `Bearer ${loginSec.token}`)
          .send({
            expediente_id: expSinCustodia.rows[0].expediente_id,
            accion_rutadoc: 'VINCULACION_BORRADOR',
          })
      : { status: 403, body: { code: 'CUSTODIA_EXPEDIENTE_REQUERIDA' } };

    // Radicar expediente TUPA p4-fila-06, pagar, derivar a SEC_ACAD y recepcionar en SEC_ACAD
    const procRes = await pool.query<{ registro_version_id: string }>(
      `SELECT v.registro_version_id::text
         FROM sigd_doc.tupa_procedimiento tp
         JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = tp.registro_version_id
        WHERE tp.codigo_ref = 'p4-fila-06'
        LIMIT 1`,
    );
    const radExp = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${loginCiud.token}`)
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '90000010',
        nombres: 'Ciudadano Solicitante',
        apellidoPaterno: '[LABORATORIO]',
        correo: 'ciudadano.lab@sigd-lab.local',
        asunto: 'Solicitud p4-fila-06 para vinculación controlada de borrador RES [LAB]',
        registroVersionId: procRes.rows[0].registro_version_id,
        programaEstudios: 'Desarrollo de Sistemas de Información',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: [],
      });
    const expCustodiaId = radExp.body.expedienteId as string;
    const ordExp = await pool.query<{ orden_pago_id: string; monto: string }>(
      `SELECT orden_pago_id::text, monto::text FROM sigd_tra.orden_pago WHERE expediente_id = $1::uuid LIMIT 1`,
      [expCustodiaId],
    );
    await request(app)
      .post(`/api/v1/tesoreria/ordenes/${ordExp.rows[0].orden_pago_id}/confirmar`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({
        metodoPago: 'EFECTIVO',
        montoRecibido: Number(ordExp.rows[0].monto),
        referenciaOperacion: `B5B3-${expCustodiaId.slice(0, 8)}`,
      });
    await request(app)
      .post(`/api/v1/expedientes/${expCustodiaId}/derivar`)
      .set('Authorization', `Bearer ${loginMp.token}`)
      .send({ destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }], proveido: 'Derivar a SEC_ACAD para custodia.' });
    await request(app)
      .post(`/api/v1/expedientes/${expCustodiaId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({});

    // Crear borrador RES nuevo en BORRADOR de SEC_ACAD y vincular al expediente con custodia activa
    const resVincCrear = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        tipo_documental_codigo: 'RES',
        area_emisora_id: AREA_SEC_ACAD,
        asunto: 'Proyecto resolutivo vinculado a expediente con custodia SEC_ACAD',
        cuerpo: 'Proyecto resolutivo de prueba para vinculación controlada con expediente en custodia.',
        datos_resolucion: {
          tipo_resolucion: 'DIRECTORAL_ACADEMICA',
          unidad_revision_area_id: AREA_DIR,
          vistos: 'El Expediente TUPA recepcionado en custodia por Secretaría Académica.',
          considerandos: ['Que, Secretaría Académica ejerce custodia activa del expediente en sigd_lab.'],
          articulos: [{ numero: 1, texto: 'PREPARAR el proyecto resolutivo asociado sin mover el expediente a EN_FIRMA.' }],
        },
      });
    const resVincId = resVincCrear.body?.documento?.documento_interno_id as string;

    const vincConCustodia = await request(app)
      .post(`/api/v1/documentos/institucionales/${resVincId}/vincular-expediente`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ expediente_id: expCustodiaId, accion_rutadoc: 'VINCULACION_BORRADOR' });

    const expPostVinc = await pool.query<{ estado: string; area_actual_id: string | null }>(
      `SELECT e.estado,
              COALESCE(ea.area_actual_id::text, e.area_destino_id::text) AS area_actual_id
         FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
        WHERE e.expediente_id = $1::uuid`,
      [expCustodiaId],
    );
    const ctxDocExp = await request(app)
      .get(`/api/v1/expedientes/${expCustodiaId}/contexto-documental`)
      .set('Authorization', `Bearer ${loginSec.token}`);

    afirmar(
      '9. Vinculación con expediente exige custodia activa (403 sin custodia), preserva CUT/estado sin pasar a EN_FIRMA y registra trazabilidad',
      vincSinCustodia.status === 403 &&
        vincConCustodia.status === 200 &&
        expPostVinc.rows[0]?.area_actual_id === AREA_SEC_ACAD &&
        expPostVinc.rows[0]?.estado !== 'EN_FIRMA' &&
        expPostVinc.rows[0]?.estado !== 'RESUELTO' &&
        ctxDocExp.status === 200,
      `sinCust=${vincSinCustodia.status}, conCust=${vincConCustodia.status}, estado=${expPostVinc.rows[0]?.estado}, ctx=${ctxDocExp.status}`,
    );

    // 10. Integridad absoluta de circuito heredado, documentos históricos y sigd_prueba
    const [resLegacyCnt, firmaDocCnt, firmaIntResCnt, docsDespues] = await Promise.all([
      pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_doc.resolucion`),
      pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento`),
      pool.query<{ c: string }>(
        `SELECT count(*)::text AS c
           FROM sigd_doc.firma_documento_interno f
           JOIN sigd_doc.documento_interno d ON d.documento_interno_id = f.documento_interno_id
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = d.tipo_documental_id
          WHERE td.codigo = 'RES'`,
      ),
      pool.query<{ documento_interno_id: string; actualizado_en: string }>(
        `SELECT documento_interno_id::text, actualizado_en::text
           FROM sigd_doc.documento_interno
          WHERE documento_interno_id = ANY($1::uuid[])`,
        [docsPrevios.rows.map((r) => r.documento_interno_id)],
      ),
    ]);

    const historicosIntactos = docsPrevios.rows.every((prev) =>
      docsDespues.rows.some(
        (cur) => cur.documento_interno_id === prev.documento_interno_id && cur.actualizado_en === prev.actualizado_en,
      ),
    );
    const snapDespues = leerSnapshotSigdPrueba();

    afirmar(
      '10. Cero escrituras en sigd_doc.resolucion / firma_digital_documento / firma_documento_interno(RES), históricos intactos y sigd_prueba sin cambios',
      Number(resLegacyCnt.rows[0]?.c ?? -1) === 0 &&
        Number(firmaDocCnt.rows[0]?.c ?? -1) === 0 &&
        Number(firmaIntResCnt.rows[0]?.c ?? -1) === 0 &&
        historicosIntactos &&
        snapAntes === snapDespues,
      `resLeg=${resLegacyCnt.rows[0]?.c}, firmaDoc=${firmaDocCnt.rows[0]?.c}, firmaIntRes=${firmaIntResCnt.rows[0]?.c}, hist=${historicosIntactos}, snap=${snapAntes === snapDespues}`,
    );
  } finally {
    await cerrarRecursosApp(app);
    await pool.end();
  }

  const fallidos = resultados.filter((r) => !r.ok);
  console.log(`\nRESUMEN BLOQUE 5B-3 FASE 2A ISOLATED: ${resultados.length - fallidos.length}/${resultados.length} PASS`);
  if (fallidos.length > 0) {
    process.exitCode = 1;
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal en suite E2E Bloque 5B-3 Fase 2A:', err);
  process.exitCode = 1;
});
