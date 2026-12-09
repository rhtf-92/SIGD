import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CertificateIdentityExtractor,
  DnieTrustStore,
  esModoCualquierDnieReniecValidoHabilitado,
  obtenerRootCaReniecPem,
  verificarYRegistrarPdfFirmadoExterno,
} from '../../../../src/domains/docucore/dnieFirma.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RUTA_PEM_RENIEC = path.resolve(
  __dirname,
  '../../../../src/assets/certs/reniec-iofe-ca.pem',
);

const ORIG_ENV = {
  NODE_ENV: process.env.NODE_ENV,
  APP_ENV: process.env.APP_ENV,
  DNIE_ROOT_CA_PEM: process.env.DNIE_ROOT_CA_PEM,
  DNIE_ROOT_CA_FILE: process.env.DNIE_ROOT_CA_FILE,
  DNIE_ALLOW_ANY_VALID_RENIEC: process.env.DNIE_ALLOW_ANY_VALID_RENIEC,
};

describe('DNIE RENIEC Trust Store & Extractor en Producción', () => {
  beforeEach(() => {
    DnieTrustStore.limpiarRoots();
    delete process.env.DNIE_ROOT_CA_PEM;
    delete process.env.DNIE_ROOT_CA_FILE;
    delete process.env.APP_ENV;
    delete process.env.DNIE_ALLOW_ANY_VALID_RENIEC;
  });

  afterEach(() => {
    DnieTrustStore.limpiarRoots();
    process.env.NODE_ENV = ORIG_ENV.NODE_ENV;
    if (ORIG_ENV.APP_ENV === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = ORIG_ENV.APP_ENV;
    if (ORIG_ENV.DNIE_ROOT_CA_PEM === undefined) delete process.env.DNIE_ROOT_CA_PEM;
    else process.env.DNIE_ROOT_CA_PEM = ORIG_ENV.DNIE_ROOT_CA_PEM;
    if (ORIG_ENV.DNIE_ROOT_CA_FILE === undefined) delete process.env.DNIE_ROOT_CA_FILE;
    else process.env.DNIE_ROOT_CA_FILE = ORIG_ENV.DNIE_ROOT_CA_FILE;
    if (ORIG_ENV.DNIE_ALLOW_ANY_VALID_RENIEC === undefined) delete process.env.DNIE_ALLOW_ANY_VALID_RENIEC;
    else process.env.DNIE_ALLOW_ANY_VALID_RENIEC = ORIG_ENV.DNIE_ALLOW_ANY_VALID_RENIEC;
  });

  it('falla cerrado en producción si no existe DNIE_ROOT_CA_PEM ni DNIE_ROOT_CA_FILE', () => {
    process.env.NODE_ENV = 'production';
    const cert = new crypto.X509Certificate(obtenerRootCaReniecPemFromFixture());

    expect(() => CertificateIdentityExtractor.extraer(cert, 'production')).toThrowError(
      expect.objectContaining({
        code: 'IDENTIDAD_CERTIFICADO_NO_CONFIGURADA',
        status: 422,
      }),
    );
  });

  it('carga los 4 certificados CA RENIEC/ECERNEP desde DNIE_ROOT_CA_FILE en DnieTrustStore', () => {
    process.env.NODE_ENV = 'production';
    process.env.DNIE_ROOT_CA_FILE = RUTA_PEM_RENIEC;

    const pem = obtenerRootCaReniecPem();
    expect(pem).toBeTruthy();
    const bloques = pem!.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    expect(bloques).toHaveLength(4);

    const primerCert = new crypto.X509Certificate(bloques[0]!);
    const segundoCert = new crypto.X509Certificate(bloques[1]!);
    const cuartoCert = new crypto.X509Certificate(bloques[3]!);

    // Verificar carga en DnieTrustStore y validación de cadena real ECERNEP -> ECEP-RENIEC
    const res = DnieTrustStore.validarCadena(segundoCert, 'production');
    const resClass2 = DnieTrustStore.validarCadena(cuartoCert, 'production');
    expect(primerCert.subject).toContain('ECERNEP');
    expect(segundoCert.subject).toContain('ECEP-RENIEC');
    expect(cuartoCert.subject).toContain('ECEP-RENIEC CA Class 2');
    expect(res.esConfiable).toBe(true);
    expect(resClass2.esConfiable).toBe(true);
  });

  it('habilita cualquier DNIe oficial RENIEC solo cuando DNIE_ALLOW_ANY_VALID_RENIEC=true y hay Trust Store', () => {
    process.env.NODE_ENV = 'production';
    expect(esModoCualquierDnieReniecValidoHabilitado()).toBe(false);

    process.env.DNIE_ALLOW_ANY_VALID_RENIEC = 'true';
    expect(esModoCualquierDnieReniecValidoHabilitado()).toBe(false);

    process.env.DNIE_ROOT_CA_FILE = RUTA_PEM_RENIEC;
    expect(esModoCualquierDnieReniecValidoHabilitado()).toBe(true);

    delete process.env.DNIE_ALLOW_ANY_VALID_RENIEC;
    expect(esModoCualquierDnieReniecValidoHabilitado()).toBe(false);
  });

  it('verificarYRegistrarPdfFirmadoExterno rechaza contexto no institucional y archivos sin cabecera %PDF-', async () => {
    const mockPool = {} as any;
    const baseReq = {
      preparacionId: '11111111-1111-4111-8111-111111111111',
      expedienteId: '22222222-2222-4222-8222-222222222222',
      documentoId: '33333333-3333-4333-8333-333333333333',
      pdfFirmadoB64: Buffer.from('NO_ES_PDF_VALIDO').toString('base64'),
    };

    await expect(
      verificarYRegistrarPdfFirmadoExterno(mockPool, baseReq, 'usr-1', 'EXTERNO'),
    ).rejects.toMatchObject({
      status: 403,
      code: 'CONTEXTO_NO_INSTITUCIONAL',
    });

    await expect(
      verificarYRegistrarPdfFirmadoExterno(mockPool, baseReq, 'usr-1', 'INSTITUCIONAL'),
    ).rejects.toMatchObject({
      status: 422,
      code: 'PDF_INVALIDO',
    });
  });
});

function obtenerRootCaReniecPemFromFixture(): string {
  process.env.DNIE_ROOT_CA_FILE = RUTA_PEM_RENIEC;
  const pem = obtenerRootCaReniecPem();
  delete process.env.DNIE_ROOT_CA_FILE;
  const bloque = pem?.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)?.[0];
  if (!bloque) {
    throw new Error('No se encontró certificado en reniec-iofe-ca.pem');
  }
  return bloque;
}
