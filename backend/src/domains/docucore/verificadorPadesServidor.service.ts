import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface FirmaPdfVerificadaDetalle {
  indice: number;
  subFilter: string | null;
  byteRange: [number, number, number, number] | null;
  byteRangeValido: boolean;
  cmsTamanoBytes: number;
  firmaCriptograficaValida: boolean;
  certificadoAutofirmado: boolean;
  sujetoCertificado: string | null;
  nombreTitularCertificado: string | null;
  emisorCertificado: string | null;
  emisorCertificadoLegible: string | null;
  dniCertificadoExtraido: string | null;
  numeroSerieCertificado?: string | null;
  thumbprintCertificado?: string | null;
  validoDesdeCertificado?: string | null;
  validoHastaCertificado?: string | null;
  errores: string[];
}

export interface ResultadoVerificacionPadesServidor {
  valido: boolean;
  sha256PdfFirmado: string;
  sha256PdfOriginalVerificado: string;
  prefijoOriginalIntegro: boolean;
  subFilter: string | null;
  byteRange: [number, number, number, number] | null;
  byteRangeValido: boolean;
  modificacionesPosterioresDetectadas: boolean;
  cmsTamanoBytes: number;
  firmaCriptograficaVerificadaServidor: boolean;
  verificadorCriptoUsado: string;
  sujetoCertificado: string | null;
  nombreTitularCertificado: string | null;
  emisorCertificado: string | null;
  emisorCertificadoLegible: string | null;
  dniCertificadoExtraido: string | null;
  numeroSerieCertificado?: string | null;
  thumbprintCertificado?: string | null;
  validoDesdeCertificado?: string | null;
  validoHastaCertificado?: string | null;
  dniFirmanteAutorizado: string | null;
  titularCertificadoCoincideFirmante: boolean;
  certificadoAutofirmado: boolean;
  identidadInstitucionalAcreditada: false;
  totalFirmasEnPdf: number;
  firmasAnterioresVerificadas: number;
  todasFirmasAnterioresPreservadas: boolean;
  firmasDetalle: FirmaPdfVerificadaDetalle[];
  revocacionComprobada: false;
  selloTiempoConfiable: false;
  emisionOficialBloqueada: true;
  errores: string[];
}

function recortarPaddingDer(padded: Buffer): Buffer {
  if (padded.length < 2 || padded[0] !== 0x30) return padded;
  const lenByte = padded[1];
  let totalLen = 0;
  if ((lenByte & 0x80) === 0) {
    totalLen = 2 + lenByte;
  } else {
    const numBytes = lenByte & 0x7f;
    if (numBytes === 0 || numBytes > 4 || 2 + numBytes > padded.length) return padded;
    let contentLen = 0;
    for (let i = 0; i < numBytes; i++) {
      contentLen = (contentLen << 8) | padded[2 + i];
    }
    totalLen = 2 + numBytes + contentLen;
  }
  return totalLen > 0 && totalLen <= padded.length ? padded.subarray(0, totalLen) : padded;
}

function localizarOpenSsl(): string | null {
  const candidatos = [
    process.env.OPENSSL_BIN,
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'openssl',
  ].filter((x): x is string => Boolean(x && x.trim().length > 0));

  for (const bin of candidatos) {
    if (bin.includes('\\') || bin.includes('/')) {
      if (existsSync(bin)) return bin;
    } else {
      try {
        execFileSync(bin, ['version'], { stdio: 'ignore', timeout: 3000 });
        return bin;
      } catch {
        // intentar siguiente candidato
      }
    }
  }
  return null;
}

function extraerDniDeSubject(subject: string | null): string | null {
  if (!subject) return null;
  // Extraer DNI exclusivamente desde atributo explícito serialNumber / PNOPE (OID 2.5.4.5);
  // nunca aceptar coincidencias ambiguas dentro de CN.
  const pnope = subject.match(/serialNumber\s*=\s*PNOPE-(\d{8})(?:\b|(?=[,\/\s]|$))/i);
  if (pnope) return pnope[1];
  const serial = subject.match(/serialNumber\s*=\s*(\d{8})(?:\b|(?=[,\/\s]|$))/i);
  return serial ? serial[1] : null;
}

function normalizarDocumentoIdentidad(doc: string | null | undefined): string | null {
  if (!doc) return null;
  const digitos = doc.replace(/\D+/g, '');
  return digitos.length >= 8 ? digitos.slice(-8) : null;
}

function limpiarTextoNombreSinDni(texto: string): string {
  return texto
    .replace(/\bFIR\s*\d{6,12}(?:\s+hard)?\b/gi, '')
    .replace(/\bPNOPE-\d{6,12}\b/gi, '')
    .replace(/\b\d{8}\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extraerAtributoDn(dn: string | null, claves: readonly string[]): string | null {
  if (!dn) return null;
  for (const clave of claves) {
    const rx = new RegExp(`(?:^|[,/])\\s*${clave}\\s*=\\s*([^,/]+)`, 'i');
    const m = dn.match(rx);
    if (m?.[1]?.trim()) {
      return m[1].trim();
    }
  }
  return null;
}

/**
 * Extrae el nombre real legible del titular del certificado X.509 (priorizando GN + SN),
 * eliminando sufijos técnicos (FIR / hard) y cualquier número de DNI.
 */
export function extraerNombreTitularCertificado(subject: string | null): string | null {
  if (!subject) return null;
  const gn = extraerAtributoDn(subject, ['GN', 'givenName', 'G']);
  const sn = extraerAtributoDn(subject, ['SN', 'surname']);
  if (gn && sn) {
    const combinado = limpiarTextoNombreSinDni(`${gn} ${sn}`);
    if (combinado) return combinado;
  }
  const cn = extraerAtributoDn(subject, ['CN', 'commonName']);
  if (cn) {
    const limpio = limpiarTextoNombreSinDni(cn);
    if (limpio) return limpio;
  }
  return null;
}

/** Extrae el CN legible de la entidad emisora del certificado X.509. */
export function extraerEmisorCertificadoLegible(issuer: string | null): string | null {
  if (!issuer) return null;
  const cn = extraerAtributoDn(issuer, ['CN', 'commonName']);
  if (cn) return cn;
  const org = extraerAtributoDn(issuer, ['O', 'organizationName']);
  return org ?? issuer.trim();
}

function tokenizarNombre(nombre: string): string[] {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

/**
 * Evalúa coherencia entre el nombre registrado en la cuenta institucional y el titular real
 * del certificado digital. Ante discrepancia, no corrige cuentas automáticamente y bloquea emisión oficial.
 */
export function evaluarCoincidenciaNombreInstitucional(
  nombreCuentaInstitucional: string | null | undefined,
  nombreTitularCertificado: string | null | undefined,
): { coincide: boolean; discrepancia: boolean; detalle: string | null } {
  const cuenta = (nombreCuentaInstitucional ?? '').trim();
  const titular = (nombreTitularCertificado ?? '').trim();
  if (!cuenta || !titular) {
    return { coincide: false, discrepancia: false, detalle: null };
  }
  const tokensCuenta = tokenizarNombre(cuenta);
  const tokensCert = new Set(tokenizarNombre(titular));
  if (tokensCuenta.length === 0 || tokensCert.size === 0) {
    return { coincide: false, discrepancia: false, detalle: null };
  }
  const faltantes = tokensCuenta.filter((t) => !tokensCert.has(t));
  if (faltantes.length === 0) {
    return { coincide: true, discrepancia: false, detalle: null };
  }
  return {
    coincide: false,
    discrepancia: true,
    detalle:
      'El nombre registrado en la cuenta institucional difiere del titular del certificado digital DNIe (cotejado por DNI). Esta discrepancia impide acreditar identidad institucional plena y mantiene bloqueada la emisión oficial.',
  };
}

function verificarUnaFirmaCms(
  openssl: string,
  pdfFirmado: Buffer,
  text: string,
  sigMatch: RegExpMatchArray,
  indice: number,
  esUltimaFirma: boolean,
  longitudBaseEsperada: number,
): {
  detalle: FirmaPdfVerificadaDetalle;
  modificacionesPosteriores: boolean;
} {
  const erroresLocales: string[] = [];
  const sigDict = sigMatch[0];
  const sigIndex = sigMatch.index ?? 0;

  const subFilterMatch = sigDict.match(/\/SubFilter\s*\/([A-Za-z0-9.\-_]+)/);
  const subFilter = subFilterMatch ? subFilterMatch[1] : null;
  if (subFilter !== 'ETSI.CAdES.detached') {
    erroresLocales.push(`Firma #${indice}: SubFilter inválido '${subFilter ?? 'ausente'}'; se requiere ETSI.CAdES.detached.`);
  }

  const brMatch = sigDict.match(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/);
  const contentsMatch = sigDict.match(/\/Contents\s*<([0-9A-Fa-f\s]+)>/);

  let byteRange: [number, number, number, number] | null = null;
  let byteRangeValido = false;
  let modificacionesPosteriores = false;
  let cmsDer: Buffer = Buffer.alloc(0);

  if (!brMatch || !contentsMatch) {
    erroresLocales.push(`Firma #${indice}: el diccionario /Sig no contiene /ByteRange y /Contents hexadecimales válidos.`);
  } else {
    const a = Number(brMatch[1]);
    const b = Number(brMatch[2]);
    const c = Number(brMatch[3]);
    const d = Number(brMatch[4]);
    byteRange = [a, b, c, d];

    const relOpen = sigDict.indexOf('<', contentsMatch.index ?? 0);
    const relClose = sigDict.indexOf('>', relOpen + 1);
    const absStart = sigIndex + relOpen;
    const absEnd = sigIndex + relClose + 1;

    byteRangeValido = a === 0 && b === absStart && c === absEnd && d > 0 && c + d <= pdfFirmado.length;
    if (!byteRangeValido) {
      erroresLocales.push(`Firma #${indice}: ByteRange [${a},${b},${c},${d}] inconsistente con /Contents [${absStart}..${absEnd}).`);
    }

    if (esUltimaFirma) {
      if (absStart < longitudBaseEsperada) {
        byteRangeValido = false;
        erroresLocales.push(`Firma #${indice}: la nueva firma se ubica dentro del prefijo base y no como actualización incremental.`);
      }
      if (c + d < pdfFirmado.length) {
        const trailing = text.slice(c + d);
        if (trailing.trim().length > 0) {
          modificacionesPosteriores = true;
          erroresLocales.push(`Se detectaron ${pdfFirmado.length - (c + d)} bytes posteriores no autorizados fuera del ByteRange.`);
        }
      }
    } else {
      // Firma anterior: su revisión firmada debe quedar íntegra dentro del PDF base esperado y cerrar en %%EOF
      if (c + d > longitudBaseEsperada) {
        byteRangeValido = false;
        erroresLocales.push(`FIRMA_ANTERIOR_INVALIDA_O_ALTERADA: Firma #${indice} excede el límite de su revisión previa.`);
      } else {
        const finRevision = text.slice(Math.max(c, c + d - 24), c + d);
        if (!finRevision.includes('%%EOF')) {
          erroresLocales.push(`FIRMA_ANTERIOR_INVALIDA_O_ALTERADA: Firma #${indice} no cierra su revisión en %%EOF.`);
        }
      }
    }

    const hexClean = contentsMatch[1].replace(/\s+/g, '');
    if (hexClean.length % 2 !== 0 || hexClean.length === 0) {
      erroresLocales.push(`Firma #${indice}: contenido hexadecimal de /Contents malformado.`);
    } else {
      cmsDer = recortarPaddingDer(Buffer.from(hexClean, 'hex'));
    }
  }

  let firmaCriptograficaValida = false;
  let certificadoAutofirmado = false;
  let sujetoCertificado: string | null = null;
  let emisorCertificado: string | null = null;
  let dniCertificadoExtraido: string | null = null;
  let numeroSerieCertificado: string | null = null;
  let thumbprintCertificado: string | null = null;
  let validoDesdeCertificado: string | null = null;
  let validoHastaCertificado: string | null = null;

  if (byteRange && byteRangeValido && !modificacionesPosteriores && cmsDer.length > 64) {
    const dataBuf = Buffer.concat([
      pdfFirmado.subarray(byteRange[0], byteRange[0] + byteRange[1]),
      pdfFirmado.subarray(byteRange[2], byteRange[2] + byteRange[3]),
    ]);

    const dir = mkdtempSync(join(tmpdir(), `sigd-pades-s${indice}-`));
    try {
      const cmsPath = join(dir, 'sig.der');
      const dataPath = join(dir, 'data.bin');
      const signerCertPath = join(dir, 'verified-signer.pem');
      writeFileSync(cmsPath, cmsDer);
      writeFileSync(dataPath, dataBuf);

      // -signer escribe EXCLUSIVAMENTE el certificado del SignerInfo que firmó criptográficamente el CMS
      execFileSync(
        openssl,
        [
          'cms',
          '-verify',
          '-binary',
          '-noverify',
          '-inform',
          'DER',
          '-in',
          cmsPath,
          '-content',
          dataPath,
          '-signer',
          signerCertPath,
          '-out',
          process.platform === 'win32' ? 'NUL' : '/dev/null',
        ],
        { stdio: 'pipe', timeout: 10000 },
      );

      const oidSigningCertV2Der = Buffer.from('060b2a864886f70d010910022f', 'hex');
      if (!cmsDer.includes(oidSigningCertV2Der)) {
        erroresLocales.push(`Firma #${indice}: el CMS carece del atributo obligatorio PAdES-B-B id-aa-signingCertificateV2.`);
      } else {
        firmaCriptograficaValida = true;
      }

      if (existsSync(signerCertPath)) {
        const signerPem = readFileSync(signerCertPath, 'utf8');
        const signerBlocks = signerPem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
        if (signerBlocks.length !== 1) {
          erroresLocales.push(
            `Firma #${indice}: el CMS contiene ${signerBlocks.length} certificados firmantes activos; se requiere exactamente 1.`,
          );
        } else {
          const singleSignerPath = join(dir, 'single-signer.pem');
          writeFileSync(singleSignerPath, signerBlocks[0], 'utf8');
          const x509Info = execFileSync(
            openssl,
            [
              'x509',
              '-in',
              singleSignerPath,
              '-noout',
              '-subject',
              '-issuer',
              '-serial',
              '-fingerprint',
              '-sha1',
              '-dates',
              '-nameopt',
              'utf8',
            ],
            { encoding: 'utf8', timeout: 10000 },
          );
          const x509Lines = x509Info.split(/\r?\n/);
          const subjLine = x509Lines.find((l) => l.startsWith('subject='));
          const issLine = x509Lines.find((l) => l.startsWith('issuer='));
          const serLine = x509Lines.find((l) => l.startsWith('serial='));
          const fpLine = x509Lines.find((l) => /Fingerprint=/i.test(l));
          const nbLine = x509Lines.find((l) => l.startsWith('notBefore='));
          const naLine = x509Lines.find((l) => l.startsWith('notAfter='));
          sujetoCertificado = subjLine ? subjLine.replace(/^subject=/, '').trim() : null;
          emisorCertificado = issLine ? issLine.replace(/^issuer=/, '').trim() : null;
          numeroSerieCertificado = serLine ? serLine.replace(/^serial=/, '').trim() : null;
          thumbprintCertificado = fpLine
            ? fpLine.replace(/^.*Fingerprint=/i, '').replace(/:/g, '').trim().toUpperCase()
            : null;
          validoDesdeCertificado = nbLine ? nbLine.replace(/^notBefore=/, '').trim() : null;
          validoHastaCertificado = naLine ? naLine.replace(/^notAfter=/, '').trim() : null;
          dniCertificadoExtraido = extraerDniDeSubject(sujetoCertificado);

          if (sujetoCertificado && emisorCertificado && sujetoCertificado === emisorCertificado) {
            certificadoAutofirmado = true;
          } else {
            try {
              execFileSync(
                openssl,
                ['verify', '-CAfile', singleSignerPath, singleSignerPath],
                { stdio: 'pipe', timeout: 5000 },
              );
              certificadoAutofirmado = true;
            } catch {
              certificadoAutofirmado = false;
            }
          }
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      erroresLocales.push(
        esUltimaFirma
          ? `Verificación criptográfica CMS fallida en servidor: ${msg}`
          : `FIRMA_ANTERIOR_INVALIDA_O_ALTERADA: Firma #${indice} falló verificación criptográfica CMS: ${msg}`,
      );
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  if (certificadoAutofirmado) {
    erroresLocales.push(
      esUltimaFirma
        ? 'CERTIFICADO_AUTOFIRMADO_NO_ACREDITA_IDENTIDAD: el certificado firmante es autofirmado y no puede acreditar identidad institucional.'
        : `FIRMA_ANTERIOR_INVALIDA_O_ALTERADA: Firma #${indice} utiliza un certificado autofirmado.`,
    );
  }

  return {
    detalle: {
      indice,
      subFilter,
      byteRange,
      byteRangeValido,
      cmsTamanoBytes: cmsDer.length,
      firmaCriptograficaValida,
      certificadoAutofirmado,
      sujetoCertificado,
      nombreTitularCertificado: extraerNombreTitularCertificado(sujetoCertificado),
      emisorCertificado,
      emisorCertificadoLegible: extraerEmisorCertificadoLegible(emisorCertificado),
      dniCertificadoExtraido,
      numeroSerieCertificado,
      thumbprintCertificado,
      validoDesdeCertificado,
      validoHastaCertificado,
      errores: erroresLocales,
    },
    modificacionesPosteriores,
  };
}

/**
 * Verificación independiente en servidor de PDF PAdES (una firma o firmas múltiples secuenciales):
 * - Verifica preservación bit-a-bit del PDF base (preparado original o revisión previa ya verificada).
 * - Revalida criptográficamente todas las firmas previas (si existen) y la nueva firma incremental.
 * - Exige correspondencia estricta entre el certificado firmante real (openssl cms -verify -signer)
 *   y el DNI del firmante autorizado (solo serialNumber/PNOPE, sin CN ambiguo, sin autofirmados).
 * - Mantiene bloqueada la emisión oficial hasta validación de confianza (PKI/OCSP/CRL/TSA).
 */
export function verificarPdfPadesEnServidor(
  pdfFirmado: Buffer,
  pdfOriginalPreparado: Buffer,
  sha256OriginalEsperado: string,
  dniFirmanteEsperado?: string | null,
): ResultadoVerificacionPadesServidor {
  const errores: string[] = [];
  const dniEsperadoNorm = normalizarDocumentoIdentidad(dniFirmanteEsperado);
  const sha256PdfFirmado = createHash('sha256').update(pdfFirmado).digest('hex');
  const sha256OriginalReal = createHash('sha256').update(pdfOriginalPreparado).digest('hex');

  if (pdfFirmado.length < 100 || !pdfFirmado.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    errores.push('El archivo recibido no posee cabecera válida %PDF-.');
  }

  const prefijoOriginalIntegro =
    sha256OriginalReal === sha256OriginalEsperado.toLowerCase() &&
    pdfFirmado.length > pdfOriginalPreparado.length &&
    pdfFirmado.subarray(0, pdfOriginalPreparado.length).equals(pdfOriginalPreparado);

  if (!prefijoOriginalIntegro) {
    errores.push('El PDF recibido no preserva íntegros los bytes exactos del PDF base autorizado (posible sustitución o alteración del contenido).');
  }

  const text = pdfFirmado.toString('latin1');
  const sigMatches = [...text.matchAll(/<<(?:(?!<<|>>).)*?\/Type\s*\/Sig(?:(?!<<|>>).)*?>>/gs)];
  if (sigMatches.length === 0) {
    errores.push('El PDF recibido carece de diccionario de firma /Type /Sig.');
    return {
      valido: false,
      sha256PdfFirmado,
      sha256PdfOriginalVerificado: sha256OriginalReal,
      prefijoOriginalIntegro,
      subFilter: null,
      byteRange: null,
      byteRangeValido: false,
      modificacionesPosterioresDetectadas: false,
      cmsTamanoBytes: 0,
      firmaCriptograficaVerificadaServidor: false,
      verificadorCriptoUsado: 'ninguno',
      sujetoCertificado: null,
      nombreTitularCertificado: null,
      emisorCertificado: null,
      emisorCertificadoLegible: null,
      dniCertificadoExtraido: null,
      dniFirmanteAutorizado: dniEsperadoNorm,
      titularCertificadoCoincideFirmante: false,
      certificadoAutofirmado: false,
      identidadInstitucionalAcreditada: false,
      totalFirmasEnPdf: 0,
      firmasAnterioresVerificadas: 0,
      todasFirmasAnterioresPreservadas: true,
      firmasDetalle: [],
      revocacionComprobada: false,
      selloTiempoConfiable: false,
      emisionOficialBloqueada: true,
      errores,
    };
  }

  const openssl = localizarOpenSsl();
  const firmasDetalle: FirmaPdfVerificadaDetalle[] = [];
  let modificacionesPosterioresDetectadas = false;
  let verificadorCriptoUsado = 'ninguno';

  if (!openssl) {
    errores.push('OpenSSL no disponible en el servidor para verificación criptográfica independiente de CMS.');
  } else {
    verificadorCriptoUsado = 'openssl-cms-verify';
    for (let i = 0; i < sigMatches.length; i++) {
      const esUltima = i === sigMatches.length - 1;
      const res = verificarUnaFirmaCms(
        openssl,
        pdfFirmado,
        text,
        sigMatches[i],
        i + 1,
        esUltima,
        pdfOriginalPreparado.length,
      );
      firmasDetalle.push(res.detalle);
      if (res.modificacionesPosteriores) modificacionesPosterioresDetectadas = true;
      errores.push(...res.detalle.errores);
    }
  }

  const anteriores = firmasDetalle.slice(0, Math.max(0, firmasDetalle.length - 1));
  const firmasAnterioresVerificadas = anteriores.filter(
    (f) => f.firmaCriptograficaValida && f.byteRangeValido && !f.certificadoAutofirmado && f.errores.length === 0,
  ).length;
  const todasFirmasAnterioresPreservadas = anteriores.length === firmasAnterioresVerificadas;

  const ultima = firmasDetalle[firmasDetalle.length - 1];
  const subFilter = ultima?.subFilter ?? null;
  const byteRange = ultima?.byteRange ?? null;
  const byteRangeValido = ultima?.byteRangeValido ?? false;
  const cmsTamanoBytes = ultima?.cmsTamanoBytes ?? 0;
  const firmaCriptograficaVerificadaServidor = ultima?.firmaCriptograficaValida ?? false;
  const sujetoCertificado = ultima?.sujetoCertificado ?? null;
  const nombreTitularCertificado = ultima?.nombreTitularCertificado ?? null;
  const emisorCertificado = ultima?.emisorCertificado ?? null;
  const emisorCertificadoLegible = ultima?.emisorCertificadoLegible ?? null;
  const dniCertificadoExtraido = ultima?.dniCertificadoExtraido ?? null;
  const certificadoAutofirmado = ultima?.certificadoAutofirmado ?? false;

  let titularCertificadoCoincideFirmante = false;
  if (dniEsperadoNorm) {
    if (!dniCertificadoExtraido) {
      titularCertificadoCoincideFirmante = false;
      errores.push(
        'TITULAR_CERTIFICADO_NO_COINCIDE_FIRMANTE: el certificado que firmó el CMS no contiene un atributo serialNumber/PNOPE identificable para cotejar con el firmante autorizado.',
      );
    } else if (dniCertificadoExtraido !== dniEsperadoNorm) {
      titularCertificadoCoincideFirmante = false;
      errores.push(
        'TITULAR_CERTIFICADO_NO_COINCIDE_FIRMANTE: el titular del certificado que firmó el CMS no corresponde al DNI del firmante institucional autorizado en la sesión.',
      );
    } else if (certificadoAutofirmado) {
      titularCertificadoCoincideFirmante = false;
    } else {
      titularCertificadoCoincideFirmante = true;
    }
  } else {
    titularCertificadoCoincideFirmante = false;
    errores.push(
      'TITULAR_CERTIFICADO_NO_COINCIDE_FIRMANTE: la sesión no dispone de DNI institucional verificable del firmante autorizado.',
    );
  }

  const valido =
    errores.length === 0 &&
    prefijoOriginalIntegro &&
    subFilter === 'ETSI.CAdES.detached' &&
    byteRangeValido &&
    !modificacionesPosterioresDetectadas &&
    firmaCriptograficaVerificadaServidor &&
    todasFirmasAnterioresPreservadas &&
    !certificadoAutofirmado &&
    titularCertificadoCoincideFirmante;

  return {
    valido,
    sha256PdfFirmado,
    sha256PdfOriginalVerificado: sha256OriginalReal,
    prefijoOriginalIntegro,
    subFilter,
    byteRange,
    byteRangeValido,
    modificacionesPosterioresDetectadas,
    cmsTamanoBytes,
    firmaCriptograficaVerificadaServidor,
    verificadorCriptoUsado,
    sujetoCertificado,
    nombreTitularCertificado,
    emisorCertificado,
    emisorCertificadoLegible,
    dniCertificadoExtraido,
    numeroSerieCertificado: ultima?.numeroSerieCertificado ?? null,
    thumbprintCertificado: ultima?.thumbprintCertificado ?? null,
    validoDesdeCertificado: ultima?.validoDesdeCertificado ?? null,
    validoHastaCertificado: ultima?.validoHastaCertificado ?? null,
    dniFirmanteAutorizado: dniEsperadoNorm,
    titularCertificadoCoincideFirmante,
    certificadoAutofirmado,
    identidadInstitucionalAcreditada: false,
    totalFirmasEnPdf: sigMatches.length,
    firmasAnterioresVerificadas,
    todasFirmasAnterioresPreservadas,
    firmasDetalle,
    revocacionComprobada: false,
    selloTiempoConfiable: false,
    emisionOficialBloqueada: true,
    errores,
  };
}
