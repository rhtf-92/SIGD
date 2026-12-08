/**
 * HELPER DE FIRMA PAdES / CMS PKCS#7 EXCLUSIVO PARA PRUEBAS CRIPTOGRÁFICAS DE LABORATORIO.
 *
 * REGLA ESTRICTA DE INTEGRIDAD:
 * - Este módulo reside únicamente en backend/tests/helpers/ y NUNCA debe importarse desde backend/src/.
 * - Produce firmas digitales reales PAdES (actualización incremental PDF + /ByteRange + /Contents DER CMS SignedData)
 *   para validar la verificación matemática, de cadena X.509, identidad DNI e integridad documental del backend.
 * - NO simula ni reemplaza las pruebas físicas reales con DNIe peruano + lector Bit4id miniLector EVO.
 */
import crypto from 'node:crypto';
import { parsearAsn1Der } from '../../src/domains/docucore/padesVerifier.service.js';

function codificarLongitudDer(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  const octetos: number[] = [];
  let temp = len;
  while (temp > 0) {
    octetos.unshift(temp & 0xff);
    temp >>>= 8;
  }
  return Buffer.from([0x80 | octetos.length, ...octetos]);
}

function derTlv(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), codificarLongitudDer(value.length), value]);
}

function derSequence(...elementos: Buffer[]): Buffer {
  return derTlv(0x30, Buffer.concat(elementos));
}

function derSet(...elementos: Buffer[]): Buffer {
  // En DER, los elementos de un SET se ordenan lexicográficamente por su codificación
  const ordenados = [...elementos].sort((a, b) => Buffer.compare(a, b));
  return derTlv(0x31, Buffer.concat(ordenados));
}

function derInteger(n: number | Buffer): Buffer {
  if (typeof n === 'number') {
    if (n === 0) return derTlv(0x02, Buffer.from([0x00]));
    const bytes: number[] = [];
    let val = n;
    while (val > 0) {
      bytes.unshift(val & 0xff);
      val >>>= 8;
    }
    if ((bytes[0] & 0x80) !== 0) bytes.unshift(0x00);
    return derTlv(0x02, Buffer.from(bytes));
  }
  const buf = (n[0] & 0x80) !== 0 ? Buffer.concat([Buffer.from([0x00]), n]) : n;
  return derTlv(0x02, buf);
}

function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number);
  const encoded: number[] = [40 * parts[0] + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let val = parts[i];
    if (val === 0) {
      encoded.push(0);
      continue;
    }
    const sub: number[] = [];
    while (val > 0) {
      sub.unshift(val & 0x7f);
      val >>>= 7;
    }
    for (let j = 0; j < sub.length - 1; j += 1) {
      sub[j] |= 0x80;
    }
    encoded.push(...sub);
  }
  return derTlv(0x06, Buffer.from(encoded));
}

function derNull(): Buffer {
  return Buffer.from([0x05, 0x00]);
}

function derOctetString(buf: Buffer): Buffer {
  return derTlv(0x04, buf);
}

function derBitString(buf: Buffer): Buffer {
  return derTlv(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derUtf8String(texto: string): Buffer {
  return derTlv(0x0c, Buffer.from(texto, 'utf8'));
}

function derPrintableString(texto: string): Buffer {
  return derTlv(0x13, Buffer.from(texto, 'ascii'));
}

function derUtcTime(fecha: Date): Buffer {
  const yy = String(fecha.getUTCFullYear() % 100).padStart(2, '0');
  const mm = String(fecha.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(fecha.getUTCDate()).padStart(2, '0');
  const hh = String(fecha.getUTCHours()).padStart(2, '0');
  const mi = String(fecha.getUTCMinutes()).padStart(2, '0');
  const ss = String(fecha.getUTCSeconds()).padStart(2, '0');
  return derTlv(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

const OID_DATA = '1.2.840.113549.1.7.1';
const OID_SIGNED_DATA = '1.2.840.113549.1.7.2';
const OID_CONTENT_TYPE = '1.2.840.113549.1.9.3';
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';
const OID_SHA256 = '2.16.840.1.101.3.4.2.1';
const OID_SHA1 = '1.3.14.3.2.26';
const OID_MD5 = '1.2.840.113549.2.5';
const OID_RSA_SHA256 = '1.2.840.113549.1.1.11';
const OID_RSA_SHA1 = '1.2.840.113549.1.1.5';
const OID_MD5_RSA = '1.2.840.113549.1.1.4';

/**
 * Emite un certificado X.509 v3 DER/PEM sintético firmado por la CA de prueba indicada,
 * permitiendo probar vigencia expirada, DNI personalizado y cadena de confianza real.
 */
export function generarCertificadoX509Laboratorio(params: {
  caCertPem: string;
  caKeyPem: string;
  dni: string;
  nombreComun: string;
  validoDesde: Date;
  validoHasta: Date;
  serialNumber?: number;
}): { certPem: string; keyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const caX509 = new crypto.X509Certificate(params.caCertPem);
  const caAsn1 = parsearAsn1Der(caX509.raw);
  const caTbs = caAsn1.children[0];
  // Subject del emisor CA está en índice 5 del TBSCertificate
  const issuerDer = caTbs.children[5].rawBytes;

  const subjectDer = derSequence(
    derSet(derSequence(derOid('2.5.4.6'), derPrintableString('PE'))),
    derSet(derSequence(derOid('2.5.4.10'), derUtf8String('IESTP SUIZA LAB'))),
    derSet(derSequence(derOid('2.5.4.5'), derPrintableString(params.dni))),
    derSet(derSequence(derOid('2.5.4.3'), derUtf8String(params.nombreComun))),
  );

  const validityDer = derSequence(derUtcTime(params.validoDesde), derUtcTime(params.validoHasta));
  const sigAlgDer = derSequence(derOid(OID_RSA_SHA256), derNull());

  const tbsCertificate = derSequence(
    derTlv(0xa0, derInteger(2)), // v3
    derInteger(params.serialNumber ?? 900123),
    sigAlgDer,
    issuerDer,
    validityDer,
    subjectDer,
    Buffer.from(publicKey),
  );

  const firma = crypto.createSign('RSA-SHA256').update(tbsCertificate).sign(params.caKeyPem);
  const certDer = derSequence(tbsCertificate, sigAlgDer, derBitString(firma));
  const b64Lines = certDer.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';

  return {
    certPem: `-----BEGIN CERTIFICATE-----\n${b64Lines}\n-----END CERTIFICATE-----`,
    keyPem: String(privateKey),
  };
}

export interface OpcionesFirmaPadesLab {
  certPem: string;
  privateKeyPem: string;
  caCertPem?: string;
  hashAlg?: 'sha256' | 'sha1' | 'md5';
  corromperDigest?: boolean;
  corromperFirma?: boolean;
  omitirMessageDigest?: boolean;
  omitirCertificado?: boolean;
  paddingNoNulo?: boolean;
  reemplazarPrefijoConOtroTexto?: boolean;
}

/**
 * Aplica una actualización incremental PAdES real con /ByteRange y /Contents CMS PKCS#7 DER
 * sobre un PDF preparado generado por DocuCore.
 */
export function firmarPdfPadesIncrementalLab(
  pdfPreparado: Buffer,
  opciones: OpcionesFirmaPadesLab,
): Buffer {
  const hashAlg = opciones.hashAlg ?? 'sha256';
  const basePdf = opciones.reemplazarPrefijoConOtroTexto
    ? Buffer.from(
        '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
          '2 0 obj\n<< /Type /Pages /Count 0 /Kids [] >>\nendobj\n' +
          'xref\n0 3\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n' +
          'trailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n109\n%%EOF\n',
        'latin1',
      )
    : pdfPreparado;

  const textoBase = basePdf.toString('latin1');
  const matchStartXref = /startxref\s+(\d+)\s+%%EOF\s*$/m.exec(textoBase);
  const prevXref = matchStartXref ? Number(matchStartXref[1]) : 0;

  let maxObjId = 0;
  const regexObj = /(\d+)\s+0\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = regexObj.exec(textoBase)) !== null) {
    maxObjId = Math.max(maxObjId, Number(m[1]));
  }
  const sigObjId = maxObjId + 1;

  // Espacio amplio reservado en /Contents (16384 bytes -> 32768 hex chars)
  const CONTENTS_HEX_LEN = 16384 * 2;
  const placeholderHex = '0'.repeat(CONTENTS_HEX_LEN);
  const byteRangePlaceholder = '[0 0000000000 0000000000 0000000000]';

  const bloqueSig =
    `\n${sigObjId} 0 obj\n` +
    `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached ` +
    `/ByteRange ${byteRangePlaceholder} /Contents <${placeholderHex}> >>\n` +
    `endobj\n` +
    `xref\n` +
    `0 1\n` +
    `0000000000 65535 f \n` +
    `${sigObjId} 1\n` +
    `${String(basePdf.length + 1).padStart(10, '0')} 00000 n \n` +
    `trailer\n` +
    `<< /Size ${sigObjId + 1} /Prev ${prevXref} >>\n` +
    `startxref\n` +
    `${basePdf.length + 1 + `${sigObjId} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange ${byteRangePlaceholder} /Contents <${placeholderHex}> >>\nendobj\n`.length}\n` +
    `%%EOF\n`;

  const plantillaBuf = Buffer.concat([basePdf, Buffer.from(bloqueSig, 'latin1')]);
  const plantillaTxt = plantillaBuf.toString('latin1');

  const idxContentsStart = plantillaTxt.lastIndexOf(`<${placeholderHex}>`);
  const b = idxContentsStart; // índice exacto del '<'
  const c = idxContentsStart + 1 + CONTENTS_HEX_LEN + 1; // índice justo después de '>'
  const d = plantillaBuf.length - c;

  const byteRangeReal = `[0 ${b} ${c} ${d}]`.padEnd(byteRangePlaceholder.length, ' ');
  const idxBr = plantillaTxt.lastIndexOf(byteRangePlaceholder);
  Buffer.from(byteRangeReal, 'latin1').copy(plantillaBuf, idxBr);

  // Calcular digest real de los dos tramos cubiertos por /ByteRange
  const bytesCubiertos = Buffer.concat([
    plantillaBuf.subarray(0, b),
    plantillaBuf.subarray(c, c + d),
  ]);
  const digest = crypto.createHash(hashAlg).update(bytesCubiertos).digest();
  if (opciones.corromperDigest) {
    digest[0] ^= 0xff;
  }

  // Construir ASN.1 CMS SignedData
  const digestOid =
    hashAlg === 'sha256' ? OID_SHA256 : hashAlg === 'sha1' ? OID_SHA1 : OID_MD5;
  const sigAlgOid =
    hashAlg === 'sha256' ? OID_RSA_SHA256 : hashAlg === 'sha1' ? OID_RSA_SHA1 : OID_MD5_RSA;
  const signAlgoNode =
    hashAlg === 'sha256' ? 'RSA-SHA256' : hashAlg === 'sha1' ? 'RSA-SHA1' : 'RSA-MD5';

  const x509Signer = new crypto.X509Certificate(opciones.certPem);
  const x509Asn1 = parsearAsn1Der(x509Signer.raw);
  const tbsSigner = x509Asn1.children[0];
  const serialDer = tbsSigner.children[1].rawBytes;
  const issuerDer = tbsSigner.children[3].rawBytes;

  const issuerAndSerial = derSequence(issuerDer, serialDer);
  const digestAlgId = derSequence(derOid(digestOid), derNull());
  const sigAlgId = derSequence(derOid(sigAlgOid), derNull());

  const attrContentType = derSequence(derOid(OID_CONTENT_TYPE), derSet(derOid(OID_DATA)));
  const attrMsgDigest = derSequence(derOid(OID_MESSAGE_DIGEST), derSet(derOctetString(digest)));

  const attrsList = opciones.omitirMessageDigest
    ? [attrContentType]
    : [attrContentType, attrMsgDigest];
  const signedAttrsSet = derSet(...attrsList);
  const nodoAttrsSet = parsearAsn1Der(signedAttrsSet);
  const payloadParaFirmar = Buffer.concat([
    Buffer.from([0x31]),
    codificarLongitudDer(nodoAttrsSet.valueBytes.length),
    nodoAttrsSet.valueBytes,
  ]);

  const firma = crypto.createSign(signAlgoNode).update(payloadParaFirmar).sign(opciones.privateKeyPem);
  if (opciones.corromperFirma) {
    firma[0] ^= 0xff;
    firma[firma.length - 1] ^= 0x55;
  }

  const signerInfo = derSequence(
    derInteger(1),
    issuerAndSerial,
    digestAlgId,
    derTlv(0xa0, nodoAttrsSet.valueBytes),
    sigAlgId,
    derOctetString(firma),
  );

  const certsRaw: Buffer[] = [];
  if (!opciones.omitirCertificado) {
    certsRaw.push(x509Signer.raw);
    if (opciones.caCertPem) {
      certsRaw.push(new crypto.X509Certificate(opciones.caCertPem).raw);
    }
  }

  const signedDataChildren: Buffer[] = [
    derInteger(1),
    derSet(digestAlgId),
    derSequence(derOid(OID_DATA)),
  ];
  if (certsRaw.length > 0) {
    signedDataChildren.push(derTlv(0xa0, Buffer.concat(certsRaw)));
  }
  signedDataChildren.push(derSet(signerInfo));

  const signedData = derSequence(...signedDataChildren);
  const contentInfo = derSequence(derOid(OID_SIGNED_DATA), derTlv(0xa0, signedData));

  const cmsHex = contentInfo.toString('hex').toUpperCase();
  if (cmsHex.length > CONTENTS_HEX_LEN) {
    throw new Error(`El contenedor CMS (${cmsHex.length}) excedió el hueco /Contents (${CONTENTS_HEX_LEN}).`);
  }

  let hexPadded = cmsHex.padEnd(CONTENTS_HEX_LEN, '0');
  if (opciones.paddingNoNulo) {
    hexPadded = cmsHex + 'AA'.repeat((CONTENTS_HEX_LEN - cmsHex.length) / 2);
  }

  Buffer.from(hexPadded, 'ascii').copy(plantillaBuf, b + 1);
  return plantillaBuf;
}
