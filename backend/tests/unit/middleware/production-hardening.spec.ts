import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { corsMiddleware } from '../../../src/middleware/cors.middleware.js';
import { securityHeadersMiddleware } from '../../../src/middleware/security-headers.middleware.js';
import { construirApp } from '../../../src/app.js';

describe('Hardening de Producción (CORS, CSP y Rutas Demo)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const fakePool = {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
  } as unknown as Pool;

  it('corsMiddleware en producción bloquea http://localhost:5173 y permite CORS_ORIGIN configurado', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CORS_ORIGIN', 'https://sigd.iestp-suiza.edu.pe');

    const app = express();
    app.use(corsMiddleware);
    app.get('/ping', (_req, res) => res.json({ ok: true }));

    const blocked = await request(app)
      .get('/ping')
      .set('Origin', 'http://localhost:5173');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();

    const allowed = await request(app)
      .get('/ping')
      .set('Origin', 'https://sigd.iestp-suiza.edu.pe');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://sigd.iestp-suiza.edu.pe');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');
  });

  it('securityHeadersMiddleware entrega CSP estricta en /api/v1/health y CSP compatible con SPA/DNIe/PDF en /', async () => {
    vi.stubEnv('SERVE_STATIC_FRONTEND', 'true');

    const app = express();
    app.use(securityHeadersMiddleware);
    app.get('/api/v1/health', (_req, res) => res.json({ ok: true }));
    app.get('/', (_req, res) => res.send('<html></html>'));

    const resApi = await request(app).get('/api/v1/health');
    expect(resApi.headers['content-security-policy']).toBe("default-src 'self'; frame-ancestors 'none';");

    const resSpa = await request(app).get('/');
    const cspSpa = String(resSpa.headers['content-security-policy'] ?? '');
    expect(cspSpa).toContain("frame-src 'self' blob:");
    expect(cspSpa).toContain("img-src 'self' data: blob:");
    expect(cspSpa).toContain('http://127.0.0.1:*');
    expect(cspSpa).toContain("frame-ancestors 'none'");
  });

  it('securityHeadersMiddleware autoriza origen HTTPS de S3_ENDPOINT externo en connect-src/frame-src/object-src', async () => {
    vi.stubEnv('SERVE_STATIC_FRONTEND', 'true');
    vi.stubEnv('S3_ENDPOINT', 'https://demo.storage.supabase.co/storage/v1/s3');

    const app = express();
    app.use(securityHeadersMiddleware);
    app.get('/', (_req, res) => res.send('<html></html>'));

    const resSpa = await request(app).get('/');
    const cspSpa = String(resSpa.headers['content-security-policy'] ?? '');
    expect(cspSpa).toContain('https://demo.storage.supabase.co');
    expect(cspSpa).toMatch(/connect-src [^;]*https:\/\/demo\.storage\.supabase\.co/);
    expect(cspSpa).toMatch(/frame-src [^;]*https:\/\/demo\.storage\.supabase\.co/);
    expect(cspSpa).toMatch(/object-src [^;]*https:\/\/demo\.storage\.supabase\.co/);
  });

  it('construirApp omite /demo-pay/:token cuando DEMO_QR_ENABLED no está activo o en producción', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEMO_QR_ENABLED', 'false');

    const appDevDisabled = construirApp(fakePool);
    const resDisabled = await request(appDevDisabled).get('/demo-pay/test-token');
    expect(resDisabled.status).toBe(404);
  });

  it('construirApp nunca monta /demo-pay/:token en NODE_ENV=production aunque DEMO_QR_ENABLED=true', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEMO_QR_ENABLED', 'true');
    vi.stubEnv('REDIS_URL', 'redis://localhost:6379');
    vi.stubEnv('REFIRMA_HOSTS_PERMITIDOS', 'sigd.iestp-suiza.edu.pe');
    vi.stubEnv('S3_ENDPOINT', 'https://s3.example.test');
    vi.stubEnv('S3_ACCESS_KEY', 'prod_access_key_test');
    vi.stubEnv('S3_SECRET_KEY', 'prod_secret_key_test');

    const appProd = construirApp(fakePool);
    const resProd = await request(appProd).get('/demo-pay/test-token');
    expect(resProd.status).toBe(404);
  });
});
