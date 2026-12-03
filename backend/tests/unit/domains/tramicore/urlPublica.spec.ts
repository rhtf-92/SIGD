import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import {
  construirUrlConsulta,
  esHostLocalOPrivado,
  normalizarBaseUrl,
  resolverBaseUrlPublica,
} from '../../../../src/domains/tramicore/urlPublica.util.js';

interface OpcionesReq {
  host?: string;
  forwardedHost?: string;
  forwardedProto?: string;
  referer?: string;
  baseUrlHeader?: string;
  baseUrlQuery?: string;
}

function crearReq(opciones: OpcionesReq = {}): Request {
  const headers: Record<string, string> = {};
  if (opciones.host) headers.host = opciones.host;
  if (opciones.forwardedHost) headers['x-forwarded-host'] = opciones.forwardedHost;
  if (opciones.forwardedProto) headers['x-forwarded-proto'] = opciones.forwardedProto;
  if (opciones.referer) headers.referer = opciones.referer;
  if (opciones.baseUrlHeader) headers['x-public-base-url'] = opciones.baseUrlHeader;

  return {
    headers,
    protocol: 'http',
    query: opciones.baseUrlQuery ? { baseUrl: opciones.baseUrlQuery } : {},
    get(nombre: string) {
      return headers[nombre.toLowerCase()];
    },
  } as unknown as Request;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('urlPublica.util', () => {
  it('usa el host local actual cuando la app corre en localhost', () => {
    expect(resolverBaseUrlPublica(crearReq({ host: 'localhost:5173' }))).toBe(
      'http://localhost:5173',
    );
  });

  it('usa la IP privada actual cuando la app se sirve por LAN', () => {
    expect(resolverBaseUrlPublica(crearReq({ host: '10.37.7.188:5173' }))).toBe(
      'http://10.37.7.188:5173',
    );
    expect(resolverBaseUrlPublica(crearReq({ host: '192.168.1.25:5173' }))).toBe(
      'http://192.168.1.25:5173',
    );
  });

  it('conserva el dominio publico configurado en produccion', () => {
    vi.stubEnv('HOST_PUBLICO', 'https://sigd.iestp-suiza.edu.pe');
    expect(resolverBaseUrlPublica(crearReq({ host: 'sigd.iestp-suiza.edu.pe' }))).toBe(
      'https://sigd.iestp-suiza.edu.pe',
    );
  });

  it('acepta el origen explicito del navegador y descarta origenes no permitidos', () => {
    expect(
      resolverBaseUrlPublica(
        crearReq({ host: 'localhost:3000', baseUrlHeader: 'http://10.37.7.188:5173' }),
      ),
    ).toBe('http://10.37.7.188:5173');

    expect(
      resolverBaseUrlPublica(
        crearReq({ host: 'localhost:3000', baseUrlHeader: 'https://sitio-malicioso.example' }),
      ),
    ).toBe('http://localhost:3000');
  });

  it('acepta baseUrl por query para la descarga directa del PDF', () => {
    expect(
      resolverBaseUrlPublica(
        crearReq({ host: 'localhost:3000', baseUrlQuery: 'http://192.168.1.44:5173' }),
      ),
    ).toBe('http://192.168.1.44:5173');
  });

  it('detecta hosts locales, IP privadas y rechaza esquemas no web', () => {
    expect(esHostLocalOPrivado('localhost')).toBe(true);
    expect(esHostLocalOPrivado('127.0.0.1:3000')).toBe(true);
    expect(esHostLocalOPrivado('172.20.0.5')).toBe(true);
    expect(esHostLocalOPrivado('8.8.8.8')).toBe(false);
    expect(normalizarBaseUrl('SIGD://cargo/CARGO-1')).toBeNull();
  });

  it('construye la URL de consulta publica con el CUT codificado', () => {
    expect(construirUrlConsulta('http://10.0.0.8:5173/', 'EXP-2026-000123')).toBe(
      'http://10.0.0.8:5173/consulta/EXP-2026-000123',
    );
  });
});
