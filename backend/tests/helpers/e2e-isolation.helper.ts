import { Client, type ClientConfig } from 'pg';
import {
  asegurarBaseTemporalAislada,
  esHostAisladoPermitido,
  esNombreBaseTemporalValido,
  verificarNoColisionaConUrlsExternas,
  type ContextoAislamientoTemporal,
} from './ephemeral-postgres.helper.js';

export interface EntornoE2e {
  connection: { host: string; port: number; user: string; password: string; database: string };
  isolationToken: string;
  serverPort: number;
}

declare module 'vitest' {
  export interface ProvidedContext {
    sigdE2e: EntornoE2e;
  }
}

/** Solo acepta el endpoint generado por el setup; nunca consume URLs externas. */
export function configuracionE2e(entorno: EntornoE2e, database = entorno.connection.database): ClientConfig {
  const { connection } = entorno;
  if (!esNombreBaseTemporalValido(connection.database) ||
      (database !== 'postgres' && !esNombreBaseTemporalValido(database)) ||
      !esHostAisladoPermitido(connection.host) ||
      !Number.isInteger(connection.port) || connection.port <= 0 || connection.port > 65535 ||
      entorno.serverPort !== 5432 || !connection.user || !connection.password ||
      !/^[0-9a-f-]{36}$/i.test(entorno.isolationToken)) {
    throw new Error('El setup E2E no proporcionó un endpoint temporal válido.');
  }
  verificarNoColisionaConUrlsExternas({ ...connection, database });
  // Este arnés usa provide/inject; TEST_DATABASE_URL también es externa.
  verificarNoColisionaConUrlsExternas({ ...connection, database }, {
    DATABASE_URL: process.env.TEST_DATABASE_URL,
  });
  return { ...connection, database, ssl: false, options: '', connectionTimeoutMillis: 10_000 };
}

export function contextoE2e(entorno: EntornoE2e, database: string): ContextoAislamientoTemporal {
  return {
    expectedDbName: database,
    expectedToken: entorno.isolationToken,
    allowedHost: entorno.connection.host,
    allowedPort: entorno.connection.port,
    expectedServerPort: entorno.serverPort,
  };
}

export async function verificarPlantillaE2e(entorno: EntornoE2e): Promise<void> {
  const cliente = new Client(configuracionE2e(entorno));
  try {
    await cliente.connect();
    await asegurarBaseTemporalAislada(cliente, contextoE2e(entorno, entorno.connection.database));
  } finally {
    await cliente.end();
  }
}
