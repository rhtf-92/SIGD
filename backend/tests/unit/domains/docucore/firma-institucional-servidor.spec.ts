import crypto from 'node:crypto';
import express from 'express';
import { describe, expect, it, vi } from 'vitest';
import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';
import {
  firmarDocumentoInstitucionalServidor,
  validarAlgoritmoYVerificarFirma,
} from '../../../../src/domains/docucore/dnieFirma.service.js';
import { crearRouterDnieFirma } from '../../../../src/domains/docucore/dnieFirma.router.js';
import { InMemoryDniePreparationStore } from '../../../../src/domains/docucore/dniePreparation.store.js';
import { CERT_VALIDO_DIRECTOR_PEM, KEY_VALIDO_DIRECTOR_PEM } from '../../../fixtures/dnie-test-certs.js';

vi.mock('../../../../src/core/auth/auth.guard.js', () => ({
  verificarFacultadFirma: vi.fn(async () => ({ puedeFirmar: true })),
}));

describe('Firma Digital Institucional en Servidor (Modo Híbrido)', () => {
  it('rechaza con 401 CREDENCIALES_FIRMA_INVALIDAS cuando la contraseña del funcionario es incorrecta', async () => {
    const hashReal = await Argon2Service.hash('ClaveCorrecta#2026');
    const mockPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('sigd_auth.cuenta_usuario')) {
          return { rows: [{ password_hash: hashReal, activo: true }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as any;

    await expect(
      firmarDocumentoInstitucionalServidor(
        mockPool,
        {
          expedienteId: '11111111-1111-4111-8111-111111111111',
          password: 'ClaveIncorrecta',
        },
        '22222222-2222-4222-8222-222222222222',
        'INSTITUCIONAL',
        ['DIRECTOR'],
        new InMemoryDniePreparationStore(),
        undefined,
        {
          certificadoPem: CERT_VALIDO_DIRECTOR_PEM,
          llavePrivadaPem: KEY_VALIDO_DIRECTOR_PEM,
        },
      ),
    ).rejects.toMatchObject({
      status: 401,
      code: 'CREDENCIALES_FIRMA_INVALIDAS',
    });
  });

  it('firma con RSA-SHA256 verificable y registra evidencia SELLO_INSTITUCIONAL_SERVIDOR con contraseña válida', async () => {
    const hashReal = await Argon2Service.hash('DirectorSuiza#2026');
    const store = new InMemoryDniePreparationStore();

    const expId = '11111111-1111-4111-8111-111111111111';
    const usrId = '22222222-2222-4222-8222-222222222222';
    const docId = '33333333-3333-4333-8333-333333333333';
    const prepId = '44444444-4444-4444-8444-444444444444';
    const hashSha256 = crypto.createHash('sha256').update('PDF_OFICIAL_SUIZA').digest('hex');

    await store.guardar(
      {
        preparacionId: prepId,
        nonce: 'a'.repeat(64),
        documentoId: docId,
        documentVersion: 1,
        hashSha256,
        expedienteId: expId,
        cut: 'EXP-2026-000001',
        documentoNombre: 'Resolucion_RD-2026-000001.pdf',
        personaId: '55555555-5555-4555-8555-555555555555',
        personaNumeroDocumento: '40875440',
        personaNombreCompleto: 'Roberto Enrique Paredes Salazar',
        usuarioId: usrId,
        challenge: 'a'.repeat(64),
        algoritmoRecomendado: 'SHA256withRSA',
        fechaCreacion: new Date().toISOString(),
        fechaExpiracion: new Date(Date.now() + 300_000).toISOString(),
        consumido: false,
        cvd: 'CVD-2026-ABCDEF123456',
      },
      300,
    );

    const queries: Array<{ sql: string; params?: unknown[] }> = [];
    const mockCliente = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes('FROM sigd_tra.expediente')) {
          return { rows: [{ estado: 'EN_FIRMA' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_doc.firma_digital_documento')) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 1 };
      }),
      release: vi.fn(),
    };

    const mockPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('sigd_auth.cuenta_usuario')) {
          return { rows: [{ password_hash: hashReal, activo: true }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => mockCliente),
    } as any;

    const resultado = await firmarDocumentoInstitucionalServidor(
      mockPool,
      {
        expedienteId: expId,
        preparacionId: prepId,
        documentoId: docId,
        password: 'DirectorSuiza#2026',
      },
      usrId,
      'INSTITUCIONAL',
      ['DIRECTOR'],
      store,
      undefined,
      {
        certificadoPem: CERT_VALIDO_DIRECTOR_PEM,
        llavePrivadaPem: KEY_VALIDO_DIRECTOR_PEM,
      },
    );

    expect(resultado.ok).toBe(true);
    expect(resultado.modalidad).toBe('INSTITUCIONAL_SERVIDOR');
    expect(resultado.cvd).toBe('CVD-2026-ABCDEF123456');
    expect(resultado.estado).toBe('FIRMADO_DIGITALMENTE');

    const insertCall = queries.find((q) => q.sql.includes('INSERT INTO sigd_doc.firma_digital_documento'));
    expect(insertCall).toBeDefined();
    expect(insertCall!.params![12]).toBe('SELLO_INSTITUCIONAL_SERVIDOR');
    const firmaB64 = String(insertCall!.params![13]);
    const certObj = new crypto.X509Certificate(CERT_VALIDO_DIRECTOR_PEM);
    expect(validarAlgoritmoYVerificarFirma(hashSha256, firmaB64, certObj, 'SHA256withRSA')).toBe(true);
  });

  it('expone GET /api/v1/firma/dnie/conector-windows con ejecutable nativo .exe válido', async () => {
    const app = express();
    app.use('/api/v1/firma/dnie', crearRouterDnieFirma({} as any));
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/firma/dnie/conector-windows`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toContain('Conector-DNIe-Suiza.exe');
      const cuerpo = Buffer.from(await res.arrayBuffer());
      expect(cuerpo.length).toBeGreaterThan(20_000);
      expect(cuerpo[0]).toBe(0x4d); // 'M'
      expect(cuerpo[1]).toBe(0x5a); // 'Z'
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('expone GET /api/v1/firma/dnie/conector-windows/codigo-fuente con código C# y SHA-256 real del .exe', async () => {
    const app = express();
    app.use('/api/v1/firma/dnie', crearRouterDnieFirma({} as any));
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      const resJson = await fetch(`http://127.0.0.1:${port}/api/v1/firma/dnie/conector-windows/codigo-fuente`);
      expect(resJson.status).toBe(200);
      const data = (await resJson.json()) as {
        nombreArchivo: string;
        ejecutable: string;
        sha256Ejecutable: string;
        tamanoBytes: number;
        codigoFuente: string;
      };
      expect(data.nombreArchivo).toBe('ConectorDnieSuiza.cs');
      expect(data.ejecutable).toBe('Conector-DNIe-Suiza.exe');
      expect(data.sha256Ejecutable).toMatch(/^[0-9a-f]{64}$/);
      expect(data.tamanoBytes).toBeGreaterThan(20_000);
      expect(data.codigoFuente).toContain('SigdConectorDnie');

      const resRaw = await fetch(
        `http://127.0.0.1:${port}/api/v1/firma/dnie/conector-windows/codigo-fuente?descargar=1`,
      );
      expect(resRaw.status).toBe(200);
      expect(resRaw.headers.get('content-disposition')).toContain('ConectorDnieSuiza.cs');
      const txt = await resRaw.text();
      expect(txt).toContain('ConectorMainForm');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
