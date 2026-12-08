/**
 * Suite Integral E2E — Bloque 5B-3, Fase 2B-2A: Verificación de Evidencia de Firma DocuCore–RutaDoc (`sigd_lab`, rama `B_GERIC`)
 *
 * Verifica en entorno real sigd_lab (sin emitir resoluciones, sin firmar oficialmente ni resolver expedientes):
 *  - Fase 1: director_lab identificado como autoridad directiva en DIR, auditor_lab jamás considerado autoridad firmante, y pertenencia a DIR no otorga permiso implícito.
 *  - Preparación y vinculación controlada de borrador RES sin crear registros en sigd_doc.resolucion.
 *  - Endpoint GET /:id/resolucion/evidencia-firma clasifica PDF provisional sin firma como SIN_EVIDENCIA (`firma_criptografica_valida=false`, `apta_para_uso_oficial=false`, `habilitada_firma_oficial=false`, `autoriza_resolver_expediente=false`).
 *  - RBAC estricto: `auditor_lab`, `ciudadano_lab` y usuarios externos reciben HTTP 403.
 *  - Cero mutaciones RutaDoc, cero firmas digitales, cero correlativos oficiales `RD-*`, cero cambios WORM y `sigd_prueba` intacta (`428|35|1|185|321|60`).
 */

import { execFileSync } from 'node:child_process';
import request from 'supertest';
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
    const resLegacyAntes = await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion');
    const firmaDigAntes = await pool.query<{ c: string }>(
      'SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento',
    );
    const firmaIntAntes = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c
         FROM sigd_doc.firma_documento_interno f
         JOIN sigd_doc.documento_interno d ON d.documento_interno_id = f.documento_interno_id
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = d.tipo_documental_id
        WHERE td.codigo = 'RES'`,
    );

    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('DIR', 'SEC_ACAD')`,
    );
    const areaMap = new Map(areasRes.rows.map((r) => [r.codigo, r.area_id]));
    const AREA_DIR = areaMap.get('DIR')!;
    const AREA_SEC_ACAD = areaMap.get('SEC_ACAD')!;

    const resTipo = await pool.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'RES'`,
    );
    const TIPO_RES_ID = resTipo.rows[0]?.tipo_documental_id!;

    const [loginSec, loginDir, loginCiud, loginAuditor, loginCoord] = await Promise.all([
      loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.98.2.1'),
      loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.98.2.2'),
      loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.98.2.3'),
      loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.98.2.4'),
      loginLab(app, 'coord_pagr_lab', process.env.LAB_COORD_PAGR_PASSWORD!, 'INSTITUCIONAL', '10.98.2.5'),
    ]);

    // 1. Verificar caso real DIR en BD sigd_lab
    const dirRolesRes = await pool.query<{
      usuario: string;
      rol_codigo: string;
      cargo_nombre: string | null;
    }>(
      `SELECT cu.usuario, rs.codigo AS rol_codigo, c.nombre AS cargo_nombre
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario
    LEFT JOIN sigd_org.asignacion_personal ap
           ON ap.id_usuario = cu.id_usuario
          AND ap.area_id = ur.area_id
          AND ap.estado = 'ACTIVO'
    LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
        WHERE ur.area_id = $1::uuid
          AND ur.vigente_desde <= clock_timestamp()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())`,
      [AREA_DIR],
    );

    afirmar(
      '1. DIR identifica a director_lab (DIRECTOR) y excluye a auditor_lab (ADMINISTRADOR)',
      dirRolesRes.rows.some((r) => r.usuario === 'director_lab' && r.rol_codigo === 'DIRECTOR') &&
        dirRolesRes.rows.every((r) => r.usuario !== 'auditor_lab' || r.rol_codigo !== 'DIRECTOR'),
      JSON.stringify(dirRolesRes.rows),
    );

    // 2. Crear borrador RES sintético en SEC_ACAD con revisión en DIR y generar PDF provisional
    const createRes = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        tipo_documental_codigo: 'RES',
        area_emisora_id: AREA_SEC_ACAD,
        asunto: 'RESOLUCION PILOTO FASE 2B-2A VERIFICACION EVIDENCIA FIRMA',
        cuerpo: 'Borrador de verificación de evidencia criptográfica en Fase 2B-2A.',
        datos_resolucion: {
          tipo_resolucion: 'DIRECTORAL_ACADEMICA',
          unidad_revision_area_id: AREA_DIR,
          vistos: 'Informe técnico de laboratorio para validación de evidencia de firma Fase 2B-2A.',
          considerandos: [
            'Que debe comprobarse la autenticidad criptográfica antes de habilitar firmas o resoluciones.',
          ],
          articulos: [
            { numero: 1, titulo: 'Disposición Técnica', texto: 'VALIDAR solo lectura en Bloque 5B-3 Fase 2B-2A.' },
          ],
          disposiciones_finales: ['Mantener bloqueada la emisión oficial.'],
          referencias_documentales: [],
          distribucion: ['Archivo'],
          fecha_borrador: '2026-11-27',
        },
      });
    const docId = createRes.body?.documento?.documento_interno_id as string;
    afirmar(
      '2. Borrador RES creado en SEC_ACAD con destino revisión en DIR',
      createRes.status === 201 && Boolean(docId),
      `HTTP ${createRes.status} ${JSON.stringify(createRes.body)}`,
    );

    const pdfRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${docId}/pdf?descargar=1`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    afirmar('3. PDF provisional generado sin valor oficial (HTTP 200)', pdfRes.status === 200, `HTTP ${pdfRes.status}`);

    // 3. Verificar preparacion-firma (Fase 2B-1 SQL DIR fix)
    const prevalRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${docId}/resolucion/preparacion-firma`)
      .set('Authorization', `Bearer ${loginDir.token}`);
    const cargoReq = String(
      prevalRes.body?.identificacion_acto?.autoridad_firmante_requerida?.cargo_requerido ?? '',
    );
    const responsableDir = String(
      prevalRes.body?.identificacion_acto?.autoridad_firmante_requerida?.responsable_actual_nombre ?? '',
    );
    afirmar(
      '4. preparacion-firma muestra director_lab como autoridad requerida y apto_para_firma=false',
      prevalRes.status === 200 &&
        prevalRes.body?.apto_para_firma === false &&
        cargoReq.toUpperCase().includes('DIRECTOR') &&
        !cargoReq.toUpperCase().includes('AUDITOR') &&
        responsableDir.toLowerCase().includes('director') &&
        !responsableDir.toLowerCase().includes('auditor'),
      `HTTP ${prevalRes.status}, cargo=${cargoReq}, responsable=${responsableDir}, apto=${prevalRes.body?.apto_para_firma}`,
    );

    // 4. Endpoint GET /:id/resolucion/evidencia-firma en SEC_ACAD y DIR
    const evSecRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${docId}/resolucion/evidencia-firma`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    const evDirRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${docId}/resolucion/evidencia-firma`)
      .set('Authorization', `Bearer ${loginDir.token}`);

    afirmar(
      '5. GET /:id/resolucion/evidencia-firma devuelve SIN_EVIDENCIA, flags seguros y política FIRMAR cerrada',
      evSecRes.status === 200 &&
        evDirRes.status === 200 &&
        evSecRes.body?.clasificacion === 'SIN_EVIDENCIA' &&
        evSecRes.body?.firma_criptografica_valida === false &&
        evSecRes.body?.apta_para_uso_oficial === false &&
        evSecRes.body?.habilitada_firma_oficial === false &&
        evSecRes.body?.autoriza_resolver_expediente === false &&
        evSecRes.body?.competencia_firmante?.politica_res_firmar_autorizada === false,
      `HTTP ${evSecRes.status}/${evDirRes.status}, body=${JSON.stringify(evSecRes.body)}`,
    );

    // 5. RBAC estricto: auditor_lab, ciudadano_lab y unidad ajena COORD_PAGR -> 403
    const [rbacAud, rbacCiud, rbacAjeno] = await Promise.all([
      request(app)
        .get(`/api/v1/documentos/institucionales/${docId}/resolucion/evidencia-firma`)
        .set('Authorization', `Bearer ${loginAuditor.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/${docId}/resolucion/evidencia-firma`)
        .set('Authorization', `Bearer ${loginCiud.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/${docId}/resolucion/evidencia-firma`)
        .set('Authorization', `Bearer ${loginCoord.token}`),
    ]);
    afirmar(
      '6. RBAC deniega con HTTP 403 a auditor_lab, ciudadano_lab y unidad ajena COORD_PAGR',
      rbacAud.status === 403 && rbacCiud.status === 403 && rbacAjeno.status === 403,
      `aud=${rbacAud.status}, ciud=${rbacCiud.status}, coord_pagr=${rbacAjeno.status}`,
    );

    // 6. Garantía anti-mutación y sigd_prueba intacta
    const [resLegacyDespues, firmaDigDespues, firmaIntDespues, seqResDespues] = await Promise.all([
      pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion'),
      pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento'),
      pool.query<{ c: string }>(
        `SELECT count(*)::text AS c
           FROM sigd_doc.firma_documento_interno f
           JOIN sigd_doc.documento_interno d ON d.documento_interno_id = f.documento_interno_id
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = d.tipo_documental_id
          WHERE td.codigo = 'RES'`,
      ),
      pool.query<{ c: string }>(
        `SELECT count(*)::text AS c
           FROM sigd_doc.secuencia_documental_unidad s
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = s.tipo_documental_id
          WHERE td.codigo = 'RES'`,
      ),
    ]);

    const snapDespues = leerSnapshotSigdPrueba();
    afirmar(
      '7. Cero mutaciones de firmas, correlativos RD-*, sigd_doc.resolucion y sigd_prueba intacta (428|35|1|185|321|60)',
      resLegacyDespues.rows[0]?.c === resLegacyAntes.rows[0]?.c &&
        firmaDigDespues.rows[0]?.c === firmaDigAntes.rows[0]?.c &&
        firmaIntDespues.rows[0]?.c === firmaIntAntes.rows[0]?.c &&
        Number(seqResDespues.rows[0]?.c ?? -1) === 0 &&
        snapAntes === snapDespues &&
        snapDespues === '428|35|1|185|321|60',
      `snapAntes=${snapAntes}, snapDespues=${snapDespues}, resLeg=${resLegacyAntes.rows[0]?.c}->${resLegacyDespues.rows[0]?.c}`,
    );
  } finally {
    await cerrarRecursosApp(app);
    await pool.end();
  }

  const fallidos = resultados.filter((r) => !r.ok);
  console.log(
    `\nRESUMEN BLOQUE 5B-3 FASE 2B-2A EVIDENCIA FIRMA ISOLATED: ${resultados.length - fallidos.length}/${resultados.length} PASS`,
  );
  if (fallidos.length > 0) {
    process.exitCode = 1;
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal en suite E2E Bloque 5B-3 Fase 2B-2A:', err);
  process.exitCode = 1;
});
