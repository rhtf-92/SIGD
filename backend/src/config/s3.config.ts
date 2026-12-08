import { z } from 'zod';

const esquema = z.object({
  S3_ENDPOINT: z.string().url().default('http://localhost:9000'),
  S3_REGION: z.string().min(2).default('us-east-1'),
  S3_BUCKET: z.string().min(3).default('sigd-expedientes'),
  S3_BUCKET_DOCUMENTOS: z.string().min(3).optional(),
  S3_ACCESS_KEY: z.string().min(1).default('minioadmin'),
  S3_SECRET_KEY: z.string().min(1).default('minioadminpassword'),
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
  bucketDocumentos?: string;
  accessKey: string;
  secretKey: string;
  forcePathStyle: boolean;
  presignExpirationSegundos: number;
}

export function obtenerConfiguracionS3(env: NodeJS.ProcessEnv = process.env): ConfiguracionS3 {
  const parseado = esquema.parse({
    S3_ENDPOINT: env.S3_ENDPOINT ?? env.MINIO_ENDPOINT,
    S3_REGION: env.S3_REGION ?? env.AWS_REGION,
    S3_BUCKET: env.S3_BUCKET ?? env.MINIO_BUCKET_NAME,
    S3_BUCKET_DOCUMENTOS: env.S3_BUCKET_DOCUMENTOS ?? env.MINIO_BUCKET_DOCUMENTOS,
    S3_ACCESS_KEY: env.S3_ACCESS_KEY ?? env.MINIO_ACCESS_KEY ?? env.MINIO_ROOT_USER,
    S3_SECRET_KEY: env.S3_SECRET_KEY ?? env.MINIO_SECRET_KEY ?? env.MINIO_ROOT_PASSWORD,
    S3_FORCE_PATH_STYLE: env.S3_FORCE_PATH_STYLE,
    S3_PRESIGN_EXPIRATION_SEGUNDOS: env.S3_PRESIGN_EXPIRATION_SEGUNDOS,
  });

  const esProduccion = env.NODE_ENV === 'production';
  const s3Habilitado = env.DISABLE_S3 !== 'true' && env.STORAGE_DRIVER !== 'local';
  if (
    esProduccion &&
    s3Habilitado &&
    (parseado.S3_ACCESS_KEY === 'minioadmin' ||
      parseado.S3_SECRET_KEY === 'minioadminpassword' ||
      parseado.S3_ENDPOINT.includes('localhost'))
  ) {
    throw new Error(
      'S3_CREDENTIALS_REQUIRED_IN_PRODUCTION: Configure S3_ENDPOINT, S3_ACCESS_KEY y S3_SECRET_KEY reales (o STORAGE_DRIVER=local / DISABLE_S3=true explícitamente).',
    );
  }

  return {
    endpoint: parseado.S3_ENDPOINT.replace(/\/+$/, ''),
    region: parseado.S3_REGION,
    bucket: parseado.S3_BUCKET,
    bucketDocumentos: parseado.S3_BUCKET_DOCUMENTOS ?? parseado.S3_BUCKET,
    accessKey: parseado.S3_ACCESS_KEY,
    secretKey: parseado.S3_SECRET_KEY,
    forcePathStyle: parseado.S3_FORCE_PATH_STYLE,
    presignExpirationSegundos: parseado.S3_PRESIGN_EXPIRATION_SEGUNDOS,
  };
}
