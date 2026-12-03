import express, { type ErrorRequestHandler } from 'express';
import type { Pool } from 'pg';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import {
  crearGeneradorDictamenPdfCvd,
  crearIdentificadorPdfPublicoCvd,
  crearVerificadorCvd,
} from '../../../../src/domains/docucore/validadorCvd.controller.js';

const manejadorErrores: ErrorRequestHandler = (
  error: Error & { status?: number; code?: string; detail?: string },
  _req,
  res,
  _next,
) => {
  res.status(error.status ?? 500).json({
    code: error.code ?? 'INTERNAL_ERROR',
    detail: error.detail ?? error.message,
  });
};

function crearApp(pool: Pool, generarUrlDescarga = vi.fn().mockResolvedValue('/descarga')) {
  const app = express();
  app.get('/:cvd', crearVerificadorCvd(pool, { generarUrlDescarga }));
  app.use(manejadorErrores);
  return { app, generarUrlDescarga };
}

describe('Verificador público de CVD', () => {
  it('valida un CVD emitido como notificación y tolera fallo del almacenamiento', async () => {
    const query = vi.fn().mockResolvedValue({
      rowCount: 1,
      rows: [{
        cvd: 'CVD-2026-RD-000142-A4F2',
        sha256_firmado: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 ',
        firmante: 'Dirección General IESTP Suiza',
        fecha_sello_tsa: new Date('2026-01-01T12:00:00.000Z'),
        estado: 'FIRMADO_DIGITALMENTE',
        s3_bucket: 'sigd-docs',
        s3_key: 'notificaciones/CVD-2026-RD-000142-A4F2.pdf',
        numero_documento: 'RD N.° 0142-2026-DG-IESTP-SUIZA',
        asunto: 'Notificación de Resolución Directoral de Matrícula',
      }],
    });
    const { app } = crearApp(
      { query } as unknown as Pool,
      vi.fn().mockRejectedValue(new Error('S3 settings unavailable')),
    );

    const respuesta = await request(app).get('/CVD-2026-RD-000142-A4F2');

    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toMatchObject({
      valido: true,
      esValido: true,
      cvd: 'CVD-2026-RD-000142-A4F2',
      descarga_copia_certificada:
        '/api/v1/storage/download/sigd-docs/notificaciones%2FCVD-2026-RD-000142-A4F2.pdf',
    });
    expect(respuesta.body.documento.numeroDocumento).toBe(
      'RD N.° 0142-2026-DG-IESTP-SUIZA',
    );
    expect(respuesta.body.documento.hashIntegridadSha256).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(query.mock.calls[0][0]).toContain('sigd_doc.firma_digital_documento');
    expect(query.mock.calls[0][0]).toContain('sigd_auth.notificacion_casilla');
  });

  it('usa la ruta pública /api/v1/public/validar/:cvd/documento cuando no se inyecta storage', async () => {
    const query = vi.fn().mockResolvedValue({
      rowCount: 1,
      rows: [{
        cvd: 'CVD-2026-4E5B621D7447F914',
        sha256_firmado: '9380be96974f5c01365b51de799206b073dfb1774716728e58b5633400c227c6',
        firmante: 'Director General',
        fecha_sello_tsa: new Date('2026-12-02T22:37:51.806Z'),
        estado: 'FIRMADO_DIGITALMENTE',
        s3_bucket: 'sigd-expedientes',
        s3_key: 'resoluciones/firma-1796251070798.pdf',
        numero_documento: null,
        asunto: null,
      }],
    });
    const app = express();
    app.get('/verificar/:cvd', crearVerificadorCvd({ query } as unknown as Pool));
    app.get('/dictamen/:cvd', crearGeneradorDictamenPdfCvd({ query } as unknown as Pool));
    app.use(manejadorErrores);

    const verif = await request(app).get('/verificar/CVD-2026-4E5B621D7447F914');
    expect(verif.status).toBe(200);
    expect(verif.body.descarga_copia_certificada).toBe(
      '/api/v1/public/validar/CVD-2026-4E5B621D7447F914/documento',
    );
    expect(verif.body.documento.urlDescargaAutentica).toBe(
      '/api/v1/public/validar/CVD-2026-4E5B621D7447F914/documento',
    );

    const dictamen = await request(app).get('/dictamen/CVD-2026-4E5B621D7447F914');
    expect(dictamen.status).toBe(200);
    expect(dictamen.headers['content-type']).toContain('application/pdf');
    expect(dictamen.headers['content-disposition']).toContain(
      'dictamen-cvd-CVD-2026-4E5B621D7447F914.pdf',
    );
    expect(Buffer.from(dictamen.body).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('identifica un CVD desde el hash SHA-256 o nombre de archivo sin requerir autenticación', async () => {
    const query = vi.fn().mockResolvedValue({
      rowCount: 1,
      rows: [{ cvd: 'CVD-2026-4E5B621D7447F914' }],
    });
    const app = express();
    app.use(express.json());
    app.post('/identificar', crearIdentificadorPdfPublicoCvd({ query } as unknown as Pool));
    app.use(manejadorErrores);

    const porSha = await request(app)
      .post('/identificar')
      .send({
        sha256: '9380be96974f5c01365b51de799206b073dfb1774716728e58b5633400c227c6',
        nombreArchivo: 'documento.pdf',
      });
    expect(porSha.status).toBe(200);
    expect(porSha.body).toEqual({
      cvd: 'CVD-2026-4E5B621D7447F914',
      fuente: 'sha256',
    });
  });

  it('responde 404 sin filtrar detalles si el CVD no existe en ninguna fuente', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    const { app } = crearApp({ query } as unknown as Pool);

    const respuesta = await request(app).get('/CVD-2026-RD-999999-FFFF');

    expect(respuesta.status).toBe(404);
    expect(respuesta.body.code).toBe('NOT_FOUND');
  });
});
