import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { createInterface } from 'node:readline/promises';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { ejecutarMigraciones } from '../../src/db/migrate.js';
import { BusSse, HEARTBEAT_SEGUNDOS } from '../../src/modules/corelink/sseStream.service.js';
import { OutboxWorker } from '../../src/audit/outbox-worker.js';
import { crearDespachadorPorDefecto } from '../../src/audit/despachador-notificaciones.js';
import { crearCiudadanoCasilla, crearExpedienteCasilla, encolarActoCasilla, iniciarS3Casilla,
  prepararActoCasilla } from '../helpers/casilla-fixtures.js';

if (process.env.MIGRATIONS_DIR || process.env.MIGRATIONS_EXCLUDE || process.env.USE_SCHEMA_FIXTURES === 'true') {
  throw new Error('La prueba de Casilla requiere las migraciones canónicas.');
}
if (!process.stdin.isTTY) throw new Error('Ejecute esta prueba en una terminal interactiva.');

const origenFrontend = 'http://127.0.0.1:5173';
const database = `sigd_tmp_${randomBytes(10).toString('hex')}`;
const postgres = await new PostgreSqlContainer('postgres:18-alpine')
  .withDatabase(database).withUsername('postgres').withPassword(randomBytes(32).toString('base64url'))
  .withTmpFs({ '/var/lib/postgresql': 'rw' }).start();
const url = postgres.getConnectionUri();
const bootstrap = new Pool({ connectionString: url, max: 2 });
const apiPool = new Pool({ connectionString: url, options: '-c role=sigd_app', max: 4 });
const workerPool = new Pool({ connectionString: url, options: '-c role=sigd_worker', max: 2 });
const bus = new BusSse();
const teclado = createInterface({ input: process.stdin, output: process.stdout });
const cancelar = new AbortController();
const parar = () => cancelar.abort();
process.once('SIGINT', parar);
process.once('SIGTERM', parar);
teclado.on('SIGINT', parar);
let s3: Awaited<ReturnType<typeof iniciarS3Casilla>> | undefined;
let server: Server | undefined;
let heartbeat: NodeJS.Timeout | undefined;

try {
  if (!['localhost', '127.0.0.1', '::1'].includes(postgres.getHost())) {
    throw new Error('Use un runtime local para esta prueba interactiva.');
  }
  const { rows } = await bootstrap.query<{ base: string }>('SELECT current_database() AS base');
  if (rows[0]?.base !== database) throw new Error('La conexión no pertenece a la base temporal generada.');
  await bootstrap.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  await ejecutarMigraciones(bootstrap);
  // Permisos de API exclusivos de la base ficticia para login, Casilla y Storage.
  await bootstrap.query(`
    GRANT USAGE ON SCHEMA sigd_auth, sigd_org, sigd_tra, sigd_doc TO sigd_app;
    GRANT SELECT ON sigd_auth.cuenta_usuario, sigd_auth.persona_natural, sigd_auth.persona_juridica,
      sigd_auth.perfil_usuario, sigd_auth.sesion_usuario, sigd_auth.notificacion_casilla TO sigd_app;
    GRANT SELECT ON sigd_org.rol_sistema, sigd_org.usuario_rol, sigd_org.rol_permiso,
      sigd_org.permiso_sistema, sigd_org.asignacion_personal, sigd_org.politicas_seguridad TO sigd_app;
    GRANT SELECT ON sigd_tra.expediente, sigd_doc.documento_adjunto TO sigd_app;
    GRANT UPDATE (intentos_fallidos, bloqueado_hasta, ultimo_acceso)
      ON sigd_auth.cuenta_usuario TO sigd_app;
    GRANT INSERT, UPDATE (revocado_en) ON sigd_auth.sesion_usuario TO sigd_app;
    GRANT UPDATE (estado, fecha_lectura, id_acuse, acuse_hash_sha256, acuse_sellado_tiempo)
      ON sigd_auth.notificacion_casilla TO sigd_app;
  `);
  const alfa = await crearCiudadanoCasilla(bootstrap, 'alfa');
  const beta = await crearCiudadanoCasilla(bootstrap, 'beta');
  const expediente = await crearExpedienteCasilla(bootstrap, alfa.personaId);
  s3 = await iniciarS3Casilla(origenFrontend);
  const acto = await prepararActoCasilla(bootstrap, s3, expediente);
  Object.assign(process.env, s3.env, {
    AUTH_JWT_SECRET: randomBytes(32).toString('hex'), CORS_ORIGIN: origenFrontend,
  });
  const { construirApp } = await import('../../src/app.js');
  const app = construirApp(apiPool, bus);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  heartbeat = setInterval(() => bus.emitirHeartbeat(), HEARTBEAT_SEGUNDOS * 1000);
  const direccion = server.address();
  if (!direccion || typeof direccion === 'string') throw new Error('No se obtuvo el puerto local de la API.');
  console.log(`VITE_PROXY_TARGET=http://127.0.0.1:${direccion.port}`);
  console.log(`Alfa (destinatario): ${alfa.usuario} / ${alfa.password}`);
  console.log(`Beta (control): ${beta.usuario} / ${beta.password}`);
  console.log(`CUT ficticio: ${expediente.cut}. Documento: QA-OF-001.`);
  await teclado.question('Abra Casilla con ambas cuentas en perfiles separados. Pulse Enter para depositar el aviso.\n',
    { signal: cancelar.signal });
  const id = await encolarActoCasilla(bootstrap, alfa.correo, expediente.cut, acto);
  const worker = new OutboxWorker(workerPool, crearDespachadorPorDefecto(bus));
  await worker.ciclo();
  const deposito = await bootstrap.query<{ id: string }>(
    'SELECT id FROM sigd_auth.notificacion_casilla WHERE evento_outbox_id = $1', [id],
  );
  if (deposito.rowCount !== 1) throw new Error('El aviso de prueba no produjo un único depósito.');
  console.log(`Aviso depositado: ${deposito.rows[0].id}`);
  await teclado.question('Pulse Enter al terminar la comprobación para cerrar el laboratorio temporal.\n',
    { signal: cancelar.signal });
} catch (error) {
  if (!cancelar.signal.aborted) throw error;
} finally {
  teclado.close();
  clearInterval(heartbeat);
  bus.cerrarTodos();
  server?.close();
  server?.closeAllConnections();
  await Promise.allSettled([apiPool.end(), workerPool.end(), bootstrap.end(), s3?.detener()]);
  await postgres.stop();
}
