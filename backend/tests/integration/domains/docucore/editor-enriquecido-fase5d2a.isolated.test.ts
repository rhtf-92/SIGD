/**
 * Suite End-to-End Aislada — Fase 5D.2A: Editor Documental Enriquecido con Vista Previa en Tiempo Real
 *
 * REGLAS DE INTEGRIDAD:
 * - Se ejecuta EXCLUSIVAMENTE en base temporal aislada (sigd_test_5d2a_isolated) restaurada
 *   desde respaldo post-M60/M61 (nunca altera sigd_prueba ni consume correlativos operativos).
 * - Usa almacenamiento temporal local aislado (soloLocal: true).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import { Pool } from 'pg';
import request from 'supertest';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { MemorandoStorageService } from '../../../../src/domains/docucore/memorandoStorage.service.js';

const DB_NAME = 'sigd_test_5d2a_isolated';
const DATABASE_URL = `postgres://postgres:postgres_password@172.20.157.19:5432/${DB_NAME}`;
const DUMP_POST_M61 = 'C:\\SIGD_BACKUPS\\sigd_prueba_post_m60_m61_20261122_0814.dump';

const JWT_SECRET =
  process.env.AUTH_JWT_SECRET ||
  'nKqasrFsaaDNEEQoEZ7_9MUcxDisFemA219Yp4mO94UuE-ausA7Eztrpy8P3eMoZKC3Z7-D5_4nM6h8SHfrL2g';
process.env.AUTH_JWT_SECRET = JWT_SECRET;

const ID_AREA_SDA = 'a0000000-0000-0000-0000-000000000001';
const ID_AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const ID_EXP_PILOTO = '3ca33795-c678-4350-86ea-0e656fa68f46'; // EXP-2026-599002

const ID_ESP_SDA = '008feadd-98f6-4787-b655-a766623ac154'; // especialista_demo
const ID_SEC_SDA = 'f62b07fa-6257-4d06-be7d-940b7305ae67'; // secretario_demo
const ID_DUAL_SUIZA = '8eb2647c-8e24-4cdf-b9c3-b19454772063'; // demo_dual_suiza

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

function emitirToken(usuarioId: string, rol: string, tokenVersion = 1): string {
  return firmarTokenAcceso({
    sub: usuarioId,
    roles: [rol],
    ctx: 'INSTITUCIONAL',
    tv: tokenVersion,
    secreto: JWT_SECRET,
  });
}

function restaurarDumpAislado(dbName: string) {
  execFileSync(
    'docker',
    ['exec', 'sigd_postgres', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS ${dbName};`],
    { stdio: 'pipe' },
  );
  execFileSync(
    'docker',
    ['exec', 'sigd_postgres', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', `CREATE DATABASE ${dbName};`],
    { stdio: 'pipe' },
  );
  const dumpBytes = fs.readFileSync(DUMP_POST_M61);
  execFileSync(
    'docker',
    ['exec', '-i', 'sigd_postgres', 'pg_restore', '-U', 'postgres', '-d', dbName, '--no-owner', '--exit-on-error', '--single-transaction'],
    { input: dumpBytes, stdio: ['pipe', 'pipe', 'pipe'] },
  );
}

const AST_ENRIQUECIDO_EJEMPLO = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 2, textAlign: 'center' },
      content: [{ type: 'text', text: 'I. ANTECEDENTES ACADÉMICOS — N.º 015 «SUIZA»' }],
    },
    {
      type: 'paragraph',
      attrs: { textAlign: 'justify' },
      content: [
        { type: 'text', text: 'Por medio del presente documento se informa con caracteres especiales (ñ, áéíóú, "comillas", → verificación) el resultado ' },
        { type: 'text', text: 'prioritario y subrayado', marks: [{ type: 'bold' }, { type: 'underline' }] },
        { type: 'text', text: ' respecto a la ' },
        { type: 'text', text: 'programación académica 2026', marks: [{ type: 'italic' }] },
        { type: 'text', text: '.' },
      ],
    },
    {
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Primer punto con viñeta institucional.' }] }] },
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Segundo punto verificado en A4.' }] }] },
      ],
    },
    {
      type: 'orderedList',
      attrs: { start: 1, type: null },
      content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Acción numerada inicial.' }] }] },
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Seguimiento documental final.' }] }] },
      ],
    },
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ítem' }] }] },
            { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'center' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Unidad / Responsable' }] }] },
            { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Estado' }] }] },
          ],
        },
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '01' }] }] },
            { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Subdirección Académica (SDA)' }] }] },
            { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Conforme' }] }] },
          ],
        },
      ],
    },
  ],
};

async function run() {
  console.log('\n=========================================================================');
  console.log(' SIGD — FASE 5D.2A: PRUEBAS EDITOR DOCUMENTAL ENRIQUECIDO Y PREVIEW A4');
  console.log('=========================================================================\n');

  const tmpStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-5d2a-storage-'));
  let pool: Pool | null = null;
  let app: ReturnType<typeof construirApp> | null = null;

  try {
    restaurarDumpAislado(DB_NAME);
    pool = new Pool({ connectionString: DATABASE_URL, max: 10 });

    const checkDb = await pool.query<{ current_database: string }>('SELECT current_database()');
    if (checkDb.rows[0]?.current_database === 'sigd_prueba') {
      throw new Error('PELIGRO: Prohibido ejecutar sobre sigd_prueba');
    }

    const tvRes = await pool.query<{ id_usuario: string; token_version: number }>(
      `SELECT id_usuario::text, token_version FROM sigd_auth.cuenta_usuario WHERE id_usuario = ANY($1::uuid[])`,
      [[ID_ESP_SDA, ID_SEC_SDA, ID_DUAL_SUIZA]],
    );
    const tvMap = new Map(tvRes.rows.map((r) => [r.id_usuario, r.token_version]));
    const tokenEsp = emitirToken(ID_ESP_SDA, 'ESPECIALISTA', tvMap.get(ID_ESP_SDA) ?? 1);
    const tokenSec = emitirToken(ID_SEC_SDA, 'SECRETARIO', tvMap.get(ID_SEC_SDA) ?? 1);
    const tokenDual = emitirToken(ID_DUAL_SUIZA, 'ESPECIALISTA', tvMap.get(ID_DUAL_SUIZA) ?? 1);

    const storageLocal = new MemorandoStorageService(undefined, {
      dirBase: tmpStorageDir,
      soloLocal: true,
    });
    app = construirApp(pool, {
      memorandosOptions: { storage: storageLocal },
    });

    // -------------------------------------------------------------------------
    // 1. Creación de MEM con formato enriquecido (negrita, listas, alineación, tabla)
    // -------------------------------------------------------------------------
    const resMem = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Memorando con contenido enriquecido y tabla N.º 01',
        referencia: 'Oficio Múltiple N.º 004-2026',
        contenido_estructurado: AST_ENRIQUECIDO_EJEMPLO,
      });

    const memId = resMem.body?.documento?.documento_interno_id;
    const shaMemInicial = resMem.body?.documento?.sha256_preliminar;
    const actMemInicial = resMem.body?.documento?.actualizado_en;

    const resMemPdf = await request(app)
      .get(`/api/v1/documentos/institucionales/${memId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokenEsp}`);

    afirmar(
      '1. Creación MEM con AST enriquecido (negrita, cursiva, subrayado, listas, tabla) persiste JSON y genera PDF',
      resMem.status === 201 &&
        Boolean(memId) &&
        resMem.body?.documento?.contenido_estructurado?.type === 'doc' &&
        resMem.body?.documento?.contenido_estructurado?.content?.length === 5 &&
        resMemPdf.status === 200 &&
        Buffer.isBuffer(resMemPdf.body) &&
        resMemPdf.body.toString('utf8', 0, 5) === '%PDF-',
      `status=${resMem.status}, pdf=${resMemPdf.status}`,
    );

    // -------------------------------------------------------------------------
    // 2. Reapertura y edición conservando exactamente el formato y recalculando SHA-256
    // -------------------------------------------------------------------------
    const resGetMem = await request(app)
      .get(`/api/v1/documentos/institucionales/${memId}`)
      .set('Authorization', `Bearer ${tokenEsp}`);

    const astModificado = structuredClone(AST_ENRIQUECIDO_EJEMPLO);
    (astModificado.content[1].content as Array<Record<string, unknown>>).push({
      type: 'text',
      text: ' Párrafo ampliado en segunda edición.',
      marks: [{ type: 'bold' }],
    });

    const resPutMem = await request(app)
      .put(`/api/v1/documentos/institucionales/${memId}`)
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        asunto: 'Memorando enriquecido actualizado (v2)',
        contenido_estructurado: astModificado,
        sha256_esperado: shaMemInicial,
        actualizado_en_esperado: actMemInicial,
      });

    afirmar(
      '2. Reapertura y edición conserva AST estructurado exacto y actualiza SHA-256 borrador',
      resGetMem.status === 200 &&
        resGetMem.body?.contenido_estructurado?.content?.[4]?.type === 'table' &&
        resPutMem.status === 200 &&
        resPutMem.body?.documento?.sha256_preliminar !== shaMemInicial &&
        String(resPutMem.body?.documento?.cuerpo || '').includes('Párrafo ampliado en segunda edición'),
      `get=${resGetMem.status}, put=${resPutMem.status}`,
    );

    // -------------------------------------------------------------------------
    // 3. Control de concurrencia optimista (HTTP 409) al enviar versión obsoleta
    // -------------------------------------------------------------------------
    const resPutConflicto = await request(app)
      .put(`/api/v1/documentos/institucionales/${memId}`)
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        asunto: 'Intento de sobreescritura con hash obsoleto',
        contenido_estructurado: AST_ENRIQUECIDO_EJEMPLO,
        sha256_esperado: shaMemInicial,
        actualizado_en_esperado: actMemInicial,
      });

    afirmar(
      '3. Control optimista de edición concurrente rechaza sobreescritura obsoleta con HTTP 409',
      resPutConflicto.status === 409 &&
        resPutConflicto.body?.code === 'CONFLICTO_EDICION_CONCURRENTE',
      `status=${resPutConflicto.status}, body=${JSON.stringify(resPutConflicto.body)}`,
    );

    // -------------------------------------------------------------------------
    // 4. Vista previa en vivo sin guardar (POST /vista-previa-pdf): cero writes en BD/correlativos
    // -------------------------------------------------------------------------
    const resConteosAntes = await pool.query<{ docs: number; secs: number }>(
      `SELECT (SELECT COUNT(*)::int FROM sigd_doc.documento_interno) AS docs,
              (SELECT COUNT(*)::int FROM sigd_doc.secuencia_documental_unidad) AS secs`,
    );

    const resPreviewVivo = await request(app)
      .post('/api/v1/documentos/institucionales/vista-previa-pdf')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'INF',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Vista previa viva no persistida',
        contenido_estructurado: AST_ENRIQUECIDO_EJEMPLO,
      });

    const resConteosDespues = await pool.query<{ docs: number; secs: number }>(
      `SELECT (SELECT COUNT(*)::int FROM sigd_doc.documento_interno) AS docs,
              (SELECT COUNT(*)::int FROM sigd_doc.secuencia_documental_unidad) AS secs`,
    );

    afirmar(
      '4. Vista previa en tiempo real POST /vista-previa-pdf genera PDF A4 válido sin crear registros ni consumir correlativos',
      resPreviewVivo.status === 200 &&
        Buffer.isBuffer(resPreviewVivo.body) &&
        resPreviewVivo.body.toString('utf8', 0, 5) === '%PDF-' &&
        resConteosAntes.rows[0].docs === resConteosDespues.rows[0].docs &&
        resConteosAntes.rows[0].secs === resConteosDespues.rows[0].secs,
      `status=${resPreviewVivo.status}, antes=${JSON.stringify(resConteosAntes.rows[0])}, despues=${JSON.stringify(resConteosDespues.rows[0])}`,
    );

    // -------------------------------------------------------------------------
    // 5. Documento multipágina + tabla extensa + caracteres especiales (ñ, N.º, tildes, comillas)
    // -------------------------------------------------------------------------
    const filasMultipagina = [
      {
        type: 'tableRow',
        content: [
          { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'N.º' }] }] },
          { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Descripción institucional' }] }] },
        ],
      },
      ...Array.from({ length: 38 }, (_, i) => ({
        type: 'tableRow',
        content: [
          { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: String(i + 1) }] }] },
          {
            type: 'tableCell',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: `Registro técnico N.º ${i + 1} — Verificación de ñ, áéíóú, "Suiza" y salto automático multipágina sin corte de texto.`,
                  },
                ],
              },
            ],
          },
        ],
      })),
    ];

    const resPreviewMultipagina = await request(app)
      .post('/api/v1/documentos/institucionales/vista-previa-pdf')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'INF',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Informe técnico multipágina con tabla extensa',
        contenido_estructurado: {
          type: 'doc',
          content: [
            ...AST_ENRIQUECIDO_EJEMPLO.content,
            { type: 'table', content: filasMultipagina },
          ],
        },
      });
    const pdfMulti = await PDFDocument.load(resPreviewMultipagina.body);

    afirmar(
      '5. Documento multipágina (texto largo + tabla de 38 filas + ñ/acentos/N.º) pagina limpiamente en >=2 páginas A4',
      resPreviewMultipagina.status === 200 && pdfMulti.getPageCount() >= 2,
      `status=${resPreviewMultipagina.status}, pages=${pdfMulti.getPageCount()}`,
    );

    // -------------------------------------------------------------------------
    // 6. Rechazo de contenido HTML inseguro / XSS (<script>, onerror=, javascript:, contenido_html)
    // -------------------------------------------------------------------------
    const resXssScript = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Prueba XSS script en cuerpo',
        cuerpo: 'Texto normal con <script>alert("xss")</script> inyectado.',
      });

    const resXssAst = await request(app)
      .post('/api/v1/documentos/institucionales/vista-previa-pdf')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: ID_AREA_SDA,
        asunto: 'Prueba XSS AST onerror',
        contenido_estructurado: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: '<img src=x onerror=alert(1)> javascript:void(0)' }],
            },
          ],
        },
      });

    const resHtmlRaw = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Prueba propiedad HTML cruda',
        cuerpo: 'Cuerpo suficientemente largo válido.',
        contenido_html: '<p><b>HTML directo</b></p>',
      });

    afirmar(
      '6. Rechazo estricto de HTML inseguro, scripts XSS y payload contenido_html crudo (HTTP 400)',
      resXssScript.status === 400 && resXssAst.status === 400 && resHtmlRaw.status === 400,
      `xssScript=${resXssScript.status}, xssAst=${resXssAst.status}, htmlRaw=${resHtmlRaw.status}`,
    );

    // -------------------------------------------------------------------------
    // 7. Regla de tablas por tipo (PROV bloquea tablas) + consolidación WORM bloquea edición posterior
    // -------------------------------------------------------------------------
    const resProvTabla = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        expediente_id: ID_EXP_PILOTO,
        asunto: 'Proveído con tabla prohibida',
        contenido_estructurado: AST_ENRIQUECIDO_EJEMPLO,
      });

    const resProvOk = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/documentos-actuacion`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Proveído de pase enriquecido sin tabla',
        contenido_estructurado: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              attrs: { textAlign: 'justify' },
              content: [
                { type: 'text', text: 'Remítase a Dirección General con ', marks: [] },
                { type: 'text', text: 'carácter prioritario', marks: [{ type: 'bold' }] },
                { type: 'text', text: ' para atención del expediente.' },
              ],
            },
          ],
        },
      });
    const provId = resProvOk.body?.documento?.documento_interno_id;

    const resConsolidarProv = await request(app)
      .post(`/api/v1/documentos/institucionales/${provId}/consolidar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .set('Idempotency-Key', 'idem-5d2a-prov-001')
      .send({});

    const resEditarProvCongelado = await request(app)
      .put(`/api/v1/documentos/institucionales/${provId}`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({ asunto: 'Intento editar proveído congelado' });

    const resMovsDespues = await pool.query<{ movs: number }>(
      `SELECT COUNT(*)::int AS movs FROM sigd_rut.movimiento_tramite`,
    );

    afirmar(
      '7. PROV rechaza tablas (400), consolida texto enriquecido a EMITIDO y bloquea edición tras congelamiento (409) sin alterar RutaDoc',
      resProvTabla.status === 400 &&
        resProvOk.status === 201 &&
        resConsolidarProv.status === 200 &&
        resConsolidarProv.body?.documento?.estado === 'EMITIDO' &&
        resEditarProvCongelado.status === 409 &&
        resEditarProvCongelado.body?.code === 'DOCUMENTO_CONGELADO_NO_EDITABLE' &&
        resMovsDespues.rows[0].movs === 313,
      `provTabla=${resProvTabla.status}, provOk=${resProvOk.status}, cons=${resConsolidarProv.status}, editCong=${resEditarProvCongelado.status}, movs=${resMovsDespues.rows[0].movs}`,
    );

    // -------------------------------------------------------------------------
    // 8. Compatibilidad retroactiva de borradores heredados de texto plano
    // -------------------------------------------------------------------------
    const resLegacyDraft = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Borrador legado texto plano sin AST',
        cuerpo: 'Párrafo uno de texto plano.\n\nPárrafo dos heredado de fases previas.',
      });
    const legacyId = resLegacyDraft.body?.documento?.documento_interno_id;
    const resLegacyPdf = await request(app)
      .get(`/api/v1/documentos/institucionales/${legacyId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokenEsp}`);

    afirmar(
      '8. Compatibilidad total con borradores de texto plano heredados (creación, lectura y render A4 sin contenido_estructurado)',
      resLegacyDraft.status === 201 &&
        resLegacyDraft.body?.documento?.contenido_estructurado === null &&
        resLegacyPdf.status === 200 &&
        resLegacyPdf.body.toString('utf8', 0, 5) === '%PDF-',
      `legacy=${resLegacyDraft.status}, pdf=${resLegacyPdf.status}`,
    );

    // -------------------------------------------------------------------------
    // 9. Diferenciación real de PDF entre MEM, INF y PROV (tamaños/estructura reales)
    // -------------------------------------------------------------------------
    const resPdfMemTipo = await request(app)
      .post('/api/v1/documentos/institucionales/vista-previa-pdf')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Comparación estructural de plantillas',
        cuerpo: 'Contenido idéntico para validar maquetación diferenciada por plantilla.',
      });
    const resPdfInfTipo = await request(app)
      .post('/api/v1/documentos/institucionales/vista-previa-pdf')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'INF',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Comparación estructural de plantillas',
        cuerpo: 'Contenido idéntico para validar maquetación diferenciada por plantilla.',
      });
    const resPdfProvTipo = await request(app)
      .post('/api/v1/documentos/institucionales/vista-previa-pdf')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        expediente_id: ID_EXP_PILOTO,
        asunto: 'Comparación estructural de plantillas',
        cuerpo: 'Contenido idéntico para validar maquetación diferenciada por plantilla.',
      });

    afirmar(
      '9. Las plantillas MEM, INF y PROV producen PDFs A4 estructuralmente diferenciados ante el mismo contenido base',
      resPdfMemTipo.status === 200 &&
        resPdfInfTipo.status === 200 &&
        resPdfProvTipo.status === 200 &&
        Buffer.compare(resPdfMemTipo.body, resPdfInfTipo.body) !== 0 &&
        Buffer.compare(resPdfInfTipo.body, resPdfProvTipo.body) !== 0 &&
        Buffer.compare(resPdfMemTipo.body, resPdfProvTipo.body) !== 0,
      `sizes: MEM=${resPdfMemTipo.body?.length}, INF=${resPdfInfTipo.body?.length}, PROV=${resPdfProvTipo.body?.length}`,
    );
  } finally {
    if (app) {
      await cerrarRecursosApp(app);
    }
    if (pool) {
      await pool.end();
    }
    try {
      execFileSync(
        'docker',
        ['exec', 'sigd_postgres', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS ${DB_NAME};`],
        { stdio: 'pipe' },
      );
    } catch {
      // Ignorar limpieza si DB ya no existe
    }
    fs.rmSync(tmpStorageDir, { recursive: true, force: true });
  }

  const aprobadas = resultados.filter((r) => r.exito).length;
  const fallidas = resultados.filter((r) => !r.exito).length;
  console.log(`\nRESUMEN 5D.2A: ${aprobadas}/${resultados.length} pruebas aprobadas, ${fallidas} fallidas.\n`);
  process.exit(fallidas > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Error fatal en suite 5D.2A:', err);
  process.exit(1);
});
