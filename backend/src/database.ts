import { Pool, type PoolConfig } from 'pg';

export function construirConfigConexionPg(databaseUrl: string): PoolConfig {
  const usaSsl =
    process.env.DATABASE_SSL === 'true' ||
    databaseUrl.includes('sslmode=require') ||
    databaseUrl.includes('.render.com');

  return {
    connectionString: databaseUrl,
    ...(usaSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

export function crearPool(databaseUrl: string): Pool {
  return new Pool({
    ...construirConfigConexionPg(databaseUrl),
    max: 20,
  });
}
