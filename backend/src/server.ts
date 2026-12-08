import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __archivoServer = fileURLToPath(import.meta.url);
const __dirServer = path.dirname(__archivoServer);
const archivoEnvExplicito = (process.env.SIGD_ENV_FILE ?? '').trim();
if (archivoEnvExplicito) {
  dotenv.config({ path: path.resolve(__dirServer, '..', archivoEnvExplicito), override: true });
} else {
  dotenv.config();
  dotenv.config({ path: path.resolve(__dirServer, '../.env') });
}

import { validarAislamientoLaboratorio } from './tools/lab/labIsolationGuard.js';
if ((process.env.SIGD_LAB_MODE ?? '').trim().toLowerCase() === 'true') {
  validarAislamientoLaboratorio(process.env, { exigirPuertosLab: true });
  console.log('[LAB] Guardia de aislamiento verificada: sigd_lab + buckets lab + Redis/2 + Mailpit.');
}

import { spawn } from 'node:child_process';
import { crearPool } from './database.js';
import { construirApp } from './app.js';
import { API_PREFIX } from './config/rutas.js';
import { BusSse, HEARTBEAT_SEGUNDOS } from './modules/corelink/sseStream.service.js';
import { debeEjecutarMigracionesEnArranque, ejecutarMigraciones } from './db/migrate.js';
import { OutboxWorker } from './audit/outbox-worker.js';
import { crearDespachadorPorDefecto } from './audit/despachador-notificaciones.js';
import { BridgeNotificacion } from './core/realtime/bridge-notificacion.js';
import { RedisFirmaSessionStore } from './domains/docucore/firmaSession.store.js';
import { RepositorioMgdAnalytics } from './domains/corelink/mgdAnalytics.repository.js';

const databaseUrl =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/sigd_prueba';
const port = Number(process.env.PORT ?? 3000);

if (process.env.RENDER_EXTERNAL_URL && !process.env.FRONTEND_URL) {
  process.env.FRONTEND_URL = process.env.RENDER_EXTERNAL_URL;
}
if (process.env.RENDER_EXTERNAL_URL && !process.env.DEMO_QR_PUBLIC_URL) {
  process.env.DEMO_QR_PUBLIC_URL = process.env.RENDER_EXTERNAL_URL;
}

const pool = crearPool(databaseUrl);
const busSse = new BusSse();

if (debeEjecutarMigracionesEnArranque(process.env)) {
  await ejecutarMigraciones(pool);
} else {
  console.log(
    '[MIGRATE] Ejecución automática en arranque deshabilitada por defecto (use npm run migrate o MIGRATE_ON_BOOT=true).',
  );
}

// DOC-01: Verificación estricta fail-fast de conectividad con Redis en producción
if (process.env.NODE_ENV === 'production') {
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

// Refresco inicial no bloqueante de las vistas materializadas MGD si existen datos nuevos
if ((process.env.SKIP_MGD_REFRESH_ON_BOOT ?? '').trim().toLowerCase() !== 'true') {
  void new RepositorioMgdAnalytics(pool)
    .refrescarVistasMgd()
    .catch((err: unknown) => console.warn('[MGD] Refresco inicial de vistas omitido:', err));
} else {
  console.log('[MGD] Refresco inicial de vistas omitido por SKIP_MGD_REFRESH_ON_BOOT=true');
}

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

const frontendPort = String(process.env.FRONTEND_PORT ?? '5173').trim() || '5173';
const esLabMode = (process.env.SIGD_LAB_MODE ?? '').trim().toLowerCase() === 'true';
const skipEmbeddedVite = (process.env.SKIP_EMBEDDED_VITE ?? '').trim().toLowerCase() === 'true';
const argsVite = [viteBin, '--port', frontendPort, '--host', '0.0.0.0'];
if (esLabMode) {
  argsVite.push('--mode', 'lab');
}

let viteProc: ReturnType<typeof spawn> | null = null;
if (
  !skipEmbeddedVite &&
  process.env.NODE_ENV !== 'production' &&
  process.env.SERVE_STATIC_FRONTEND !== 'true' &&
  process.env.DISABLE_EMBEDDED_VITE !== 'true' &&
  fs.existsSync(viteBin)
) try {
  viteProc = spawn(process.execPath, argsVite, {
    cwd: frontendDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      VITE_API_BASE_URL: `http://localhost:${port}${API_PREFIX}`,
      VITE_API_PROXY_TARGET: `http://127.0.0.1:${port}`,
      VITE_ENABLE_MOCKS: process.env.VITE_ENABLE_MOCKS ?? 'false',
      ...(esLabMode ? { VITE_LAB_MODE: 'true' } : {}),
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

process.on('SIGINT', () => {
  if (viteProc) viteProc.kill();
  apagar('SIGINT');
});

process.on('SIGTERM', () => {
  if (viteProc) viteProc.kill();
  apagar('SIGTERM');
});
