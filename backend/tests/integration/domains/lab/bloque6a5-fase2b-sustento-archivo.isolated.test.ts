/**
 * Verificación Aislada E2E en `sigd_lab` — Bloque 6A-5 Fase 2B: Sustento Documental Opcional de Archivamiento
 *
 * REGLAS:
 * - Solo rama `B_GERIC` y BD `sigd_lab`.
 * - CERO archivamientos persistentes sobre expedientes reales o piloto.
 * - Todas las escrituras de prueba en BD ocurren dentro de `BEGIN ... ROLLBACK`.
 * - Verifica integridad inmutable de `sigd_prueba` (428|35|1|185|321|60) antes y después.
 */

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import {
  registrarVinculoMovimientoActuacion,
  validarSustentoDocumentalParaActuacion,
} from '../../../../src/domains/docucore/motorDocumental.service.js';
import { archivarExpediente } from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearContexto, runWithContext } from '../../../../src/shared/request-context/request-context.js';

interface Caso {
  nombre: string;
  ok: boolean;
  detalle?: string;
}

const casos: Caso[] = [];

function afirmar(nombre: string, condicion: boolean, detalle?: string): void {
  if (condicion) {
    console.log(`  [PASS] ${nombre}`);
    casos.push({ nombre, ok: true });
  } else {
    console.error(`  [FAIL] ${nombre}: ${detalle ?? 'Condición no cumplida'}`);
    casos.push({ nombre, ok: false, detalle });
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
): Promise<{ token: string; usuarioId: string; idPersona: string | null }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ identificador, password, contexto });
  if (res.status !== 200 || !res.body?.accessToken) {
    throw new Error(`Fallo login ${identificador}: HTTP ${res.status}`);
  }
  return {
    token: res.body.accessToken as string,
    usuarioId: res.body.usuario?.id as string,
    idPersona: (res.body.usuario?.idPersona ?? null) as string | null,
  };
}

async function ejecutar(): Promise<void> {
  cargarYValidarEntornoLab();
  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const app = construirApp(pool, busSse);

  const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
  const AREA_SEC_ACAD = 'a0000000-0000-0000-0000-000000000012';
  const SHA_A = 'a'.repeat(64);
  const SHA_B = 'b'.repeat(64);

  try {
    const dbRes = await pool.query<{ db: string }>('SELECT current_database() AS db');
    if (dbRes.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`Se esperaba sigd_lab y conectó a ${dbRes.rows[0]?.db}`);
    }

    console.log('\n================================================================================');
    console.log('PRUEBA AISLADA EN sigd_lab — BLOQUE 6A-5 FASE 2B (SUSTENTO OPCIONAL ARCHIVO)');
    console.log('================================================================================');

    const snapshotAntes = leerSnapshotSigdPrueba();
    const movAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_rut.movimiento_tramite')).rows[0].c,
    );
    const archivadosAntes = Number(
      (await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_tra.expediente WHERE estado = 'ARCHIVADO'`)).rows[0].c,
    );
    const docsAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.documento_interno')).rows[0].c,
    );
    const vincAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.documento_interno_actuacion_vinculo')).rows[0].c,
    );

    // 1. Verificar reglas M76 ARCHIVAR en sigd_lab y 0 en sigd_prueba
    const resReglasArch = await pool.query<{ codigo: string; modo_sustento: string; exige_estado_minimo: string }>(
      `SELECT td.codigo, r.modo_sustento, r.exige_estado_minimo
         FROM sigd_doc.regla_actuacion_documental_rutadoc r
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = r.tipo_documental_id
        WHERE r.accion_rutadoc = 'ARCHIVAR'
          AND r.vigente = true
        ORDER BY td.codigo`,
    );
    const codigosArch = resReglasArch.rows.map((r) => `${r.codigo}:${r.modo_sustento}:${r.exige_estado_minimo}`);
    afirmar(
      '1. Reglas M76 ARCHIVAR en sigd_lab habilitan INF/MEM/PROV como OPCIONAL (EMITIDO)',
      codigosArch.join(',') === 'INF:OPCIONAL:EMITIDO,MEM:OPCIONAL:EMITIDO,PROV:OPCIONAL:EMITIDO',
      `recibido=${codigosArch.join(',')}`,
    );

    const passLabDir = process.env.LAB_PASSWORD_DIRECTOR || 'LabDirector#2026!';
    const passLabSec = process.env.LAB_PASSWORD_SECRETARIO || 'LabSecretario#2026!';
    const loginDir = await loginLab(app, 'director_lab', passLabDir, 'INSTITUCIONAL', '127.0.21.1');
    const loginSec = await loginLab(app, 'secretario_lab', passLabSec, 'INSTITUCIONAL', '127.0.21.2');

    // 2. Contexto documental de EXP-2026-000018 expone reglas ARCHIVAR y POST /archivar con sustento sigue bloqueado por Fase 2A
    const exp18Row = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id::text FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000018' LIMIT 1`,
    );
    const exp18Id = exp18Row.rows[0]?.expediente_id;
    const resCtx = await request(app)
      .get(`/api/v1/expedientes/${exp18Id}/contexto-documental`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .set('X-Forwarded-For', '127.0.21.3');
    const reglasCtxArch: any[] = resCtx.body?.reglas_actuacion?.ARCHIVAR ?? [];
    afirmar(
      '2. GET /contexto-documental en EXP-2026-000018 incluye reglas_actuacion.ARCHIVAR (INF/MEM/PROV)',
      resCtx.status === 200 &&
        reglasCtxArch.length === 3 &&
        reglasCtxArch.every((r) => r.modo_sustento === 'OPCIONAL'),
      `status=${resCtx.status}, len=${reglasCtxArch.length}`,
    );

    const resBloqConUuid = await request(app)
      .post(`/api/v1/expedientes/${exp18Id}/archivar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .set('X-Forwarded-For', '127.0.21.4')
      .send({
        estante: 'EST-1',
        balda: 'B-1',
        caja: 'C-1',
        documento_interno_id: randomUUID(),
      });
    afirmar(
      '3. POST /archivar en EXP-2026-000018 con documento_interno_id sigue bloqueado 409 NOTIFICACION_NO_VERIFICABLE (Fase 2A manda)',
      resBloqConUuid.status === 409 && resBloqConUuid.body?.code === 'NOTIFICACION_NO_VERIFICABLE',
      `status=${resBloqConUuid.status}, code=${resBloqConUuid.body?.code}`,
    );

    // 4. Pruebas reales contra PostgreSQL sigd_lab dentro de BEGIN ... ROLLBACK
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const tiposRes = await cliente.query<{ codigo: string; tipo_documental_id: string }>(
        `SELECT codigo, tipo_documental_id::text
           FROM sigd_doc.tipo_documento
          WHERE codigo IN ('PROV', 'INF', 'RES', 'MEM')`,
      );
      const tipoMap = new Map(tiposRes.rows.map((r) => [r.codigo, r.tipo_documental_id]));

      const expSintId = randomUUID();
      const cutSint = 'EXP-2026-999992';
      await cliente.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante, tipo_documental_id, solicitante_id, area_destino_id, estado
         )
         SELECT $1::uuid, $2, $2, '90000092', tipo_documental_id, solicitante_id, $3::uuid, 'RESUELTO'
           FROM sigd_tra.expediente WHERE expediente_id = $4::uuid`,
        [expSintId, cutSint, AREA_DIR, exp18Id],
      );

      const provOkId = randomUUID();
      const provAnuladoId = randomUUID();
      const provOtraAreaId = randomUUID();
      const infBorradorId = randomUUID();
      const infConformeId = randomUUID();
      const resBorradorId = randomUUID();

      await cliente.query(
        `INSERT INTO sigd_doc.documento_interno (
           documento_interno_id, tipo_documental_id, area_emisora_id, area_destinataria_id,
           expediente_id, asunto, creado_por, emitido_por, emitido_en,
           motivo_anulacion, anulado_por, anulado_en,
           estado, sha256_preliminar, plantilla_codigo, plantilla_version
         ) VALUES
         ($1::uuid, $7::uuid, $10::uuid, NULL, $11::uuid, 'Proveído cierre lab', $12::uuid, $12::uuid, now(), NULL, NULL, NULL, 'EMITIDO', $13, 'PROV_A4_V1', 1),
         ($2::uuid, $7::uuid, $10::uuid, NULL, $11::uuid, 'Proveído anulado lab', $12::uuid, NULL, NULL, 'Anulado por prueba', $12::uuid, now(), 'ANULADO', $13, 'PROV_A4_V1', 1),
         ($3::uuid, $7::uuid, $14::uuid, NULL, $11::uuid, 'Proveído otra unidad', $15::uuid, $15::uuid, now(), NULL, NULL, NULL, 'EMITIDO', $13, 'PROV_A4_V1', 1),
         ($4::uuid, $8::uuid, $10::uuid, $14::uuid, $11::uuid, 'Informe borrador puro', $12::uuid, NULL, NULL, NULL, NULL, NULL, 'BORRADOR', $13, 'INF_A4_V1', 1),
         ($5::uuid, $8::uuid, $10::uuid, $14::uuid, $11::uuid, 'Informe conforme SoD', $15::uuid, NULL, NULL, NULL, NULL, NULL, 'BORRADOR', $13, 'INF_A4_V1', 1),
         ($6::uuid, $9::uuid, $10::uuid, NULL, $11::uuid, 'Resolución borrador', $12::uuid, NULL, NULL, NULL, NULL, NULL, 'BORRADOR', $13, 'RES_A4_V1', 1)`,
        [
          provOkId,
          provAnuladoId,
          provOtraAreaId,
          infBorradorId,
          infConformeId,
          resBorradorId,
          tipoMap.get('PROV'),
          tipoMap.get('INF'),
          tipoMap.get('RES'),
          AREA_DIR,
          expSintId,
          loginDir.usuarioId,
          SHA_A,
          AREA_SEC_ACAD,
          loginSec.usuarioId,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.informe_tecnico_detalle (
           documento_interno_id, codigo_trazabilidad, expediente_id, unidad_revision_area_id,
           antecedentes, documentos_evaluados, analisis_tecnico, conclusiones, recomendaciones,
           referencias_anexos, limitacion_datos_academicos, estado_revision, version_documental,
           es_solo_laboratorio, revisado_por, revisado_en
         ) VALUES
         ($1::uuid, 'INF-SYN-B', $3::uuid, $4::uuid, 'Antecedentes', '[]'::jsonb, 'Análisis', 'Conclusiones', '[]'::jsonb, '[]'::jsonb, 'Lab', 'BORRADOR', 1, true, NULL, NULL),
         ($2::uuid, 'INF-SYN-C', $3::uuid, $4::uuid, 'Antecedentes', '[]'::jsonb, 'Análisis', 'Conclusiones', '[]'::jsonb, '[]'::jsonb, 'Lab', 'REVISION_CONFORME', 2, true, $5::uuid, now())`,
        [infBorradorId, infConformeId, expSintId, AREA_DIR, loginDir.usuarioId],
      );

      const codsError: Record<string, string> = {};
      for (const [nombreCaso, paramsCaso] of [
        ['borrador', { documentoInternoId: infBorradorId }],
        ['anulado', { documentoInternoId: provAnuladoId }],
        ['otraArea', { documentoInternoId: provOtraAreaId }],
        ['otroExp', { expedienteId: exp18Id, documentoInternoId: provOkId }],
        ['tipoNoHab', { documentoInternoId: resBorradorId }],
        ['versionDiff', { documentoInternoId: infConformeId, versionDocumentalEsperada: 1 }],
        ['shaDiff', { documentoInternoId: provOkId, sha256DocumentoEsperado: SHA_B }],
      ] as Array<[string, any]>) {
        try {
          await validarSustentoDocumentalParaActuacion(cliente, {
            expedienteId: expSintId,
            accionRutaDoc: 'ARCHIVAR',
            areaOrigenId: AREA_DIR,
            ...paramsCaso,
          });
          codsError[nombreCaso] = 'NO_RECHAZADO';
        } catch (err: any) {
          codsError[nombreCaso] = err?.code ?? 'ERR';
        }
      }

      afirmar(
        '4. Validación real en sigd_lab rechaza borrador, anulado, otra área, otro exp, tipo RES, versión y SHA',
        codsError.borrador === 'DOCUMENTO_SUSTENTO_NO_CONSOLIDADO' &&
          codsError.anulado === 'DOCUMENTO_SUSTENTO_ANULADO' &&
          codsError.otraArea === 'DOCUMENTO_AREA_EMISORA_INCOMPATIBLE' &&
          codsError.otroExp === 'DOCUMENTO_NO_VINCULADO_AL_EXPEDIENTE' &&
          codsError.tipoNoHab === 'TIPO_DOCUMENTO_NO_HABILITADO_ARCHIVO' &&
          codsError.versionDiff === 'CONFLICTO_VERSION_DOCUMENTO_SUSTENTO' &&
          codsError.shaDiff === 'CONFLICTO_INTEGRIDAD_DOCUMENTO_SUSTENTO',
        JSON.stringify(codsError),
      );

      // INF REVISION_CONFORME SoD aceptado
      const infValido = await validarSustentoDocumentalParaActuacion(cliente, {
        expedienteId: expSintId,
        accionRutaDoc: 'ARCHIVAR',
        areaOrigenId: AREA_DIR,
        documentoInternoId: infConformeId,
        versionDocumentalEsperada: 2,
      });
      afirmar(
        '5. INF v2 con REVISION_CONFORME (SoD) es aceptado en sigd_lab como sustento opcional ARCHIVAR',
        infValido?.documento_interno_id === infConformeId && infValido?.version_documental === 2,
      );

      // Savepoint A: archivar CON PROV EMITIDO y registrar vínculo WORM-linked
      await cliente.query('SAVEPOINT sp_arch_con_doc');
      const docSust = await validarSustentoDocumentalParaActuacion(cliente, {
        expedienteId: expSintId,
        accionRutaDoc: 'ARCHIVAR',
        areaOrigenId: AREA_DIR,
        documentoInternoId: provOkId,
        versionDocumentalEsperada: 1,
        sha256DocumentoEsperado: SHA_A,
      });
      const resArch = await runWithContext(
        crearContexto({ usuario_id: loginDir.usuarioId, area_id: AREA_DIR }),
        async () => {
          const r = await archivarExpediente(cliente, expSintId, {
            estante: 'EST-LAB',
            balda: 'B-01',
            caja: 'CAJ-01',
            observaciones: 'Cierre con PROV',
            documento_sustento_meta: docSust,
          });
          await registrarVinculoMovimientoActuacion(cliente, {
            documento: docSust!,
            expedienteId: expSintId,
            accionRutaDoc: 'ARCHIVAR',
            movimientoId: r.movimiento_id,
            movimientoFechaHora: r.fecha_hora,
            creadoPor: loginDir.usuarioId,
            observacion: 'Sustento documental de archivo',
          });
          return r;
        },
      );
      const qVinc = await cliente.query<{
        accion_rutadoc: string;
        estado_documento_al_vincular: string;
        movimiento_id: string;
      }>(
        `SELECT accion_rutadoc, estado_documento_al_vincular, movimiento_id::text
           FROM sigd_doc.documento_interno_actuacion_vinculo
          WHERE expediente_id = $1::uuid AND movimiento_id = $2::uuid`,
        [expSintId, resArch.movimiento_id],
      );
      afirmar(
        '6. Archivado transaccional con PROV EMITIDO registra movimiento ARCHIVADO + vínculo FK en documento_interno_actuacion_vinculo',
        qVinc.rowCount === 1 &&
          qVinc.rows[0]?.accion_rutadoc === 'ARCHIVAR' &&
          qVinc.rows[0]?.estado_documento_al_vincular === 'EMITIDO',
      );
      await cliente.query('ROLLBACK TO SAVEPOINT sp_arch_con_doc');

      // Savepoint B: archivar SIN documento (comportamiento opcional)
      await cliente.query('SAVEPOINT sp_arch_sin_doc');
      const sinDocMeta = await validarSustentoDocumentalParaActuacion(cliente, {
        expedienteId: expSintId,
        accionRutaDoc: 'ARCHIVAR',
        areaOrigenId: AREA_DIR,
        documentoInternoId: null,
      });
      const resSinDoc = await runWithContext(
        crearContexto({ usuario_id: loginDir.usuarioId, area_id: AREA_DIR }),
        () => archivarExpediente(cliente, expSintId, { estante: 'EST-LAB', balda: 'B-01', caja: 'CAJ-01' }),
      );
      const qVincCero = await cliente.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM sigd_doc.documento_interno_actuacion_vinculo WHERE expediente_id = $1::uuid`,
        [expSintId],
      );
      afirmar(
        '7. Archivado transaccional sin documento sigue funcionando sin crear vínculos',
        sinDocMeta === null && Boolean(resSinDoc.movimiento_id) && qVincCero.rows[0]?.c === '0',
      );
      await cliente.query('ROLLBACK TO SAVEPOINT sp_arch_sin_doc');

      await cliente.query('ROLLBACK');
    } catch (errTx) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw errTx;
    } finally {
      cliente.release();
    }

    const snapshotDespues = leerSnapshotSigdPrueba();
    const movDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_rut.movimiento_tramite')).rows[0].c,
    );
    const archivadosDespues = Number(
      (await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_tra.expediente WHERE estado = 'ARCHIVADO'`)).rows[0].c,
    );
    const docsDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.documento_interno')).rows[0].c,
    );
    const vincDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.documento_interno_actuacion_vinculo')).rows[0].c,
    );

    afirmar(
      '8. Integridad post-prueba: cero archivamientos persistidos y sigd_prueba intacta (428|35|1|185|321|60)',
      movAntes === movDespues &&
        archivadosAntes === archivadosDespues &&
        docsAntes === docsDespues &&
        vincAntes === vincDespues &&
        snapshotAntes === snapshotDespues &&
        snapshotDespues === '428|35|1|185|321|60',
      `mov=${movAntes}->${movDespues}, arch=${archivadosAntes}->${archivadosDespues}, docs=${docsAntes}->${docsDespues}, vinc=${vincAntes}->${vincDespues}, prueba=${snapshotDespues}`,
    );

    const fallidos = casos.filter((c) => !c.ok);
    console.log(`\nResumen Bloque 6A-5 Fase 2B E2E: ${casos.length - fallidos.length}/${casos.length} OK`);
    if (fallidos.length > 0) process.exitCode = 1;
  } catch (err) {
    console.error('Error fatal Bloque 6A-5 Fase 2B E2E:', err);
    process.exitCode = 1;
  } finally {
    await cerrarRecursosApp({ pool, busSse });
    process.exit(process.exitCode ?? 0);
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal Bloque 6A-5 Fase 2B E2E:', err);
  process.exit(1);
});
