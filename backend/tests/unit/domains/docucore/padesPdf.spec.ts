import crypto from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  descifrarSelladoCriptograficoDnie,
  esGuidHexadecimal,
  extraerInfoCertificadoX509,
  generarSelladoCriptograficoDnie,
  inyectarFirmaCmsEnPdf,
  limpiarNombreTitularDnie,
  prepararPdfParaFirmaDnie,
  verificarCertificadoYFirmaDnie,
} from '../../../../src/domains/docucore/padesPdf.service.js';

const TEST_CERT_PEM = `-----BEGIN CERTIFICATE-----
MIIDjTCCAnWgAwIBAgIUUcVfbKBLp1V67FVOmjr8Cpw/a30wDQYJKoZIhvcNAQEL
BQAwVjELMAkGA1UEBhMCUEUxFDASBgNVBAoMC1JFTklFQyBURVNUMRowGAYDVQQD
DBFKVUFOIFBFUkVaIFFVSVNQRTEVMBMGA1UEBRMMRE5JOjc0NTYxMjM4MB4XDTI2
MTEyOTIxNDk0MVoXDTM2MTEyNjIxNDk0MVowVjELMAkGA1UEBhMCUEUxFDASBgNV
BAoMC1JFTklFQyBURVNUMRowGAYDVQQDDBFKVUFOIFBFUkVaIFFVSVNQRTEVMBMG
A1UEBRMMRE5JOjc0NTYxMjM4MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKC
AQEA7UKRuJOgfrAxm9xFozo9HXsZcCCgijjLFCox+Lg7O7uIjXEy6VU3SZsqLPA8
bmWw7nFI+2B0OenT8fbClCCQ1Ke+3GDBtrSokxyZbcnDDJI3iRuVJfWlye/dcE4S
AfFa+gDqAb5eO8siQ6w+gvi6EzEoW5h2eC/0OEHLAH7g6Etolpf7f93wSVjWlx41
RPHhYf4SovkVIXDuArmuOr64wd72aElA8wjok998mejzvcNz1noY7HYBzrlNqJv9
JrfTS5RxfPPkc4WcI410l9TuQVXn48gfsSqwkIU+2YpdqUrmrO/yz3qmkH6T5Gsi
u/5hFFHBZZYWlYWhljskZ0rkrQIDAQABo1MwUTAdBgNVHQ4EFgQUAHREH+gnuNyh
bKSrtdPWhEiEqIQwHwYDVR0jBBgwFoAUAHREH+gnuNyhbKSrtdPWhEiEqIQwDwYD
VR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEAuc7N92x4B3fz8zgvfH0Z
48WC93UsRsPU0zgef4g6WzacOXDjZTMkdYVg/7rKt700b0v+TJBYGEkfUhsiaIUf
Ugkur/QOZd5dI7/M/dqBKTzjcJ7itQILHuTB0sWZKN1IRohOPvd9mgKHMvT99JBH
AtQ+3fZ93VmujfcfO0lAIENdXZweV4pRNSC88ufkZ5P/nJ9E6tuWm5lqGVmq9XWu
QeV+3lwTyIiN24AjYMsWThOzKTpMHkRLVeO/gdK3APjIqUgD9ktqqReamvOE+B6W
ywZtTOyJrIabzjhMCZipbJjy1rFeQKLvNI7N814c9kXb1+6TuubykXNJTQkmuv7B
tw==
-----END CERTIFICATE-----`;

async function crearPdfEjemplo(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]);
  page.drawText('Documento de prueba PAdES-BES DNIe', { x: 50, y: 750, size: 12 });
  return Buffer.from(await pdf.save());
}

describe('padesPdf.service', () => {
  it('prepara el PDF con /Type /Sig, /SubFilter /adbe.pkcs7.detached y ByteRange consistente', async () => {
    const base = await crearPdfEjemplo();
    const preparado = await prepararPdfParaFirmaDnie(base, {
      cvd: 'CVD-2026-RD-000001-ABCD',
      firmanteNombre: 'JUAN PEREZ QUISPE',
      firmanteCargo: 'Director General',
      firmanteDni: '74561238',
      fechaIso: '2026-11-29T21:00:00.000Z',
    });

    const texto = preparado.pdfPreparado.toString('latin1');
    expect(texto).toContain('/Type /Sig');
    expect(texto).toContain('/SubFilter /adbe.pkcs7.detached');
    expect(texto).toContain('/SigFlags 3');
    expect(texto).toContain('/T (FirmaDNIe_CVD-2026-RD-000001-ABCD)');
    expect(preparado.byteRange).toEqual([
      0,
      preparado.contentsStart,
      preparado.contentsEnd,
      preparado.pdfPreparado.length - preparado.contentsEnd,
    ]);

    const reconstruido = Buffer.concat([
      preparado.pdfPreparado.subarray(0, preparado.contentsStart),
      preparado.pdfPreparado.subarray(preparado.contentsEnd),
    ]);
    const hashEsperado = crypto.createHash('sha256').update(reconstruido).digest('hex').toLowerCase();
    expect(preparado.sha256ByteRange).toBe(hashEsperado);
  });

  it('inyecta una firma CMS sin alterar offsets ni ByteRange y conserva %PDF-', async () => {
    const base = await crearPdfEjemplo();
    const preparado = await prepararPdfParaFirmaDnie(base, {
      cvd: 'CVD-2026-RD-000002-1234',
      firmanteNombre: 'JUAN PEREZ QUISPE',
      firmanteCargo: 'Director General',
      fechaIso: '2026-11-29T21:00:00.000Z',
    });

    const firmaMockHex = '3082010006092a864886f70d010702' + preparado.sha256ByteRange;
    const res = inyectarFirmaCmsEnPdf(
      preparado.pdfPreparado,
      preparado.contentsStart,
      preparado.contentsEnd,
      firmaMockHex,
    );

    expect(res.pdfFirmado.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(res.pdfFirmado.length).toBe(preparado.pdfPreparado.length);

    const bytesTrasInyeccion = Buffer.concat([
      res.pdfFirmado.subarray(0, preparado.contentsStart),
      res.pdfFirmado.subarray(preparado.contentsEnd),
    ]);
    const shaTrasInyeccion = crypto
      .createHash('sha256')
      .update(bytesTrasInyeccion)
      .digest('hex')
      .toLowerCase();
    expect(shaTrasInyeccion).toBe(preparado.sha256ByteRange);
  });

  it('verifica certificado X.509 vigente, extrae DNI y valida correspondencia con sha256ByteRange', () => {
    const sha256 = 'c'.repeat(64);
    const cmsDerSimulado = Buffer.concat([
      Buffer.from('30820200', 'hex'),
      Buffer.from('06092a864886f70d010702', 'hex'), // OID SignedData
      Buffer.from(sha256, 'hex'),
    ]).toString('hex');

    const info = verificarCertificadoYFirmaDnie({
      certificatePem: TEST_CERT_PEM,
      signatureHex: cmsDerSimulado,
      sha256ByteRange: sha256,
    });

    expect(info.commonName).toContain('JUAN PEREZ QUISPE');
    expect(info.dni).toBe('74561238');

    expect(() =>
      verificarCertificadoYFirmaDnie({
        certificatePem: TEST_CERT_PEM,
        signatureHex: cmsDerSimulado,
        sha256ByteRange: 'd'.repeat(64),
      }),
    ).toThrow(/resumen SHA-256 exacto/i);
  });

  it('extrae información X.509 previa a la firma, detecta RENIEC y limpia sufijos FIR/AUT/CIF', () => {
    expect(limpiarNombreTitularDnie('SALAS ORMEÑO GERIC ALDAIR FIR 61006146 hard')).toBe(
      'SALAS ORMEÑO GERIC ALDAIR',
    );
    expect(limpiarNombreTitularDnie('PEREZ QUISPE ANA AUT 71234567 soft')).toBe(
      'PEREZ QUISPE ANA',
    );

    const info = extraerInfoCertificadoX509(TEST_CERT_PEM);
    expect(info.dni).toBe('74561238');
    expect(info.esReniec).toBe(true);
    expect(info.titularLimpio).toBe('JUAN PEREZ QUISPE');
  });

  it('prepara el PDF con metadatos extendidos del DNIe en el sello PAdES-BES', async () => {
    const base = await crearPdfEjemplo();
    const preparado = await prepararPdfParaFirmaDnie(base, {
      cvd: 'CVD-2026-CONST-000003-99AA',
      firmanteNombre: 'SALAS ORMEÑO GERIC ALDAIR',
      firmanteCargo: 'Director General',
      firmanteDni: '61006146',
      titularDnie: 'SALAS ORMEÑO GERIC ALDAIR',
      emisorCertificado: 'ECEP-RENIEC CA Class 2 II',
      serialCertificado: '1234567890ABCDEF',
      codigoFirmaDigital: 'SIGD-DNIE-2026-ABCD-1234-99AA',
      hashIdentidadDnieSha256: 'a'.repeat(64),
      fechaIso: '2026-12-01T23:00:00.000Z',
    });

    const texto = preparado.pdfPreparado.toString('latin1');
    expect(texto).toContain('/Type /Sig');
    expect(texto).toContain('/T (FirmaDNIe_CVD-2026-CONST-000003-99AA)');
    expect(preparado.sha256ByteRange).toHaveLength(64);
  });

  it('detecta GUID hexadecimales y genera + descifra sellado criptográfico SHA-256 / AES-256-GCM del DNIe', () => {
    expect(esGuidHexadecimal('72e741b6-9313-411c-a515-f1ab246cf285')).toBe(true);
    expect(esGuidHexadecimal('SALAS ORMEÑO GERIC ALDAIR')).toBe(false);

    const sellado = generarSelladoCriptograficoDnie({
      dni: '61006146',
      titular: 'SALAS ORMEÑO GERIC ALDAIR',
      tipoCertificado: 'Firma Digital (FIR)',
      emisor: 'ECEP-RENIEC CA Class 2 II',
      serial: '3A91C7F400019B82E412',
      fingerprint256: '4F:8C:12:D9:A1:7E:3B:90:55:21:8D:44:72:09:FE:AC:11:30:87:9B:66:4E:12:5A:99:C3:10:E4:77:88:11:22',
      cvd: 'CVD-2026-CONST-000004-ABCD',
      codigoExpediente: 'EXP-2026-000004',
      fechaIso: '2026-12-04T21:00:00.000Z',
    });

    expect(sellado.codigoFirmaDigital).toMatch(/^SIGD-DNIE-2026-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(sellado.hashIdentidadDnieSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(sellado.huellaCertificadoSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(sellado.datosDnieEncriptadosAes256.startsWith('AES256GCM:')).toBe(true);

    const dec = descifrarSelladoCriptograficoDnie(sellado.datosDnieEncriptadosAes256);
    expect(dec.dni).toBe('61006146');
    expect(dec.titular).toBe('SALAS ORMEÑO GERIC ALDAIR');
    expect(dec.cvd).toBe('CVD-2026-CONST-000004-ABCD');
  });
});
