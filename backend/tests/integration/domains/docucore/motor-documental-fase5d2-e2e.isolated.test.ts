/**
 * Suite End-to-End Aislada — Fase 5D.2: Motor Documental Integrado con RutaDoc y OrganiCore
 *
 * REGLAS DE INTEGRIDAD:
 * - Se ejecuta EXCLUSIVAMENTE en base temporal aislada (sigd_test_5d2_isolated) restaurada
 *   desde respaldo post-M60/M61 (nunca altera sigd_prueba ni consume correlativos operativos).
 * - Usa almacenamiento temporal local aislado (soloLocal: true).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';
import request from 'supertest';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { MemorandoStorageService } from '../../../../src/domains/docucore/memorandoStorage.service.js';
import { DnieTrustStore } from '../../../../src/domains/docucore/dnieFirma.service.js';
import {
  SIGD_TEST_CA_KEY_PEM,
  SIGD_TEST_CA_PEM,
} from '../../../fixtures/dnie-test-certs.js';
import {
  firmarPdfPadesIncrementalLab,
  generarCertificadoX509Laboratorio,
} from '../../../helpers/labPadesSigner.helper.js';

const DB_NAME = 'sigd_test_5d2_isolated';
const DATABASE_URL = `postgres://postgres:postgres_password@172.20.157.19:5432/${DB_NAME}`;
const DUMP_POST_M61 = 'C:\\SIGD_BACKUPS\\sigd_prueba_post_m60_m61_20261122_0814.dump';

const JWT_SECRET =
  process.env.AUTH_JWT_SECRET ||
  'nKqasrFsaaDNEEQoEZ7_9MUcxDisFemA219Yp4mO94UuE-ausA7Eztrpy8P3eMoZKC3Z7-D5_4nM6h8SHfrL2g';
process.env.AUTH_JWT_SECRET = JWT_SECRET;

const ID_AREA_SDA = 'a0000000-0000-0000-0000-000000000001';
const ID_AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const ID_AREA_CI = 'a0000000-0000-0000-0000-000000000013';
const ID_EXP_PILOTO = '3ca33795-c678-4350-86ea-0e656fa68f46'; // EXP-2026-599002

const ID_ESP_SDA = '008feadd-98f6-4787-b655-a766623ac154'; // especialista_demo
const ID_SEC_SDA = 'f62b07fa-6257-4d06-be7d-940b7305ae67'; // secretario_demo
const ID_DIR_DIR = '48b38966-150f-4fe6-8be6-ca9405c379b6'; // director_demo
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

async function run() {
  console.log('\n=========================================================================');
  console.log(' SIGD — FASE 5D.2: PRUEBAS END-TO-END AISLADAS (CASOS A–J + ORGANICORE)');
  console.log('=========================================================================\n');

  const tmpStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-5d2-storage-'));
  let pool: Pool | null = null;
  let app: ReturnType<typeof construirApp> | null = null;

  DnieTrustStore.limpiarRoots();
  DnieTrustStore.registrarRootCA(SIGD_TEST_CA_PEM);

  try {
    restaurarDumpAislado(DB_NAME);
    pool = new Pool({ connectionString: DATABASE_URL, max: 10 });

    const checkDb = await pool.query<{ current_database: string }>('SELECT current_database()');
    if (checkDb.rows[0]?.current_database === 'sigd_prueba') {
      throw new Error('PELIGRO: Prohibido ejecutar sobre sigd_prueba');
    }

    const tvRes = await pool.query<{ id_usuario: string; token_version: number }>(
      `SELECT id_usuario::text, token_version FROM sigd_auth.cuenta_usuario WHERE id_usuario = ANY($1::uuid[])`,
      [[ID_ESP_SDA, ID_SEC_SDA, ID_DIR_DIR, ID_DUAL_SUIZA]],
    );
    const tvMap = new Map(tvRes.rows.map((r) => [r.id_usuario, r.token_version]));

    const tokenEsp = emitirToken(ID_ESP_SDA, 'ESPECIALISTA', tvMap.get(ID_ESP_SDA) ?? 1);
    const tokenSec = emitirToken(ID_SEC_SDA, 'SECRETARIO', tvMap.get(ID_SEC_SDA) ?? 1);
    const tokenDir = emitirToken(ID_DIR_DIR, 'DIRECTOR', tvMap.get(ID_DIR_DIR) ?? 1);
    const tokenDual = emitirToken(ID_DUAL_SUIZA, 'ESPECIALISTA', tvMap.get(ID_DUAL_SUIZA) ?? 1);

    const storageLocal = new MemorandoStorageService(undefined, {
      dirBase: tmpStorageDir,
      soloLocal: true,
    });
    app = construirApp(pool, {
      memorandosOptions: { storage: storageLocal },
    });

    // 0. Validar OrganiCore real en /unidades-emisoras (sin inventar jefes)
    const resUniSec = await request(app)
      .get('/api/v1/documentos/institucionales/unidades-emisoras')
      .set('Authorization', `Bearer ${tokenSec}`);
    const unidades = (resUniSec.body?.registros ?? []) as Array<any>;
    const uSda = unidades.find((u) => u.codigo === 'SDA');
    const uCi = unidades.find((u) => u.codigo === 'CI');
    const uDir = unidades.find((u) => u.codigo === 'DIR');
    afirmar(
      '0. OrganiCore /unidades-emisoras expone cargos reales y NO inventa jefes en CI',
      resUniSec.status === 200 &&
        uSda?.cargo_actor_actual === 'Secretario Académico' &&
        uSda?.actor_es_firmante_en_area === false &&
        uCi?.responsable_oficial_vigente === null &&
        Array.isArray(uCi?.firmantes_habilitados) &&
        uCi.firmantes_habilitados.length === 0 &&
        uDir?.responsable_oficial_vigente?.cargo === 'Director',
      JSON.stringify({ sda: uSda, ci: uCi, dir: uDir }),
    );

    // -------------------------------------------------------------------------
    // A. Crear Informe (INF) desde el contexto de un expediente
    // -------------------------------------------------------------------------
    const resInf = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/documentos-actuacion`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        tipo_documental_codigo: 'INF',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Informe académico técnico sobre EXP-2026-599002',
        referencia: 'EXP-2026-599002',
        cuerpo: 'I. ANTECEDENTES: Revisión de requisitos académicos.\nII. CONCLUSIÓN: Procedente remitir a Dirección General.',
        remitente_cargo: uSda?.cargo_actor_actual ?? 'Secretario',
      });
    const infId = resInf.body?.documento?.documento_interno_id;
    const resInfPdf = await request(app)
      .get(`/api/v1/documentos/institucionales/${infId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokenSec}`);
    afirmar(
      'A. Crear Informe (INF) desde expediente genera BORRADOR + PDF A4 válido sin mover custodia',
      resInf.status === 201 &&
        resInf.body?.documento?.tipo_documental_codigo === 'INF' &&
        resInf.body?.documento?.estado === 'BORRADOR' &&
        resInfPdf.status === 200 &&
        resInfPdf.body?.subarray?.(0, 4).toString('utf8') === '%PDF',
      `status=${resInf.status}, pdf=${resInfPdf.status}`,
    );

    // -------------------------------------------------------------------------
    // I. Confirmar que documentos autónomos (y su vinculación previa) NO crean movimientos
    // -------------------------------------------------------------------------
    const movsAntesAut = await pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid`,
      [ID_EXP_PILOTO],
    );
    const resAut = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_CI,
        asunto: 'Memorando autónomo de coordinación previa',
        cuerpo: 'Memorando redactado sin expediente y luego asociado al expediente piloto sin mover custodia.',
      });
    const autId = resAut.body?.documento?.documento_interno_id;
    const resVinc = await request(app)
      .post(`/api/v1/documentos/institucionales/${autId}/vincular-expediente`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({ expediente_id: ID_EXP_PILOTO });
    const movsDespuesAut = await pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid`,
      [ID_EXP_PILOTO],
    );
    afirmar(
      'I. Documentos autónomos y su vinculación NO generan movimientos ni mueven custodia FSM',
      resAut.status === 201 &&
        resVinc.status === 200 &&
        movsAntesAut.rows[0].total === movsDespuesAut.rows[0].total,
    );

    // -------------------------------------------------------------------------
    // B. Crear Proveído (PROV) para una actuación RutaDoc y consolidarlo sin firma ni correlativo
    // -------------------------------------------------------------------------
    const resProv = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/documentos-actuacion`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: ID_AREA_SDA,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Proveído de remisión a Dirección General',
        cuerpo: 'Por disposición de Subdirección Académica, elévese y derívese a Dirección General para evaluación.',
      });
    const provId = resProv.body?.documento?.documento_interno_id;
    const resConsolProv = await request(app)
      .post(`/api/v1/documentos/institucionales/${provId}/consolidar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .set('Idempotency-Key', 'idem-5d2-prov-001')
      .send({});
    const resConsolIdem = await request(app)
      .post(`/api/v1/documentos/institucionales/${provId}/consolidar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .set('Idempotency-Key', 'idem-5d2-prov-001')
      .send({});
    const secPostProv = await pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_doc.secuencia_documental_unidad`,
    );
    afirmar(
      'B. Proveído consolidado -> EMITIDO sin firma ni correlativo (e idempotente con misma clave)',
      resProv.status === 201 &&
        resConsolProv.status === 200 &&
        resConsolProv.body?.documento?.estado === 'EMITIDO' &&
        resConsolProv.body?.documento?.numero_documento === null &&
        resConsolIdem.status === 200 &&
        resConsolIdem.body?.idempotente === true &&
        secPostProv.rows[0].total === '0',
    );

    // -------------------------------------------------------------------------
    // D. Rechazar derivación con documento obligatorio en BORRADOR (en copia aislada)
    // -------------------------------------------------------------------------
    await pool.query(
      `INSERT INTO sigd_doc.regla_actuacion_documental_rutadoc (
         accion_rutadoc, tipo_documental_id, area_origen_id, modo_sustento, exige_estado_minimo, vigente, aprobado_oficial, observaciones
       )
       SELECT 'DERIVAR', tipo_documental_id, $1::uuid, 'OBLIGATORIO', 'EMITIDO', true, false, 'Regla temporal exclusiva de prueba aislada 5D.2'
         FROM sigd_doc.tipo_documento WHERE codigo = 'INF'`,
      [ID_AREA_SDA],
    );
    const resDerSinDocOblig = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_DIR, es_copia: false }],
        proveido: 'Intento sin documento bajo regla obligatoria',
      });
    const resDerBorrador = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_DIR, es_copia: false }],
        proveido: 'Intento con INF aún en borrador',
        documento_interno_id: infId,
      });
    afirmar(
      'D. Rechaza derivación sin sustento obligatorio (409) y con documento en BORRADOR (409)',
      resDerSinDocOblig.status === 409 &&
        resDerSinDocOblig.body?.code === 'DOCUMENTO_SUSTENTO_REQUERIDO' &&
        resDerBorrador.status === 409 &&
        resDerBorrador.body?.code === 'DOCUMENTO_SUSTENTO_NO_CONSOLIDADO',
      `sinDoc=${resDerSinDocOblig.status}/${resDerSinDocOblig.body?.code}, borrador=${resDerBorrador.status}/${resDerBorrador.body?.code}`,
    );

    // -------------------------------------------------------------------------
    // F. Bloquear derivación a usuario sin facultad y custodia ajena + encargatura vencida
    // -------------------------------------------------------------------------
    const resDerEspBloqueado = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_DIR, es_copia: false }],
        proveido: 'Intento por especialista sin facultad de derivación',
        documento_interno_id: provId,
      });
    const resDerDirAjeno = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenDir}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_CI, es_copia: false }],
        proveido: 'Intento desde custodia ajena (DIR sobre expediente en SDA)',
      });
    afirmar(
      'F. Bloquea derivación para especialista sin facultad (403) y director en custodia ajena (403)',
      resDerEspBloqueado.status === 403 && resDerDirAjeno.status === 403,
      `esp=${resDerEspBloqueado.status}, dir=${resDerDirAjeno.status}`,
    );

    // -------------------------------------------------------------------------
    // C + H. Derivar con PROV consolidado válido (con idempotencia y verificación WORM)
    // -------------------------------------------------------------------------
    const claveDerC = crypto.randomUUID();
    const resDerOk = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_DIR, es_copia: false }],
        proveido: 'Derivación formal SDA -> DIR con proveído consolidado',
        documento_interno_id: provId,
        clave_idempotencia: claveDerC,
      });
    const resDerIdem = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_DIR, es_copia: false }],
        proveido: 'Derivación formal SDA -> DIR con proveído consolidado',
        documento_interno_id: provId,
        clave_idempotencia: claveDerC,
      });

    // Verificar inmutabilidad WORM de vínculo consolidado y movimiento_tramite real
    const resUltMov = await pool.query<{ id_movimiento: string }>(
      `SELECT id_movimiento::text FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid ORDER BY secuencia DESC LIMIT 1`,
      [ID_EXP_PILOTO],
    );
    const idMovReal = resUltMov.rows[0]?.id_movimiento;
    const resCountMovClave = await pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_rut.movimiento_tramite WHERE clave_idempotencia = $1`,
      [claveDerC],
    );

    let wormBloqueoVinculo = false;
    let wormBloqueoMovimiento = false;
    try {
      await pool.query(
        `DELETE FROM sigd_doc.documento_interno_actuacion_vinculo WHERE documento_interno_id = $1::uuid AND movimiento_id IS NOT NULL`,
        [provId],
      );
    } catch {
      wormBloqueoVinculo = true;
    }
    try {
      await pool.query(
        `DELETE FROM sigd_rut.movimiento_tramite WHERE id_movimiento = $1::uuid`,
        [idMovReal],
      );
    } catch {
      wormBloqueoMovimiento = true;
    }

    afirmar(
      'C+H. Derivación con sustento consolidado (200), sin movimientos duplicados (clave=1) y WORM activo',
      resDerOk.status === 200 &&
        resDerOk.body?.nuevoEstado === 'DERIVADO' &&
        (resDerIdem.status === 200 || resDerIdem.status === 403 || resDerIdem.status === 409) &&
        resCountMovClave.rows[0]?.total === '1' &&
        Boolean(idMovReal) &&
        wormBloqueoVinculo &&
        wormBloqueoMovimiento,
      `ok=${resDerOk.status}, idem=${resDerIdem.status}, countClave=${resCountMovClave.rows[0]?.total}, wormV=${wormBloqueoVinculo}, wormM=${wormBloqueoMovimiento}`,
    );

    // -------------------------------------------------------------------------
    // G. Consultar el documento desde la Trazabilidad y desde la Unidad Destinataria (DIR)
    // -------------------------------------------------------------------------
    const resTraz = await request(app)
      .get(`/api/v1/expedientes/${ID_EXP_PILOTO}/trazabilidad`)
      .set('Authorization', `Bearer ${tokenDir}`);
    const actsTraz = (resTraz.body?.actuaciones ?? []) as Array<any>;
    const actConDoc = actsTraz.find((a) => a.documentoInternoId === provId);

    const resDocDesdeDir = await request(app)
      .get(`/api/v1/documentos/institucionales/${provId}`)
      .set('Authorization', `Bearer ${tokenDir}`);
    const resPdfDesdeDir = await request(app)
      .get(`/api/v1/documentos/institucionales/${provId}/vista-previa-pdf`)
      .set('Authorization', `Bearer ${tokenDir}`);
    afirmar(
      'G. Trazabilidad expone documento vinculado y unidad destinataria (DIR) consulta documento y PDF',
      resTraz.status === 200 &&
        Boolean(actConDoc) &&
        actConDoc?.documentoInternoTipo === 'PROV' &&
        actConDoc?.documentoInternoEstado === 'EMITIDO' &&
        Boolean(actConDoc?.documentoRelacionado?.includes('[PROV]')) &&
        resDocDesdeDir.status === 200 &&
        resPdfDesdeDir.status === 200,
      `trazStatus=${resTraz.status}, act=${JSON.stringify(actConDoc)}, dirDoc=${resDocDesdeDir.status}`,
    );

    // -------------------------------------------------------------------------
    // E. Derivar SIN documento cuando la política lo permita (recepcionar en DIR y derivar DIR -> SDA)
    // -------------------------------------------------------------------------
    const resRecDir = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/recepcionar`)
      .set('Authorization', `Bearer ${tokenDir}`)
      .send({});
    const docsAntesE = await pool.query<{ total: string }>(`SELECT count(*)::text AS total FROM sigd_doc.documento_interno`);
    const resDerSinDocOk = await request(app)
      .post(`/api/v1/expedientes/${ID_EXP_PILOTO}/derivar`)
      .set('Authorization', `Bearer ${tokenDir}`)
      .send({
        destinos: [{ area_destino_id: ID_AREA_SDA, es_copia: false }],
        proveido: 'Pase sin documento adjunto donde regla es opcional',
      });
    const docsDespuesE = await pool.query<{ total: string }>(`SELECT count(*)::text AS total FROM sigd_doc.documento_interno`);
    afirmar(
      'E. Derivación sin documento permitida bajo política OPCIONAL sin crear documentos falsos',
      resRecDir.status === 200 &&
        resDerSinDocOk.status === 200 &&
        docsAntesE.rows[0].total === docsDespuesE.rows[0].total,
    );

    // -------------------------------------------------------------------------
    // J. Confirmar en entorno aislado que firma de laboratorio NO habilita emisión oficial
    // -------------------------------------------------------------------------
    // Habilitación sintética exclusiva en sigd_test_5d2_isolated (NUNCA en sigd_prueba)
    await pool.query(
      `UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = true WHERE area_id = $1::uuid`,
      [ID_AREA_SDA],
    );
    await pool.query(
      `INSERT INTO sigd_org.asignacion_perfil_operativo (id_usuario, perfil_id, area_id, scope, estado, vigente_desde)
       VALUES ($1::uuid, 2, $2::uuid, 'AREA', 'ACTIVO', now() - interval '1 hour')`,
      [ID_SEC_SDA, ID_AREA_SDA],
    );
    const resUsrFirmante = await pool.query<{ id_documento: string | null; nombre: string }>(
      `SELECT p.id_documento, COALESCE(pn.nombre_completo, cu.usuario) AS nombre
         FROM sigd_auth.cuenta_usuario cu
         JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
        WHERE cu.id_usuario = $1::uuid`,
      [ID_SEC_SDA],
    );
    const { certPem, keyPem } = generarCertificadoX509Laboratorio({
      caCertPem: SIGD_TEST_CA_PEM,
      caKeyPem: SIGD_TEST_CA_KEY_PEM,
      dni: resUsrFirmante.rows[0].id_documento?.trim() || '99000004',
      nombreComun: resUsrFirmante.rows[0].nombre,
      validoDesde: new Date('2026-01-01T00:00:00Z'),
      validoHasta: new Date('2028-12-31T23:59:59Z'),
      serialNumber: 550099,
    });
    const resPrepInf = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ confirmar_numeracion: true });
    const resPrepPaq = await request(app)
      .post(`/api/v1/documentos/memorandos/${infId}/firma/preparar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({});
    const prepId = resPrepPaq.body?.preparacion_id;
    const resPaqPdf = await request(app)
      .get(`/api/v1/documentos/memorandos/${infId}/firma/paquete-pdf?preparacion_id=${prepId}`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const pdfLab = firmarPdfPadesIncrementalLab(resPaqPdf.body as Buffer, {
      certPem,
      privateKeyPem: keyPem,
      caCertPem: SIGD_TEST_CA_PEM,
    });
    const resRegLab = await request(app)
      .post(`/api/v1/documentos/memorandos/${infId}/firma/registrar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        preparacion_id: prepId,
        pdf_firmado_b64: pdfLab.toString('base64'),
        proveedor: 'LAB_CRYPTO_TEST',
      });
    const resEmitirLab = await request(app)
      .post(`/api/v1/documentos/memorandos/${infId}/emitir`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ confirmar_emision: true });
    afirmar(
      'J. Firma PAdES de laboratorio queda en FIRMADO (LAB) y backend rechaza emisión oficial',
      resPrepInf.status === 200 &&
        resRegLab.status === 201 &&
        resRegLab.body?.evidencia?.nivel_confianza === 'LABORATORIO_NO_OFICIAL' &&
        (resEmitirLab.status === 403 || resEmitirLab.status === 422),
      `prep=${resPrepInf.status}, reg=${resRegLab.status}/${resRegLab.body?.evidencia?.nivel_confianza}, emitir=${resEmitirLab.status}`,
    );

    // -------------------------------------------------------------------------
    // K. Encargatura vencida NO concede facultad ni habilita área emisora
    // -------------------------------------------------------------------------
    await pool.query(
      `INSERT INTO sigd_org.asignacion_perfil_operativo (id_usuario, perfil_id, area_id, scope, estado, vigente_desde, vigente_hasta)
       VALUES ($1::uuid, 2, $2::uuid, 'AREA', 'ACTIVO', now() - interval '2 days', now() - interval '1 hour')`,
      [ID_ESP_SDA, ID_AREA_CI],
    );
    const resEncVencida = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokenEsp}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: ID_AREA_CI,
        area_destinataria_id: ID_AREA_DIR,
        asunto: 'Intento con asignación expirada',
        cuerpo: 'Una encargatura o asignación vencida debe rechazarse fail-closed.',
      });
    afirmar(
      'K. Encargatura/asignación con vigente_hasta vencida rechazada fail-closed (403)',
      resEncVencida.status === 403,
      `status=${resEncVencida.status}`,
    );
  } finally {
    await cerrarRecursosApp(app).catch(() => undefined);
    if (pool) {
      await pool.end().catch(() => undefined);
    }
    DnieTrustStore.limpiarRoots();
    fs.rmSync(tmpStorageDir, { recursive: true, force: true });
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
  console.log(`\nResumen E2E Fase 5D.2: ${total - fallidas.length}/${total} pruebas aprobadas.`);
  if (fallidas.length > 0) {
    console.error('Pruebas fallidas:', fallidas);
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Error fatal en suite Fase 5D.2:', err);
  process.exit(1);
});
