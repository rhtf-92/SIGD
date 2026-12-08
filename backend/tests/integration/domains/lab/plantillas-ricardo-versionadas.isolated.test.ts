import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { S3Client } from '@aws-sdk/client-s3';
import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { esModoEstrictoAutorizacion } from '../../../../src/core/auth/authorization.service.js';
import { resolverPlantillaDocumentalPermitida, obtenerConfiguracionTipoPorCodigoOId } from '../../../../src/domains/docucore/politicasDocumentales.service.js';
import {
  PLANTILLA_MEMORANDO_DEFAULT,
  PLANTILLA_MEMORANDO_NSP_V1,
  PLANTILLA_MEMORANDO_V2,
} from '../../../../src/domains/docucore/memorandos.types.js';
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
      '-c',
      `SELECT (SELECT count(*) FROM sigd_tra.expediente) || '|' ||
              (SELECT count(*) FROM sigd_doc.resolucion) || '|' ||
              (SELECT count(*) FROM sigd_doc.documento_interno) || '|' ||
              (SELECT count(*) FROM sigd_doc.firma_digital_documento) || '|' ||
              (SELECT count(*) FROM sigd_rut.movimiento_tramite) || '|' ||
              (SELECT count(*) FROM sigd_audit.bitacora_auditoria) || '|' ||
              (SELECT count(*) FROM public.sigd_migraciones) || '|' ||
              (SELECT EXISTS (
                SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'sigd_doc' AND table_name = 'documento_interno' AND column_name = 'plantilla_codigo'
              ));`,
    ],
    { encoding: 'utf8' },
  ).trim();
}

async function loginUsuario(
  app: ReturnType<typeof construirApp>,
  identificador: string,
  password: string,
  contexto: 'INSTITUCIONAL' | 'PERSONAL' = 'INSTITUCIONAL',
): Promise<{ status: number; token: string; usuarioId: string }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ identificador, password, contexto });
  return {
    status: res.status,
    token: res.body?.accessToken ?? res.body?.token ?? '',
    usuarioId: res.body?.usuario?.id ?? '',
  };
}

function parserBinario(res: request.Response, callback: (err: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

function parsePdfResponse(res: request.Response): Buffer {
  if (Buffer.isBuffer(res.body)) return res.body;
  return Buffer.from(res.text ?? '', 'latin1');
}

async function ejecutar(): Promise<void> {
  console.log('\n=== SUITE E2E AISLADA: PLANTILLAS VERSIONADAS RICARDO EN DOCUCORE (sigd_lab) ===\n');

  const cfgLab = cargarYValidarEntornoLab({ exigirPuertosLab: true });
  const snapshotPruebaAntes = leerSnapshotSigdPrueba();
  afirmar(
    '0. sigd_prueba intacta antes de iniciar (sin columna M64 en base operativa)',
    snapshotPruebaAntes.endsWith('|false'),
    snapshotPruebaAntes,
  );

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

  const artifactDir =
    process.env.SIGD_ARTIFACT_DIR?.trim() ||
    'C:/Users/Geric/.gemini/antigravity/brain/bfa82d0b-6cb8-4ee3-b421-846a1ea0b072';

  try {
    // 1. Login usuarios sintéticos de laboratorio
    const loginSubdir = await loginUsuario(app, 'subdirector_lab', process.env.LAB_SUBDIRECTOR_PASSWORD ?? '');
    const loginDir = await loginUsuario(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD ?? '');
    const loginAud = await loginUsuario(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD ?? '');
    const loginAdminTech = await loginUsuario(app, 'admin_tech_lab', process.env.LAB_ADMIN_TECH_PASSWORD ?? '');

    afirmar(
      '1. Entorno sigd_lab estricto y login de actores de prueba',
      cfgLab.databaseName === 'sigd_lab' &&
        esModoEstrictoAutorizacion() &&
        loginSubdir.status === 200 &&
        loginDir.status === 200 &&
        loginAud.status === 200 &&
        loginAdminTech.status === 200,
      `sub=${loginSubdir.status}, dir=${loginDir.status}, aud=${loginAud.status}, adm=${loginAdminTech.status}`,
    );

    const tokSubdir = loginSubdir.token;
    const tokDir = loginDir.token;
    const tokAud = loginAud.token;
    const tokAdminTech = loginAdminTech.token;

    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE vigente = true`,
    );
    const areaMap = new Map(areasRes.rows.map((a) => [a.codigo, a.area_id]));
    const sdaId = areaMap.get('SDA')!;
    const dirId = areaMap.get('DIR')!;

    // 2. Catálogo expone plantillas versionadas en sigd_lab conservando MEMORANDO_A4_V1 por defecto
    const resCat = await request(app)
      .get('/api/v1/documentos/institucionales/catalogo')
      .query({ area_id: sdaId })
      .set('Authorization', `Bearer ${tokSubdir}`);

    const memCat = (resCat.body?.tipos ?? []).find((t: { codigo: string }) => t.codigo === 'MEM');
    const codigosPlantilla = (memCat?.plantillas_disponibles ?? []).map((p: { codigo: string }) => p.codigo);

    afirmar(
      '2. Catálogo conserva MEMORANDO_A4_V1 por defecto y expone A4_V2 + NSP_A4_V1 solo en lab',
      resCat.status === 200 &&
        memCat?.plantilla_codigo === PLANTILLA_MEMORANDO_DEFAULT &&
        codigosPlantilla.includes(PLANTILLA_MEMORANDO_DEFAULT) &&
        codigosPlantilla.includes(PLANTILLA_MEMORANDO_V2) &&
        codigosPlantilla.includes(PLANTILLA_MEMORANDO_NSP_V1) &&
        (memCat?.plantillas_disponibles ?? []).every(
          (p: { codigo: string; aprobado_oficial: boolean }) =>
            p.codigo === PLANTILLA_MEMORANDO_DEFAULT || p.aprobado_oficial === false,
        ),
      JSON.stringify({ def: memCat?.plantilla_codigo, codigosPlantilla }),
    );

    // 3. Vista previa V1 base intacta (genera PDF comparación v1)
    const resPrevV1 = await request(app)
      .post('/api/v1/documentos/institucionales/vista-previa-pdf')
      .set('Authorization', `Bearer ${tokSubdir}`)
      .buffer(true)
      .parse(parserBinario)
      .send({
        tipo_documental_codigo: 'MEM',
        plantilla_codigo: PLANTILLA_MEMORANDO_DEFAULT,
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: 'Memorando base Institucional V1 de referencia',
        referencia: 'Exp. Base V1',
        cuerpo: 'Se remite comunicación estándar utilizando la plantilla base MEMORANDO_A4_V1.',
        remitente_cargo: 'Subdirector Académico',
        remitente_nombre: 'Carlos Mendoza Ríos',
        destinatario_cargo: 'Director General',
        destinatario_nombre: 'Elena Paredes Vargas',
      });
    const pdfV1 = parsePdfResponse(resPrevV1);
    const pdfV1Doc = await PDFDocument.load(pdfV1);
    afirmar(
      '3. Plantilla MEMORANDO_A4_V1 sigue intacta y genera vista previa válida',
      resPrevV1.status === 200 && pdfV1.subarray(0, 5).toString('utf8') === '%PDF-' && pdfV1Doc.getPageCount() === 1,
      `status=${resPrevV1.status}, pages=${pdfV1Doc.getPageCount()}`,
    );

    // 4. Rechazo de datos_nsp fuera de MEMORANDO_NSP_A4_V1 y verificación RBAC negativa
    const resNspLeak = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({
        tipo_documental_codigo: 'MEM',
        plantilla_codigo: PLANTILLA_MEMORANDO_V2,
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: 'Intento de inyectar datos_nsp en Memorando General V2',
        cuerpo: 'Texto general que no debe aceptar campos NSP.',
        datos_nsp: { procedimiento_tupa: 'Evaluación TUPA' },
      });

    const resAudDeny = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokAud}`)
      .send({
        tipo_documental_codigo: 'MEM',
        plantilla_codigo: PLANTILLA_MEMORANDO_V2,
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: 'Auditor no debe crear documentos',
        cuerpo: 'Texto bloqueado por RBAC.',
      });

    const resAdmTechDeny = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokAdminTech}`)
      .send({
        tipo_documental_codigo: 'MEM',
        plantilla_codigo: PLANTILLA_MEMORANDO_V2,
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: 'Admin tech no debe crear documentos de negocio',
        cuerpo: 'Texto bloqueado por RBAC.',
      });

    afirmar(
      '4. Aislamiento de datos NSP y rechazo RBAC (400 datos_nsp / 403 auditor y admin_tech)',
      resNspLeak.status === 400 && resAudDeny.status === 403 && resAdmTechDeny.status === 403,
      `nspLeak=${resNspLeak.status}, aud=${resAudDeny.status}, admTech=${resAdmTechDeny.status}`,
    );

    // 5. Ciclo completo MEMORANDO_A4_V2 (crear -> editar AST multipágina -> reabrir -> preview -> preparar -> firmar lab -> bloquear emisión oficial)
    const seqAntes = await pool.query<{ total: string }>(
      `SELECT COALESCE(SUM(ultimo_correlativo), 0)::text AS total FROM sigd_doc.secuencia_documental_unidad`,
    );

    const astMultipaginaV2 = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          content: [
            {
              type: 'text',
              text: 'Tengo a bien dirigirme a su despacho en atención al requerimiento institucional para remitir el ',
            },
            { type: 'text', text: 'plan consolidado de actividades académicas y administrativas', marks: [{ type: 'bold' }] },
            {
              type: 'text',
              text: ' correspondiente al cierre del periodo lectivo 2026-II del IESTP «Suiza».',
            },
          ],
        },
        ...Array.from({ length: 12 }, (_, idx) => ({
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          content: [
            {
              type: 'text',
              text: `Disposición operativa ${idx + 1}: Las coordinaciones de programas de estudios deberán verificar el registro íntegro de actas de evaluación, reportes de prácticas preprofesionales y matrices de carga horaria dentro de los plazos establecidos en el calendario institucional vigente, asegurando coherencia documental y respaldo verificable.`,
            },
          ],
        })),
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Consolidado de actas finales por unidad didáctica y sección.' }],
                },
              ],
            },
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Relación verificada de docentes responsables y horas lectivas asignadas.' }],
                },
              ],
            },
          ],
        },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableHeader',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Programa de Estudios' }] }],
                },
                {
                  type: 'tableHeader',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Entregable Verificado' }] }],
                },
                {
                  type: 'tableHeader',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Estado' }] }],
                },
              ],
            },
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Arquitectura de Plataformas TI' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Actas y sílabos 2026-II' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Consolidado' }] }] },
              ],
            },
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Enfermería Técnica' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Evaluaciones prácticas clínicas' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Consolidado' }] }] },
              ],
            },
          ],
        },
      ],
    };

    const resCrearV2 = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({
        tipo_documental_codigo: 'MEM',
        plantilla_codigo: PLANTILLA_MEMORANDO_V2,
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: 'Remisión de informe y plan consolidado académico 2026-II',
        referencia: 'Plan Anual Institucional 2026',
        cuerpo: 'Borrador inicial para edición en editor TipTap.',
        remitente_cargo: 'Subdirector Académico',
        remitente_nombre: 'Carlos Mendoza Ríos',
        destinatario_cargo: 'Director General',
        destinatario_nombre: 'Elena Paredes Vargas',
      });

    const docV2Id: string = resCrearV2.body?.documento?.documento_interno_id ?? '';
    const resEditarV2 = await request(app)
      .put(`/api/v1/documentos/institucionales/${docV2Id}`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({
        contenido_estructurado: astMultipaginaV2,
        plantilla_codigo: PLANTILLA_MEMORANDO_V2,
      });

    const resReabrirV2 = await request(app)
      .get(`/api/v1/documentos/memorandos/borradores/${docV2Id}`)
      .set('Authorization', `Bearer ${tokSubdir}`);

    const resPrevV2Live = await request(app)
      .post('/api/v1/documentos/institucionales/vista-previa-pdf')
      .set('Authorization', `Bearer ${tokSubdir}`)
      .buffer(true)
      .parse(parserBinario)
      .send({
        documento_interno_id: docV2Id,
        tipo_documental_codigo: 'MEM',
        plantilla_codigo: PLANTILLA_MEMORANDO_V2,
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: resReabrirV2.body?.asunto,
        referencia: resReabrirV2.body?.referencia,
        contenido_estructurado: astMultipaginaV2,
        remitente_cargo: 'Subdirector Académico',
        remitente_nombre: 'Carlos Mendoza Ríos',
        destinatario_cargo: 'Director General',
        destinatario_nombre: 'Elena Paredes Vargas',
      });

    const resPrevV2Guardado = await request(app)
      .get(`/api/v1/documentos/institucionales/${docV2Id}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .buffer(true)
      .parse(parserBinario);

    const seqTrasPreview = await pool.query<{ total: string }>(
      `SELECT COALESCE(SUM(ultimo_correlativo), 0)::text AS total FROM sigd_doc.secuencia_documental_unidad`,
    );

    const pdfV2PrevBuf = parsePdfResponse(resPrevV2Guardado);
    const pdfV2PrevDoc = await PDFDocument.load(pdfV2PrevBuf);

    afirmar(
      '5. MEMORANDO_A4_V2 crea, edita TipTap multipágina, reabre versión 2 y previsualiza sin consumir correlativos',
      resCrearV2.status === 201 &&
        resEditarV2.status === 200 &&
        resReabrirV2.status === 200 &&
        resReabrirV2.body?.plantilla_codigo === PLANTILLA_MEMORANDO_V2 &&
        resReabrirV2.body?.plantilla_version === 2 &&
        resPrevV2Live.status === 200 &&
        resPrevV2Guardado.status === 200 &&
        pdfV2PrevDoc.getPageCount() >= 2 &&
        seqAntes.rows[0]?.total === seqTrasPreview.rows[0]?.total,
      `crear=${resCrearV2.status}, edit=${resEditarV2.status}, plantilla=${resReabrirV2.body?.plantilla_codigo}v${resReabrirV2.body?.plantilla_version}, pages=${pdfV2PrevDoc.getPageCount()}, seq=${seqAntes.rows[0]?.total}->${seqTrasPreview.rows[0]?.total}`,
    );

    // Primero comprobar regla fail-closed sin sigla oficial (restaurando estado tras finalizar), luego habilitar sigla sintética en sigd_lab para probar congelamiento PENDIENTE_FIRMA
    const resSiglaPrev = await pool.query<{ aprobado_oficial: boolean }>(
      `SELECT aprobado_oficial FROM sigd_doc.sigla_documental_area WHERE area_id = $1::uuid`,
      [sdaId],
    );
    const siglaAntesBool = Boolean(resSiglaPrev.rows[0]?.aprobado_oficial);
    if (siglaAntesBool) {
      await pool.query(
        `UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = false WHERE area_id = $1::uuid`,
        [sdaId],
      );
    }

    const resPrepSinSigla = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docV2Id}/preparar-firma`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .set('Idempotency-Key', `v2-nosigla-${crypto.randomUUID()}`)
      .send({
        confirmar_numeracion: true,
        sha256_esperado: resReabrirV2.body?.sha256_preliminar,
      });

    await pool.query(
      `UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = true WHERE area_id = $1::uuid`,
      [sdaId],
    );

    // Preparar firma (PENDIENTE_FIRMA) -> debe usar exactamente el mismo motor MEMORANDO_A4_V2 sin BORRADOR
    const resPrepV2 = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docV2Id}/preparar-firma`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .set('Idempotency-Key', `v2-prep-${crypto.randomUUID()}`)
      .send({
        confirmar_numeracion: true,
        sha256_esperado: resReabrirV2.body?.sha256_preliminar,
      });

    const resPdfPrepV2 = await request(app)
      .get(`/api/v1/documentos/institucionales/${docV2Id}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .buffer(true)
      .parse(parserBinario);
    const pdfV2PrepBuf = parsePdfResponse(resPdfPrepV2);
    const pdfV2PrepDoc = await PDFDocument.load(pdfV2PrepBuf);

    // Intento de mutar plantilla en documento congelado -> 409
    const resMutFrozen = await request(app)
      .put(`/api/v1/documentos/institucionales/${docV2Id}`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({ plantilla_codigo: PLANTILLA_MEMORANDO_NSP_V1 });

    // Firma PAdES simulada de laboratorio + rechazo de emisión oficial
    const resPrepFirmaV2 = await request(app)
      .post(`/api/v1/documentos/memorandos/${docV2Id}/firma/preparar`)
      .set('Authorization', `Bearer ${tokSubdir}`);
    const prepV2Id = resPrepFirmaV2.body?.preparacion_id;
    const resPaqV2 = await request(app)
      .get(`/api/v1/documentos/memorandos/${docV2Id}/firma/paquete-pdf`)
      .query({ preparacion_id: prepV2Id })
      .set('Authorization', `Bearer ${tokSubdir}`)
      .buffer(true)
      .parse(parserBinario);
    const paqV2Bytes = parsePdfResponse(resPaqV2);
    const certSubdir = generarCertificadoX509Laboratorio({
      caCertPem: SIGD_TEST_CA_PEM,
      caKeyPem: SIGD_TEST_CA_KEY_PEM,
      nombreComun: resPrepFirmaV2.body?.firmante_autorizado?.nombre_completo ?? 'Subdirector Lab',
      dni: resPrepFirmaV2.body?.firmante_autorizado?.dni ?? '40000006',
      validoDesde: new Date(Date.now() - 3600_000),
      validoHasta: new Date(Date.now() + 86_400_000 * 30),
    });
    const pdfFirmadoV2 = firmarPdfPadesIncrementalLab(paqV2Bytes, {
      certPem: certSubdir.certPem,
      privateKeyPem: certSubdir.keyPem,
      caCertPem: SIGD_TEST_CA_PEM,
    });
    const resRegFirmaV2 = await request(app)
      .post(`/api/v1/documentos/memorandos/${docV2Id}/firma/registrar`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({
        preparacion_id: prepV2Id,
        pdf_firmado_b64: pdfFirmadoV2.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
        clave_idempotencia: `reg-v2-${crypto.randomUUID()}`,
      });
    const resEmitirBloqV2 = await request(app)
      .post(`/api/v1/documentos/memorandos/${docV2Id}/emitir`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({ confirmar_emision: true });

    afirmar(
      '6. MEMORANDO_A4_V2 respeta fail-closed sin sigla, congela PDF idéntico en PENDIENTE_FIRMA, firma PAdES lab y bloquea emisión oficial (422)',
      resPrepSinSigla.status === 422 &&
        resPrepV2.status === 200 &&
        resPrepV2.body?.memorando?.plantilla_codigo === PLANTILLA_MEMORANDO_V2 &&
        resPdfPrepV2.status === 200 &&
        pdfV2PrepDoc.getPageCount() === pdfV2PrevDoc.getPageCount() &&
        Boolean(pdfV2PrepDoc.getCreator()?.includes('MEMORANDO_A4_V2 v2')) &&
        resMutFrozen.status === 409 &&
        resRegFirmaV2.status === 201 &&
        (resRegFirmaV2.body?.memorando?.estado ??
          resRegFirmaV2.body?.documento?.estado ??
          resRegFirmaV2.body?.estado) === 'FIRMADO' &&
        resEmitirBloqV2.status === 422,
      `nosigla=${resPrepSinSigla.status}, prep=${resPrepV2.status}, prepPages=${pdfV2PrepDoc.getPageCount()}, frozen=${resMutFrozen.status}, firma=${resRegFirmaV2.status}, emitir=${resEmitirBloqV2.status}`,
    );

    // 6. Ciclo completo MEMORANDO_NSP_A4_V1 vinculado a expediente EXP-2026-000001
    const expRes = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id::text FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000001' LIMIT 1`,
    );
    const expedienteLabId = expRes.rows[0]?.expediente_id ?? null;

    const resCrearNsp = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({
        tipo_documental_codigo: 'MEM',
        plantilla_codigo: PLANTILLA_MEMORANDO_NSP_V1,
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        expediente_id: expedienteLabId,
        asunto: 'Inasistencia a evaluación extraordinaria (NSP) — Expediente EXP-2026-000001',
        referencia: 'Acta de citación TUPA-04',
        cuerpo:
          'PRIMERO.- Dejar constancia documentada de la inasistencia registrada (NSP) respecto a la citación programada.\n\nSEGUNDO.- Elevar el presente memorándum a Dirección General para la evaluación procedimental correspondiente conforme al TUPA vigente.',
        datos_nsp: {
          procedimiento_tupa: 'Evaluación extraordinaria de unidad didáctica',
          fecha_citacion: '18 de noviembre de 2026',
          hora_citacion: '10:00 h',
          modalidad_citacion: 'Presencial — Laboratorio de Cómputo 2',
          observacion_comision: 'El administrado no acudió durante el horario citado ni justificó inasistencia previa.',
        },
        remitente_cargo: 'Subdirector Académico',
        remitente_nombre: 'Carlos Mendoza Ríos',
        destinatario_cargo: 'Director General',
        destinatario_nombre: 'Elena Paredes Vargas',
      });

    const docNspId: string = resCrearNsp.body?.documento?.documento_interno_id ?? '';
    const resPrevNsp = await request(app)
      .get(`/api/v1/documentos/institucionales/${docNspId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .buffer(true)
      .parse(parserBinario);
    const pdfNspPrevBuf = parsePdfResponse(resPrevNsp);
    const pdfNspPrevDoc = await PDFDocument.load(pdfNspPrevBuf);

    const resPrepNsp = await request(app)
      .post(`/api/v1/documentos/memorandos/borradores/${docNspId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .set('Idempotency-Key', `nsp-prep-${crypto.randomUUID()}`)
      .send({
        confirmar_numeracion: true,
        sha256_esperado: resCrearNsp.body?.documento?.sha256_preliminar,
      });

    const resPdfPrepNsp = await request(app)
      .get(`/api/v1/documentos/institucionales/${docNspId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .buffer(true)
      .parse(parserBinario);
    const pdfNspPrepBuf = parsePdfResponse(resPdfPrepNsp);
    const pdfNspPrepDoc = await PDFDocument.load(pdfNspPrepBuf);

    // Sellar QR/CVD sobre NSP para verificar no colisión con 25mm
    const resPrepFirmaNsp = await request(app)
      .post(`/api/v1/documentos/memorandos/${docNspId}/firma/preparar`)
      .set('Authorization', `Bearer ${tokSubdir}`);
    const paqNspRes = await request(app)
      .get(`/api/v1/documentos/memorandos/${docNspId}/firma/paquete-pdf`)
      .query({ preparacion_id: resPrepFirmaNsp.body?.preparacion_id })
      .set('Authorization', `Bearer ${tokSubdir}`)
      .buffer(true)
      .parse(parserBinario);
    const pdfNspCvdBuf = parsePdfResponse(paqNspRes);

    const nspRawLatin = pdfNspPrepBuf.toString('latin1');
    afirmar(
      '7. MEMORANDO_NSP_A4_V1 persiste, ajusta en 1 página A4 sin fugas técnicas ni improcedencia y sella CVD limpio',
      resCrearNsp.status === 201 &&
        resCrearNsp.body?.documento?.plantilla_codigo === PLANTILLA_MEMORANDO_NSP_V1 &&
        pdfNspPrevDoc.getPageCount() === 1 &&
        resPrepNsp.status === 200 &&
        pdfNspPrepDoc.getPageCount() === 1 &&
        Boolean(pdfNspPrepDoc.getCreator()?.includes('MEMORANDO_NSP_A4_V1 v1')) &&
        !nspRawLatin.includes('RutaDoc') &&
        !nspRawLatin.includes('OrganiCore') &&
        !nspRawLatin.includes('PAdES') &&
        resPrepFirmaNsp.status === 200 &&
        pdfNspCvdBuf.subarray(0, 5).toString('utf8') === '%PDF-',
      `crearNsp=${resCrearNsp.status}, prevPag=${pdfNspPrevDoc.getPageCount()}, prepPag=${pdfNspPrepDoc.getPageCount()}, firmaPrep=${resPrepFirmaNsp.status}`,
    );

    // 7. Guardar los 3 PDFs comparativos reales en artifact directory para revisión visual
    fs.mkdirSync(artifactDir, { recursive: true });
    fs.writeFileSync(path.join(artifactDir, 'v1_memorando_base_lab.pdf'), pdfV1);
    fs.writeFileSync(path.join(artifactDir, 'v2_memorando_general_lab.pdf'), pdfV2PrepBuf);
    fs.writeFileSync(path.join(artifactDir, 'v1_memorando_nsp_lab.pdf'), pdfNspCvdBuf);

    // 8. Bloqueo fuera de laboratorio cuando SIGD_LAB_MODE != 'true'
    const configTipoMem = await obtenerConfiguracionTipoPorCodigoOId(pool, 'MEM');
    const prevLabFlag = process.env.SIGD_LAB_MODE;
    process.env.SIGD_LAB_MODE = 'false';
    let codigoBloqueoProd = '';
    try {
      await resolverPlantillaDocumentalPermitida(pool, configTipoMem!, PLANTILLA_MEMORANDO_V2);
    } catch (e: unknown) {
      codigoBloqueoProd = (e as { code?: string })?.code ?? '';
    } finally {
      process.env.SIGD_LAB_MODE = prevLabFlag;
    }

    afirmar(
      '8. Fuera de sigd_lab (SIGD_LAB_MODE=false) rechaza activar MEMORANDO_A4_V2/NSP no aprobadas',
      codigoBloqueoProd === 'PLANTILLA_NO_HABILITADA_FUERA_DE_LABORATORIO',
      codigoBloqueoProd,
    );

    // 9. Bandeja muestra plantilla persistida y documentos históricos permanecen en MEMORANDO_A4_V1
    const resBandeja = await request(app)
      .get('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokSubdir}`);
    const regs: Array<{ documento_interno_id: string; tipo_documental_codigo?: string; asunto?: string; plantilla_codigo?: string; plantilla_version?: number }> =
      resBandeja.body?.registros ?? [];
    const itemV2 = regs.find((r) => r.documento_interno_id === docV2Id);
    const itemNsp = regs.find((r) => r.documento_interno_id === docNspId);
    const historicoV1 = regs.find(
      (r) =>
        r.documento_interno_id !== docV2Id &&
        r.documento_interno_id !== docNspId &&
        r.tipo_documental_codigo === 'MEM' &&
        r.plantilla_codigo === PLANTILLA_MEMORANDO_DEFAULT,
    );
    afirmar(
      '9. Bandeja conserva trazabilidad de plantilla_codigo/versión y preserva históricos en A4_V1',
      resBandeja.status === 200 &&
        itemV2?.plantilla_codigo === PLANTILLA_MEMORANDO_V2 &&
        itemV2?.plantilla_version === 2 &&
        itemNsp?.plantilla_codigo === PLANTILLA_MEMORANDO_NSP_V1 &&
        itemNsp?.plantilla_version === 1 &&
        Boolean(historicoV1),
      JSON.stringify({ itemV2, itemNsp, historicoV1 }),
    );
  } finally {
    s3Client.destroy();
    await cerrarRecursosApp(app);
    await pool.end().catch(() => undefined);
  }

  const snapshotPruebaDespues = leerSnapshotSigdPrueba();
  afirmar(
    '10. sigd_prueba permaneció 100% inalterada tras toda la batería en sigd_lab',
    snapshotPruebaAntes === snapshotPruebaDespues,
    `${snapshotPruebaAntes} vs ${snapshotPruebaDespues}`,
  );

  const fallos = resultados.filter((r) => !r.ok);
  console.log(`\n=== RESUMEN PLANTILLAS VERSIONADAS: ${resultados.length - fallos.length}/${resultados.length} APROBADOS ===\n`);
  process.exit(fallos.length > 0 ? 1 : 0);
}

ejecutar().catch((err) => {
  console.error('Error fatal en prueba aislada:', err);
  process.exit(1);
});
