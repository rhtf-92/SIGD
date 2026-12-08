import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { Redis } from 'ioredis';
import fs from 'node:fs';
import { Pool } from 'pg';
import { cargarYValidarEntornoLab } from './envLab.js';
import { instalarEsquemaCanonicoLab } from './install-lab-schema.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { crearPool } from '../../database.js';

function crearUrlBaseAdminPostgres(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  url.pathname = '/postgres';
  return url.toString();
}

async function recrearBaseDatosLab(databaseUrl: string, nombreBdLab: string): Promise<void> {
  if (nombreBdLab !== 'sigd_lab') {
    throw new Error(`[RESET_LAB] Seguridad: solo se permite recrear 'sigd_lab' (recibido '${nombreBdLab}').`);
  }

  const adminPool = new Pool({ connectionString: crearUrlBaseAdminPostgres(databaseUrl) });
  try {
    await adminPool.query(
      `SELECT pg_terminate_backend(pid)
         FROM pg_stat_activity
        WHERE datname = $1
          AND pid <> pg_backend_pid()`,
      [nombreBdLab],
    );
    await adminPool.query(`DROP DATABASE IF EXISTS "${nombreBdLab}"`);
    await adminPool.query(`CREATE DATABASE "${nombreBdLab}"`);
    console.log(`[RESET_LAB] Base de datos '${nombreBdLab}' recreada limpia desde cero.`);
  } finally {
    await adminPool.end();
  }
}

async function limpiarYCrearBucketLab(s3: S3Client, bucket: string): Promise<void> {
  if (bucket === 'sigd-expedientes' || bucket === 'sigd-documentos' || !bucket.startsWith('sigd-lab-')) {
    throw new Error(`[RESET_LAB] Seguridad: bucket rechazado '${bucket}'.`);
  }

  let existe = true;
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch {
    existe = false;
  }

  if (!existe) {
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    console.log(`[RESET_LAB] Bucket MinIO '${bucket}' creado.`);
    return;
  }

  let continuationToken: string | undefined;
  let eliminados = 0;
  do {
    const listado = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        ContinuationToken: continuationToken,
      }),
    );
    const objetos = (listado.Contents ?? [])
      .map((obj) => obj.Key)
      .filter((key): key is string => Boolean(key));

    if (objetos.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: objetos.map((Key) => ({ Key })) },
        }),
      );
      eliminados += objetos.length;
    }

    continuationToken = listado.IsTruncated ? listado.NextContinuationToken : undefined;
  } while (continuationToken);

  console.log(`[RESET_LAB] Bucket MinIO '${bucket}' vaciado (${eliminados} objetos eliminados).`);
}

async function limpiarRedisLab(redisUrl: string, expectedDb: number): Promise<void> {
  if (expectedDb <= 0) {
    throw new Error(`[RESET_LAB] Seguridad: prohibido limpiar Redis DB ${expectedDb}.`);
  }
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 3000 });
  try {
    await redis.flushdb();
    console.log(`[RESET_LAB] Redis DB ${expectedDb} limpiada exclusivamente (DB 0 intacta).`);
  } finally {
    await redis.quit().catch(() => redis.disconnect());
  }
}

async function limpiarMailpit(): Promise<void> {
  const apiBase = (process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '');
  try {
    const resp = await fetch(`${apiBase}/api/v1/messages`, { method: 'DELETE' });
    if (resp.ok) {
      console.log('[RESET_LAB] Bandeja SMTP Mailpit limpiada.');
    } else {
      console.warn(`[RESET_LAB] Mailpit respondió HTTP ${resp.status} al limpiar bandeja.`);
    }
  } catch {
    console.warn('[RESET_LAB] Advertencia: Mailpit no accesible aún en http://127.0.0.1:8025.');
  }
}

export async function resetearInfraestructuraLab(opciones: { soloInfra?: boolean } = {}): Promise<{
  migracionesAplicadas: number;
  migracionesTotales: number;
}> {
  const cfgLab = cargarYValidarEntornoLab();

  // 1. Recrear PostgreSQL sigd_lab (nunca sigd_prueba)
  await recrearBaseDatosLab(process.env.DATABASE_URL!, cfgLab.databaseName);

  // 2. Limpiar / crear buckets MinIO exclusivos
  const s3Cfg = obtenerConfiguracionS3();
  const s3 = new S3Client({
    endpoint: s3Cfg.endpoint,
    region: s3Cfg.region,
    credentials: {
      accessKeyId: s3Cfg.accessKey,
      secretAccessKey: s3Cfg.secretKey,
    },
    forcePathStyle: s3Cfg.forcePathStyle,
  });
  await limpiarYCrearBucketLab(s3, cfgLab.s3BucketExpedientes);
  await limpiarYCrearBucketLab(s3, cfgLab.s3BucketDocumentos);

  // 3. Limpiar almacenamiento local de laboratorio
  fs.rmSync(cfgLab.memorandoStorageDir, { recursive: true, force: true });
  fs.mkdirSync(cfgLab.memorandoStorageDir, { recursive: true });
  console.log(`[RESET_LAB] Directorio local aislado listo: ${cfgLab.memorandoStorageDir}`);

  // 4. Limpiar Redis DB de laboratorio
  await limpiarRedisLab(process.env.REDIS_URL!, cfgLab.redisDb);

  // 5. Limpiar bandeja Mailpit
  await limpiarMailpit();

  if (opciones.soloInfra) {
    return { migracionesAplicadas: 0, migracionesTotales: 0 };
  }

  // 6. Ejecutar migraciones canónicas hasta M61 en sigd_lab
  const labPool = crearPool(process.env.DATABASE_URL!);
  try {
    const res = await instalarEsquemaCanonicoLab(labPool);
    console.log(
      `[RESET_LAB] Esquema M01–M61 instalado y validado en sigd_lab: ${res.scriptsAplicados.length} scripts (ledger total: ${res.totalLedger}, M39=${res.migracion39Incluida}).`,
    );
    return {
      migracionesAplicadas: res.scriptsAplicados.length,
      migracionesTotales: res.totalLedger,
    };
  } finally {
    await labPool.end();
  }
}

const esEjecucionDirecta =
  process.argv[1]?.endsWith('reset-lab.ts') || process.argv[1]?.endsWith('reset-lab.js');

if (esEjecucionDirecta) {
  const soloInfra = process.argv.includes('--solo-infra');
  resetearInfraestructuraLab({ soloInfra }).catch((err) => {
    console.error('[RESET_LAB] Abortado:', err);
    process.exit(1);
  });
}
