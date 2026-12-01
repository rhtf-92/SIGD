import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();
dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env') });

import { spawn } from 'node:child_process';
import { crearPool } from './database.js';
import { construirApp } from './app.js';
import { API_PREFIX } from './config/rutas.js';
import { BusSse, HEARTBEAT_SEGUNDOS } from './modules/corelink/sseStream.service.js';
import { ejecutarMigraciones } from './db/migrate.js';
import {
  DEFAULT_PASSWORDS_LAB,
  ejecutarSeedLab,
  sincronizarPadronInstitucionalSuiza,
} from './tools/seed-lab.js';
import { generarColeccionPdfsRequisitosSuiza } from './tools/generar-pdfs-requisitos-suiza.js';
import { OutboxWorker } from './audit/outbox-worker.js';
import { crearDespachadorPorDefecto } from './audit/despachador-notificaciones.js';
import { BridgeNotificacion } from './core/realtime/bridge-notificacion.js';
import { RedisFirmaSessionStore } from './domains/docucore/firmaSession.store.js';

const databaseUrl =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/sigd_prueba';
const port = Number(process.env.PORT ?? 3000);

// En despliegues públicos en la nube (ej. Render), propagar automáticamente el dominio HTTPS real
// hacia FRONTEND_URL y DEMO_QR_PUBLIC_URL para que los QR, cargos PDF y botones de correo abran el dominio público.
if (process.env.RENDER_EXTERNAL_URL && !process.env.FRONTEND_URL) {
  process.env.FRONTEND_URL = process.env.RENDER_EXTERNAL_URL;
}
if (process.env.RENDER_EXTERNAL_URL && !process.env.DEMO_QR_PUBLIC_URL) {
  process.env.DEMO_QR_PUBLIC_URL = process.env.RENDER_EXTERNAL_URL;
}

const pool = crearPool(databaseUrl);
const busSse = new BusSse();

if (process.env.MIGRATE_ON_BOOT !== 'false') {
  await ejecutarMigraciones(pool);
}

// Sincronizar cuentas institucionales por módulo/área y carreras del IESTP "Suiza"
if (process.env.NODE_ENV !== 'production' || process.env.SEED_DEMO_ON_BOOT === 'true') {
  try {
    for (const [claveEnv, valorDef] of Object.entries(DEFAULT_PASSWORDS_LAB)) {
      if (!process.env[claveEnv] || process.env[claveEnv]?.trim() === '') {
        process.env[claveEnv] = valorDef;
      }
    }
    if (process.env.NODE_ENV !== 'production') {
      await ejecutarSeedLab(pool);
    } else {
      await sincronizarPadronInstitucionalSuiza(pool);
    }
  } catch (err) {
    console.warn('[SEED-LAB] Aviso al sincronizar cuentas institucionales:', err);
  }
}

// Sincronización de seguridad: jerarquía orgánica completa del IESTP "Suiza" (Ley 30512 Art. 29 y TUPA 2026)
try {
  await pool.query(`
    INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, path, vigente)
    VALUES
      ('a0000000-0000-0000-0000-000000000002'::uuid, 'DIR',   'Dirección General', NULL, 'a.DIR'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000001'::uuid, 'SDA',   'Subdirección Académica', 'a0000000-0000-0000-0000-000000000002'::uuid, 'a.DIR.SDA'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000003'::uuid, 'CI',    'Centro de Idiomas', 'a0000000-0000-0000-0000-000000000001'::uuid, 'a.DIR.SDA.CI'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000010'::uuid, 'CA',    'Consejo Asesor Institucional', 'a0000000-0000-0000-0000-000000000002'::uuid, 'a.DIR.CA'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000008'::uuid, 'AC',    'Área de Calidad Institucional', 'a0000000-0000-0000-0000-000000000002'::uuid, 'a.DIR.AC'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000009'::uuid, 'ADM',   'Área de Administración', 'a0000000-0000-0000-0000-000000000002'::uuid, 'a.DIR.ADM'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000004'::uuid, 'SA',    'Secretaría Académica', 'a0000000-0000-0000-0000-000000000001'::uuid, 'a.DIR.SDA.SA'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000015'::uuid, 'COORD', 'Coordinaciones de Programas de Estudios (10 Carreras Licenciadas)', 'a0000000-0000-0000-0000-000000000001'::uuid, 'a.DIR.SDA.COORD'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000005'::uuid, 'UI',    'Unidad de Investigación e Innovación', 'a0000000-0000-0000-0000-000000000001'::uuid, 'a.DIR.SDA.UI'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000006'::uuid, 'UFC',   'Unidad de Formación Continua', 'a0000000-0000-0000-0000-000000000001'::uuid, 'a.DIR.SDA.UFC'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000007'::uuid, 'UBE',   'Unidad de Bienestar y Empleabilidad (EFSRT)', 'a0000000-0000-0000-0000-000000000001'::uuid, 'a.DIR.SDA.UBE'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000011'::uuid, 'MP',    'Unidad de Trámite Documentario y Mesa de Partes', 'a0000000-0000-0000-0000-000000000009'::uuid, 'a.DIR.ADM.MP'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000012'::uuid, 'TES',   'Unidad de Tesorería y Caja', 'a0000000-0000-0000-0000-000000000009'::uuid, 'a.DIR.ADM.TES'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000013'::uuid, 'BIB',   'Unidad de Biblioteca y Centro de Recursos', 'a0000000-0000-0000-0000-000000000009'::uuid, 'a.DIR.ADM.BIB'::ltree, TRUE),
      ('a0000000-0000-0000-0000-000000000014'::uuid, 'PROD',  'Centros de Producción de Bienes y Servicios TUPA', 'a0000000-0000-0000-0000-000000000009'::uuid, 'a.DIR.ADM.PROD'::ltree, TRUE)
    ON CONFLICT (codigo) DO UPDATE
    SET nombre = EXCLUDED.nombre,
        area_padre_id = EXCLUDED.area_padre_id,
        vigente = TRUE;

    UPDATE sigd_org.usuario_rol ur
       SET area_id = 'a0000000-0000-0000-0000-000000000003'::uuid
      FROM sigd_auth.cuenta_usuario cu
     WHERE ur.id_usuario = cu.id_usuario
       AND cu.usuario IN (
         'coordinador_idiomas', 'especialista_ingles', 'especialista_portugues',
         'responsable_ingles_demo', 'especialista_demo', 'especialista_portugues_demo'
       );

    UPDATE sigd_org.asignacion_perfil_operativo apo
       SET area_id = 'a0000000-0000-0000-0000-000000000003'::uuid,
           estado = 'ACTIVO',
           vigente_hasta = NULL
      FROM sigd_auth.cuenta_usuario cu
     WHERE apo.id_usuario = cu.id_usuario
       AND cu.usuario IN (
         'coordinador_idiomas', 'especialista_ingles', 'especialista_portugues',
         'responsable_ingles_demo', 'especialista_demo', 'especialista_portugues_demo'
       );

    INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento, direccion, ubigeo_distrito)
    VALUES ('b0000000-0000-0000-0000-000000610061'::uuid, 'NATURAL', '61006146', 'ASENT.H. NUEVA MAGDALENA MZ. 16 LT. 15 — CALLERIA, CORONEL PORTILLO, UCAYALI', '250101')
    ON CONFLICT (tipo, id_documento) DO UPDATE
    SET direccion = EXCLUDED.direccion,
        ubigeo_distrito = EXCLUDED.ubigeo_distrito;

    INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo)
    SELECT p.id_persona, 'GERIC ALDAIR', 'SALAS ORMEÑO', 'GERIC ALDAIR SALAS ORMEÑO'
      FROM sigd_auth.persona p
     WHERE p.id_documento = '61006146'
    ON CONFLICT (id_persona) DO UPDATE
    SET nombres = EXCLUDED.nombres,
        apellidos = EXCLUDED.apellidos,
        nombre_completo = EXCLUDED.nombre_completo;

    UPDATE sigd_rut.estado_actual_expediente u
       SET estado_nuevo = e.estado,
           area_actual_id = CASE
             WHEN e.estado = 'RESUELTO' AND (u.area_actual_id IS NULL OR u.area_actual_id = (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'DIR'))
             THEN 'a0000000-0000-0000-0000-000000000002'
             ELSE u.area_actual_id
           END,
           evento = CASE
             WHEN e.estado = 'RESUELTO' AND COALESCE(u.evento, '') <> 'INASISTENCIA_NSP' THEN 'RESOLUCION_FIRMA_DIGITAL'
             ELSE u.evento
           END,
           fecha_hora = now()
      FROM sigd_tra.expediente e
     WHERE u.expediente_id = e.expediente_id
       AND e.estado IN ('RESUELTO', 'ARCHIVADO')
       AND (u.estado_nuevo IS NULL OR u.estado_nuevo <> e.estado);
  `);
  void pool.query('REFRESH MATERIALIZED VIEW sigd_tra.mv_kpis_mgd_mensual').catch(() => {});
  void pool.query('REFRESH MATERIALIZED VIEW sigd_tra.mv_tiempos_retencion_area').catch(() => {});
  void generarColeccionPdfsRequisitosSuiza().catch(() => {});
} catch {
  // Ignorar si la proyección aún no existe
}

// DOC-01: Verificación estricta fail-fast de conectividad con Redis en producción (salvo despliegue gratuito unificado con ALLOW_INMEMORY_SESSION_IN_PROD=true)
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_INMEMORY_SESSION_IN_PROD !== 'true') {
  if (!process.env.REDIS_URL) {
    throw new Error('REDIS_REQUIRED_IN_PRODUCTION: REDIS_URL es obligatoria en entorno de producción para sesiones distribuidas (DOC-01).');
  }
  try {
    const store = RedisFirmaSessionStore.desdeEntorno(process.env.REDIS_URL);
    await store.ping();
    console.log('[REDIS] Conexión verificada exitosamente en entorno de producción (DOC-01).');
  } catch (err: any) {
    throw new Error(`REDIS_REQUIRED_IN_PRODUCTION: Falló la verificación de conexión con Redis (${process.env.REDIS_URL}): ${err?.message ?? err}`);
  }
}

const app = construirApp(pool, busSse);
const servidor = app.listen(port, '0.0.0.0', () => {
  console.log(`SIGD Backend escuchando en http://0.0.0.0:${port}`);
  console.log(`API canónica: http://localhost:${port}${API_PREFIX}`);
  console.log(`Sondas: http://localhost:${port}/health · http://localhost:${port}/ready`);
});

const intervaloHeartbeat = setInterval(
  () => busSse.emitirHeartbeat(),
  HEARTBEAT_SEGUNDOS * 1000,
);
intervaloHeartbeat.unref?.();

// Reparto de eventos entre réplicas: cada instancia suscribe su propio listener
// de NOTIFY y publica los eventos que su Outbox despacha.
const bridge = new BridgeNotificacion(databaseUrl, busSse);
await bridge.iniciar();

const outboxWorker = new OutboxWorker(
  pool,
  crearDespachadorPorDefecto(busSse, pool, bridge),
  {
    backoffBaseMs: Number(process.env.OUTBOX_BACKOFF_BASE_MS ?? 1000),
    backoffTechoMs: Number(process.env.OUTBOX_BACKOFF_TECHO_MS ?? 300_000),
    intervaloPollMs: Number(process.env.OUTBOX_POLL_MS ?? 5000),
  },
);
const cicloOutbox = outboxWorker.iniciar();
cicloOutbox.catch((error: unknown) => console.error('[OUTBOX] El poller terminó con error:', error));

const apagar = (senal: string): void => {
  console.log(`[SERVER] Señal ${senal} recibida; cerrando conexiones SSE.`);
  clearInterval(intervaloHeartbeat);
  outboxWorker.detener();
  void bridge.detener();
  busSse.cerrarTodos();
  servidor.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref?.();
};

// En desarrollo, iniciar concurrentemente el servidor Vite del Frontend en el puerto 5173
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendDir = path.resolve(__dirname, '../../frontend');
const viteBin = path.resolve(frontendDir, 'node_modules/vite/bin/vite.js');

let viteProc: ReturnType<typeof spawn> | null = null;
if (
  process.env.NODE_ENV !== 'production' &&
  process.env.SERVE_STATIC_FRONTEND !== 'true' &&
  process.env.DISABLE_EMBEDDED_VITE !== 'true' &&
  fs.existsSync(viteBin)
) {
  try {
    viteProc = spawn(process.execPath, [viteBin, '--port', '5173', '--host', '0.0.0.0'], {
      cwd: frontendDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        VITE_API_BASE_URL: `http://localhost:${port}${API_PREFIX}`,
        VITE_ENABLE_MOCKS: process.env.VITE_ENABLE_MOCKS ?? 'false',
      },
    });

    viteProc.stdout?.on('data', (data) => {
      console.log(`[Vite stdout] ${data}`);
    });

    viteProc.stderr?.on('data', (data) => {
      console.error(`[Vite stderr] ${data}`);
    });

    viteProc.on('error', (err) => {
      console.error('[Frontend Vite] Error al iniciar:', err);
    });

    viteProc.on('close', (code) => {
      console.log(`[Frontend Vite] Proceso cerrado con código ${code}`);
    });
  } catch (e) {
    console.error('[Frontend Vite] Excepción al lanzar proceso:', e);
  }
}

process.on('SIGINT', () => {
  if (viteProc) viteProc.kill();
  apagar('SIGINT');
});

process.on('SIGTERM', () => {
  if (viteProc) viteProc.kill();
  apagar('SIGTERM');
});
