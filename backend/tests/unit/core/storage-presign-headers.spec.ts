import { describe, expect, it } from 'vitest';
import { generarUrlPresigned } from '../../../src/core/storage/s3-storage.service.js';
import type { ConfiguracionS3 } from '../../../src/config/s3.config.js';

const config: ConfiguracionS3 = {
  endpoint: 'http://127.0.0.1:9000', region: 'us-east-1', bucket: 'sigd-expedientes',
  accessKey: 'test-access', secretKey: 'test-secret', forcePathStyle: true,
  presignExpirationSegundos: 900,
};

describe('URLs prefirmadas compatibles con clientes HTTP y MinIO', () => {
  it('firma solo las cabeceras que el cliente envía para PUT y GET', () => {
    const ahora = new Date('2026-10-23T12:00:00.000Z');
    const put = new URL(generarUrlPresigned('expedientes/prueba.pdf', config,
      { metodo: 'PUT', contentType: 'application/pdf', ahora }));
    const get = new URL(generarUrlPresigned('expedientes/prueba.pdf', config,
      { metodo: 'GET', ahora }));
    expect(put.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
    expect(get.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(put.searchParams.get('X-Amz-Date')).toBe('20261023T120000Z');
  });

  it('firma HEAD como HEAD, sin reutilizar una firma GET', () => {
    const ahora = new Date('2026-10-23T12:00:00.000Z');
    const head = new URL(generarUrlPresigned('expedientes/prueba.pdf', config,
      { metodo: 'HEAD', ahora }));
    const get = new URL(generarUrlPresigned('expedientes/prueba.pdf', config,
      { metodo: 'GET', ahora }));
    expect(head.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(head.searchParams.get('X-Amz-Signature')).not.toBe(get.searchParams.get('X-Amz-Signature'));
  });

  it('firma If-None-Match para impedir reusar la URL de la copia oficial sobre el mismo objeto', () => {
    const ahora = new Date('2026-10-23T12:00:00.000Z');
    const simple = new URL(generarUrlPresigned('tupa/2026/oficiales/carga/documento.pdf', config,
      { metodo: 'PUT', contentType: 'application/pdf', ahora }));
    const inmutable = new URL(generarUrlPresigned('tupa/2026/oficiales/carga/documento.pdf', config,
      { metodo: 'PUT', contentType: 'application/pdf', ifNoneMatch: true, ahora }));
    expect(inmutable.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host;if-none-match');
    expect(inmutable.searchParams.get('X-Amz-Signature')).not.toBe(simple.searchParams.get('X-Amz-Signature'));
  });

  it('incluye prefijo de ruta de endpoint (ej. Supabase /storage/v1/s3) en CanonicalURI SigV4', () => {
    const ahora = new Date('2026-10-23T12:00:00.000Z');
    const cfgSinPrefijo: ConfiguracionS3 = {
      ...config,
      endpoint: 'https://demo.storage.supabase.co',
    };
    const cfgConPrefijo: ConfiguracionS3 = {
      ...config,
      endpoint: 'https://demo.storage.supabase.co/storage/v1/s3',
    };

    const sinPrefijo = new URL(generarUrlPresigned('expedientes/prueba.pdf', cfgSinPrefijo, { metodo: 'HEAD', ahora }));
    const conPrefijo = new URL(generarUrlPresigned('expedientes/prueba.pdf', cfgConPrefijo, { metodo: 'HEAD', ahora }));

    expect(conPrefijo.pathname).toBe('/storage/v1/s3/sigd-expedientes/expedientes/prueba.pdf');
    expect(conPrefijo.searchParams.get('X-Amz-Signature')).not.toBe(sinPrefijo.searchParams.get('X-Amz-Signature'));
  });
});
