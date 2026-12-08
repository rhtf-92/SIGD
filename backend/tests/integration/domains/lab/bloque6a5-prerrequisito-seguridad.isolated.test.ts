/**
 * Verificación E2E Aislada — Bloque 6A-5 Prerrequisito de Seguridad (`sigd_lab`, rama `B_GERIC`)
 *
 * Verifica sobre PostgreSQL real de `sigd_lab` (sin escribir en `sigd_prueba` ni tocar DNIe):
 *  1. `verificarObservacionesInternasPendientes` consulta M75 real en `sigd_lab`.
 *  2. Cuenta dueña de una notificación interna en `sigd_auth.notificacion_casilla` recibe `404` en las 5 rutas directas de Casillero ciudadano + detalle (sin revelar UUID ni mutar lectura/acuse/descarga), mientras `ciudadano_lab` tampoco accede.
 *  3. El endpoint institucional de Casillero Interno (`GET /observaciones-internas` y `PATCH /notificaciones-internas/:notifId/leida`) continúa operando con `200`.
 *  4. `sigd_prueba` permanece completamente intacta (`428|35|1|185|321|60`).
 */

import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { verificarObservacionesInternasPendientes } from '../../../../src/domains/rutadoc/derivaciones.service.js';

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
): Promise<{ token: string; usuarioId: string }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ identificador, password, contexto });
  if (res.status !== 200 || !res.body?.accessToken) {
    throw new Error(`Fallo login ${identificador}: HTTP ${res.status}`);
  }
  return { token: res.body.accessToken as string, usuarioId: res.body.usuario?.id as string };
}

async function ejecutar(): Promise<void> {
  cargarYValidarEntornoLab();
  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const app = construirApp(pool, busSse);

  try {
    const dbRes = await pool.query<{ db: string }>('SELECT current_database() AS db');
    if (dbRes.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`Se esperaba sigd_lab y conectó a ${dbRes.rows[0]?.db}`);
    }

    console.log('\n================================================================================');
    console.log(' SIGD — BLOQUE 6A-5 PRERREQUISITO SEGURIDAD (E2E EN sigd_lab)');
    console.log('================================================================================\n');

    const snapshotAntes = leerSnapshotSigdPrueba();

    const [loginCiud, loginSec, loginMesa] = await Promise.all([
      loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.99.10.1'),
      loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.99.10.2'),
      loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.99.10.3'),
    ]);

    // 1. Verificar consulta real sobre M75 en sigd_lab
    const notifRes = await pool.query<{
      notif_id: string;
      usuario_id: string;
      usuario_login: string;
      expediente_id: string;
      estado_antes: string;
      fecha_lectura_antes: string | null;
      id_acuse_antes: string | null;
      fecha_descarga_antes: string | null;
    }>(
      `SELECT nc.id::text AS notif_id,
              nc.usuario_id::text AS usuario_id,
              cu.usuario AS usuario_login,
              nc.referencia AS expediente_id,
              nc.estado AS estado_antes,
              nc.fecha_lectura::text AS fecha_lectura_antes,
              nc.id_acuse AS id_acuse_antes,
              nc.fecha_descarga::text AS fecha_descarga_antes
         FROM sigd_auth.notificacion_casilla nc
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = nc.usuario_id
        WHERE nc.tipo_acto IN ('OBSERVACION_INTERNA_EXPEDIENTE', 'DEVOLUCION_INTERNA_EXPEDIENTE', 'RESPUESTA_OBSERVACION_INTERNA', 'VERIFICACION_OBSERVACION_INTERNA')
          AND cu.usuario IN ('secretario_lab', 'mesa_partes_lab')
          AND nc.referencia ~* '^[0-9a-f-]{36}$'
        ORDER BY nc.creado_en DESC
        LIMIT 1`,
    );

    if (notifRes.rowCount === 0) {
      throw new Error('No se encontró notificación interna de prueba en sigd_lab.');
    }
    const fila = notifRes.rows[0];
    const tokenDueno = fila.usuario_login === 'secretario_lab' ? loginSec.token : loginMesa.token;

    const obsReal = await verificarObservacionesInternasPendientes(pool, fila.expediente_id);
    afirmar('1. verificarObservacionesInternasPendientes consulta sigd_lab real', typeof obsReal.pendientes === 'number');

    // 2. Probar las 5 rutas directas + detalle tanto con ciudadano_lab como con el propio usuario_id dueño
    const probarBloqueo = async (tok: string) => {
      const res = await Promise.all([
        request(app).get(`/api/v1/casilla/notificaciones/${fila.notif_id}`).set('Authorization', `Bearer ${tok}`),
        request(app).patch(`/api/v1/casilla/notificaciones/${fila.notif_id}/lectura`).set('Authorization', `Bearer ${tok}`),
        request(app).post(`/api/v1/casilla/notificaciones/${fila.notif_id}/acuse`).set('Authorization', `Bearer ${tok}`),
        request(app)
          .get(`/api/v1/casilla/notificaciones/${fila.notif_id}/documento/descargar`)
          .set('Authorization', `Bearer ${tok}`),
        request(app).post(`/api/v1/casilla/notificaciones/${fila.notif_id}/descarga`).set('Authorization', `Bearer ${tok}`),
        request(app)
          .get(`/api/v1/casilla/notificaciones/${fila.notif_id}/acuse/descargar`)
          .set('Authorization', `Bearer ${tok}`),
      ]);
      return res.every((r) => r.status === 404);
    };

    const [ciudBloq, duenoBloq] = await Promise.all([probarBloqueo(loginCiud.token), probarBloqueo(tokenDueno)]);
    const postCheck = await pool.query<{
      id_acuse: string | null;
      fecha_descarga: string | null;
    }>(`SELECT id_acuse, fecha_descarga::text FROM sigd_auth.notificacion_casilla WHERE id = $1::uuid`, [
      fila.notif_id,
    ]);
    afirmar(
      '2. Las 5 rutas directas + detalle rechazan (404) UUID interno incluso para cuenta dueña y no generan acuse/descarga',
      ciudBloq &&
        duenoBloq &&
        postCheck.rows[0]?.id_acuse === fila.id_acuse_antes &&
        postCheck.rows[0]?.fecha_descarga === fila.fecha_descarga_antes,
      `ciud=${ciudBloq}, dueno=${duenoBloq}`,
    );

    // 3. Endpoints institucionales legítimos siguen operativos
    const [instLista, instLeida] = await Promise.all([
      request(app)
        .get(`/api/v1/expedientes/${fila.expediente_id}/observaciones-internas`)
        .set('Authorization', `Bearer ${tokenDueno}`),
      request(app)
        .patch(`/api/v1/expedientes/${fila.expediente_id}/notificaciones-internas/${fila.notif_id}/leida`)
        .set('Authorization', `Bearer ${tokenDueno}`),
    ]);
    afirmar(
      '3. Casillero Interno institucional (/observaciones-internas y /notificaciones-internas/:id/leida) sigue operativo (200)',
      instLista.status === 200 && instLeida.status === 200,
      `lista=${instLista.status}, leida=${instLeida.status}`,
    );

    // 4. Integridad sigd_prueba
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '4. sigd_prueba completamente intacta (428|35|1|185|321|60)',
      snapshotAntes === snapshotDespues && snapshotDespues === '428|35|1|185|321|60',
      `antes=${snapshotAntes}, despues=${snapshotDespues}`,
    );

    const fallidos = casos.filter((c) => !c.ok);
    console.log(`\nResumen Bloque 6A-5 Seguridad E2E: ${casos.length - fallidos.length}/${casos.length} OK`);
    if (fallidos.length > 0) process.exitCode = 1;
  } catch (err) {
    console.error('Error fatal Bloque 6A-5 Seguridad E2E:', err);
    process.exitCode = 1;
  } finally {
    await cerrarRecursosApp({ pool, busSse });
    process.exit(process.exitCode ?? 0);
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal Bloque 6A-5 Seguridad E2E:', err);
  process.exit(1);
});
