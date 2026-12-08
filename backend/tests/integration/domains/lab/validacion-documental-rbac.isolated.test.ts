/**
 * Suite Integral E2E — Validación Documental con el Nuevo Modelo RBAC sobre `sigd_lab`
 *
 * REGLAS DE INTEGRIDAD:
 * - Ejecución EXCLUSIVA contra `sigd_lab` (`RBAC_STRICT_MODE=true`). JAMÁS modifica `sigd_prueba`.
 * - No registra ni imprime contraseñas ni secretos en logs ni reportes.
 *
 * Cobertura completa:
 * 1. Credenciales corregidas (# preservado con comillas en .env.lab) y login 10/10 usuarios sintéticos.
 * 2. Estado inicial limpio tras `lab:init` + plantillas existentes (`MEMORANDO_A4_V1`, `INFORME_A4_V1`, `PROVEIDO_A4_V1`).
 * 3. Autorizaciones documentales reales en backend para los 10 perfiles + revocación/expiración inmediata.
 * 4. Ciclo documental completo A–O:
 *    - Creación de Memorando (`MEM`), Informe (`INF`) y Proveído (`PROV`) en `BORRADOR`.
 *    - Edición rica (`contenido_estructurado` AST JSON + texto) y reapertura íntegra.
 *    - Vista previa PDF A4 (`%PDF`) sin consumir correlativos (`secuencia_documental_unidad`).
 *    - Vinculación a expediente (`EXP-2026-000001`).
 *    - Competencia de autoridad y preparación para firma (`PENDIENTE_FIRMA` con numeración).
 *    - Firma PAdES incremental simulada de laboratorio (`LAB_CRYPTO_TEST` / `TEST_ONLY`), jamás presentada como oficial RENIEC.
 *    - Rechazo fail-closed de emisión oficial (`422 FIRMA_LABORATORIO_NO_OFICIAL`) vs consolidación `EMITIDO` de `PROV` sin correlativo.
 *    - Derivación y recepción en RutaDoc (`MP -> SDA -> DIR`).
 *    - Notificación SMTP capturada exclusivamente en Mailpit (`127.0.0.1:8025`).
 *    - Trazabilidad RutaDoc + bitácora WORM (`sigd_audit.bitacora_auditoria`) con triggers activos.
 * 5. Integridad 100% inalterada de `sigd_prueba`.
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { SmtpService } from '../../../../src/core/notifications/smtp.service.js';
import { esModoEstrictoAutorizacion } from '../../../../src/core/auth/authorization.service.js';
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
      '-F',
      '|',
      '-c',
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM sigd_audit.bitacora_auditoria), (SELECT count(*) FROM public.sigd_migraciones);',
    ],
    { encoding: 'utf8' },
  ).trim();
}

async function loginSinExponerSecretos(
  app: ReturnType<typeof construirApp>,
  identificador: string,
  password: string,
  contexto: 'INSTITUCIONAL' | 'PERSONAL',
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

async function ejecutar(): Promise<void> {
  console.log('\n===========================================================================');
  console.log(' SIGD — VALIDACIÓN DOCUMENTAL INTEGRAL CON EL NUEVO RBAC (sigd_lab)');
  console.log('===========================================================================\n');

  const cfgLab = cargarYValidarEntornoLab({ exigirPuertosLab: true });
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
  const siglasPrevias = new Map<string, boolean>();

  try {
    // -------------------------------------------------------------------------
    // 1. Credenciales con '#' íntegras y login real 10/10 usuarios sintéticos
    // -------------------------------------------------------------------------
    const usuariosSpec: Array<{ user: string; envVar: string; ctx: 'INSTITUCIONAL' | 'PERSONAL' }> = [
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

    const sesiones = new Map<string, { token: string; usuarioId: string }>();
    let todasContienenNumeral = true;
    for (const spec of usuariosSpec) {
      const secretVal = process.env[spec.envVar] ?? '';
      if (!secretVal.includes('#2026!')) {
        todasContienenNumeral = false;
      }
      const login = await loginSinExponerSecretos(app, spec.user, secretVal, spec.ctx);
      if (login.status === 200 && login.token) {
        sesiones.set(spec.user, { token: login.token, usuarioId: login.usuarioId });
      }
    }

    afirmar(
      '1. Entorno sigd_lab estricto, contraseñas con # preservadas y login 10/10 exitoso',
      cfgLab.databaseName === 'sigd_lab' &&
        esModoEstrictoAutorizacion() &&
        todasContienenNumeral &&
        sesiones.size === 10,
      `db=${cfgLab.databaseName}, strict=${esModoEstrictoAutorizacion()}, numeralOk=${todasContienenNumeral}, logins=${sesiones.size}/10`,
    );

    const tokAdminTech = sesiones.get('admin_tech_lab')!.token;
    const tokMp = sesiones.get('mesa_partes_lab')!.token;
    const tokEsp = sesiones.get('especialista_lab')!.token;
    const tokSec = sesiones.get('secretario_lab')!.token;
    const tokCoordDsi = sesiones.get('coord_dsi_lab')!.token;
    const tokSubdir = sesiones.get('subdirector_lab')!.token;
    const tokDir = sesiones.get('director_lab')!.token;
    const tokTes = sesiones.get('tesorero_lab')!.token;
    const tokAud = sesiones.get('auditor_lab')!.token;
    const tokCiu = sesiones.get('ciudadano_lab')!.token;

    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE vigente = true`,
    );
    const areaMap = new Map(areasRes.rows.map((a) => [a.codigo, a.area_id]));
    const dirId = areaMap.get('DIR')!;
    const sdaId = areaMap.get('SDA')!;
    const mpId = areaMap.get('MP')!;
    const tesId = areaMap.get('TES')!;
    const secAcadId = areaMap.get('SEC_ACAD')!;
    const dsiId = areaMap.get('COORD_DSI')!;

    const expSeedRes = await pool.query<{ expediente_id: string; codigo_expediente: string }>(
      `SELECT expediente_id::text, codigo_expediente FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000001' LIMIT 1`,
    );
    const expId = expSeedRes.rows[0].expediente_id;

    // -------------------------------------------------------------------------
    // 2. Plantillas existentes sin sustitución silenciosa de MEMORANDO_A4_V1
    // -------------------------------------------------------------------------
    const catDocRes = await request(app)
      .get('/api/v1/documentos/institucionales/catalogo')
      .set('Authorization', `Bearer ${tokEsp}`);
    const tiposCat = (catDocRes.body?.tipos ?? []) as Array<{
      codigo: string;
      estado_implementacion: string;
      plantilla_codigo: string;
    }>;
    const tplMem = tiposCat.find((t) => t.codigo === 'MEM');
    const tplInf = tiposCat.find((t) => t.codigo === 'INF');
    const tplProv = tiposCat.find((t) => t.codigo === 'PROV');
    const tplRes = tiposCat.find((t) => t.codigo === 'RES');

    afirmar(
      '2. Plantillas documentales intactas: MEMORANDO_A4_V1, INFORME_A4_V1, PROVEIDO_A4_V1 operativas y RES en EN_DISENO',
      catDocRes.status === 200 &&
        tplMem?.plantilla_codigo === 'MEMORANDO_A4_V1' &&
        tplMem.estado_implementacion === 'OPERATIVO' &&
        tplInf?.plantilla_codigo === 'INFORME_A4_V1' &&
        tplInf.estado_implementacion === 'OPERATIVO' &&
        tplProv?.plantilla_codigo === 'PROVEIDO_A4_V1' &&
        tplProv.estado_implementacion === 'OPERATIVO' &&
        tplRes?.estado_implementacion === 'EN_DISENO',
      `status=${catDocRes.status}, mem=${tplMem?.plantilla_codigo}/${tplMem?.estado_implementacion}, inf=${tplInf?.plantilla_codigo}, prov=${tplProv?.plantilla_codigo}, res=${tplRes?.estado_implementacion}`,
    );

    // -------------------------------------------------------------------------
    // 3. Ciclo Documental A–F: Crear MEM, INF, PROV nuevos + Editar + Reabrir + PDF sin correlativo
    // -------------------------------------------------------------------------
    const seqAntesPreviewRes = await pool.query<{ c: string }>(
      `SELECT COALESCE(SUM(ultimo_correlativo), 0)::text AS c FROM sigd_doc.secuencia_documental_unidad`,
    );
    const seqAntesPreview = Number(seqAntesPreviewRes.rows[0].c);

    // A. Crear Memorando General nuevo (subdirector_lab en SDA -> DIR)
    const crearMemRes = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: '[LAB RBAC] Memorando general sobre validación académica integral',
        referencia: 'EXP-2026-000001',
        cuerpo: 'Por medio del presente memorando general de laboratorio se eleva el resumen de evaluación.',
        remitente_cargo: 'Subdirector Académico',
        remitente_nombre: 'Subdirector Académico [LABORATORIO]',
        destinatario_cargo: 'Director General',
        destinatario_nombre: 'Director General [LABORATORIO]',
      });
    const nuevoMemId = crearMemRes.body?.documento?.documento_interno_id as string;

    // B. Crear Informe nuevo (especialista_lab en SDA -> DIR)
    const crearInfRes = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokEsp}`)
      .send({
        tipo_documental_codigo: 'INF',
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: '[LAB RBAC] Informe técnico de verificación documental',
        cuerpo: 'I. ANTECEDENTES: Prueba aislada en sigd_lab. II. CONCLUSIONES: Flujo validado.',
      });
    const nuevoInfId = crearInfRes.body?.documento?.documento_interno_id as string;

    // C. Crear Proveído nuevo (mesa_partes_lab en MP -> SDA, vinculado al expediente)
    const crearProvRes = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokMp}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: mpId,
        area_destinataria_id: sdaId,
        expediente_id: expId,
        asunto: '[LAB RBAC] Proveído de pase documental MP -> SDA',
        cuerpo: 'Remítase el expediente EXP-2026-000001 a la Subdirección Académica para evaluación.',
      });
    const nuevoProvId = crearProvRes.body?.documento?.documento_interno_id as string;

    // D. Editar borrador MEM con contenido estructurado TipTap AST JSON canónico
    const astTipTap = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'justify' },
          content: [
            { type: 'text', text: 'Texto enriquecido editado con ' },
            { type: 'text', text: 'formato TipTap estructurado', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' y tabla verificada.' },
          ],
        },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Concepto' }] }] },
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Estado' }] }] },
              ],
            },
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Validación RBAC' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Aprobado en sigd_lab' }] }] },
              ],
            },
          ],
        },
      ],
    };

    const shaPreEditMem = crearMemRes.body?.documento?.sha256_preliminar;
    const editMemRes = await request(app)
      .put(`/api/v1/documentos/institucionales/${nuevoMemId}`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({
        asunto: '[LAB RBAC] Memorando general editado y verificado en TipTap',
        cuerpo: 'Texto enriquecido editado con formato TipTap estructurado y tabla verificada.',
        contenido_estructurado: astTipTap,
        sha256_esperado: shaPreEditMem,
      });

    // E. Reabrir documento desde BD y verificar persistencia íntegra del contenido editado
    const reabrirMemRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${nuevoMemId}`)
      .set('Authorization', `Bearer ${tokSubdir}`);

    // F. Previsualizar PDF A4 sin consumir correlativos
    const previewMemPdfRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${nuevoMemId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .buffer(true)
      .parse(parserBinario);

    const previewInfPdfRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${nuevoInfId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokEsp}`)
      .buffer(true)
      .parse(parserBinario);

    const seqDespuesPreviewRes = await pool.query<{ c: string }>(
      `SELECT COALESCE(SUM(ultimo_correlativo), 0)::text AS c FROM sigd_doc.secuencia_documental_unidad`,
    );
    const seqDespuesPreview = Number(seqDespuesPreviewRes.rows[0].c);

    afirmar(
      '3. Ciclo A-F: MEM, INF y PROV creados en BORRADOR, editado TipTap AST, reabierto íntegro y vista previa A4 sin consumir correlativos',
      crearMemRes.status === 201 &&
        crearMemRes.body?.documento?.estado === 'BORRADOR' &&
        crearMemRes.body?.documento?.numero_documento === null &&
        crearInfRes.status === 201 &&
        crearInfRes.body?.documento?.estado === 'BORRADOR' &&
        crearProvRes.status === 201 &&
        crearProvRes.body?.documento?.estado === 'BORRADOR' &&
        editMemRes.status === 200 &&
        reabrirMemRes.status === 200 &&
        reabrirMemRes.body?.asunto === '[LAB RBAC] Memorando general editado y verificado en TipTap' &&
        reabrirMemRes.body?.contenido_estructurado?.content?.length === 2 &&
        previewMemPdfRes.status === 200 &&
        (previewMemPdfRes.body as Buffer).subarray(0, 4).toString('utf8') === '%PDF' &&
        previewInfPdfRes.status === 200 &&
        (previewInfPdfRes.body as Buffer).subarray(0, 4).toString('utf8') === '%PDF' &&
        seqDespuesPreview === seqAntesPreview,
      `mem=${crearMemRes.status}, inf=${crearInfRes.status}, prov=${crearProvRes.status}, edit=${editMemRes.status}, reabrir=${reabrirMemRes.status}, pdfMem=${previewMemPdfRes.status}, seqPre=${seqAntesPreview}, seqPost=${seqDespuesPreview}`,
    );

    // -------------------------------------------------------------------------
    // 4. Pruebas de Autorizaciones Documentales por Rol (evaluadas en backend)
    // -------------------------------------------------------------------------
    // 4.1 Administrador técnico: bloqueado redactar, leer, preparar firma y resolver
    const admCrear = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokAdminTech}`)
      .send({ tipo_documental_codigo: 'MEM', area_emisora_id: dirId, area_destinataria_id: sdaId, asunto: 'Bloqueo Admin', cuerpo: 'Intento indebido de administrador técnico.' });
    const admLeer = await request(app)
      .get(`/api/v1/documentos/institucionales/${nuevoMemId}`)
      .set('Authorization', `Bearer ${tokAdminTech}`);
    const admPrepFirma = await request(app)
      .post(`/api/v1/documentos/institucionales/${nuevoMemId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokAdminTech}`)
      .set('Idempotency-Key', `lab-adm-prep-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });
    const admResolver = await request(app)
      .post(`/api/v1/expedientes/${expId}/resolver`)
      .set('Authorization', `Bearer ${tokAdminTech}`)
      .send({ resultado_resumen: 'Intento resolver por administrador técnico' });

    // 4.2 Mesa de Partes: bloqueado fuera de MP (ej. en SDA) y bloqueado firmar
    const mpCrearSda = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokMp}`)
      .send({ tipo_documental_codigo: 'MEM', area_emisora_id: sdaId, area_destinataria_id: dirId, asunto: 'Intento MP en SDA', cuerpo: 'Mesa de partes fuera de unidad.' });
    const mpFirmar = await request(app)
      .post(`/api/v1/documentos/institucionales/${nuevoMemId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokMp}`)
      .set('Idempotency-Key', `lab-mp-prep-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });

    // 4.3 Especialista (SDA): bloqueado en unidad no autorizada (COORD_DSI) y bloqueado al intentar preparar firma en unidad ajena (COORD_DSI)
    const espCrearDsi = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokEsp}`)
      .send({ tipo_documental_codigo: 'INF', area_emisora_id: dsiId, area_destinataria_id: sdaId, asunto: 'Intento especialista en DSI', cuerpo: 'Unidad no autorizada.' });

    // 4.4 Coordinador DSI (`coord_dsi_lab`): prepara documentos en su área COORD_DSI, bloqueado en SDA
    const dsiCrearPropio = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokCoordDsi}`)
      .send({ tipo_documental_codigo: 'INF', area_emisora_id: dsiId, area_destinataria_id: sdaId, asunto: 'Informe de Coordinación DSI', cuerpo: 'Documento preparado por coordinador en su unidad.' });
    const dsiCrearAjeno = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokCoordDsi}`)
      .send({ tipo_documental_codigo: 'INF', area_emisora_id: sdaId, area_destinataria_id: dirId, asunto: 'Intento coordinador en SDA', cuerpo: 'Fuera de área DSI.' });

    // 4.5 Subdirector (`subdirector_lab` SDA): NO firma por Dirección General (DIR) ni por subordinada COORD_DSI sin facultad expresa
    const subdirFirmaDir = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({ tipo_documental_codigo: 'MEM', area_emisora_id: dirId, area_destinataria_id: sdaId, asunto: 'Intento subdir como DIR', cuerpo: 'No autorizado en DIR.' });
    const docDsiId = dsiCrearPropio.body?.documento?.documento_interno_id as string;
    const espFirmarSda = await request(app)
      .post(`/api/v1/documentos/institucionales/${docDsiId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokEsp}`)
      .set('Idempotency-Key', `lab-esp-prep-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });
    const subdirPrepDsi = await request(app)
      .post(`/api/v1/documentos/institucionales/${docDsiId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .set('Idempotency-Key', `lab-subdir-prep-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });

    // 4.6 Secretario Académico (`secretario_lab` SEC_ACAD): crea en SEC_ACAD, bloqueado en SDA/DIR
    const secCrearPropio = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokSec}`)
      .send({ tipo_documental_codigo: 'MEM', area_emisora_id: secAcadId, area_destinataria_id: dirId, asunto: 'Memo Secretaría Académica', cuerpo: 'Redacción propia en SEC_ACAD.' });
    const secCrearAjeno = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokSec}`)
      .send({ tipo_documental_codigo: 'MEM', area_emisora_id: dirId, area_destinataria_id: sdaId, asunto: 'Intento secretario en DIR', cuerpo: 'No autorizado en DIR.' });

    // 4.7 Tesorería (`tesorero_lab` TES): redacta en TES, no accede a documentos ajenos (SDA)
    const tesCrearPropio = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokTes}`)
      .send({ tipo_documental_codigo: 'INF', area_emisora_id: tesId, area_destinataria_id: dirId, asunto: 'Informe de Tesorería', cuerpo: 'Recaudación e ingresos en TES.' });
    const tesLeerAjeno = await request(app)
      .get(`/api/v1/documentos/institucionales/${nuevoMemId}`)
      .set('Authorization', `Bearer ${tokTes}`);

    // 4.8 Auditor (`auditor_lab`): lectura en DocuCore (200), escritura/derivación/firma denegadas (403)
    const audLeerDoc = await request(app)
      .get(`/api/v1/documentos/institucionales/${nuevoMemId}`)
      .set('Authorization', `Bearer ${tokAud}`);
    const audPdf = await request(app)
      .get(`/api/v1/documentos/institucionales/${nuevoMemId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokAud}`);
    const audEscribir = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokAud}`)
      .send({ tipo_documental_codigo: 'MEM', area_emisora_id: dirId, area_destinataria_id: sdaId, asunto: 'Intento auditor escribir', cuerpo: 'Solo lectura estricta.' });
    const audEditar = await request(app)
      .put(`/api/v1/documentos/institucionales/${nuevoMemId}`)
      .set('Authorization', `Bearer ${tokAud}`)
      .send({ asunto: 'Intento auditor editar' });

    // 4.9 Ciudadano (`ciudadano_lab`): denegado acceso a cualquier documento interno (403)
    const ciuList = await request(app)
      .get('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokCiu}`);
    const ciuLeer = await request(app)
      .get(`/api/v1/documentos/institucionales/${nuevoMemId}`)
      .set('Authorization', `Bearer ${tokCiu}`);

    // 4.10 Director (`director_lab` DIR): crea dentro de DIR (201), bloqueado redactar en TES (403)
    const dirCrearPropio = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokDir}`)
      .send({ tipo_documental_codigo: 'MEM', area_emisora_id: dirId, area_destinataria_id: sdaId, asunto: 'Memorando de Dirección General', cuerpo: 'Disposición emitida desde Dirección General.' });
    const dirCrearAjeno = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokDir}`)
      .send({ tipo_documental_codigo: 'INF', area_emisora_id: tesId, area_destinataria_id: dirId, asunto: 'Intento DIR redactar como TES', cuerpo: 'Fuera de competencia DIR.' });
    const docDirId = dirCrearPropio.body?.documento?.documento_interno_id as string;

    afirmar(
      '4. Matriz de autorizaciones documentales en backend por los 10 perfiles sintéticos',
      admCrear.status === 403 &&
        admLeer.status === 403 &&
        admPrepFirma.status === 403 &&
        admResolver.status === 403 &&
        mpCrearSda.status === 403 &&
        mpFirmar.status === 403 &&
        espCrearDsi.status === 403 &&
        espFirmarSda.status === 403 &&
        dsiCrearPropio.status === 201 &&
        dsiCrearAjeno.status === 403 &&
        subdirFirmaDir.status === 403 &&
        subdirPrepDsi.status === 403 &&
        secCrearPropio.status === 201 &&
        secCrearAjeno.status === 403 &&
        tesCrearPropio.status === 201 &&
        tesLeerAjeno.status === 403 &&
        audLeerDoc.status === 200 &&
        audPdf.status === 200 &&
        audEscribir.status === 403 &&
        audEditar.status === 403 &&
        ciuList.status === 403 &&
        ciuLeer.status === 403 &&
        dirCrearPropio.status === 201 &&
        dirCrearAjeno.status === 403,
      `adm=${admCrear.status}/${admLeer.status}/${admPrepFirma.status}/${admResolver.status}, mp=${mpCrearSda.status}/${mpFirmar.status}, esp=${espCrearDsi.status}/${espFirmarSda.status}, dsi=${dsiCrearPropio.status}/${dsiCrearAjeno.status}, subdir=${subdirFirmaDir.status}/${subdirPrepDsi.status}, sec=${secCrearPropio.status}/${secCrearAjeno.status}, tes=${tesCrearPropio.status}/${tesLeerAjeno.status}, aud=${audLeerDoc.status}/${audPdf.status}/${audEscribir.status}/${audEditar.status}, ciu=${ciuList.status}/${ciuLeer.status}, dir=${dirCrearPropio.status}/${dirCrearAjeno.status}`,
    );

    // 4.11 Permisos revocados y encargaturas vencidas denegados de inmediato en endpoints documentales
    const coordId = sesiones.get('coord_dsi_lab')!.usuarioId;
    const espId = sesiones.get('especialista_lab')!.usuarioId;
    const asigTempRes = await request(app)
      .post('/api/v1/autorizacion/asignaciones')
      .set('Authorization', `Bearer ${tokAdminTech}`)
      .send({
        idUsuario: coordId,
        perfilCodigo: 'GESTOR_TESORERIA',
        scope: 'AREA',
        areaId: tesId,
        numeroDocumentoSustento: 'MEM-LAB-REV-DOC',
      });
    const asigTempId = asigTempRes.body?.asignacion?.idAsignacionPerfil as string;
    const coordTesAntes = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokCoordDsi}`)
      .send({ tipo_documental_codigo: 'INF', area_emisora_id: tesId, area_destinataria_id: dirId, asunto: 'Informe temporal en TES', cuerpo: 'Redacción mientras perfil asignado está activo.' });

    const revAsigRes = await request(app)
      .put(`/api/v1/autorizacion/asignaciones/${asigTempId}/revocar`)
      .set('Authorization', `Bearer ${tokAdminTech}`)
      .send({ motivoRevocacion: 'Revocación inmediata tras validación documental' });

    const coordTesDespues = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokCoordDsi}`)
      .send({ tipo_documental_codigo: 'INF', area_emisora_id: tesId, area_destinataria_id: dirId, asunto: 'Intento post revocación en TES', cuerpo: 'Debe ser denegado de inmediato.' });

    // Encargatura temporal vencida en COORD_DSI para especialista_lab
    const cargosRes = await request(app)
      .get('/api/v1/organizacion/cargos')
      .set('Authorization', `Bearer ${tokAdminTech}`);
    const cargoId = cargosRes.body?.cargos?.[0]?.cargoId as string;
    const encRes = await request(app)
      .post('/api/v1/organizacion/responsabilidades-temporales')
      .set('Authorization', `Bearer ${tokAdminTech}`)
      .send({
        tipoResponsabilidad: 'ENCARGATURA',
        idUsuario: espId,
        cargoId,
        areaId: dsiId,
        vigenteDesde: new Date(Date.now() - 3600_000).toISOString(),
        vigenteHasta: new Date(Date.now() + 3600_000).toISOString(),
        tipoDocumentoSustento: 'MEMORANDO',
        numeroDocumentoSustento: 'MEM-LAB-ENC-DOC',
        alcance: {
          tipoActuacion: 'REDACCION',
          permisos: ['DOCUMENTO_REDACTAR', 'DOCUMENTO_VER'],
          heredaPorJerarquia: false,
        },
      });
    const encId = encRes.body?.responsabilidad?.idResponsabilidad as string;
    await pool.query(
      `UPDATE sigd_org.responsabilidad_temporal
          SET vigente_hasta = now() - interval '2 minutes'
        WHERE id_responsabilidad = $1::uuid`,
      [encId],
    );
    const espDsiTrasVencer = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokEsp}`)
      .send({ tipo_documental_codigo: 'INF', area_emisora_id: dsiId, area_destinataria_id: sdaId, asunto: 'Intento tras vencer encargatura', cuerpo: 'Debe denegarse inmediatamente tras expirar vigente_hasta.' });

    afirmar(
      '5. Revocación de perfil y expiración de encargatura deniegan creación documental de inmediato (403)',
      asigTempRes.status === 201 &&
        coordTesAntes.status === 201 &&
        revAsigRes.status === 200 &&
        coordTesDespues.status === 403 &&
        encRes.status === 201 &&
        espDsiTrasVencer.status === 403,
      `asig=${asigTempRes.status}, antes=${coordTesAntes.status}, rev=${revAsigRes.status}, despues=${coordTesDespues.status}, enc=${encRes.status}, vencida=${espDsiTrasVencer.status}`,
    );

    // -------------------------------------------------------------------------
    // 5. Ciclo Documental G–K: Vincular, Preparar Firma, Firma Simulada Lab y Numeración/Emisión
    // -------------------------------------------------------------------------
    // G. Vincular MEM e INF al expediente EXP-2026-000001
    const vincMemRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${nuevoMemId}/vincular-expediente`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .send({ expediente_id: expId });
    const vincInfRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${nuevoInfId}/vincular-expediente`)
      .set('Authorization', `Bearer ${tokEsp}`)
      .send({ expediente_id: expId });

    // H & I. Regla fail-closed sin sigla aprobada oficial, luego aprobación sintética en sigd_lab para DIR y SDA
    const prepSinSigla = await request(app)
      .post(`/api/v1/documentos/institucionales/${docDirId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokDir}`)
      .set('Idempotency-Key', `lab-prep-nosigla-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });

    const siglasAntesRes = await pool.query<{ area_id: string; aprobado_oficial: boolean }>(
      `SELECT area_id::text, aprobado_oficial
         FROM sigd_doc.sigla_documental_area
        WHERE area_id = ANY($1::uuid[])`,
      [[dirId, sdaId]],
    );
    for (const fila of siglasAntesRes.rows) {
      siglasPrevias.set(fila.area_id, Boolean(fila.aprobado_oficial));
    }

    await pool.query(
      `UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = true WHERE area_id = ANY($1::uuid[])`,
      [[dirId, sdaId]],
    );

    const prepDirOk = await request(app)
      .post(`/api/v1/documentos/institucionales/${docDirId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokDir}`)
      .set('Idempotency-Key', `lab-prep-dir-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });

    const prepMemSda = await request(app)
      .post(`/api/v1/documentos/institucionales/${nuevoMemId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .set('Idempotency-Key', `lab-prep-sda-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });
    const espIntentaFirmarSda = await request(app)
      .post(`/api/v1/documentos/memorandos/${nuevoMemId}/firma/preparar`)
      .set('Authorization', `Bearer ${tokEsp}`)
      .send({});

    // Intento de edición post-preparación rechazado (BORRADOR -> PENDIENTE_FIRMA inmutable)
    const editPostPrepBloq = await request(app)
      .put(`/api/v1/documentos/institucionales/${docDirId}`)
      .set('Authorization', `Bearer ${tokDir}`)
      .send({ asunto: 'Intento mutar documento PENDIENTE_FIRMA' });

    // J. Firma criptográfica PAdES incremental simulada de laboratorio por Director General [LABORATORIO]
    const prepPaqDir = await request(app)
      .post(`/api/v1/documentos/memorandos/${docDirId}/firma/preparar`)
      .set('Authorization', `Bearer ${tokDir}`)
      .send({});
    const prepIdDir = prepPaqDir.body?.preparacion_id as string;
    const paqPdfDir = await request(app)
      .get(`/api/v1/documentos/memorandos/${docDirId}/firma/paquete-pdf?preparacion_id=${prepIdDir}`)
      .set('Authorization', `Bearer ${tokDir}`)
      .buffer(true)
      .parse(parserBinario);

    const { certPem: certDir, keyPem: keyDir } = generarCertificadoX509Laboratorio({
      caCertPem: SIGD_TEST_CA_PEM,
      caKeyPem: SIGD_TEST_CA_KEY_PEM,
      dni: '90000007',
      nombreComun: 'Director General [LABORATORIO]',
      validoDesde: new Date('2026-01-01T00:00:00Z'),
      validoHasta: new Date('2028-12-31T23:59:59Z'),
      serialNumber: 910007,
    });
    const pdfDirFirmado = firmarPdfPadesIncrementalLab(paqPdfDir.body as Buffer, {
      certPem: certDir,
      privateKeyPem: keyDir,
      caCertPem: SIGD_TEST_CA_PEM,
    });

    const firmaDirRes = await request(app)
      .post(`/api/v1/documentos/memorandos/${docDirId}/firma/registrar`)
      .set('Authorization', `Bearer ${tokDir}`)
      .set('Idempotency-Key', `lab-firma-dir-${crypto.randomUUID()}`)
      .send({
        preparacion_id: prepIdDir,
        pdf_firmado_b64: pdfDirFirmado.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });

    // K. Emisión oficial bloqueada con certificado de laboratorio (422 FIRMA_LABORATORIO_NO_OFICIAL)
    const emitirDirBloq = await request(app)
      .post(`/api/v1/documentos/memorandos/${docDirId}/emitir`)
      .set('Authorization', `Bearer ${tokDir}`)
      .set('Idempotency-Key', `lab-emit-dir-${crypto.randomUUID()}`)
      .send({ confirmar_emision: true });

    // Consolidación sin firma de PROV -> EMITIDO sin correlativo
    const consolProvRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${nuevoProvId}/consolidar`)
      .set('Authorization', `Bearer ${tokMp}`)
      .set('Idempotency-Key', `lab-consol-prov-${crypto.randomUUID()}`)
      .send({});

    afirmar(
      '6. Ciclo G-K: Vinculación, rechazo sin sigla (422), preparación numerada (PENDIENTE_FIRMA), especialista bloqueado de firmar en SDA (403), firma PAdES simulada (FIRMADO), bloqueo emisión oficial (422) y PROV consolidado (EMITIDO)',
      vincMemRes.status === 200 &&
        vincInfRes.status === 200 &&
        prepSinSigla.status === 422 &&
        prepDirOk.status === 200 &&
        prepDirOk.body?.documento?.estado === 'PENDIENTE_FIRMA' &&
        typeof prepDirOk.body?.documento?.numero_documento === 'string' &&
        prepMemSda.status === 200 &&
        espIntentaFirmarSda.status === 403 &&
        (editPostPrepBloq.status === 409 || editPostPrepBloq.status === 422 || editPostPrepBloq.status === 400) &&
        prepPaqDir.status === 200 &&
        firmaDirRes.status === 201 &&
        firmaDirRes.body?.memorando?.estado === 'FIRMADO' &&
        firmaDirRes.body?.evidencia?.nivel_confianza === 'LABORATORIO_NO_OFICIAL' &&
        firmaDirRes.body?.evidencia?.certificado_emisor?.toUpperCase().includes('TEST_ONLY') &&
        emitirDirBloq.status === 422 &&
        emitirDirBloq.body?.code === 'FIRMA_LABORATORIO_NO_OFICIAL' &&
        consolProvRes.status === 200 &&
        consolProvRes.body?.documento?.estado === 'EMITIDO' &&
        consolProvRes.body?.documento?.numero_documento === null,
      `vinc=${vincMemRes.status}/${vincInfRes.status}, noSigla=${prepSinSigla.status}, prep=${prepDirOk.status}/${prepDirOk.body?.documento?.numero_documento}, sdaPrep=${prepMemSda.status}, espFirmaSda=${espIntentaFirmarSda.status}, editPost=${editPostPrepBloq.status}, firma=${firmaDirRes.status}/${firmaDirRes.body?.evidencia?.nivel_confianza}, emit=${emitirDirBloq.status}/${emitirDirBloq.body?.code}, prov=${consolProvRes.status}/${consolProvRes.body?.documento?.estado}`,
    );

    // -------------------------------------------------------------------------
    // 6. Ciclo L–O: Derivación y recepción en RutaDoc + Mailpit + Trazabilidad y Auditoría WORM
    // -------------------------------------------------------------------------
    const derMpSda = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${tokMp}`)
      .set('Idempotency-Key', `lab-der1-${crypto.randomUUID()}`)
      .send({
        destinos: [{ area_destino_id: sdaId, es_copia: false }],
        proveido: '[LAB RBAC] Pase formal MP -> SDA sustentado con Proveído EMITIDO.',
        documento_interno_id: nuevoProvId,
      });

    const recSda = await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${tokEsp}`)
      .send({});

    // Envío SMTP de notificación de prueba capturada exclusivamente en Mailpit
    const mailBefore = (await (await fetch('http://127.0.0.1:8025/api/v1/messages')).json()) as { total?: number };
    const smtpSvc = new SmtpService();
    const resSmtp = await smtpSvc.enviarCorreo({
      to: 'subdirector.lab@sigd-lab.local',
      subject: '[LABORATORIO RBAC] Derivación documental EXP-2026-000001 recibida en SDA',
      text: 'Notificación de prueba aislada en sigd_lab: Proveído consolidado y Memorando vinculado en SDA.',
      html: '<p>Notificación de prueba aislada en <strong>sigd_lab</strong>: Proveído consolidado y Memorando vinculado en SDA.</p>',
    });
    const mailAfter = (await (await fetch('http://127.0.0.1:8025/api/v1/messages')).json()) as {
      total?: number;
      messages?: Array<{ Subject?: string; To?: Array<{ Address?: string }> }>;
    };

    // Consultar trazabilidad RutaDoc y bitácora WORM (incluyendo estado activo de triggers WORM)
    const trazRes = await request(app)
      .get(`/api/v1/expedientes/${expId}/trazabilidad`)
      .set('Authorization', `Bearer ${tokAud}`);
    const wormAuditRes = await request(app)
      .get('/api/v1/autorizacion/auditoria?limite=40')
      .set('Authorization', `Bearer ${tokAud}`);

    const dbWormChecks = await pool.query<{
      movs: string;
      audit_docs: string;
      triggers_worm_activos: string;
      triggers_worm_deshabilitados: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid) AS movs,
         (SELECT count(*)::text FROM sigd_audit.bitacora_auditoria WHERE esquema IN ('sigd_doc', 'sigd_org', 'sigd_rut')) AS audit_docs,
         (SELECT count(*)::text FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'sigd_audit' AND c.relname = 'bitacora_auditoria' AND NOT t.tgisinternal AND t.tgenabled <> 'D') AS triggers_worm_activos,
         (SELECT count(*)::text FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'sigd_audit' AND c.relname = 'bitacora_auditoria' AND NOT t.tgisinternal AND t.tgenabled = 'D') AS triggers_worm_deshabilitados`,
      [expId],
    );
    const w = dbWormChecks.rows[0];

    const objsDocs = await s3Client.send(new ListObjectsV2Command({ Bucket: s3Cfg.bucketDocumentos }));

    afirmar(
      '7. Ciclo L-O: Derivación MP->SDA, recepción en SDA, SMTP capturado en Mailpit, trazabilidad, auditoría WORM intacta y MinIO aislado',
      derMpSda.status === 200 &&
        recSda.status === 200 &&
        resSmtp.status === 'ACEPTADO_SMTP' &&
        (mailAfter.total ?? 0) > (mailBefore.total ?? 0) &&
        mailAfter.messages?.[0]?.To?.some((t) => t.Address === 'subdirector.lab@sigd-lab.local') === true &&
        trazRes.status === 200 &&
        wormAuditRes.status === 200 &&
        Number(w.movs) >= 2 &&
        Number(w.audit_docs) > 0 &&
        Number(w.triggers_worm_activos) >= 1 &&
        Number(w.triggers_worm_deshabilitados) === 0 &&
        (objsDocs.Contents?.length ?? 0) >= 2,
      `der=${derMpSda.status}, rec=${recSda.status}, smtp=${resSmtp.status}, mail=${mailBefore.total}->${mailAfter.total}, traz=${trazRes.status}, worm=${JSON.stringify(w)}, s3Docs=${objsDocs.Contents?.length ?? 0}`,
    );

    // -------------------------------------------------------------------------
    // 7. Integridad final absoluta de sigd_prueba
    // -------------------------------------------------------------------------
    const postSigdPrueba = leerSnapshotSigdPrueba();
    afirmar(
      '8. sigd_prueba permanece 100% intacta tras toda la validación documental RBAC',
      preSigdPrueba === postSigdPrueba,
      `pre=${preSigdPrueba} | post=${postSigdPrueba}`,
    );
  } finally {
    for (const [idArea, estadoPrevio] of siglasPrevias.entries()) {
      await pool
        .query(
          `UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = $2 WHERE area_id = $1::uuid`,
          [idArea, estadoPrevio],
        )
        .catch(() => undefined);
    }
    s3Client.destroy();
    await cerrarRecursosApp(app);
    await pool.end();
  }

  const fallidos = resultados.filter((r) => !r.ok);
  console.log(`\nRESUMEN VALIDACION DOCUMENTAL RBAC: ${resultados.length - fallidos.length}/${resultados.length} PASS`);
  process.exit(fallidos.length > 0 ? 1 : 0);
}

ejecutar().catch((err) => {
  console.error('[VALIDACION_DOC_RBAC] Error fatal:', err);
  process.exit(1);
});
