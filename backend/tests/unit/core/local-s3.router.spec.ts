import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { esModoAlmacenamientoLocalDemo, obtenerConfiguracionS3 } from '../../../src/config/s3.config.js';
import { crearRouterLocalS3 } from '../../../src/core/storage/local-s3.router.js';
import { generarUrlPresigned, headObject, validarMagicBytes } from '../../../src/core/storage/s3-storage.service.js';

describe('STORAGE_MODE=local_demo — Almacenamiento temporal S3-compatible seguro', () => {
  let server: http.Server;
  let baseUrl: string;
  let tmpDir: string;
  const envBackup = { ...process.env };

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sigd-local-s3-test-'));
    process.env.STORAGE_MODE = 'local_demo';
    process.env.SIGD_ENTORNO_OFICIAL = 'false';
    process.env.LOCAL_STORAGE_DIR = tmpDir;
    process.env.S3_BUCKET = 'sigd-expedientes';
    process.env.S3_REGION = 'us-east-1';
    process.env.S3_ACCESS_KEY = 'test-access-key-demo';
    process.env.S3_SECRET_KEY = 'test-secret-key-demo-super-seguro';
    process.env.S3_FORCE_PATH_STYLE = 'true';
    delete process.env.S3_ENDPOINT;

    const app = express();
    app.use('/api/v1/local-s3', crearRouterLocalS3());

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
    process.env.SIGD_PUBLIC_BASE_URL = baseUrl;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(tmpDir, { recursive: true, force: true });
    process.env = envBackup;
  });

  it('soporta PUT, HEAD, GET con SHA-256 exacto y DELETE mediante URLs prefirmadas SigV4', async () => {
    const cfg = obtenerConfiguracionS3();
    expect(cfg.storageMode).toBe('local_demo');
    expect(cfg.endpoint).toBe(`${baseUrl}/api/v1/local-s3`);

    const pdfBytes = Buffer.from('%PDF-1.4\n%SIGD DEMO LOCAL TEST\n%%EOF\n', 'utf8');
    const shaEsperado = crypto.createHash('sha256').update(pdfBytes).digest('hex');
    const clave = 'expedientes/2026/certificado-prueba.pdf';

    // 1. PUT prefirmado
    const putUrl = generarUrlPresigned(clave, cfg, { metodo: 'PUT', contentType: 'application/pdf', expiraSegundos: 300 });
    const putRes = await fetch(putUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: pdfBytes,
    });
    expect(putRes.status).toBe(200);
    expect(putRes.headers.get('etag')).toBeTruthy();

    // 2. HEAD prefirmado via headObject()
    const head = await headObject(clave, cfg);
    expect(head.existe).toBe(true);
    expect(head.contentType).toBe('application/pdf');
    expect(head.contentLength).toBe(pdfBytes.length);

    // 3. GET prefirmado + SHA-256 + magic bytes %PDF-
    const getUrl = generarUrlPresigned(clave, cfg, { metodo: 'GET', expiraSegundos: 300 });
    const getRes = await fetch(getUrl);
    expect(getRes.status).toBe(200);
    const descargado = Buffer.from(await getRes.arrayBuffer());
    expect(validarMagicBytes(descargado, 'PDF')).toBe(true);
    expect(crypto.createHash('sha256').update(descargado).digest('hex')).toBe(shaEsperado);

    // 4. Privacidad: sin firma, firma manipulada o expirada -> 403
    const sinFirma = await fetch(`${cfg.endpoint}/${cfg.bucket}/${clave}`);
    expect(sinFirma.status).toBe(403);

    const firmaManipulada = getUrl.replace(/X-Amz-Signature=[0-9a-f]{64}/i, `X-Amz-Signature=${'0'.repeat(64)}`);
    const resManipulada = await fetch(firmaManipulada);
    expect(resManipulada.status).toBe(403);

    const urlExpirada = generarUrlPresigned(clave, cfg, {
      metodo: 'GET',
      expiraSegundos: 60,
      ahora: new Date(Date.now() - 3 * 3600 * 1000),
    });
    const resExpirada = await fetch(urlExpirada);
    expect(resExpirada.status).toBe(403);

    // 5. DELETE prefirmado
    const delUrl = generarUrlPresigned(clave, cfg, { metodo: 'DELETE', expiraSegundos: 300 });
    const delRes = await fetch(delUrl, { method: 'DELETE' });
    expect(delRes.status).toBe(204);
    const headDespues = await headObject(clave, cfg);
    expect(headDespues.existe).toBe(false);
  });

  it('prohíbe STORAGE_MODE=local_demo cuando SIGD_ENTORNO_OFICIAL=true', () => {
    expect(() =>
      esModoAlmacenamientoLocalDemo({
        STORAGE_MODE: 'local_demo',
        SIGD_ENTORNO_OFICIAL: 'true',
      }),
    ).toThrow(/prohibido en entorno oficial/i);
  });
});
