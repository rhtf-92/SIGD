import { Pool, type ClientConfig, type PoolConfig } from 'pg';

export function resolverSslPostgres(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): PoolConfig['ssl'] {
  const flag = (env.DATABASE_SSL ?? '').trim().toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'disable') {
    return false;
  }
  if (flag === 'true' || flag === '1' || flag === 'require') {
    return { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' };
  }

  try {
    const parsed = new URL(databaseUrl);
    const sslMode = (parsed.searchParams.get('sslmode') ?? '').toLowerCase();
    if (sslMode === 'disable') return false;
    if (sslMode === 'require' || sslMode === 'verify-ca' || sslMode === 'verify-full') {
      return { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' };
    }
    const host = parsed.hostname.toLowerCase();
    const esHostLocal =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === 'postgres' ||
      host === 'db';
    const esHostNubeConocido =
      host.endsWith('.render.com') ||
      host.endsWith('.supabase.co') ||
      host.endsWith('.supabase.com');
    if (!esHostLocal && (esHostNubeConocido || env.NODE_ENV === 'production' || env.RENDER === 'true')) {
      return { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' };
    }
  } catch {
    // URL no parseable: conservar comportamiento por defecto de pg.
  }

  return undefined;
}

function limpiarSslModeEnUrl(databaseUrl: string, sslResuelto: PoolConfig['ssl']): string {
  if (!sslResuelto) return databaseUrl;
  try {
    const parsed = new URL(databaseUrl);
    if (parsed.searchParams.has('sslmode')) {
      parsed.searchParams.delete('sslmode');
      return parsed.toString();
    }
  } catch {
    // Conservar cadena original si no es parseable.
  }
  return databaseUrl;
}

export function crearOpcionesPg(databaseUrl: string, env: NodeJS.ProcessEnv = process.env): ClientConfig {
  const ssl = resolverSslPostgres(databaseUrl, env);
  const connectionString = limpiarSslModeEnUrl(databaseUrl, ssl);
  return {
    connectionString,
    ...(ssl !== undefined ? { ssl } : {}),
  };
}

export function crearPool(databaseUrl: string): Pool {
  return new Pool({
    ...crearOpcionesPg(databaseUrl),
    max: Number(process.env.PG_POOL_MAX ?? 10),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS ?? 30_000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS ?? 10_000),
  });
}
