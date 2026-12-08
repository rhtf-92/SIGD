/**
 * Verificación Aislada E2E en `sigd_lab` — Bloque 6A-5 Fase 2A: Prevalidación Segura de Archivamiento
 *
 * REGLAS:
 * - Solo rama `B_GERIC` y BD `sigd_lab`.
 * - CERO archivamientos reales sobre expedientes piloto (`EXP-2026-000018`, `EXP-2026-000019`, `EXP-2026-000025`).
 * - CERO alteración de `sigd_doc.resolucion`, `firma_digital_documento`, `firma_documento_interno`, `movimiento_tramite` ni WORM.
 * - Usa transacciones con `ROLLBACK` obligado para comprobar escenarios reales en `sigd_lab` sin mutar datos.
 */

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { prevalidacionArchivo } from '../../../../src/domains/rutadoc/prevalidacionArchivo.service.js';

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

  try {
    const dbRes = await pool.query<{ db: string }>('SELECT current_database() AS db');
    if (dbRes.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`Se esperaba sigd_lab y conectó a ${dbRes.rows[0]?.db}`);
    }

    console.log('\n================================================================================');
    console.log(' SIGD — BLOQUE 6A-5 FASE 2A: PREVALIDACIÓN DE ARCHIVO (E2E EN sigd_lab)');
    console.log('================================================================================\n');

    const snapshotAntes = leerSnapshotSigdPrueba();
    const movAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_rut.movimiento_tramite')).rows[0].c,
    );
    const archivadosAntes = Number(
      (await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_tra.expediente WHERE estado = 'ARCHIVADO'`)).rows[0].c,
    );

    const [loginDir, loginEsp, loginSec] = await Promise.all([
      loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.99.11.1'),
      loginLab(app, 'especialista_lab', process.env.LAB_ESPECIALISTA_PASSWORD!, 'INSTITUCIONAL', '10.99.11.2'),
      loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.99.11.3'),
    ]);

    // 1. Consulta HTTP real /resumen + /prevalidacion-archivo sobre expediente RESUELTO existente en DIR (EXP-2026-000018) sin archivar
    const exp18Res = await pool.query<{ expediente_id: string; codigo_expediente: string }>(
      `SELECT expediente_id::text, codigo_expediente FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000018' LIMIT 1`,
    );
    const exp18Id = exp18Res.rows[0]?.expediente_id;
    const [resumen18, prevHttp18] = await Promise.all([
      request(app).get(`/api/v1/expedientes/${exp18Id}/resumen`).set('Authorization', `Bearer ${loginDir.token}`),
      request(app)
        .get(`/api/v1/expedientes/${exp18Id}/prevalidacion-archivo`)
        .set('Authorization', `Bearer ${loginDir.token}`),
    ]);
    const capArch18 = resumen18.body?.accionesPermitidas?.archivar;
    afirmar(
      '1. GET /resumen y GET /prevalidacion-archivo en EXP-2026-000018 (RESUELTO) exponen lista real de condiciones coherente',
      resumen18.status === 200 &&
        prevHttp18.status === 200 &&
        capArch18?.visible === true &&
        capArch18?.habilitado === prevHttp18.body?.elegible &&
        Array.isArray(prevHttp18.body?.condiciones) &&
        prevHttp18.body.condiciones.length >= 10,
      `resumen=${resumen18.status}, prev=${prevHttp18.status}, hab=${capArch18?.habilitado}, eleg=${prevHttp18.body?.elegible}`,
    );

    // 2. Consulta read-only sobre EXP-2026-000025 (EN_REVISION, Bloque 6A-4) -> bloqueado ESTADO_INVALIDO
    const exp25Res = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id::text FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000025' LIMIT 1`,
    );
    if (exp25Res.rowCount && exp25Res.rowCount > 0) {
      const exp25Id = exp25Res.rows[0].expediente_id;
      const prev25 = await request(app)
        .get(`/api/v1/expedientes/${exp25Id}/prevalidacion-archivo`)
        .set('Authorization', `Bearer ${loginSec.token}`);
      const post25 = await request(app)
        .post(`/api/v1/expedientes/${exp25Id}/archivar`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send({ estante: 'E-1', balda: 'B-1', caja: 'C-1' });
      afirmar(
        '2. Expediente no RESUELTO (EXP-2026-000025) bloquea prevalidación y POST /archivar (ESTADO_INVALIDO / custodia)',
        prev25.status === 200 && prev25.body?.elegible === false && post25.status >= 400 && post25.status < 500,
        `prev=${prev25.status}, post=${post25.status}`,
      );
    }

    // 3. Usuario sin facultad de archivo (ESPECIALISTA) recibe 403 SIN_FACULTAD_ARCHIVO en POST /archivar y elegible=false
    const postEsp = await request(app)
      .post(`/api/v1/expedientes/${exp18Id}/archivar`)
      .set('Authorization', `Bearer ${loginEsp.token}`)
      .send({ estante: 'E-1', balda: 'B-1', caja: 'C-1' });
    afirmar(
      '3. Usuario sin facultad de archivo (ESPECIALISTA) rechazado con 403 SIN_FACULTAD_ARCHIVO',
      postEsp.status === 403 && postEsp.body?.code === 'SIN_FACULTAD_ARCHIVO',
      `status=${postEsp.status}, code=${postEsp.body?.code}`,
    );

    // 4. Pruebas transaccionales con ROLLBACK obligatorio sobre EXP-2026-000018 (sin alterar datos reales ni ejecutar archivo real)
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      // 4a. Insertar observación interna abierta en transacción temporal -> debe bloquear OBSERVACION_INTERNA_PENDIENTE
      await cliente.query(
        `INSERT INTO sigd_rut.observacion_interna_expediente (
           observacion_interna_id, expediente_id, numero_observacion, area_emisora_id, area_destino_id,
           usuario_emisor_id, persona_emisor_id, estado_expediente_al_observar, motivo, estado
         )
         SELECT $1::uuid, $2::uuid, 999, $3::uuid, $4::uuid, cu.id_usuario, cu.id_persona, 'RESUELTO',
                'Prueba transaccional reversible 6A-5', 'PENDIENTE_ATENCION'
           FROM sigd_auth.cuenta_usuario cu
          WHERE cu.id_usuario = $5::uuid`,
        [
          randomUUID(),
          exp18Id,
          AREA_DIR,
          'a0000000-0000-0000-0000-000000000012',
          loginDir.usuarioId,
        ],
      );
      const prevObsTx = await prevalidacionArchivo(cliente, {
        expedienteId: exp18Id,
        actor: {
          id: loginDir.usuarioId,
          idPersona: loginDir.idPersona,
          roles: ['DIRECTOR'],
          unidadOrganicaId: AREA_DIR,
          contextoOperacion: 'INSTITUCIONAL',
        },
        contextoOperacion: 'INSTITUCIONAL',
      });
      const condObs = prevObsTx.condiciones.find((c) => c.codigo === 'SIN_OBSERVACIONES_INTERNAS_PENDIENTES');

      // 4b. Insertar outbox PENDIENTE -> debe bloquear NOTIFICACION_OUTBOX_PENDIENTE si no hay entrega previa
      const expSintId = randomUUID();
      const cutSint = 'EXP-2026-999991';
      await cliente.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante, tipo_documental_id, solicitante_id, area_destino_id, estado
         )
         SELECT $1::uuid, $2, $2, '90000099', tipo_documental_id, solicitante_id, $3::uuid, 'RESUELTO'
           FROM sigd_tra.expediente WHERE expediente_id = $4::uuid`,
        [expSintId, cutSint, AREA_DIR, exp18Id],
      );
      await cliente.query(
        `INSERT INTO sigd_audit.evento_outbox (id_evento, correlation_id, agregado, tipo_evento, payload, estado)
         VALUES ($1::uuid, $2::uuid, 'Expediente', 'ExpedienteAtendido', $3::jsonb, 'PENDIENTE')`,
        [randomUUID(), randomUUID(), JSON.stringify({ expediente_id: expSintId, cut: cutSint })],
      );
      const prevSint = await prevalidacionArchivo(cliente, {
        expedienteId: expSintId,
        actor: {
          id: loginDir.usuarioId,
          idPersona: loginDir.idPersona,
          roles: ['DIRECTOR'],
          unidadOrganicaId: AREA_DIR,
          contextoOperacion: 'INSTITUCIONAL',
        },
        contextoOperacion: 'INSTITUCIONAL',
      });
      const condNotifSint = prevSint.condiciones.find((c) => c.codigo === 'EVIDENCIA_NOTIFICACION_CANAL');
      const condResSint = prevSint.condiciones.find((c) => c.codigo === 'EVIDENCIA_DECISION_RESOLUTIVA');

      await cliente.query('ROLLBACK');

      afirmar(
        '4. Transacción reversible en sigd_lab valida bloqueo por observación interna, ausencia resolutiva y outbox PENDIENTE',
        prevObsTx.elegible === false &&
          condObs?.codigoBloqueo === 'OBSERVACION_INTERNA_PENDIENTE' &&
          prevSint.elegible === false &&
          condResSint?.codigoBloqueo === 'EVIDENCIA_RESOLUTIVA_AUSENTE' &&
          condNotifSint?.codigoBloqueo === 'NOTIFICACION_OUTBOX_PENDIENTE',
        `obs=${condObs?.codigoBloqueo}, res=${condResSint?.codigoBloqueo}, notif=${condNotifSint?.codigoBloqueo}`,
      );
    } catch (errTx) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw errTx;
    } finally {
      cliente.release();
    }

    // 5. Confirmar cero archivamientos reales, cero movimientos CIERRE/ARCHIVADO nuevos e integridad sigd_prueba
    const movDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_rut.movimiento_tramite')).rows[0].c,
    );
    const archivadosDespues = Number(
      (await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_tra.expediente WHERE estado = 'ARCHIVADO'`)).rows[0].c,
    );
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '5. Cero movimientos CIERRE/ARCHIVADO ejecutados, WORM intacto y sigd_prueba intacta (428|35|1|185|321|60)',
      movAntes === movDespues &&
        archivadosAntes === archivadosDespues &&
        snapshotAntes === snapshotDespues &&
        snapshotDespues === '428|35|1|185|321|60',
      `mov=${movAntes}->${movDespues}, arch=${archivadosAntes}->${archivadosDespues}, prueba=${snapshotDespues}`,
    );

    const fallidos = casos.filter((c) => !c.ok);
    console.log(`\nResumen Bloque 6A-5 Fase 2A E2E: ${casos.length - fallidos.length}/${casos.length} OK`);
    if (fallidos.length > 0) process.exitCode = 1;
  } catch (err) {
    console.error('Error fatal Bloque 6A-5 Fase 2A E2E:', err);
    process.exitCode = 1;
  } finally {
    await cerrarRecursosApp({ pool, busSse });
    process.exit(process.exitCode ?? 0);
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal Bloque 6A-5 Fase 2A E2E:', err);
  process.exit(1);
});
