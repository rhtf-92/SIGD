import crypto from 'node:crypto';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  rgb,
} from 'pdf-lib';

const SIGNATURE_PLACEHOLDER_HEX_LEN = 16384; // 8 KiB hex = espacio amplio para cadena CMS + certificados RENIEC

export interface MetadatosSelloDnie {
  cvd: string;
  firmanteNombre: string;
  firmanteCargo: string;
  firmanteDni?: string | null;
  titularDnie?: string | null;
  emisorCertificado?: string | null;
  serialCertificado?: string | null;
  tipoCertificado?: string | null;
  codigoFirmaDigital?: string | null;
  hashIdentidadDnieSha256?: string | null;
  motivoFirma?: string;
  ubicacion?: string;
  fechaIso: string;
}

export interface SelladoCriptograficoDnie {
  codigoFirmaDigital: string;
  hashIdentidadDnieSha256: string;
  huellaCertificadoSha256: string;
  datosDnieEncriptadosAes256: string;
}

export interface PayloadCifradoDnie {
  dni: string;
  titular: string;
  tipoCertificado: string;
  emisor: string;
  serial: string;
  cvd: string;
  cut: string | null;
  fecha: string;
}

export interface PdfPreparadoPades {
  pdfPreparado: Buffer;
  bytesToSign: Buffer;
  byteRange: [number, number, number, number];
  contentsStart: number;
  contentsEnd: number;
  sha256ByteRange: string;
}

export interface ResultadoInyeccionCms {
  pdfFirmado: Buffer;
  sha256PdfFirmado: string;
}

export interface InfoCertificadoX509 {
  subject: string;
  issuer: string;
  commonName: string;
  titularLimpio: string;
  tipoCertificado: string;
  issuerCn: string;
  dni: string | null;
  serialNumber: string;
  fingerprint256: string;
  validFrom: string;
  validTo: string;
  esReniec: boolean;
}

export function sanitizarWinAnsi(texto: string): string {
  return texto
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '|')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

export function formatearFechaHoraPeru(fechaIso: string): string {
  const fecha = new Date(fechaIso);
  const d = Number.isNaN(fecha.getTime()) ? new Date() : fecha;
  const partes = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const mapa: Record<string, string> = {};
  for (const p of partes) {
    mapa[p.type] = p.value;
  }
  return `${mapa['day'] ?? '01'}/${mapa['month'] ?? '01'}/${mapa['year'] ?? '2026'} ${mapa['hour'] ?? '00'}:${mapa['minute'] ?? '00'}:${mapa['second'] ?? '00'} (Hora Peru)`;
}

export function limpiarNombreTitularDnie(commonName: string): string {
  const limpio = commonName
    .replace(/\s+(?:FIR|AUT|CIF)(?:\s+\d{8})?(?:\s+(?:hard|soft))?\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return limpio || commonName.trim();
}

export function detectarTipoCertificadoDnie(commonName: string, subject: string): string {
  const texto = `${commonName} ${subject}`;
  if (/\bFIR\b/i.test(texto)) return 'Firma Digital (FIR)';
  if (/\bAUT\b/i.test(texto)) return 'Autenticacion (AUT)';
  if (/\bCIF\b/i.test(texto)) return 'Cifrado (CIF)';
  return 'Certificado Digital X.509';
}

export function esGuidHexadecimal(valor: string | null | undefined): boolean {
  const limpio = (valor ?? '').trim();
  if (!limpio) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(limpio)) {
    return true;
  }
  return /^[0-9a-f]{16,}$/i.test(limpio);
}

function obtenerClaveAesSelladoDnie(): Buffer {
  const secreto =
    process.env['DNIE_SEAL_SECRET']?.trim() ||
    process.env['AUTH_JWT_SECRET']?.trim() ||
    'sigd-iestp-suiza-dnie-seal-2026';
  return crypto.createHash('sha256').update(secreto, 'utf8').digest();
}

export function generarSelladoCriptograficoDnie(params: {
  dni: string;
  titular: string;
  tipoCertificado: string;
  emisor: string;
  serial: string;
  fingerprint256?: string | null;
  cvd: string;
  codigoExpediente?: string | null;
  fechaIso: string;
}): SelladoCriptograficoDnie {
  const cadenaCanonica = [
    `DNI:${params.dni}`,
    `TITULAR:${params.titular}`,
    `EMISOR:${params.emisor}`,
    `SERIE:${params.serial}`,
    `CVD:${params.cvd}`,
    `FECHA:${params.fechaIso}`,
  ].join('|');

  const hashIdentidadDnieSha256 = crypto
    .createHash('sha256')
    .update(cadenaCanonica, 'utf8')
    .digest('hex')
    .toLowerCase();

  const huellaCertificadoSha256 = (
    params.fingerprint256?.replace(/:/g, '') || hashIdentidadDnieSha256
  )
    .trim()
    .toLowerCase();

  const anio = new Date(params.fechaIso).getUTCFullYear() || new Date().getUTCFullYear();
  const hUpper = hashIdentidadDnieSha256.toUpperCase();
  const codigoFirmaDigital = `SIGD-DNIE-${anio}-${hUpper.slice(0, 4)}-${hUpper.slice(4, 8)}-${hUpper.slice(8, 12)}`;

  const payload: PayloadCifradoDnie = {
    dni: params.dni,
    titular: params.titular,
    tipoCertificado: params.tipoCertificado,
    emisor: params.emisor,
    serial: params.serial,
    cvd: params.cvd,
    cut: params.codigoExpediente ?? null,
    fecha: params.fechaIso,
  };

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', obtenerClaveAesSelladoDnie(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  const datosDnieEncriptadosAes256 = `AES256GCM:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('base64url')}`;

  return {
    codigoFirmaDigital,
    hashIdentidadDnieSha256,
    huellaCertificadoSha256,
    datosDnieEncriptadosAes256,
  };
}

export function descifrarSelladoCriptograficoDnie(token: string): PayloadCifradoDnie {
  const partes = token.trim().split(':');
  if (partes.length !== 4 || partes[0] !== 'AES256GCM') {
    throw new Error('Formato de token cifrado DNIe inválido.');
  }
  const iv = Buffer.from(partes[1] ?? '', 'hex');
  const authTag = Buffer.from(partes[2] ?? '', 'hex');
  const ciphertext = Buffer.from(partes[3] ?? '', 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', obtenerClaveAesSelladoDnie(), iv);
  decipher.setAuthTag(authTag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as PayloadCifradoDnie;
}

function formatearFechaPdf(fechaIso: string): string {
  const fecha = new Date(fechaIso);
  const d = Number.isNaN(fecha.getTime()) ? new Date() : fecha;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}+00'00'`
  );
}

/**
 * Estampa un sello visual institucional de firma DNIe y agrega el campo criptográfico
 * AcroForm `/Sig` con `/SubFilter /adbe.pkcs7.detached`, `/ByteRange` calculado y
 * marcador `/Contents` listo para inyectar la firma CMS/PKCS#7 real.
 */
export async function prepararPdfParaFirmaDnie(
  pdfConCvd: Buffer,
  meta: MetadatosSelloDnie,
): Promise<PdfPreparadoPades> {
  const pdf = await PDFDocument.load(pdfConCvd, { ignoreEncryption: false });
  const paginas = pdf.getPages();
  const primeraPagina = paginas[0];
  if (!primeraPagina) {
    throw new Error('El documento PDF no contiene páginas.');
  }

  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);

  // Sello visual institucional en esquina inferior izquierda (evita la franja derecha del QR CVD)
  const selloX = 44;
  const selloY = 42;
  const selloW = 462;
  const selloH = 74;

  primeraPagina.drawRectangle({
    x: selloX,
    y: selloY,
    width: selloW,
    height: selloH,
    color: rgb(0.945, 0.968, 0.996),
    borderColor: rgb(0.11, 0.30, 0.58),
    borderWidth: 0.9,
    opacity: 0.97,
  });
  primeraPagina.drawRectangle({
    x: selloX,
    y: selloY,
    width: 4,
    height: selloH,
    color: rgb(0.06, 0.16, 0.33),
  });

  primeraPagina.drawText('FIRMADO DIGITALMENTE CON DNIe - LEY N° 27269 (PAdES-BES)', {
    x: selloX + 12,
    y: selloY + 59,
    size: 7.6,
    font: fontBold,
    color: rgb(0.06, 0.16, 0.33),
  });

  const titularEfectivo = meta.titularDnie?.trim() || meta.firmanteNombre;
  const lineaTitular = `Titular DNIe: ${titularEfectivo}${meta.firmanteDni ? `  |  DNI N°: ${meta.firmanteDni}` : ''}`;

  primeraPagina.drawText(sanitizarWinAnsi(lineaTitular).slice(0, 88), {
    x: selloX + 12,
    y: selloY + 46,
    size: 7.4,
    font: fontBold,
    color: rgb(0.08, 0.11, 0.16),
  });

  const emisorTexto = meta.emisorCertificado?.trim() || 'RENIEC / X.509';
  primeraPagina.drawText(
    sanitizarWinAnsi(`Rol en ejercicio: ${meta.firmanteCargo}  |  Emisor: ${emisorTexto}`).slice(0, 88),
    {
      x: selloX + 12,
      y: selloY + 34,
      size: 7,
      font: fontRegular,
      color: rgb(0.16, 0.21, 0.28),
    },
  );

  const lineaCodigos = meta.codigoFirmaDigital
    ? `Cod. Firma: ${meta.codigoFirmaDigital}${meta.hashIdentidadDnieSha256 ? `  |  SHA-256 DNIe: ${meta.hashIdentidadDnieSha256.slice(0, 18)}...` : ''}`
    : `Emisor: ${emisorTexto}${meta.serialCertificado?.trim() ? `  |  Serie: ${meta.serialCertificado.trim().slice(0, 24)}` : ''}`;
  primeraPagina.drawText(
    sanitizarWinAnsi(lineaCodigos).slice(0, 90),
    {
      x: selloX + 12,
      y: selloY + 22,
      size: 6.7,
      font: fontRegular,
      color: rgb(0.22, 0.28, 0.36),
    },
  );

  primeraPagina.drawText(
    sanitizarWinAnsi(`Fecha: ${formatearFechaHoraPeru(meta.fechaIso)}  |  CVD: ${meta.cvd}`).slice(0, 92),
    {
      x: selloX + 12,
      y: selloY + 10,
      size: 6.6,
      font: fontRegular,
      color: rgb(0.28, 0.34, 0.42),
    },
  );

  // Diccionario de firma estándar ISO 32000-1 (/adbe.pkcs7.detached)
  const contenidoHexPlaceholder = '0'.repeat(SIGNATURE_PLACEHOLDER_HEX_LEN);
  const byteRangePlaceholder = pdf.context.obj([
    PDFNumber.of(0),
    PDFName.of('**********'),
    PDFName.of('**********'),
    PDFName.of('**********'),
  ]);

  const sigDict = pdf.context.obj({
    Type: PDFName.of('Sig'),
    Filter: PDFName.of('Adobe.PPKLite'),
    SubFilter: PDFName.of('adbe.pkcs7.detached'),
    ByteRange: byteRangePlaceholder,
    Contents: PDFHexString.of(contenidoHexPlaceholder),
    Reason: PDFString.of(sanitizarWinAnsi(meta.motivoFirma || 'Firma Digital Institucional con DNIe')),
    Location: PDFString.of(sanitizarWinAnsi(meta.ubicacion || 'Pucallpa - IESTP Suiza')),
    Name: PDFString.of(sanitizarWinAnsi(titularEfectivo || meta.firmanteNombre)),
    M: PDFString.of(formatearFechaPdf(meta.fechaIso)),
  });
  const sigRef = pdf.context.register(sigDict);

  const widgetDict = pdf.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Widget'),
    FT: PDFName.of('Sig'),
    Rect: [selloX, selloY, selloX + selloW, selloY + selloH],
    V: sigRef,
    T: PDFString.of(`FirmaDNIe_${meta.cvd}`),
    F: 132,
    P: primeraPagina.ref,
  });
  const widgetRef = pdf.context.register(widgetDict);

  const annotsExistentes = primeraPagina.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (annotsExistentes) {
    annotsExistentes.push(widgetRef);
  } else {
    primeraPagina.node.set(PDFName.of('Annots'), pdf.context.obj([widgetRef]));
  }

  const acroFormExistente = pdf.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (acroFormExistente) {
    const fieldsExistentes = acroFormExistente.lookupMaybe(PDFName.of('Fields'), PDFArray);
    if (fieldsExistentes) {
      fieldsExistentes.push(widgetRef);
    } else {
      acroFormExistente.set(PDFName.of('Fields'), pdf.context.obj([widgetRef]));
    }
    acroFormExistente.set(PDFName.of('SigFlags'), PDFNumber.of(3));
  } else {
    const acroForm = pdf.context.obj({
      Fields: [widgetRef],
      SigFlags: 3,
    });
    pdf.catalog.set(PDFName.of('AcroForm'), pdf.context.register(acroForm));
  }

  // useObjectStreams: false evita comprimir el diccionario /Sig y garantiza offsets exactos.
  const rawBytes = await pdf.save({ useObjectStreams: false });
  const pdfBuf = Buffer.from(rawBytes);

  const placeholderNeedle = Buffer.from(`<${contenidoHexPlaceholder}>`, 'ascii');
  const contentsStart = pdfBuf.indexOf(placeholderNeedle);
  if (contentsStart === -1) {
    throw new Error('No se pudo localizar el marcador /Contents en el PDF preparado.');
  }
  const contentsEnd = contentsStart + placeholderNeedle.length;

  const byteRange: [number, number, number, number] = [
    0,
    contentsStart,
    contentsEnd,
    pdfBuf.length - contentsEnd,
  ];

  // Reemplazar /ByteRange in-place conservando la longitud exacta para no alterar offsets.
  const pdfText = pdfBuf.toString('latin1');
  const brMatch = /\/ByteRange\s*\[\s*0\s+\/\*{10}\s+\/\*{10}\s+\/\*{10}\s*\]/.exec(pdfText);
  if (!brMatch) {
    throw new Error('No se pudo localizar el marcador /ByteRange en el PDF preparado.');
  }
  const brReemplazo = `/ByteRange [0 ${byteRange[1]} ${byteRange[2]} ${byteRange[3]}]`;
  if (brReemplazo.length > brMatch[0].length) {
    throw new Error('El /ByteRange calculado supera el ancho reservado.');
  }
  const brPadded = brReemplazo.padEnd(brMatch[0].length, ' ');
  pdfBuf.write(brPadded, brMatch.index, 'ascii');

  const bytesToSign = Buffer.concat([
    pdfBuf.subarray(0, contentsStart),
    pdfBuf.subarray(contentsEnd),
  ]);
  const sha256ByteRange = crypto.createHash('sha256').update(bytesToSign).digest('hex').toLowerCase();

  return {
    pdfPreparado: pdfBuf,
    bytesToSign,
    byteRange,
    contentsStart,
    contentsEnd,
    sha256ByteRange,
  };
}

/**
 * Inserta la firma CMS/PKCS#7 en el hueco `/Contents` del PDF preparado sin
 * modificar ningún otro byte ni alterar el `ByteRange`.
 */
export function inyectarFirmaCmsEnPdf(
  pdfPreparado: Buffer,
  contentsStart: number,
  contentsEnd: number,
  signatureHex: string,
): ResultadoInyeccionCms {
  const hexLimpio = signatureHex.trim().toLowerCase();
  if (!hexLimpio || hexLimpio.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hexLimpio)) {
    throw new Error('La firma CMS no tiene formato hexadecimal válido.');
  }

  const maxHexLen = contentsEnd - contentsStart - 2;
  if (hexLimpio.length > maxHexLen) {
    throw new Error(
      `La firma CMS (${hexLimpio.length / 2} bytes) excede la capacidad reservada (${maxHexLen / 2} bytes).`,
    );
  }

  const pdfFirmado = Buffer.from(pdfPreparado);
  const padded = hexLimpio.padEnd(maxHexLen, '0');
  pdfFirmado.write(padded, contentsStart + 1, 'ascii');

  const sha256PdfFirmado = crypto.createHash('sha256').update(pdfFirmado).digest('hex').toLowerCase();
  return {
    pdfFirmado,
    sha256PdfFirmado,
  };
}

function extraerCampoSubject(subject: string, clave: string): string | null {
  const regex = new RegExp(`(?:^|[\\n,])\\s*${clave}\\s*=\\s*([^\\n,]+)`, 'i');
  const m = regex.exec(subject);
  return m?.[1]?.trim() ?? null;
}

function extraerDniDeSubject(subject: string): string | null {
  const serial = /(?:SERIALNUMBER|OID\.2\.5\.4\.5)\s*=\s*(?:DNI[:\s-]*)?(\d{8})\b/i.exec(subject);
  if (serial?.[1]) return serial[1];
  const dni = /\bDNI[:\s-]*(\d{8})\b/i.exec(subject);
  if (dni?.[1]) return dni[1];
  const aislado = /(?<!\d)(\d{8})(?!\d)/.exec(subject);
  return aislado?.[1] ?? null;
}

/**
 * Extrae metadatos del certificado X.509 sin requerir todavía la firma CMS.
 */
export function extraerInfoCertificadoX509(certificatePem: string): InfoCertificadoX509 {
  const cert = new crypto.X509Certificate(certificatePem.trim());
  const commonName = extraerCampoSubject(cert.subject, 'CN') ?? cert.subject;
  const issuerCn = extraerCampoSubject(cert.issuer, 'CN') ?? cert.issuer;
  const dni = extraerDniDeSubject(cert.subject);
  const titularLimpio = limpiarNombreTitularDnie(commonName);
  const tipoCertificado = detectarTipoCertificadoDnie(commonName, cert.subject);
  const esReniec =
    /RENIEC|ECEP|ECEREP|ECERNEP|DNIE/i.test(cert.issuer) ||
    /RENIEC|DNIE/i.test(cert.subject);

  return {
    subject: cert.subject,
    issuer: cert.issuer,
    commonName,
    titularLimpio,
    tipoCertificado,
    issuerCn,
    dni,
    serialNumber: cert.serialNumber,
    fingerprint256: cert.fingerprint256,
    validFrom: cert.validFrom,
    validTo: cert.validTo,
    esReniec,
  };
}

/**
 * Verifica que el certificado X.509 esté vigente, tenga formato válido y que
 * la firma CMS/PKCS#7 (`SignedData`) contenga el digest SHA-256 exacto del
 * `ByteRange` del documento preparado.
 */
export function verificarCertificadoYFirmaDnie(params: {
  certificatePem: string;
  signatureHex: string;
  sha256ByteRange: string;
}): InfoCertificadoX509 {
  const infoCert = extraerInfoCertificadoX509(params.certificatePem);

  const ahora = Date.now();
  const validFromMs = new Date(infoCert.validFrom).getTime();
  const validToMs = new Date(infoCert.validTo).getTime();
  if (Number.isNaN(validFromMs) || Number.isNaN(validToMs) || ahora < validFromMs || ahora > validToMs) {
    throw new Error('El certificado digital utilizado está expirado o aún no se encuentra vigente.');
  }

  const hexLimpio = params.signatureHex.trim().toLowerCase();
  if (!hexLimpio || hexLimpio.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hexLimpio)) {
    throw new Error('La estructura de firma CMS no es hexadecimal válida.');
  }

  const cmsDer = Buffer.from(hexLimpio, 'hex');
  if (cmsDer.length < 32 || cmsDer[0] !== 0x30) {
    throw new Error('La firma CMS recibida no corresponde a una estructura ASN.1 DER válida.');
  }

  // OID 1.2.840.113549.1.7.2 (pkcs7-signedData) en DER
  const oidSignedData = Buffer.from('06092a864886f70d010702', 'hex');
  if (!cmsDer.includes(oidSignedData)) {
    throw new Error('La firma recibida no contiene un contenedor PKCS#7 / CMS SignedData válido.');
  }

  // Verificar vinculación criptográfica con el hash SHA-256 exacto del ByteRange del servidor
  const digestBytes = Buffer.from(params.sha256ByteRange.trim().toLowerCase(), 'hex');
  if (digestBytes.length !== 32 || !cmsDer.includes(digestBytes)) {
    throw new Error(
      'El CMS firmado no corresponde al resumen SHA-256 exacto del documento preparado en esta sesión.',
    );
  }

  return infoCert;
}
