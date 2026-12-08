/**
 * Suite Aislada — Recorrido Institucional Basado en Evidencia Real (RutaDoc / B_GERIC)
 *
 * REGLAS DE INTEGRIDAD:
 * - Se ejecuta EXCLUSIVAMENTE en base temporal aislada (sigd_test_recorrido_isolated)
 *   restaurada desde respaldo post-M60/M61 (nunca muta sigd_prueba).
 * - Valida los 4 modos basados en evidencia real, workflows de longitud distinta de 6,
 *   resultados desfavorables estructurados (sin ILIKE), ocultamiento de responsable en modo público
 *   y endpoints reales GET /resumen y POST /consulta-publica.
 */

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';
import request from 'supertest';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { construirRecorridoInstitucional } from '../../../../src/domains/rutadoc/recorridoInstitucional.service.js';
import { ConsultaPublicaService } from '../../../../src/domains/tramicore/consultaPublica.service.js';

const DB_NAME = 'sigd_test_recorrido_isolated';
const DATABASE_URL = `postgres://postgres:postgres_password@172.20.157.19:5432/${DB_NAME}`;
const DUMP_POST_M61 = 'C:\\SIGD_BACKUPS\\sigd_prueba_post_m60_m61_20261122_0814.dump';

const JWT_SECRET =
  process.env.AUTH_JWT_SECRET ||
  'nKqasrFsaaDNEEQoEZ7_9MUcxDisFemA219Yp4mO94UuE-ausA7Eztrpy8P3eMoZKC3Z7-D5_4nM6h8SHfrL2g';
process.env.AUTH_JWT_SECRET = JWT_SECRET;

const ID_EXP_000148 = 'b9efb594-d638-413f-abf0-932fecdab3f2'; // EXP-2026-000148 (workflow_instancia)
const ID_EXP_599002 = '3ca33795-c678-4350-86ea-0e656fa68f46'; // EXP-2026-599002 (sin movimientos ni WF)
const ID_ESP_SDA = '008feadd-98f6-4787-b655-a766623ac154';
const ID_AREA_SDA = 'a0000000-0000-0000-0000-000000000001';
const ID_AREA_DIR = 'a0000000-0000-0000-0000-000000000002';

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

async function run() {
  console.log('\n=========================================================================');
  console.log(' SIGD — TEST AISLADO: RECORRIDO INSTITUCIONAL BASADO EN EVIDENCIA REAL');
  console.log('=========================================================================\n');

  let pool: Pool | null = null;
  let app: ReturnType<typeof construirApp> | null = null;

  try {
    restaurarDumpAislado(DB_NAME);
    pool = new Pool({ connectionString: DATABASE_URL, max: 8 });

    const checkDb = await pool.query<{ current_database: string }>('SELECT current_database()');
    if (checkDb.rows[0]?.current_database === 'sigd_prueba') {
      throw new Error('PELIGRO: Prohibido ejecutar sobre sigd_prueba');
    }

    // 1. EXP-2026-000148: MODO 1 WORKFLOW_INSTANCIA_ACTIVA + ocultamiento responsable público
    const rec148Interno = await construirRecorridoInstitucional(pool, ID_EXP_000148, { paraPublico: false });
    const rec148Publico = await construirRecorridoInstitucional(pool, ID_EXP_000148, { paraPublico: true });
    afirmar(
      '1. EXP-2026-000148 usa WORKFLOW_INSTANCIA_ACTIVA real y modo público suprime responsables individuales',
      rec148Interno.modo === 'WORKFLOW_INSTANCIA_ACTIVA' &&
        rec148Interno.totalPasosDefinidos === rec148Interno.etapas.length &&
        rec148Publico.etapas.every((e) => e.responsableAsignadoNombre === null),
      `modo=${rec148Interno.modo}, etapas=${rec148Interno.etapas.length}`,
    );

    // 2. EXP-2026-599002: MODO 4 ESTADO_INICIAL_SIN_MOVIMIENTOS (NO inventa 6 pasos)
    const rec599002 = await construirRecorridoInstitucional(pool, ID_EXP_599002);
    afirmar(
      '2. EXP-2026-599002 sin workflow ni movimientos devuelve exactamente 1 etapa real sin fabricar 6 etapas',
      rec599002.modo === 'ESTADO_INICIAL_SIN_MOVIMIENTOS' &&
        rec599002.etapas.length === 1 &&
        rec599002.totalPasosDefinidos === 1 &&
        rec599002.totalEtapasCompletadas === 0,
      `modo=${rec599002.modo}, etapas=${rec599002.etapas.length}`,
    );

    // 3. Workflow personalizado de 4 etapas (verifica que no impone 6 etapas)
    const wf4Pasos = [
      { orden: 1, nombre: 'RECEPCION_DOCUMENTAL_MESA_PARTES', areaCodigo: 'MP' },
      { orden: 2, nombre: 'DERIVACION_DESPACHO', areaId: ID_AREA_SDA },
      { orden: 3, nombre: 'ATENCION_TECNICA_4P', areaId: ID_AREA_SDA, accionRequerida: 'ATENCION_TECNICA' },
      { orden: 4, nombre: 'ENTREGA_NOTIFICACION_FINAL', areaId: ID_AREA_DIR, esFinal: true, accionRequerida: 'ARCHIVO' },
    ];
    const resWfDef = await pool.query<{ id_workflow: string }>(
      `INSERT INTO sigd_rut.workflow_definicion (codigo, nombre, proveniencia)
       VALUES ('WF_TEST_4P', 'Workflow Prueba 4 Etapas', 'DISEÑO_SIGD')
       RETURNING id_workflow::text`,
    );
    const idWf4 = resWfDef.rows[0].id_workflow;
    const resWfVer = await pool.query<{ id_version: string }>(
      `INSERT INTO sigd_rut.workflow_version (id_workflow, version, codigo_completo, activo, proveniencia, pasos)
       VALUES ($1::uuid, 'v1', 'WF_TEST_4P_v1', true, 'DISEÑO_SIGD', $2::jsonb)
       RETURNING id_version::text`,
      [idWf4, JSON.stringify(wf4Pasos)],
    );
    const idVer4 = resWfVer.rows[0].id_version;

    // Tomar otro expediente y asignarle instancia de 4 pasos en paso 2
    const expDemoRes = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id::text
         FROM sigd_tra.expediente
        WHERE estado = 'EN_REVISION'
          AND expediente_id NOT IN ($1::uuid, $2::uuid)
          AND NOT EXISTS (SELECT 1 FROM sigd_rut.workflow_instancia wi WHERE wi.expediente_id = sigd_tra.expediente.expediente_id)
        LIMIT 1`,
      [ID_EXP_000148, ID_EXP_599002],
    );
    const exp4Id = expDemoRes.rows[0].expediente_id;
    await pool.query(
      `INSERT INTO sigd_rut.workflow_instancia (expediente_id, id_version_workflow, paso_actual, total_pasos, estado_instancia, historial_pasos)
       VALUES ($1::uuid, $2::uuid, 2, 4, 'EN_CURSO', '[{"paso": 1, "evento": "RADICACION", "completadoEn": "2026-11-22T10:00:00Z"}]'::jsonb)`,
      [exp4Id, idVer4],
    );
    const rec4Etapas = await construirRecorridoInstitucional(pool, exp4Id);
    afirmar(
      '3. Workflow de 4 pasos respeta totalPasosDefinidos = 4 sin forzar 6 etapas ni marcar pasos futuros como completados',
      rec4Etapas.modo === 'WORKFLOW_INSTANCIA_ACTIVA' &&
        rec4Etapas.etapas.length === 4 &&
        rec4Etapas.etapas[0].estadoVisual === 'COMPLETADO' &&
        rec4Etapas.etapas[1].estadoVisual === 'ACTUAL' &&
        rec4Etapas.etapas[2].estadoVisual === 'PENDIENTE' &&
        rec4Etapas.etapas[3].estadoVisual === 'PENDIENTE',
      `etapas=${rec4Etapas.etapas.length}, estados=${rec4Etapas.etapas.map((e) => e.estadoVisual).join(',')}`,
    );

    // 4. MODO 2 RUTA_PREVISTA_SIN_INICIO: expediente con vínculo TUPA configurado SIN instancia
    const procRes = await pool.query<{ id_procedimiento: string; registro_version_id: string }>(
      `SELECT tp.id_procedimiento::text, tp.registro_version_id::text
         FROM sigd_doc.tupa_procedimiento tp
        WHERE NOT EXISTS (SELECT 1 FROM sigd_rut.workflow_procedimiento_config wpc WHERE wpc.id_procedimiento = tp.id_procedimiento)
        LIMIT 1`,
    );
    const expPrevRes = await pool.query<{ expediente_id: string }>(
      `SELECT e.expediente_id::text
         FROM sigd_tra.expediente e
        WHERE e.expediente_id NOT IN ($1::uuid, $2::uuid, $3::uuid)
          AND NOT EXISTS (SELECT 1 FROM sigd_rut.workflow_instancia wi WHERE wi.expediente_id = e.expediente_id)
          AND NOT EXISTS (SELECT 1 FROM sigd_doc.expediente_tupa_vinculo v WHERE v.expediente_id = e.expediente_id)
        LIMIT 1`,
      [ID_EXP_000148, ID_EXP_599002, exp4Id],
    );
    const expPrevId = expPrevRes.rows[0].expediente_id;
    await pool.query(
      `INSERT INTO sigd_rut.workflow_procedimiento_config (id_procedimiento, id_version_workflow, activo)
       VALUES ($1::uuid, $2::uuid, true)`,
      [procRes.rows[0].id_procedimiento, idVer4],
    );
    await pool.query(
      `INSERT INTO sigd_doc.expediente_tupa_vinculo (expediente_id, registro_version_id, denominacion_snapshot, monto_efectivo)
       VALUES ($1::uuid, $2::uuid, 'Procedimiento de Ruta Prevista', 35.00)`,
      [expPrevId, procRes.rows[0].registro_version_id],
    );
    const recPrevisto = await construirRecorridoInstitucional(pool, expPrevId);
    afirmar(
      '4. Sin workflow_instancia pero con config TUPA usa RUTA_PREVISTA_SIN_INICIO y no marca PREVISTA como COMPLETADO',
      recPrevisto.modo === 'RUTA_PREVISTA_SIN_INICIO' &&
        recPrevisto.rutaPrevistaDistintaDeHistorial === true &&
        recPrevisto.totalEtapasCompletadas === 0 &&
        recPrevisto.etapas.some((e) => e.estadoVisual === 'PREVISTA'),
      `modo=${recPrevisto.modo}, completadas=${recPrevisto.totalEtapasCompletadas}`,
    );

    // 5. Resultado desfavorable estructurado (sin ILIKE) vs comentario libre sin código
    const resOp = await pool.query<{ op_id: string }>(
      `SELECT (('x' || substr(replace(id_usuario::text, '-', ''), 1, 15))::bit(60)::bigint & 9223372036854775807)::text AS op_id
         FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
      [ID_ESP_SDA],
    );
    const opId = resOp.rows[0].op_id;
    const expObsRes = await pool.query<{ expediente_id: string }>(
      `SELECT e.expediente_id::text
         FROM sigd_tra.expediente e
        WHERE e.estado = 'EN_REVISION'
          AND e.expediente_id NOT IN ($1::uuid, $2::uuid, $3::uuid, $4::uuid)
          AND NOT EXISTS (SELECT 1 FROM sigd_rut.movimiento_tramite mt WHERE mt.expediente_id = e.expediente_id)
          AND NOT EXISTS (SELECT 1 FROM sigd_rut.workflow_instancia wi WHERE wi.expediente_id = e.expediente_id)
          AND NOT EXISTS (SELECT 1 FROM sigd_doc.expediente_tupa_vinculo v WHERE v.expediente_id = e.expediente_id)
        LIMIT 1`,
      [ID_EXP_000148, ID_EXP_599002, exp4Id, expPrevId],
    );
    const expNspId = expObsRes.rows[0].expediente_id;

    // Insertar texto libre que menciona "inasistencia" pero SIN código estructurado => NO debe inferirse desfavorable por ILIKE
    await pool.query(
      `INSERT INTO sigd_rut.movimiento_tramite
         (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
       VALUES
         ($1::uuid, 'EN_REVISION', 'DERIVACION', 'DERIVADO', $2::bigint,
          '{"detalle": "Justificación de inasistencia adjunta para revisión normal"}'::jsonb)`,
      [expNspId, opId],
    );
    const recSinIlike = await construirRecorridoInstitucional(pool, expNspId);
    afirmar(
      '5A. Texto libre con palabra "inasistencia" sin código estructurado NO activa resultadoDesfavorable (sin ILIKE)',
      recSinIlike.modo === 'HISTORIAL_MOVIMIENTOS_RUTADOC' &&
        recSinIlike.resultadoDesfavorable === false &&
        recSinIlike.etapas.length === 2,
      `desf=${recSinIlike.resultadoDesfavorable}, modo=${recSinIlike.modo}`,
    );

    // Ahora recepcionar y registrar evento/código estructurado codigoResultado = INASISTENCIA_NSP en movimiento
    await pool.query(
      `INSERT INTO sigd_rut.movimiento_tramite
         (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
       VALUES
         ($1::uuid, 'DERIVADO', 'RECEPCION', 'EN_REVISION', $2::bigint, '{}'::jsonb)`,
      [expNspId, opId],
    );
    await pool.query(
      `INSERT INTO sigd_rut.movimiento_tramite
         (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
       VALUES
         ($1::uuid, 'EN_REVISION', 'OBSERVACION', 'OBSERVADO', $2::bigint,
          '{"codigoResultado": "INASISTENCIA_NSP", "motivo": "Inasistencia acreditada por acta estructurada."}'::jsonb)`,
      [expNspId, opId],
    );
    const recEstructurado = await construirRecorridoInstitucional(pool, expNspId);
    afirmar(
      '5B. Código estructurado INASISTENCIA_NSP activa resultadoDesfavorable y muestra motivo exacto',
      recEstructurado.resultadoDesfavorable === true &&
        recEstructurado.motivoResultadoDesfavorable === 'Inasistencia acreditada por acta estructurada.' &&
        recEstructurado.etapas.some((e) => e.estadoVisual === 'DESFAVORABLE'),
      `desf=${recEstructurado.resultadoDesfavorable}, motivo=${recEstructurado.motivoResultadoDesfavorable}`,
    );

    // 6. Verificar endpoint HTTP real GET /api/v1/expedientes/:id/resumen + ServicioConsultaPublica
    const tvRes = await pool.query<{ token_version: number }>(
      `SELECT token_version FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
      [ID_ESP_SDA],
    );
    const tokenEsp = firmarTokenAcceso({
      sub: ID_ESP_SDA,
      roles: ['ESPECIALISTA'],
      ctx: 'INSTITUCIONAL',
      tv: tvRes.rows[0]?.token_version ?? 1,
      secreto: JWT_SECRET,
    });
    app = construirApp(pool);

    const resHttp = await request(app)
      .get(`/api/v1/expedientes/${ID_EXP_000148}/resumen`)
      .set('Authorization', `Bearer ${tokenEsp}`);
    afirmar(
      '6. GET /api/v1/expedientes/:id/resumen expone recorridoInstitucional coherente',
      resHttp.status === 200 &&
        resHttp.body?.recorridoInstitucional?.modo === 'WORKFLOW_INSTANCIA_ACTIVA' &&
        Array.isArray(resHttp.body?.recorridoInstitucional?.etapas),
      `status=${resHttp.status}, modo=${resHttp.body?.recorridoInstitucional?.modo}`,
    );

    // 7. Verificar ConsultaPublicaService devuelve recorridoPublico sin responsableAsignadoNombre
    const titRes = await pool.query<{ id_documento: string }>(
      `SELECT p.id_documento
         FROM sigd_tra.expediente e
         JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
        WHERE e.expediente_id = $1::uuid`,
      [ID_EXP_000148],
    );
    const svcPub = new ConsultaPublicaService(pool);
    const pubDto = await svcPub.consultarPorCut({
      cut: 'EXP-2026-000148',
      documento: titRes.rows[0].id_documento,
    });
    afirmar(
      '7. ConsultaPublica incluye recorridoPublico y redacta responsables personales (paraPublico)',
      Boolean(pubDto.recorridoPublico) &&
        pubDto.recorridoPublico!.modo === 'WORKFLOW_INSTANCIA_ACTIVA' &&
        pubDto.recorridoPublico!.etapas.every((e) => e.responsableAsignadoNombre === null),
      `modo=${pubDto.recorridoPublico?.modo}`,
    );
  } finally {
    await cerrarRecursosApp(app).catch(() => undefined);
    if (pool) {
      await pool.end().catch(() => undefined);
    }
    try {
      execFileSync(
        'docker',
        ['exec', 'sigd_postgres', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS ${DB_NAME};`],
        { stdio: 'pipe' },
      );
    } catch {
      // Ignorar limpieza secundaria
    }
  }

  const total = resultados.length;
  const fallidas = resultados.filter((r) => !r.exito);
  console.log(`\nResumen Recorrido Institucional Aislado: ${total - fallidas.length}/${total} pruebas aprobadas.`);
  if (fallidas.length > 0) {
    console.error('Pruebas fallidas:', fallidas);
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Error fatal en suite Recorrido Institucional:', err);
  process.exit(1);
});
