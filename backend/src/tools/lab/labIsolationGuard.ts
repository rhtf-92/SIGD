import path from 'node:path';

export interface ConfiguracionAislamientoLab {
  databaseName: string;
  s3BucketExpedientes: string;
  s3BucketDocumentos: string;
  redisDb: number;
  smtpHost: string;
  smtpPort: number;
  memorandoStorageDir: string;
}

export interface OpcionesGuardAislamiento {
  exigirPuertosLab?: boolean;
}

const DB_OPERATIVAS_PROHIBIDAS = new Set([
  'sigd_prueba',
  'postgres',
  'template0',
  'template1',
  'sigd_prod',
  'sigd_produccion',
]);

const BUCKETS_OPERATIVOS_PROHIBIDOS = new Set([
  'sigd-expedientes',
  'sigd-documentos',
]);

const HOSTS_SMTP_LOCALES_PERMITIDOS = new Set([
  '127.0.0.1',
  'localhost',
  '::1',
  'mailpit',
  'sigd_mailpit',
]);

const PUERTOS_SMTP_EXTERNOS_PROHIBIDOS = new Set([25, 465, 587]);

/**
 * Guardia fail-closed obligatorio para cualquier proceso, seed, reset o servidor
 * en modo laboratorio. Bloquea de inmediato el arranque si detecta cualquier recurso
 * operativo (`sigd_prueba`, buckets reales, Redis DB 0, storage operativo o SMTP externo).
 */
export function validarAislamientoLaboratorio(
  env: NodeJS.ProcessEnv = process.env,
  opciones: OpcionesGuardAislamiento = {},
): ConfiguracionAislamientoLab {
  const errores: string[] = [];

  if ((env.NODE_ENV ?? '').trim().toLowerCase() === 'production') {
    errores.push('NODE_ENV=production está terminantemente prohibido en el laboratorio.');
  }

  // 1. PostgreSQL: únicamente `sigd_lab`
  const dbUrlRaw = (env.DATABASE_URL ?? '').trim();
  let databaseName = '';
  if (!dbUrlRaw) {
    errores.push('Falta DATABASE_URL.');
  } else {
    try {
      const parsed = new URL(dbUrlRaw);
      databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '').trim();
      if (!databaseName) {
        errores.push('DATABASE_URL no especifica nombre de base de datos.');
      } else if (DB_OPERATIVAS_PROHIBIDAS.has(databaseName.toLowerCase())) {
        errores.push(`Base de datos prohibida detectada en DATABASE_URL: '${databaseName}'.`);
      } else if (databaseName !== 'sigd_lab') {
        errores.push(`DATABASE_URL debe apuntar exactamente a 'sigd_lab' (encontrado '${databaseName}').`);
      }
    } catch {
      errores.push('DATABASE_URL tiene formato inválido.');
    }
  }

  // 2. MinIO / S3: únicamente buckets exclusivos de laboratorio
  const s3BucketExpedientes = (env.S3_BUCKET ?? env.MINIO_BUCKET_NAME ?? '').trim();
  const s3BucketDocumentos = (env.S3_BUCKET_DOCUMENTOS ?? env.MINIO_BUCKET_DOCUMENTOS ?? '').trim();

  if (!s3BucketExpedientes) {
    errores.push('Falta S3_BUCKET para expedientes de laboratorio.');
  } else if (BUCKETS_OPERATIVOS_PROHIBIDOS.has(s3BucketExpedientes.toLowerCase())) {
    errores.push(`Bucket operativo prohibido en S3_BUCKET: '${s3BucketExpedientes}'.`);
  } else if (s3BucketExpedientes !== 'sigd-lab-expedientes') {
    errores.push(`S3_BUCKET debe ser exactamente 'sigd-lab-expedientes' (encontrado '${s3BucketExpedientes}').`);
  }

  if (!s3BucketDocumentos) {
    errores.push('Falta S3_BUCKET_DOCUMENTOS para documentos de laboratorio.');
  } else if (BUCKETS_OPERATIVOS_PROHIBIDOS.has(s3BucketDocumentos.toLowerCase())) {
    errores.push(`Bucket operativo prohibido en S3_BUCKET_DOCUMENTOS: '${s3BucketDocumentos}'.`);
  } else if (s3BucketDocumentos !== 'sigd-lab-documentos') {
    errores.push(`S3_BUCKET_DOCUMENTOS debe ser exactamente 'sigd-lab-documentos' (encontrado '${s3BucketDocumentos}').`);
  }

  // 3. Almacenamiento local de documentos internos (prohibir storage operativo)
  const storageDirRaw = (env.MEMORANDO_STORAGE_DIR ?? '').trim();
  if (!storageDirRaw) {
    errores.push('Falta MEMORANDO_STORAGE_DIR explícito para aislar respaldos locales de laboratorio.');
  } else {
    const normalizedStorage = path.resolve(storageDirRaw).replace(/\\/g, '/').toLowerCase();
    if (!normalizedStorage.includes('.lab-storage') && !normalizedStorage.includes('lab-storage')) {
      errores.push(`MEMORANDO_STORAGE_DIR debe apuntar a un directorio '.lab-storage' aislado (encontrado '${storageDirRaw}').`);
    }
    if (/\/backend\/storage(\/|$)/.test(normalizedStorage)) {
      errores.push(`MEMORANDO_STORAGE_DIR apunta al almacenamiento operativo real ('${storageDirRaw}').`);
    }
  }

  // 4. Redis: base lógica aislada distinta de 0 (recomendado /2)
  const redisUrlRaw = (env.REDIS_URL ?? '').trim();
  let redisDb = -1;
  if (!redisUrlRaw) {
    errores.push('Falta REDIS_URL exclusivo de laboratorio.');
  } else {
    try {
      const parsedRedis = new URL(redisUrlRaw);
      const dbStr = parsedRedis.pathname.replace(/^\/+/, '').trim();
      redisDb = dbStr === '' ? 0 : Number(dbStr);
      if (!Number.isInteger(redisDb) || redisDb < 1 || redisDb > 15) {
        errores.push(`REDIS_URL debe usar un índice lógico >= 1 exclusivo de laboratorio (nunca /0; encontrado '${parsedRedis.pathname || '/0'}').`);
      }
    } catch {
      errores.push('REDIS_URL tiene formato inválido.');
    }
  }

  // 5. SMTP: por defecto sumidero local (Mailpit); opcionalmente Gmail real en lab con LAB_ALLOW_REAL_GMAIL=true
  const smtpHost = (env.SMTP_HOST ?? '').trim().toLowerCase();
  const smtpPort = Number((env.SMTP_PORT ?? '').trim());
  const smtpSecure = (env.SMTP_SECURE ?? '').trim().toLowerCase();
  const labAllowRealGmail = (env.LAB_ALLOW_REAL_GMAIL ?? '').trim().toLowerCase() === 'true';
  const esEntornoLabNoProductivo =
    (env.SIGD_LAB_MODE ?? '').trim().toLowerCase() === 'true' &&
    (env.NODE_ENV ?? '').trim().toLowerCase() !== 'production';

  if (labAllowRealGmail && !esEntornoLabNoProductivo) {
    errores.push('LAB_ALLOW_REAL_GMAIL=true requiere SIGD_LAB_MODE=true y NODE_ENV distinto de production.');
  }

  const gmailRealPermitido = labAllowRealGmail && esEntornoLabNoProductivo;

  if (!smtpHost) {
    errores.push('Falta SMTP_HOST apuntando al sumidero local Mailpit.');
  } else if (gmailRealPermitido && smtpHost === 'smtp.gmail.com') {
    if (!Number.isInteger(smtpPort) || ![465, 587].includes(smtpPort)) {
      errores.push(`SMTP_PORT ${env.SMTP_PORT ?? ''} inválido para Gmail en laboratorio (use 465 o 587).`);
    }
    if (smtpPort === 465 && smtpSecure !== 'true') {
      errores.push('Con SMTP_PORT=465 en Gmail real debe configurar SMTP_SECURE=true.');
    }
    const smtpUser = (env.SMTP_USER ?? '').trim();
    const smtpPass = (env.SMTP_PASSWORD ?? env.SMTP_PASS ?? '').trim();
    if (!smtpUser || !smtpPass) {
      errores.push('Con LAB_ALLOW_REAL_GMAIL=true debe configurar SMTP_USER y SMTP_PASSWORD válidos.');
    }
  } else if (!HOSTS_SMTP_LOCALES_PERMITIDOS.has(smtpHost)) {
    errores.push(
      gmailRealPermitido
        ? `SMTP_HOST '${smtpHost}' rechazado: con LAB_ALLOW_REAL_GMAIL=true solo se permite sumidero local o smtp.gmail.com.`
        : `SMTP_HOST '${smtpHost}' rechazado: solo se permiten sumideros locales (${[...HOSTS_SMTP_LOCALES_PERMITIDOS].join(', ')}).`,
    );
  } else {
    if (!Number.isInteger(smtpPort) || smtpPort <= 0) {
      errores.push('Falta SMTP_PORT válido para sumidero local.');
    } else if (PUERTOS_SMTP_EXTERNOS_PROHIBIDOS.has(smtpPort)) {
      errores.push(`SMTP_PORT ${smtpPort} corresponde a transporte externo y está prohibido en el laboratorio (use 1025).`);
    }

    if (smtpSecure === 'true') {
      errores.push('SMTP_SECURE=true no está permitido con el sumidero local sin salida externa.');
    }
  }

  // 6. Puertos HTTP diferenciados cuando se levanta servidor de laboratorio
  if (opciones.exigirPuertosLab) {
    const backendPort = Number(env.PORT ?? '3000');
    if (backendPort === 3000) {
      errores.push('En modo laboratorio el backend no debe usar el puerto operativo por defecto 3000 (use PORT=3001).');
    }
    const frontendPort = Number(env.FRONTEND_PORT ?? '5173');
    if (frontendPort === 5173) {
      errores.push('En modo laboratorio el frontend no debe usar el puerto operativo por defecto 5173 (use FRONTEND_PORT=5174).');
    }
  }

  if (errores.length > 0) {
    throw new Error(
      `[LAB_ISOLATION_GUARD] Ejecución abortada por riesgo de contaminación operativa:\n - ${errores.join('\n - ')}`,
    );
  }

  return {
    databaseName,
    s3BucketExpedientes,
    s3BucketDocumentos,
    redisDb,
    smtpHost,
    smtpPort,
    memorandoStorageDir: path.resolve(storageDirRaw),
  };
}
