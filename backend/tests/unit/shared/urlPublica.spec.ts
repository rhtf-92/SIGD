import { afterEach, describe, expect, it } from 'vitest';
import {
  construirUrlConsultaPublica,
  construirUrlValidadorCvd,
  obtenerUrlBasePublica,
} from '../../../src/shared/urlPublica.js';
import { normalizarEnlaceParaMovil } from '../../../src/core/email/notificador-institucional.service.js';

describe('urlPublica — Resolución dinámica de URLs públicas y QR', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('respeta la precedencia PUBLIC_APP_URL > RENDER_EXTERNAL_URL > FRONTEND_URL > HOST_PUBLICO > APP_URL > PUBLIC_DOMAIN', () => {
    delete process.env.PUBLIC_APP_URL;
    delete process.env.RENDER_EXTERNAL_URL;
    delete process.env.FRONTEND_URL;
    delete process.env.HOST_PUBLICO;
    delete process.env.APP_URL;
    delete process.env.PUBLIC_DOMAIN;

    process.env.PUBLIC_DOMAIN = 'sigd-suiza.duckdns.org/';
    expect(obtenerUrlBasePublica()).toBe('https://sigd-suiza.duckdns.org');

    process.env.APP_URL = 'https://app.sigd-suiza.duckdns.org/';
    expect(obtenerUrlBasePublica()).toBe('https://app.sigd-suiza.duckdns.org');

    process.env.HOST_PUBLICO = 'https://host.sigd-suiza.duckdns.org/';
    expect(obtenerUrlBasePublica()).toBe('https://host.sigd-suiza.duckdns.org');

    process.env.FRONTEND_URL = 'https://sigd-suiza.duckdns.org/';
    expect(obtenerUrlBasePublica()).toBe('https://sigd-suiza.duckdns.org');

    process.env.RENDER_EXTERNAL_URL = 'https://sigd-iestp-suiza.onrender.com/';
    expect(obtenerUrlBasePublica()).toBe('https://sigd-iestp-suiza.onrender.com');

    process.env.PUBLIC_APP_URL = 'https://portal.sigd-suiza.duckdns.org/';
    expect(obtenerUrlBasePublica()).toBe('https://portal.sigd-suiza.duckdns.org');
  });

  it('construye URLs de consulta pública y validador CVD sin dominio ficticio sigd.iestp-suiza.edu.pe', () => {
    delete process.env.PUBLIC_APP_URL;
    delete process.env.RENDER_EXTERNAL_URL;
    process.env.FRONTEND_URL = 'https://sigd-suiza.duckdns.org/';

    const urlConsulta = construirUrlConsultaPublica('EXP-2026-000004');
    expect(urlConsulta).toBe('https://sigd-suiza.duckdns.org/consulta/EXP-2026-000004');
    expect(urlConsulta).not.toContain('sigd.iestp-suiza.edu.pe');

    expect(construirUrlConsultaPublica('EXP-2026-000004', '40875440')).toBe(
      'https://sigd-suiza.duckdns.org/consulta/EXP-2026-000004?documento=40875440',
    );
    expect(construirUrlValidadorCvd('CVD-2026-ABC123')).toBe(
      'https://sigd-suiza.duckdns.org/validador-cvd/CVD-2026-ABC123',
    );
  });

  it('normalizarEnlaceParaMovil reescribe dominios ficticios o locales usando FRONTEND_URL/PUBLIC_DOMAIN en producción', () => {
    delete process.env.PUBLIC_APP_URL;
    delete process.env.RENDER_EXTERNAL_URL;
    process.env.FRONTEND_URL = 'https://sigd-suiza.duckdns.org';

    expect(
      normalizarEnlaceParaMovil('https://sigd.iestp-suiza.edu.pe/consulta/EXP-2026-000004'),
    ).toBe('https://sigd-suiza.duckdns.org/consulta/EXP-2026-000004');
  });
});
