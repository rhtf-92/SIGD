import express from 'express';
import request from 'supertest';
import { contextMiddleware } from '../../src/middleware/context-middleware.js';
import { errorMiddleware } from '../../src/middleware/error-middleware.js';
import { corsMiddleware } from '../../src/middleware/cors.middleware.js';
import { securityHeadersMiddleware } from '../../src/middleware/security-headers.middleware.js';
import { responseTimeMiddleware } from '../../src/middleware/observability.middleware.js';
import { crearRouterReferencia } from '../../src/referencia/expediente.router.js';
import { crearJwtActorProvider } from '../../src/domains/rutadoc/rutadoc.actor-provider.js';
import { obtenerPool, cerrarPool, restaurarBaseE2E } from './database.helper.js';

type Agente = ReturnType<typeof request.agent>;

let agente: Agente | null = null;

/**
 * Construye una aplicación Express aislada exclusivamente para la suite base E2E
 * heredada (`e2e-01..e2e-10`), manteniendo `src/app.ts` completamente libre de rutas
 * de referencia sin autenticación (SEG-01).
 */
export function construirAppPruebasReferencia() {
  const pool = obtenerPool();
  const app = express();
  app.disable('x-powered-by');
  app.use(responseTimeMiddleware);
  app.use(securityHeadersMiddleware);
  app.use(corsMiddleware);
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(contextMiddleware);
  app.use('/api', crearRouterReferencia(pool, crearJwtActorProvider(pool)));
  app.use(errorMiddleware);
  return app;
}

export function obtenerAgente(): Agente {
  agente ??= request.agent(construirAppPruebasReferencia());
  return agente;
}

export async function limpiarAmbiente(): Promise<void> {
  agente = null;
  await restaurarBaseE2E();
}

export async function cerrarAmbiente(): Promise<void> {
  agente = null;
  await cerrarPool();
}
