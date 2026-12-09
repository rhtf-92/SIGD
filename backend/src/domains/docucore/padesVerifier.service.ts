import crypto from 'node:crypto';
import { AppError } from '../../shared/domain/errors/index.js';
import {
  CertificateIdentityExtractor,
  DnieTrustStore,
  esModoCualquierDnieReniecValidoHabilitado,
  esModoLabCualquierDniHabilitado,
  type ExtractedCertificateIdentity,
} from './dnieFirma.service.js';

export interface NodoAsn1 {
  tag: number;
  headerLength: number;
  length: number;
  start: number;
  end: number;
  rawBytes: Buffer;
  valueBytes: Buffer;
  children: NodoAsn1[];
}

export interface ResultadoVerificacionPades {
  sha256Firmado: string;
  sha256ByteRange: string;
  sha256Preparado: string;
  algoritmoFirma: 'SHA256withRSA' | 'SHA384withRSA' | 'SHA512withRSA' | 'ECDSAwithSHA256';
  firmaB64: string;
  certificadoPem: string;
  certificadoEmisor: string;
  certificadoSerial: string;
  certificadoThumbprint: string;
  certificadoValidoDesde: string;
  certificadoValidoHasta: string;
  dniTitularCertificado: string;
  nombreTitularCertificado: string;
  identidad: ExtractedCertificateIdentity;
  esFirmaLaboratorio: boolean;
  estadoRevocacion: 'REVOCACION_NO_VERIFICABLE';
  byteRange: [number, number, number, number];
}

const OID_SIGNED_DATA = '1.2.840.113549.1.7.2';
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';
const OID_SHA256 = '2.16.840.1.101.3.4.2.1';
const OID_SHA384 = '2.16.840.1.101.3.4.2.2';
const OID_SHA512 = '2.16.840.1.101.3.4.2.3';
const OID_MD5 = '1.2.840.113549.2.5';
const OID_SHA1 = '1.3.14.3.2.26';

const OID_RSA_SHA1 = '1.2.840.113549.1.1.5';
const OID_MD5_RSA = '1.2.840.113549.1.1.4';

function leerLongitudDer(buf: Buffer, offset: number): { length: number; bytesUsados: number } {
  if (offset >= buf.length) {
    throw new Error('ASN.1 truncado al leer longitud.');
  }
  const primerByte = buf[offset];
  if ((primerByte & 0x80) === 0) {
    return { length: primerByte, bytesUsados: 1 };
  }
  const numOctetos = primerByte & 0x7f;
  if (numOctetos === 0 || numOctetos > 4 || offset + numOctetos >= buf.length) {
    throw new Error('Longitud DER indefinida o fuera de rango no soportada en CMS PAdES.');
  }
  let length = 0;
  for (let i = 1; i <= numOctetos; i += 1) {
    length = (length << 8) | buf[offset + i];
  }
  return { length, bytesUsados: 1 + numOctetos };
}

export function parsearAsn1Der(buf: Buffer, inicio = 0, limite = buf.length): NodoAsn1 {
  if (inicio >= limite) {
    throw new Error('ASN.1 vacío o fuera de límites.');
  }
  const tag = buf[inicio];
  const { length, bytesUsados } = leerLongitudDer(buf, inicio + 1);
  const headerLength = 1 + bytesUsados;
  const valueStart = inicio + headerLength;
  const end = valueStart + length;

  if (end > limite) {
    throw new Error('Nodo ASN.1 excede los límites del contenedor PKCS#7.');
  }

  const esConstructed = (tag & 0x20) !== 0;
  const children: NodoAsn1[] = [];

  if (esConstructed) {
    let cursor = valueStart;
    while (cursor < end) {
      const hijo = parsearAsn1Der(buf, cursor, end);
      children.push(hijo);
      cursor = hijo.end;
    }
  }

  return {
    tag,
    headerLength,
    length,
    start: inicio,
    end,
    rawBytes: buf.subarray(inicio, end),
    valueBytes: buf.subarray(valueStart, end),
    children,
  };
}

function decodificarOid(valueBytes: Buffer): string {
  if (valueBytes.length === 0) return '';
  const primer = valueBytes[0];
  const arcos: number[] = [Math.floor(primer / 40), primer % 40];
  let acumulado = 0;
  for (let i = 1; i < valueBytes.length; i += 1) {
    const b = valueBytes[i];
    acumulado = (acumulado << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) {
      arcos.push(acumulado);
      acumulado = 0;
    }
  }
  return arcos.join('.');
}

function construirSetDer(valueBytes: Buffer): Buffer {
  const len = valueBytes.length;
  let lenHeader: Buffer;
  if (len < 0x80) {
    lenHeader = Buffer.from([0x31, len]);
  } else if (len <= 0xff) {
    lenHeader = Buffer.from([0x31, 0x81, len]);
  } else if (len <= 0xffff) {
    lenHeader = Buffer.from([0x31, 0x82, (len >> 8) & 0xff, len & 0xff]);
  } else {
    lenHeader = Buffer.from([0x31, 0x83, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
  }
  return Buffer.concat([lenHeader, valueBytes]);
}

export function extraerByteRangeYContents(pdfBytes: Buffer): {
  byteRange: [number, number, number, number];
  contentsDer: Buffer;
} {
  const textoLatin1 = pdfBytes.toString('latin1');
  if (!textoLatin1.startsWith('%PDF-')) {
    throw new AppError({
      status: 422,
      code: 'PDF_FIRMADO_INVALIDO',
      message: 'El archivo recibido no posee cabecera %PDF- válida.',
    });
  }
  if (!textoLatin1.trimEnd().endsWith('%%EOF')) {
    throw new AppError({
      status: 422,
      code: 'PDF_FIRMADO_INVALIDO',
      message: 'El PDF firmado carece de marcador de cierre %%EOF íntegro.',
    });
  }

  // Tomar el último /ByteRange del archivo incremental (firma de cierre)
  const regexByteRange = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let ultimoMatchBr: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = regexByteRange.exec(textoLatin1)) !== null) {
    ultimoMatchBr = m;
  }

  if (!ultimoMatchBr) {
    throw new AppError({
      status: 422,
      code: 'PDF_SIN_FIRMA_CRIPTOGRAFICA',
      message: 'El PDF recibido no contiene diccionario /ByteRange de firma digital PAdES/PKCS#7.',
    });
  }

  const a = Number(ultimoMatchBr[1]);
  const b = Number(ultimoMatchBr[2]);
  const c = Number(ultimoMatchBr[3]);
  const d = Number(ultimoMatchBr[4]);

  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a !== 0 ||
    b <= 0 ||
    c <= a + b ||
    d <= 0 ||
    c + d !== pdfBytes.length
  ) {
    throw new AppError({
      status: 422,
      code: 'BYTERANGE_PDF_INVALIDO',
      message:
        'El rango firmado /ByteRange no cubre de forma íntegra y exacta el documento completo excluyendo /Contents.',
    });
  }

  // Verificar delimitadores < ... > exactos entre [b, c)
  if (pdfBytes[b] !== 0x3c || pdfBytes[c - 1] !== 0x3e) {
    throw new AppError({
      status: 422,
      code: 'CONTENIDO_FIRMA_MALFORMADO',
      message: 'Los límites del bloque /Contents no coinciden exactamente con el hueco declarado en /ByteRange.',
    });
  }

  const hexCrudo = pdfBytes.subarray(b + 1, c - 1).toString('ascii').replace(/\s+/g, '');
  if (!/^[0-9a-fA-F]+$/.test(hexCrudo) || hexCrudo.length % 2 !== 0) {
    throw new AppError({
      status: 422,
      code: 'CONTENIDO_FIRMA_MALFORMADO',
      message: 'El campo /Contents de la firma PDF no contiene codificación hexadecimal válida.',
    });
  }

  const contentsBytesConPadding = Buffer.from(hexCrudo, 'hex');
  const nodoRoot = parsearAsn1Der(contentsBytesConPadding, 0, contentsBytesConPadding.length);
  const contentsDer = contentsBytesConPadding.subarray(nodoRoot.start, nodoRoot.end);

  // Confirmar que después del bloque ASN.1 solo haya relleno 0x00 estándar PAdES
  for (let idx = nodoRoot.end; idx < contentsBytesConPadding.length; idx += 1) {
    if (contentsBytesConPadding[idx] !== 0x00) {
      throw new AppError({
        status: 422,
        code: 'CONTENIDO_FIRMA_MALFORMADO',
        message: 'Se detectaron bytes no nulos inesperados después del contenedor CMS PKCS#7 en /Contents.',
      });
    }
  }

  return {
    byteRange: [a, b, c, d],
    contentsDer,
  };
}

export class PadesVerifierService {
  /**
   * Verifica íntegramente un PDF firmado mediante PAdES/PKCS#7 incremental contra el PDF preparado esperado
   * y valida certificado, cadena de confianza, identidad del firmante y firma criptográfica real.
   */
  public verificarPdfFirmado(params: {
    pdfFirmado: Buffer;
    pdfPreparadoOriginal: Buffer;
    dniFirmanteEsperado: string;
    entorno?: string;
    omitirCoincidenciaDni?: boolean;
  }): ResultadoVerificacionPades {
    const { pdfFirmado, pdfPreparadoOriginal, dniFirmanteEsperado } = params;
    const entorno = params.entorno ?? process.env.NODE_ENV;

    const sha256Preparado = crypto.createHash('sha256').update(pdfPreparadoOriginal).digest('hex');
    const sha256Firmado = crypto.createHash('sha256').update(pdfFirmado).digest('hex');

    // 1. Validar que el PDF firmado deriva exactamente del PDF preparado original (incremental update PAdES)
    //    No aceptar un PDF arbitrario ni un archivo con su contenido base alterado.
    if (pdfFirmado.length <= pdfPreparadoOriginal.length) {
      throw new AppError({
        status: 422,
        code: 'PDF_SUSTITUIDO_O_ALTERADO',
        message:
          'El archivo firmado recibido no contiene la estructura incremental del memorando preparado autorizado.',
      });
    }

    const sha256Prefijo = crypto
      .createHash('sha256')
      .update(pdfFirmado.subarray(0, pdfPreparadoOriginal.length))
      .digest();
    const sha256PrepBuf = Buffer.from(sha256Preparado, 'hex');

    if (!crypto.timingSafeEqual(sha256Prefijo, sha256PrepBuf)) {
      throw new AppError({
        status: 422,
        code: 'PDF_SUSTITUIDO_O_ALTERADO',
        message:
          'El contenido del PDF recibido no coincide con el memorando preparado para firma (posible sustitución o alteración).',
      });
    }

    // 2. Extraer /ByteRange y /Contents PKCS#7 DER
    const { byteRange, contentsDer } = extraerByteRangeYContents(pdfFirmado);
    const [a, b, c, d] = byteRange;
    const bytesCubiertos = Buffer.concat([
      pdfFirmado.subarray(a, a + b),
      pdfFirmado.subarray(c, c + d),
    ]);
    const sha256ByteRange = crypto.createHash('sha256').update(bytesCubiertos).digest('hex');

    // 3. Parsear CMS ContentInfo -> SignedData
    let contentInfo: NodoAsn1;
    try {
      contentInfo = parsearAsn1Der(contentsDer);
    } catch (err) {
      throw new AppError({
        status: 422,
        code: 'CMS_PKCS7_INVALIDO',
        message: 'No fue posible interpretar el contenedor criptográfico PKCS#7/CMS embebido en el PDF.',
        detail: (err as Error).message,
      });
    }

    if (contentInfo.children.length < 2 || contentInfo.children[0].tag !== 0x06) {
      throw new AppError({
        status: 422,
        code: 'CMS_PKCS7_INVALIDO',
        message: 'Estructura ContentInfo PKCS#7 inválida.',
      });
    }

    const oidContent = decodificarOid(contentInfo.children[0].valueBytes);
    if (oidContent !== OID_SIGNED_DATA) {
      throw new AppError({
        status: 422,
        code: 'CMS_PKCS7_INVALIDO',
        message: `Tipo de contenido CMS no soportado (${oidContent}). Se requiere SignedData.`,
      });
    }

    const signedData = contentInfo.children[1].children[0];
    if (!signedData || signedData.tag !== 0x30) {
      throw new AppError({
        status: 422,
        code: 'CMS_PKCS7_INVALIDO',
        message: 'Contenedor SignedData ausente o corrupto.',
      });
    }

    // Extraer certificados [0] y signerInfos (último SET)
    const certsNode = signedData.children.find((ch) => ch.tag === 0xa0);
    const certificados: crypto.X509Certificate[] = [];
    if (certsNode) {
      for (const certAsn1 of certsNode.children) {
        try {
          certificados.push(new crypto.X509Certificate(certAsn1.rawBytes));
        } catch {
          // Ignorar elementos no X.509 en [0]
        }
      }
    }

    if (certificados.length === 0) {
      throw new AppError({
        status: 422,
        code: 'CERTIFICADO_AUSENTE_EN_FIRMA',
        message: 'El bloque PKCS#7 del PDF firmado no adjunta el certificado X.509 del firmante.',
      });
    }

    // signerInfos es el último hijo SET (0x31) de SignedData
    const signerInfosSet = [...signedData.children].reverse().find((ch) => ch.tag === 0x31);
    const signerInfo = signerInfosSet?.children[0];
    if (!signerInfo || signerInfo.tag !== 0x30 || signerInfo.children.length < 5) {
      throw new AppError({
        status: 422,
        code: 'SIGNER_INFO_INVALIDO',
        message: 'El bloque SignerInfo PKCS#7 es inválido o está incompleto.',
      });
    }

    // 4. Interpretar SignerInfo: version, sid, digestAlgorithm, [signedAttrs], signatureAlgorithm, signature
    let idx = 2; // 0: version, 1: sid
    const digestAlgNode = signerInfo.children[idx];
    const oidDigest = digestAlgNode?.children[0] ? decodificarOid(digestAlgNode.children[0].valueBytes) : '';
    idx += 1;

    if (oidDigest === OID_MD5 || oidDigest === OID_SHA1) {
      throw new AppError({
        status: 422,
        code: 'ALGORITMO_FIRMA_DEBIL_PROHIBIDO',
        message: `El algoritmo digest (${oidDigest}) está prohibido por la política criptográfica.`,
      });
    }

    let hashAlgoNode: 'sha256' | 'sha384' | 'sha512' = 'sha256';
    if (oidDigest === OID_SHA256) hashAlgoNode = 'sha256';
    else if (oidDigest === OID_SHA384) hashAlgoNode = 'sha384';
    else if (oidDigest === OID_SHA512) hashAlgoNode = 'sha512';
    else {
      throw new AppError({
        status: 422,
        code: 'ALGORITMO_FIRMA_NO_PERMITIDO',
        message: `Algoritmo digest PKCS#7 no soportado (${oidDigest}).`,
      });
    }

    let signedAttrsNode: NodoAsn1 | null = null;
    if (signerInfo.children[idx]?.tag === 0xa0) {
      signedAttrsNode = signerInfo.children[idx];
      idx += 1;
    }

    const sigAlgNode = signerInfo.children[idx];
    const sigValueNode = signerInfo.children[idx + 1];
    if (!sigAlgNode || !sigValueNode || sigValueNode.tag !== 0x04) {
      throw new AppError({
        status: 422,
        code: 'SIGNER_INFO_INVALIDO',
        message: 'Faltan los campos signatureAlgorithm o signature OCTET STRING en SignerInfo.',
      });
    }

    const oidSigAlg = sigAlgNode.children[0] ? decodificarOid(sigAlgNode.children[0].valueBytes) : '';
    if (oidSigAlg === OID_RSA_SHA1 || oidSigAlg === OID_MD5_RSA) {
      throw new AppError({
        status: 422,
        code: 'ALGORITMO_FIRMA_DEBIL_PROHIBIDO',
        message: 'El algoritmo de firma utiliza hash obsoleto prohibido (SHA-1 o MD5).',
      });
    }

    const firmaBytes = sigValueNode.valueBytes;
    const firmaB64 = firmaBytes.toString('base64');

    // 5. Verificar digest del ByteRange contra messageDigest de signedAttrs (o directo sobre ByteRange)
    const digestCalculado = crypto.createHash(hashAlgoNode).update(bytesCubiertos).digest();
    let payloadAVerificarFirma: Buffer;

    if (signedAttrsNode) {
      let messageDigestAttr: Buffer | null = null;
      for (const attrSeq of signedAttrsNode.children) {
        const oidAttr = attrSeq.children[0] ? decodificarOid(attrSeq.children[0].valueBytes) : '';
        if (oidAttr === OID_MESSAGE_DIGEST) {
          const valOctet = attrSeq.children[1]?.children[0];
          if (valOctet && valOctet.tag === 0x04) {
            messageDigestAttr = valOctet.valueBytes;
          }
        }
      }

      if (!messageDigestAttr) {
        throw new AppError({
          status: 422,
          code: 'CMS_SIN_MESSAGE_DIGEST',
          message: 'El bloque signedAttrs PKCS#7 no declara atributo messageDigest.',
        });
      }

      if (
        messageDigestAttr.length !== digestCalculado.length ||
        !crypto.timingSafeEqual(messageDigestAttr, digestCalculado)
      ) {
        throw new AppError({
          status: 422,
          code: 'FIRMA_CRIPTOGRAFICA_INVALIDA',
          message: 'El digest calculado del /ByteRange no coincide con el messageDigest firmado dentro del PDF.',
        });
      }

      payloadAVerificarFirma = construirSetDer(signedAttrsNode.valueBytes);
    } else {
      payloadAVerificarFirma = bytesCubiertos;
    }

    // 6. Localizar certificado del firmante cuya clave pública verifique criptográficamente la firma
    let certFirmante: crypto.X509Certificate | null = null;
    let algoFormal: ResultadoVerificacionPades['algoritmoFirma'] = 'SHA256withRSA';

    for (const candidato of certificados) {
      const keyType = candidato.publicKey.asymmetricKeyType;
      let nodeVerifyAlgo = 'RSA-SHA256';
      if (keyType === 'rsa') {
        if (hashAlgoNode === 'sha384') {
          nodeVerifyAlgo = 'RSA-SHA384';
          algoFormal = 'SHA384withRSA';
        } else if (hashAlgoNode === 'sha512') {
          nodeVerifyAlgo = 'RSA-SHA512';
          algoFormal = 'SHA512withRSA';
        } else {
          nodeVerifyAlgo = 'RSA-SHA256';
          algoFormal = 'SHA256withRSA';
        }
      } else if (keyType === 'ec') {
        nodeVerifyAlgo = hashAlgoNode;
        algoFormal = 'ECDSAwithSHA256';
      } else {
        continue;
      }

      try {
        const verifier = crypto.createVerify(nodeVerifyAlgo);
        verifier.update(payloadAVerificarFirma);
        if (verifier.verify(candidato.publicKey, firmaBytes)) {
          certFirmante = candidato;
          break;
        }
      } catch {
        // Probar siguiente certificado
      }
    }

    if (!certFirmante) {
      throw new AppError({
        status: 422,
        code: 'FIRMA_CRIPTOGRAFICA_INVALIDA',
        message: 'La firma digital PKCS#7 del PDF no supera la verificación criptográfica con el certificado adjunto.',
      });
    }

    // 7. Validar vigencia temporal del certificado
    const ahora = new Date();
    const desde = new Date(certFirmante.validFrom);
    const hasta = new Date(certFirmante.validTo);
    if (ahora < desde || ahora > hasta) {
      throw new AppError({
        status: 422,
        code: 'CERTIFICADO_EXPIRADO',
        message: 'El certificado digital con el que se firmó el PDF se encuentra vencido o aún no entra en vigencia.',
        detail: `Vigencia: ${certFirmante.validFrom} - ${certFirmante.validTo}`,
      });
    }

    // 8. Extraer identidad del certificado y validar correspondencia con el funcionario autenticado
    const identidad = CertificateIdentityExtractor.extraer(certFirmante, entorno);
    const omitirMatchDni =
      Boolean(params.omitirCoincidenciaDni) &&
      (esModoLabCualquierDniHabilitado(entorno) ||
        (esModoCualquierDnieReniecValidoHabilitado() &&
          identidad.nivelConfianza === 'CERTIFICADO_OFICIAL_RENIEC'));
    if (!omitirMatchDni && identidad.numeroDocumento !== dniFirmanteEsperado.trim()) {
      throw new AppError({
        status: 403,
        code: 'IDENTIDAD_NO_COINCIDE',
        message: 'El DNI del certificado digital utilizado para firmar no coincide con el funcionario autenticado.',
        detail: `Certificado DNI: ${identidad.numeroDocumento} vs Funcionario DNI: ${dniFirmanteEsperado}`,
      });
    }

    // 9. Validar cadena de confianza contra DnieTrustStore (rechaza autofirmados y CAs no confiables)
    const cadena = DnieTrustStore.validarCadena(certFirmante, entorno);
    if (!cadena.esConfiable) {
      throw new AppError({
        status: 422,
        code: 'CERTIFICADO_NO_CONFIABLE',
        message:
          cadena.motivo ??
          'El certificado digital del firmante no pertenece a una raíz de confianza reconocida.',
      });
    }

    const esFirmaLaboratorio =
      identidad.nivelConfianza === 'TEST_ONLY' ||
      certFirmante.issuer.toUpperCase().includes('TEST_ONLY') ||
      certFirmante.issuer.toUpperCase().includes('SIGD TEST ROOT CA');

    return {
      sha256Firmado,
      sha256ByteRange,
      sha256Preparado,
      algoritmoFirma: algoFormal,
      firmaB64,
      certificadoPem: certFirmante.toString(),
      certificadoEmisor: certFirmante.issuer,
      certificadoSerial: certFirmante.serialNumber,
      certificadoThumbprint: certFirmante.fingerprint256.replace(/:/g, '').toLowerCase(),
      certificadoValidoDesde: certFirmante.validFrom,
      certificadoValidoHasta: certFirmante.validTo,
      dniTitularCertificado: identidad.numeroDocumento,
      nombreTitularCertificado: identidad.nombreCompleto,
      identidad,
      esFirmaLaboratorio,
      estadoRevocacion: 'REVOCACION_NO_VERIFICABLE',
      byteRange,
    };
  }
}
