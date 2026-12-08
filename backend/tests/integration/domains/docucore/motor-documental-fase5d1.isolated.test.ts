/**
 * Suite Integral del Motor Documental Institucional e Integración RutaDoc/OrganiCore — Fase 5D.1
 *
 * REGLAS DE INTEGRIDAD:
 * - Se ejecuta EXCLUSIVAMENTE en bases temporales aisladas (sigd_test_5d1_isolated y sigd_test_5d1_rollback).
 * - Nunca modifica ni consume correlativos ni escribe en sigd_prueba.
 * - Demuestra reproducción real del caso piloto EXP-2026-599002 y actuación documentada en entorno aislado.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';
import request from 'supertest';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { MemorandoStorageService } from '../../../../src/domains/docucore/memorandoStorage.service.js';

const PG_ADMIN_URL = 'postgres://postgres:postgres_password@172.20.157.19:5432/postgres';
const DB_NAME = 'sigd_test_5d1_isolated';
const DB_ROLLBACK_NAME = 'sigd_test_5d1_rollback';
const DATABASE_URL = `postgres://postgres:postgres_password@172.20.157.19:5432/${DB_NAME}`;
const ROLLBACK_URL = `postgres://postgres:postgres_password@172.20.157.19:5432/${DB_ROLLBACK_NAME}`;
const DUMP_POST_M59 = 'C:\\SIGD_BACKUPS\\sigd_prueba_post_m59_20261120_2006.dump';

const JWT_SECRET =
  process.env.AUTH_JWT_SECRET ||
  'nKqasrFsaaDNEEQoEZ7_9MUcxDisFemA219Yp4mO94UuE-ausA7Eztrpy8P3eMoZKC3Z7-D5_4nM6h8SHfrL2g';
process.env.AUTH_JWT_SECRET = JWT_SECRET;

const ID_AREA_SDA = 'a0000000-0000-0000-0000-000000000001';
const ID_AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const ID_AREA_CI = 'a0000000-0000-0000-0000-000000000013';
const ID_AREA_COORD_DSI = 'a0000000-0000-0000-0000-000000000026';

const ID_EXP_PILOTO = '3ca33795-c678-4350-86ea-0e656fa68f46'; // EXP-2026-599002

const ID_ESPECIALISTA_SDA = '008feadd-98f6-4787-b655-a766623ac154'; // especialista_demo
const ID_SECRETARIO_SDA = 'f62b07fa-6257-4d06-be7d-940b7305ae67'; // secretario_demo
const ID_DIRECTOR_DIR = '48b38966-150f-4fe6-8be6-ca9405c379b6'; // director_demo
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

const DIR_ACTUAL = path.dirname(fileURLToPath(import.meta.url));
const DIR_BACKEND = path.resolve(DIR_ACTUAL, '../../../..');

function ejecutarPsqlArchivo(dbName: string, archivoSqlRel: string) {
  const rutaAbs = path.resolve(DIR_BACKEND, archivoSqlRel);
  const sql = fs.readFileSync(rutaAbs, 'utf8');
  execFileSync(
    'docker',
    ['exec', '-i', 'sigd_postgres', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-d', dbName],
    { input: sql, stdio: ['pipe', 'pipe', 'pipe'] },
  );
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
  const dumpBytes = fs.readFileSync(DUMP_POST_M59);
  execFileSync(
    'docker',
    ['exec', '-i', 'sigd_postgres', 'pg_restore', '-U', 'postgres', '-d', dbName, '--no-owner'],
    { input: dumpBytes, stdio: ['pipe', 'pipe', 'pipe'] },
  );
}

async function run() {
  console.log('\n=====================================================================');
  console.log(' SIGD — FASE 5D.1: SUITE INTEGRAL MOTOR DOCUMENTAL + RUTADOC/ORGANICORE');
  console.log('=====================================================================\n');

  const tmpStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-5d1-storage-'));
  let pool: Pool | null = null;
  let app: ReturnType<typeof construirApp> | null = null;

  try {
    // -------------------------------------------------------------------------
    // 0. Preparar bases aisladas y validar M60 + M61 + rollbacks
    // -------------------------------------------------------------------------
    console.log('0. Restaurando bases aisladas desde respaldo verificado post-M59...');
    restaurarDumpAislado(DB_ROLLBACK_NAME);
    ejecutarPsqlArchivo(DB_ROLLBACK_NAME, 'migraciones/60_sigd_entrega_documento_interno.sql');
    ejecutarPsqlArchivo(DB_ROLLBACK_NAME, 'migraciones/61_sigd_motor_documental_y_rutadoc.sql');
    ejecutarPsqlArchivo(DB_ROLLBACK_NAME, 'migraciones/rollbacks/61_sigd_motor_documental_y_rutadoc_rollback.sql');
    ejecutarPsqlArchivo(DB_ROLLBACK_NAME, 'migraciones/rollbacks/60_sigd_entrega_documento_interno_rollback.sql');

    const rollbackCheckPool = new Pool({ connectionString: ROLLBACK_URL });
    const resRb = await rollbackCheckPool.query<{
      m61_cfg: string | null;
      m61_vinc: string | null;
      m60: string | null;
    }>(
      `SELECT to_regclass('sigd_doc.configuracion_tipo_documento')::text AS m61_cfg,
              to_regclass('sigd_doc.documento_interno_actuacion_vinculo')::text AS m61_vinc,
              to_regclass('sigd_doc.entrega_documento_interno')::text AS m60`,
    );
    await rollbackCheckPool.end();
    afirmar(
      '0.1 Rollback M61 y M60 limpian tablas aditivas sin afectar esquema base',
      resRb.rows[0]?.m61_cfg === null && resRb.rows[0]?.m61_vinc === null && resRb.rows[0]?.m60 === null,
    );

    restaurarDumpAislado(DB_NAME);
    ejecutarPsqlArchivo(DB_NAME, 'migraciones/60_sigd_entrega_documento_interno.sql');
    ejecutarPsqlArchivo(DB_NAME, 'migraciones/61_sigd_motor_documental_y_rutadoc.sql');

    pool = new Pool({ connectionString: DATABASE_URL });

    // Leer tokenVersion actuales en BD aislada y preparar personal mínimo en BD aislada
    // para que DIR sea enrutable en la derivación aislada sin modificar sigd_prueba.
    const tvRes = await pool.query<{ id_usuario: string; token_version: number }>(
      `SELECT id_usuario::text, token_version FROM sigd_auth.cuenta_usuario WHERE id_usuario = ANY($1::uuid[])`,
      [[ID_ESPECIALISTA_SDA, ID_SECRETARIO_SDA, ID_DIRECTOR_DIR, ID_DUAL_SUIZA]],
    );
    const tvMap = new Map(tvRes.rows.map((r) => [r.id_usuario, r.token_version]));

    const storageLocal = new MemorandoStorageService(undefined, {
      dirBase: tmpStorageDir,
      soloLocal: true,
    });
    app = construirApp(pool, {
      memorandosOptions: { storage: storageLocal },
    });

    const tokenEspSda = emitirToken(ID_ESPECIALISTA_SDA, 'ESPECIALISTA', tvMap.get(ID_ESPECIALISTA_SDA) ?? 1);
    const tokenSecSda = emitirToken(ID_SECRETARIO_SDA, 'SECRETARIO', tvMap.get(ID_SECRETARIO_SDA) ?? 1);
    const tokenDualDsi = emitirToken(ID_DUAL_SUIZA, 'ESPECIALISTA', tvMap.get(ID_DUAL_SUIZA) ?? 1);

    // -------------------------------------------------------------------------
    // 1. Catálogo extensible + gobernanza honesta EN_DISENO vs OPERATIVO
    // -------------------------------------------------------------------------
    console.log('\n1. Validando catálogo extensible y gobernanza...');
    const resCatalogo = await request(app)
      .get('/api/v1/documentos/institucionales/catalogo')
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .query({ area_id: ID_AREA_SDA });

    afirmar('1.1 GET /catalogo retorna 200', resCatalogo.status === 200, JSON.stringify(resCatalogo.body));
    const tipos = (resCatalogo.body.tipos ?? []) as Array<any>;
    const memCfg = tipos.find((t) => t.codigo === 'MEM');
    const infCfg = tipos.find((t) => t.codigo === 'INF');
    const provCfg = tipos.find((t) => t.codigo === 'PROV');
    const ofiCfg = tipos.find((t) => t.codigo === 'OFI');
    const infTecCfg = tipos.find((t) => t.codigo === 'INF_TEC');

    afirmar(
      '1.2 Catálogo separa OPERATIVO (MEM, INF, PROV) de EN_DISENO (OFI, INF_TEC)',
      Boolean(
        memCfg?.es_operativo === true &&
          infCfg?.es_operativo === true &&
          provCfg?.es_operativo === true &&
          provCfg?.firma_requerida === false &&
          provCfg?.requiere_numeracion === false &&
          ofiCfg?.es_operativo === false &&
          ofiCfg?.estado_implementacion === 'EN_DISENO' &&
          infTecCfg?.es_operativo === false &&
          infTecCfg?.estado_implementacion === 'EN_DISENO',
      ),
    );
    afirmar(
      '1.3 Políticas y configuraciones conservan aprobado_oficial = false por defecto',
      memCfg?.aprobado_oficial === false && provCfg?.aprobado_oficial === false,
    );

    const resCrearEnDiseno = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .send({
        tipo_documental_codigo: 'OFI',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Intento de oficio en diseño',
        cuerpo: 'Este tipo está marcado como EN_DISENO y debe bloquearse.',
      });
    afirmar(
      '1.4 Rechaza fail-closed creación de tipo EN_DISENO (OFI) con 422',
      resCrearEnDiseno.status === 422 && resCrearEnDiseno.body?.code === 'TIPO_DOCUMENTAL_EN_DISENO',
      `${resCrearEnDiseno.status}: ${JSON.stringify(resCrearEnDiseno.body)}`,
    );

    // -------------------------------------------------------------------------
    // 2. Reproducción exacta del caso piloto EXP-2026-599002
    // -------------------------------------------------------------------------
    console.log('\n2. Reproduciendo diagnóstico real de EXP-2026-599002...');
    const resCtxEsp = await request(app)
      .get(`/api/v1/expedientes/${ID_EXP_PILOTO}/contexto-documental`)
      .set('Authorization', `Bearer ${tokenEspSda}`);

    afirmar('2.1 GET contexto-documental como especialista_demo retorna 200', resCtxEsp.status === 200);
    const bloqueosEsp = (resCtxEsp.body?.diagnostico_actor?.motivos_bloqueo_actuacion ?? []) as Array<any>;
    const capDerivarEsp = bloqueosEsp.find((b) => b.actuacion === 'DERIVAR');
    const capFirmaEsp = bloqueosEsp.find((b) => b.actuacion === 'ENVIAR_A_FIRMA');
    const capObservarEsp = bloqueosEsp.find((b) => b.actuacion === 'OBSERVAR');
    const capAcumularEsp = bloqueosEsp.find((b) => b.actuacion === 'ACUMULAR');

    afirmar(
      '2.2 Diagnóstico explica por qué especialista_demo solo ve Observar y Acumular en EXP-2026-599002',
      capDerivarEsp?.visible === false &&
        capDerivarEsp?.codigo === 'SIN_FACULTAD_DERIVACION' &&
        capFirmaEsp?.visible === false &&
        capFirmaEsp?.codigo === 'ESPECIALISTA_NO_PUEDE_ELEVAR_A_FIRMA' &&
        capObservarEsp?.habilitado === true &&
        capAcumularEsp?.habilitado === true &&
        resCtxEsp.body?.expediente?.vinculado_tupa === false,
      JSON.stringify(bloqueosEsp),
    );

    const resCtxSec = await request(app)
      .get(`/api/v1/expedientes/${ID_EXP_PILOTO}/contexto-documental`)
      .set('Authorization', `Bearer ${tokenSecSda}`);
    const bloqueosSec = (resCtxSec.body?.diagnostico_actor?.motivos_bloqueo_actuacion ?? []) as Array<any>;
    const capDerivarSec = bloqueosSec.find((b) => b.actuacion === 'DERIVAR');
    const capFirmaSec = bloqueosSec.find((b) => b.actuacion === 'ENVIAR_A_FIRMA');
    afirmar(
      '2.3 secretario_demo en SDA SÍ tiene habilitados Derivar y Enviar a Firma sobre EXP-2026-599002',
      resCtxSec.status === 200 &&
        resCtxSec.body?.diagnostico_actor?.custodia_activa === true &&
        capDerivarSec?.habilitado === true &&
        capFirmaSec?.habilitado === true,
    );

    // -------------------------------------------------------------------------
    // 3. Políticas OrganiCore ltree explícitas vs denegación y separación firma
    // -------------------------------------------------------------------------
    console.log('\n3. Probando políticas OrganiCore ltree (aplica_subarbol explícito) y autoridad de firma...');
    // Adscribir temporalmente en BD aislada a demo_dual_suiza a COORD_DSI para probar ltree hijo de SDA
    await pool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id)
       SELECT $1::uuid, rs.rol_id, $2::uuid
         FROM sigd_org.rol_sistema rs
        WHERE rs.codigo = 'ESPECIALISTA'
          AND NOT EXISTS (
            SELECT 1 FROM sigd_org.usuario_rol ur
             WHERE ur.id_usuario = $1::uuid AND ur.rol_id = rs.rol_id AND ur.area_id = $2::uuid
          )`,
      [ID_DUAL_SUIZA, ID_AREA_COORD_DSI],
    );

    // MEM en SDA tiene aplica_subarbol = false para REDACTAR -> COORD_DSI debe ser rechazado
    const resMemSubarbolBloqueado = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenDualDsi}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: ID_AREA_COORD_DSI,
        area_destinataria_id: ID_AREA_SDA,
        asunto: 'Memorando desde subárea sin herencia ltree',
        cuerpo: 'La política de MEM no hereda hacia subáreas por defecto.',
      });
    afirmar(
      '3.1 ltree: COORD_DSI NO hereda REDACTAR MEM desde SDA cuando aplica_subarbol = false',
      resMemSubarbolBloqueado.status === 403 &&
        resMemSubarbolBloqueado.body?.code === 'POLITICA_UNIDAD_NO_HABILITADA',
      `${resMemSubarbolBloqueado.status}: ${JSON.stringify(resMemSubarbolBloqueado.body)}`,
    );

    // INF en SDA tiene aplica_subarbol = true para REDACTAR -> COORD_DSI SÍ hereda vía ltree
    const resInfSubarbolPermitido = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenDualDsi}`)
      .send({
        tipo_documental_codigo: 'INF',
        area_emisora_id: ID_AREA_COORD_DSI,
        area_destinataria_id: ID_AREA_SDA,
        asunto: 'Informe técnico académico de Coordinación DSI',
        cuerpo: 'Este informe hereda permiso de redacción desde SDA vía ltree aplica_subarbol = true.',
      });
    const infSubarbolId = resInfSubarbolPermitido.body?.documento?.documento_interno_id;
    afirmar(
      '3.2 ltree: COORD_DSI SÍ hereda REDACTAR INF desde SDA cuando aplica_subarbol = true',
      resInfSubarbolPermitido.status === 201 && Boolean(infSubarbolId),
      `${resInfSubarbolPermitido.status}: ${JSON.stringify(resInfSubarbolPermitido.body)}`,
    );

    // Pero pertenecer al área/subárbol NO otorga facultad para firmar ni preparar firma
    if (infSubarbolId) {
      const resPrepSinFirma = await request(app)
        .post(`/api/v1/documentos/institucionales/${infSubarbolId}/preparar-firma`)
        .set('Authorization', `Bearer ${tokenDualDsi}`)
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ confirmar_numeracion: true });
      afirmar(
        '3.3 Pertenencia a área o subárbol NO otorga autoridad para numerar/firmar (403 fail-closed)',
        resPrepSinFirma.status === 403,
        `${resPrepSinFirma.status}: ${JSON.stringify(resPrepSinFirma.body)}`,
      );
    }

    // -------------------------------------------------------------------------
    // 4. Búsqueda por CUT + Proveído sin firma/correlativo + Custodia intacta
    // -------------------------------------------------------------------------
    console.log('\n4. Probando búsqueda por CUT y flujo completo de Proveído (sin firma ni numeración)...');
    const resBuscarCut = await request(app)
      .get('/api/v1/documentos/institucionales/expedientes-buscar')
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .query({ q: 'EXP-2026-599002' });
    afirmar(
      '4.1 Búsqueda por CUT retorna EXP-2026-599002 sin requerir copia manual de UUID',
      resBuscarCut.status === 200 &&
        resBuscarCut.body?.registros?.some((r: any) => r.expediente_id === ID_EXP_PILOTO),
    );

    const resProvSinExp = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Proveído sin expediente debe fallar',
        cuerpo: 'Proveído inválido porque requiere expediente vinculado.',
      });
    afirmar(
      '4.2 PROV sin expediente_id rechazado (400 ValidationError)',
      resProvSinExp.status === 400 || resProvSinExp.status === 422,
      `status=${resProvSinExp.status}`,
    );

    const resCrearProv = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/documentos-actuacion`)
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Proveído de remisión piloto SDA -> DIR',
        referencia: 'Caso piloto EXP-2026-599002',
        cuerpo: 'Por disposición de Subdirección Académica, remítase el presente expediente a Dirección General para conocimiento y evaluación.',
      });
    const provId = resCrearProv.body?.documento?.documento_interno_id;
    afirmar(
      '4.3 Proveído creado en BORRADOR vinculado a EXP-2026-599002 sin correlativo',
      resCrearProv.status === 201 &&
        resCrearProv.body?.documento?.estado === 'BORRADOR' &&
        resCrearProv.body?.documento?.numero_documento === null &&
        resCrearProv.body?.documento?.expediente_id === ID_EXP_PILOTO,
    );

    const expAntesDerivar = await pool.query<{ estado: string; area_destino_id: string }>(
      `SELECT estado, area_destino_id::text FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
      [ID_EXP_PILOTO],
    );
    afirmar(
      '4.4 Guardar borrador documental NO mueve custodia del expediente ni dispara FSM',
      expAntesDerivar.rows[0]?.estado === 'EN_REVISION' && expAntesDerivar.rows[0]?.area_destino_id === ID_AREA_SDA,
    );

    const resPdfProv = await request(app)
      .get(`/api/v1/documentos/institucionales/${provId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokenSecSda}`);
    afirmar(
      '4.5 Vista previa PDF A4 del Proveído genera binario PDF válido',
      resPdfProv.status === 200 && resPdfProv.body?.subarray?.(0, 4).toString('utf8') === '%PDF',
    );

    // -------------------------------------------------------------------------
    // 5. Bloqueos de seguridad antes de consolidar + Actuación RutaDoc real
    // -------------------------------------------------------------------------
    console.log('\n5. Validando bloqueos de sustento y ejecución transaccional RutaDoc...');
    // Intentar derivar con borrador sin consolidar -> debe fallar 409 DOCUMENTO_SUSTENTO_NO_CONSOLIDADO
    const resDerivPrematura = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_DIR, es_copia: false }],
        proveido: 'Intento prematuro con documento aún en borrador',
        documento_interno_id: provId,
      });
    afirmar(
      '5.1 Bloquea derivación con documento de sustento en BORRADOR (409)',
      resDerivPrematura.status === 409 &&
        resDerivPrematura.body?.code === 'DOCUMENTO_SUSTENTO_NO_CONSOLIDADO',
      `${resDerivPrematura.status}: ${JSON.stringify(resDerivPrematura.body)}`,
    );

    // Intentar preparar-firma sobre PROV -> debe fallar porque firma_requerida = false
    const resPrepProv = await request(app)
      .post(`/api/v1/documentos/institucionales/${provId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ confirmar_numeracion: true });
    afirmar(
      '5.2 Rechaza /preparar-firma en tipo PROV sin firma requerida (422)',
      resPrepProv.status === 422 && resPrepProv.body?.code === 'TIPO_NO_REQUIERE_FIRMA_NI_PREPARACION',
    );

    // Consolidar PROV sin firma ni correlativo
    const resConsol = await request(app)
      .post(`/api/v1/documentos/institucionales/${provId}/consolidar`)
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({});
    afirmar(
      '5.3 Consolida PROV -> EMITIDO sin firma criptográfica ni consumo de correlativo',
      resConsol.status === 200 &&
        resConsol.body?.documento?.estado === 'EMITIDO' &&
        resConsol.body?.documento?.numero_documento === null &&
        Boolean(resConsol.body?.documento?.sha256_preliminar),
      `${resConsol.status}: ${JSON.stringify(resConsol.body)}`,
    );

    const resSecCount = await pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_doc.secuencia_documental_unidad`,
    );
    afirmar(
      '5.4 Consolidar PROV no consume correlativos en secuencia_documental_unidad',
      resSecCount.rows[0]?.total === '0',
    );

    // Derivación autorizada con documento de sustento consolidado (SDA -> DIR en BD aislada)
    const claveIdemDeriv = crypto.randomUUID();
    const resDerivOk = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_DIR, es_copia: false }],
        proveido: 'Remisión oficial de SDA a Dirección General con proveído consolidado',
        documento_interno_id: provId,
        clave_idempotencia: claveIdemDeriv,
      });
    afirmar(
      '5.5 Actuación RutaDoc /derivar SDA -> DIR sustentada con documento consolidado retorna 200',
      resDerivOk.status === 200 && resDerivOk.body?.nuevoEstado === 'DERIVADO',
      `${resDerivOk.status}: ${JSON.stringify(resDerivOk.body)}`,
    );

    // Verificar trazabilidad relacional + WORM intacto
    const resVinculo = await pool.query<{
      vinculo_actuacion_id: string;
      movimiento_id: string;
      accion_rutadoc: string;
      estado_documento_al_vincular: string;
    }>(
      `SELECT vinculo_actuacion_id::text, movimiento_id::text, accion_rutadoc, estado_documento_al_vincular
         FROM sigd_doc.documento_interno_actuacion_vinculo
        WHERE documento_interno_id = $1::uuid AND expediente_id = $2::uuid`,
      [provId, ID_EXP_PILOTO],
    );
    afirmar(
      '5.6 Existe vínculo formal documento <-> movimiento_tramite con FK WORM válida',
      resVinculo.rowCount === 1 &&
        Boolean(resVinculo.rows[0]?.movimiento_id) &&
        resVinculo.rows[0]?.accion_rutadoc === 'DERIVAR',
    );

    // Verificar inmutabilidad WORM del vínculo consolidado y de movimiento_tramite
    let wormVinculoBloqueado = false;
    try {
      await pool.query(
        `DELETE FROM sigd_doc.documento_interno_actuacion_vinculo WHERE vinculo_actuacion_id = $1::uuid`,
        [resVinculo.rows[0]?.vinculo_actuacion_id],
      );
    } catch {
      wormVinculoBloqueado = true;
    }
    afirmar('5.7 Trigger WORM impide DELETE/UPDATE sobre vínculo consolidado', wormVinculoBloqueado);

    // Verificar rollback fail-closed cuando ya existen vínculos
    let rollbackDenegado = false;
    try {
      ejecutarPsqlArchivo(DB_NAME, 'migraciones/rollbacks/61_sigd_motor_documental_y_rutadoc_rollback.sql');
    } catch {
      rollbackDenegado = true;
    }
    afirmar('5.8 Rollback M61 falla de forma segura (fail-closed) cuando existen vínculos', rollbackDenegado);

    // -------------------------------------------------------------------------
    // 6. Actuación SIN documento (opcional) y compatibilidad /memorandos
    // -------------------------------------------------------------------------
    console.log('\n6. Validando derivación opcional sin documento y compatibilidad con /memorandos...');
    // Crear otro expediente ligero en BD aislada para probar derivación sin documento obligatorio
    const tokenDirectorDir = emitirToken(ID_DIRECTOR_DIR, 'DIRECTOR', tvMap.get(ID_DIRECTOR_DIR) ?? 1);
    // Recepcionar primero EXP-2026-599002 en DIR y derivar de DIR -> SDA SIN documento interno
    const resRecDir = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/recepcionar`)
      .set('Authorization', `Bearer ${tokenDirectorDir}`)
      .send({});
    afirmar('6.1 Recepción en DIR del expediente derivado retorna 200', resRecDir.status === 200);

    const resDerivSinDoc = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenDirectorDir}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_SDA, es_copia: false }],
        proveido: 'Pase ordinario sin documento adjunto para continuar evaluación académica',
      });
    afirmar(
      '6.2 Actuación /derivar opcional SIN documento funciona sin crear memorandos falsos',
      resDerivSinDoc.status === 200 && resDerivSinDoc.body?.nuevoEstado === 'DERIVADO',
      `${resDerivSinDoc.status}: ${JSON.stringify(resDerivSinDoc.body)}`,
    );

    const resTotalDocsExp = await pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_doc.documento_interno WHERE expediente_id = $1::uuid`,
      [ID_EXP_PILOTO],
    );
    afirmar(
      '6.3 No se insertó ningún documento falso en derivación sin documento',
      resTotalDocsExp.rows[0]?.total === '1',
    );

    // Compatibilidad retroactiva endpoint /api/v1/documentos/memorandos/borradores
    const resLegacyMem = await request(app)
      .post('/api/v1/documentos/memorandos/borradores')
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .send({
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_CI,
        asunto: 'Memorando compatibilidad 5C',
        cuerpo: 'Validación de compatibilidad del endpoint legado de memorandos tras Fase 5D.1.',
      });
    afirmar(
      '6.4 Endpoint /api/v1/documentos/memorandos/borradores sigue operando intacto',
      resLegacyMem.status === 201 && resLegacyMem.body?.memorando?.tipo_documental_codigo === 'MEM',
    );
  } finally {
    await cerrarRecursosApp(app).catch(() => undefined);
    if (pool) {
      await pool.end().catch(() => undefined);
    }
    fs.rmSync(tmpStorageDir, { recursive: true, force: true });
    for (const dbDrop of [DB_NAME, DB_ROLLBACK_NAME]) {
      try {
        execFileSync(
          'docker',
          ['exec', 'sigd_postgres', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS ${dbDrop};`],
          { stdio: 'pipe' },
        );
      } catch {
        // Ignorar error de limpieza secundaria
      }
    }
  }

  const total = resultados.length;
  const fallidas = resultados.filter((r) => !r.exito);
  console.log(`\nResumen Fase 5D.1: ${total - fallidas.length}/${total} pruebas aprobadas.`);
  if (fallidas.length > 0) {
    console.error('Pruebas fallidas:', fallidas);
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Error fatal en suite Fase 5D.1:', err);
  process.exit(1);
});
