import { z } from 'zod';

export type StorageMode = 's3' | 'local_demo';

const esquema = z.object({
  S3_ENDPOINT: z.string().url().default('http://localhost:9000'),
  S3_REGION: z.string().min(2).default('us-east-1'),
  S3_BUCKET: z.string().min(3).default('sigd-expedientes'),
  S3_ACCESS_KEY: z.string().min(1).default('minioadmin'),
  S3_SECRET_KEY: z.string().min(1).default('minioadmin'),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((valor) => valor === 'true'),
  S3_PRESIGN_EXPIRATION_SEGUNDOS: z.coerce.number().int().min(60).max(604_800).default(900),
});

export interface ConfiguracionS3 {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  forcePathStyle: boolean;
  presignExpirationSegundos: number;
  storageMode?: StorageMode;
}

export function esModoAlmacenamientoLocalDemo(env: NodeJS.ProcessEnv = process.env): boolean {
  const modo = (env.STORAGE_MODE ?? '').trim().toLowerCase();
  if (modo !== 'local_demo') return false;
  if (env.SIGD_ENTORNO_OFICIAL === 'true') {
    throw new Error(
      'STORAGE_MODE=local_demo está prohibido en entorno oficial (SIGD_ENTORNO_OFICIAL=true). Configure almacenamiento S3 persistente.',
    );
  }
  return true;
}

function resolverEndpointLocalDemo(env: NodeJS.ProcessEnv): string {
  const explicito = (env.S3_ENDPOINT ?? '').trim();
  if (explicito.length > 0) return explicito;

  const basePublica = (
    env.SIGD_PUBLIC_BASE_URL ??
    env.RENDER_EXTERNAL_URL ??
    env.HOST_PUBLICO ??
    env.FRONTEND_URL ??
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  if (basePublica) {
    return `${basePublica}/api/v1/local-s3`;
  }

  const puerto = (env.PORT ?? '3008').trim() || '3008';
  return `http://127.0.0.1:${puerto}/api/v1/local-s3`;
}

export function obtenerConfiguracionS3(env: NodeJS.ProcessEnv = process.env): ConfiguracionS3 {
  const modoLocal = esModoAlmacenamientoLocalDemo(env);
  const endpointEfectivo = modoLocal
    ? resolverEndpointLocalDemo(env)
    : (env.S3_ENDPOINT && env.S3_ENDPOINT.trim().length > 0 ? env.S3_ENDPOINT.trim() : undefined);

  const parseado = esquema.parse({
    S3_ENDPOINT: endpointEfectivo,
    S3_REGION: env.S3_REGION && env.S3_REGION.trim().length > 0 ? env.S3_REGION.trim() : undefined,
    S3_BUCKET: env.S3_BUCKET && env.S3_BUCKET.trim().length > 0 ? env.S3_BUCKET.trim() : undefined,
    S3_ACCESS_KEY: env.S3_ACCESS_KEY && env.S3_ACCESS_KEY.trim().length > 0 ? env.S3_ACCESS_KEY.trim() : undefined,
    S3_SECRET_KEY: env.S3_SECRET_KEY && env.S3_SECRET_KEY.trim().length > 0 ? env.S3_SECRET_KEY.trim() : undefined,
    S3_FORCE_PATH_STYLE: modoLocal ? 'true' : env.S3_FORCE_PATH_STYLE,
    S3_PRESIGN_EXPIRATION_SEGUNDOS: env.S3_PRESIGN_EXPIRATION_SEGUNDOS,
  });

  return {
    endpoint: parseado.S3_ENDPOINT.replace(/\/+$/, ''),
    region: parseado.S3_REGION,
    bucket: parseado.S3_BUCKET,
    accessKey: parseado.S3_ACCESS_KEY,
    secretKey: parseado.S3_SECRET_KEY,
    forcePathStyle: parseado.S3_FORCE_PATH_STYLE,
    presignExpirationSegundos: parseado.S3_PRESIGN_EXPIRATION_SEGUNDOS,
    storageMode: modoLocal ? 'local_demo' : 's3',
  };
}
