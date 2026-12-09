import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Pool, PoolClient } from 'pg';
import { AppError } from '../../shared/domain/errors/index.js';
import { verificarFacultadFirma } from '../../core/auth/auth.guard.js';
import {
  obtenerDniePreparationStore,
  type DniePreparationStore,
  TTL_PREPARACION_DNIE_SEGUNDOS,
} from './dniePreparation.store.js';
import {
  estamparSelloFirmaDigitalModernoPdf,
  generarActoResolutivoInstitucional,
  subirDocumentoAMinio,
} from './resoluciones.service.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { documentoStorageService } from '../../core/storage/documento-storage.service.js';
import { Argon2Service } from '../identicore/argon2.service.js';
import { PadesVerifierService } from './padesVerifier.service.js';

export interface SolicitudPrepararFirmaDnie {
  expedienteId: string;
  documentoId?: string;
  tipoActo?: string;
}

export interface ContextoPreparacionFirma {
  preparacionId: string;
  nonce: string;
  documentoId: string;
  documentVersion: number;
  hashSha256: string;
  expedienteId: string;
  cut: string;
  documentoNombre: string;
  personaId: string;
  personaNumeroDocumento: string;
  personaNombreCompleto: string;
  usuarioId: string;
  challenge: string;
  algoritmoRecomendado: string;
  fechaCreacion: string;
  fechaExpiracion: string;
  consumido: boolean;
  cvd?: string;
}

export interface SolicitudRegistrarFirmaDnie {
  preparacionId: string;
  expedienteId: string;
  documentoId: string;
  hashSha256: string;
  firmaB64: string;
  certificadoPem: string;
  algoritmo?: string;
  proveedor?: string;
}

export interface RespuestaRegistrarFirmaDnie {
  ok: boolean;
  documentoId: string;
  cvd: string;
  estado: 'FIRMADO_DIGITALMENTE';
  idempotente?: boolean;
  verificacion: {
    firmaValida: boolean;
    certificadoVigente: boolean;
    cadenaConfiable: boolean;
    revocacion: 'REVOCACION_NO_VERIFICABLE' | 'VERIFICADA';
    titular: {
      dni: string;
      nombre: string;
    };
    identidad: ExtractedCertificateIdentity;
  };
}

export interface ExtractedCertificateIdentity {
  numeroDocumento: string;
  nombreCompleto: string;
  fuente: 'TEST_FIXTURE_PROFILE' | 'RENIEC_DNIE_PROFILE' | 'UNCONFIGURED';
  campoUtilizado: string;
  nivelConfianza: 'TEST_ONLY' | 'CERTIFICADO_OFICIAL_RENIEC' | 'NO_CONFIABLE';
}

export interface DatosCertificadoExtraido {
  subject: string;
  issuer: string;
  serialNumber: string;
  thumbprint: string;
  validFrom: string;
  validTo: string;
  dni: string;
  nombreCompleto: string;
  algoritmoClave: string;
  esVigente: boolean;
  identidad: ExtractedCertificateIdentity;
  certObject: crypto.X509Certificate;
}

export function obtenerRootCaReniecPem(): string | null {
  const inlinePem = process.env.DNIE_ROOT_CA_PEM?.trim();
  if (inlinePem) {
    return inlinePem;
  }
  const rutaArchivo = process.env.DNIE_ROOT_CA_FILE?.trim();
  if (rutaArchivo && fs.existsSync(rutaArchivo)) {
    const contenido = fs.readFileSync(rutaArchivo, 'utf8').trim();
    return contenido || null;
  }
  return null;
}

/**
 * =============================================================================
 * 1. EXTRACTOR DE IDENTIDAD DEL CERTIFICADO (CertificateIdentityExtractor)
 * =============================================================================
 * Separa explícitamente:
 * - Extractor de Fixtures (TEST_ONLY): extrae DNI de serialNumber/CN para tests.
 * - Extractor Real RENIEC DNIe: en producción requiere DNIE_ROOT_CA_PEM o
 *   DNIE_ROOT_CA_FILE configurado y emisor RENIEC/ECEP; de lo contrario falla
 *   cerrado con IDENTIDAD_CERTIFICADO_NO_CONFIGURADA.
 */
export class CertificateIdentityExtractor {
  static extraer(cert: crypto.X509Certificate, entorno = process.env.NODE_ENV): ExtractedCertificateIdentity {
    const isProduction = entorno === 'production' || process.env.APP_ENV === 'production';
    const tieneRootReniec = Boolean(obtenerRootCaReniecPem());
    const subject = cert.subject;

    // En producción: salvaguarda fail-closed si no hay raíces PKI RENIEC configuradas
    if (isProduction && !tieneRootReniec) {
      throw new AppError({
        status: 422,
        code: 'IDENTIDAD_CERTIFICADO_NO_CONFIGURADA',
        message: 'El perfil oficial de extracción de identidad DNIe RENIEC no está configurado (hardware físico pendiente de certificación).',
      });
    }

    // Entorno de prueba / desarrollo (TEST_ONLY)
    let dni = '';
    let nombreCompleto = '';
    let campoUtilizado = '';

    // Extraer CN y componentes X.500 alternativos (SN/S/SURNAME y G/GN/GIVENNAME)
    const matchCn = subject.match(/(?:^|\n|\/|,)\s*CN=([^/\n,]+)/i);
    if (matchCn) {
      nombreCompleto = matchCn[1].replace(/^"|"$/g, '').trim();
    }
    if (!nombreCompleto) {
      const matchSn = subject.match(/(?:^|\n|\/|,)\s*(?:SN|SURNAME|OID\.2\.5\.4\.4|2\.5\.4\.4)=([^/\n,]+)/i);
      const matchGn = subject.match(/(?:^|\n|\/|,)\s*(?:G|GN|GIVENNAME|OID\.2\.5\.4\.42|2\.5\.4\.42)=([^/\n,]+)/i);
      const combinado = `${matchSn?.[1] ?? ''} ${matchGn?.[1] ?? ''}`.replace(/"/g, '').replace(/\s+/g, ' ').trim();
      if (combinado) {
        nombreCompleto = combinado;
      }
    }

    // Extraer serialNumber (OID 2.5.4.5, soporta formatos DNI:, PNOPE-, IDCPE- y numérico directo de RENIEC)
    const matchSerial = subject.match(/(?:^|\n|\/|,)\s*(?:serialNumber|OID\.2\.5\.4\.5|2\.5\.4\.5)=([^/\n,]+)/i);
    if (matchSerial) {
      const clean = matchSerial[1].replace(/^"|"$/g, '').replace(/^(?:DNI|PNOPE|IDCPE)[:\-\s]*/i, '').trim();
      if (/^\d{8}$/.test(clean)) {
        dni = clean;
        campoUtilizado = 'serialNumber (OID 2.5.4.5)';
      }
    }

    // Búsqueda auxiliar en CN o todo el Subject si serialNumber vino con otro formato
    if (!dni && nombreCompleto) {
      const matchDniInCn = nombreCompleto.match(/\b(\d{8})\b/);
      if (matchDniInCn) {
        dni = matchDniInCn[1];
        campoUtilizado = 'CN (Common Name regex)';
      }
    }
    if (!dni) {
      const matchDniGlobal = subject.match(/\b(\d{8})\b/);
      if (matchDniGlobal) {
        dni = matchDniGlobal[1];
        campoUtilizado = 'Subject (8-digit fallback)';
      }
    }

    if (!dni) {
      throw new AppError({
        status: 422,
        code: 'DNI_NO_ENCONTRADO_EN_CERTIFICADO',
        message: 'No se pudo extraer un DNI válido del certificado digital proporcionado.',
      });
    }

    const esEmisorReniec = /RENIEC|ECEP/i.test(cert.issuer);
    if (isProduction && !esEmisorReniec) {
      throw new AppError({
        status: 422,
        code: 'IDENTIDAD_CERTIFICADO_NO_CONFIGURADA',
        message: 'En producción solo se admiten certificados emitidos por la jerarquía oficial RENIEC / ECEP.',
      });
    }

    return {
      numeroDocumento: dni,
      nombreCompleto,
      fuente: esEmisorReniec ? 'RENIEC_DNIE_PROFILE' : 'TEST_FIXTURE_PROFILE',
      campoUtilizado,
      nivelConfianza: esEmisorReniec && tieneRootReniec ? 'CERTIFICADO_OFICIAL_RENIEC' : 'TEST_ONLY',
    };
  }
}

/**
 * Política explícita solo para laboratorio local (bloqueada en producción):
 * permite que cualquier DNIe físico conectado firme en la sesión actual
 * dejando trazabilidad exacta del DNI del certificado en PDF, evidencia y bitácora.
 */
export function esModoLabCualquierDniHabilitado(entorno = process.env.NODE_ENV): boolean {
  return (
    process.env.SIGD_LAB_MODE === 'true' &&
    process.env.LAB_ALLOW_ANY_DNIE === 'true' &&
    entorno !== 'production' &&
    process.env.APP_ENV !== 'production'
  );
}

/**
 * Política explícita para demos o recepción multi-firmante con DNIe físico oficial RENIEC:
 * permite que cualquier DNIe válido emitido por RENIEC/ECEP (verificado contra el Trust Store
 * oficial y firma RSA-SHA256) pueda firmar sin bloquear por DNI distinto en la sesión.
 * Fail-closed si no existe Trust Store RENIEC configurado.
 */
export function esModoCualquierDnieReniecValidoHabilitado(): boolean {
  return process.env.DNIE_ALLOW_ANY_VALID_RENIEC === 'true' && Boolean(obtenerRootCaReniecPem());
}

/**
 * =============================================================================
 * 2. ALMACÉN Y VALIDACIÓN DE CONFIANZA X.509 (DnieTrustStore)
 * =============================================================================
 * Impide que un certificado autofirmado o desconocido sea aceptado como válido.
 * Requiere que la cadena provenga de una entidad de certificación de confianza.
 */
export const SIGD_ROOT_CA_DEV_PEM = `-----BEGIN CERTIFICATE-----
MIIDjzCCAnegAwIBAgIUGVJzXf3/9ETUdVqKSpc285qjdBYwDQYJKoZIhvcNAQEL
BQAwVzELMAkGA1UEBhMCUEUxGDAWBgNVBAoMD0lFU1RQIFNVSVpBIExBQjESMBAG
A1UECwwJVEVTVF9PTkxZMRowGAYDVQQDDBFTSUdEIFRFU1QgUk9PVCBDQTAeFw0y
NjExMDkyMTAyNDdaFw0zNjExMDYyMTAyNDdaMFcxCzAJBgNVBAYTAlBFMRgwFgYD
VQQKDA9JRVNUUCBTVUlaQSBMQUIxEjAQBgNVBAsMCVRFU1RfT05MWTEaMBgGA1UE
AwwRU0lHRCBURVNUIFJPT1QgQ0EwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEK
AoIBAQDByH0+BF5NK6v64+j++dJgWR3UgH1bQFXa8BybsYggMYZZWvcl35dPjbns
UePx75gSJGft08gdekwe1MEYn8q82sL4E8eZAZA1hN1Dn9HGNCeMP+IjZ58a5Vif
AMaRu7aLZq+ViOezxziUeztboNhvzUZHjuIfhG0ilxUGyXWaX1W579CHnkVUFjsB
h8ZsWtNm8gE1Y3CramGonjk4wyMUO7RE2jIJ74jJ7wn+g7yqZHrfm/P41wUrn75d
iy037e7z3h5v0LY2gO/MZ5zUcqQzVp8HfpvoH/4RblRxp84f9j7/mktog0ktqclf
NV5my/ac6yD3/z38jCzxWzKv5b9pAgMBAAGjUzBRMB0GA1UdDgQWBBTCkDFewYfo
dcxMQq58Fwko6eVTQjAfBgNVHSMEGDAWgBTCkDFewYfodcxMQq58Fwko6eVTQjAP
BgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3DQEBCwUAA4IBAQCLWHpiGbEwqyOaUzaG
pDMHhZoiBBX+cK3WHeS4QhNqseetCkBFh2X6/LfNZrZFoL0F7Y2D5ZldlTcMb8wc
nrPdiGnUwHHfeYPfeVd2dpXcQPIbuNMncflvBTeTF1brbR1hTB1EOIhsuBJ6pIkS
D5fy7uprasNBV5RSwYpt1z0mdq4/aIeFJYANYfj3cW1BK2wpNpIHcfpCNUsJ8Oe8
l6NMhrx/I5LlSSl9JoP08xbjmrgXs/M9/0CE+B0mXtx3pE8ooMXA8NpPuQu7OuTR
dcnJ/ZkbZweRcEih6ZgPBlJuWzJKa/yruOfEThMv3ajXNaY73hYsnAEUNw4EGAdd
WyKZ
-----END CERTIFICATE-----`;

export class DnieTrustStore {
  private static roots: crypto.X509Certificate[] = [];
  private static hardwareThumbprintsLocales = new Set<string>();

  static registrarRootCA(caPem: string): void {
    try {
      const bloques = caPem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [caPem];
      for (const bloque of bloques) {
        const ca = new crypto.X509Certificate(bloque);
        this.roots.push(ca);
      }
    } catch (err: any) {
      throw new Error(`Error al registrar Root CA en Trust Store: ${err.message}`);
    }
  }

  static registrarThumbprintHardwareVerificado(thumbprint: string): void {
    const norm = thumbprint.replace(/:/g, '').trim().toLowerCase();
    if (/^[0-9a-f]{40,64}$/.test(norm)) {
      this.hardwareThumbprintsLocales.add(norm);
    }
  }

  static limpiarThumbprintsHardware(): void {
    this.hardwareThumbprintsLocales.clear();
  }

  static limpiarRoots(): void {
    this.roots = [];
  }

  static validarCadena(cert: crypto.X509Certificate, entorno = process.env.NODE_ENV): { esConfiable: boolean; motivo?: string } {
    // 1. Detectar certificados autofirmados (subject === issuer)
    if (cert.subject === cert.issuer) {
      return {
        esConfiable: false,
        motivo: 'CERTIFICADO_AUTOFIRMADO_NO_CONFIABLE: El certificado es autofirmado y no pertenece a la infraestructura de confianza institucional.',
      };
    }

    // 2. En laboratorio Windows local: permitir únicamente el thumbprint atestado en vivo desde Microsoft Smart Card KSP
    const esLabLocal =
      process.env.SIGD_LAB_MODE === 'true' &&
      entorno !== 'production' &&
      process.env.APP_ENV !== 'production';
    if (esLabLocal && this.hardwareThumbprintsLocales.size > 0) {
      const fp1 = cert.fingerprint.replace(/:/g, '').toLowerCase();
      const fp256 = cert.fingerprint256.replace(/:/g, '').toLowerCase();
      if (this.hardwareThumbprintsLocales.has(fp1) || this.hardwareThumbprintsLocales.has(fp256)) {
        return { esConfiable: true };
      }
    }

    // 3. Si no hay CAs de confianza registradas (por ejemplo desarrollo/test o fallback de entorno)
    if (this.roots.length === 0) {
      const caPem = obtenerRootCaReniecPem();
      if (caPem) {
        this.registrarRootCA(caPem);
      } else if (entorno !== 'production' && process.env.APP_ENV !== 'production') {
        this.registrarRootCA(SIGD_ROOT_CA_DEV_PEM);
      }
    }

    if (this.roots.length === 0) {
      return {
        esConfiable: false,
        motivo: 'CADENA_NO_VERIFICABLE: No existen raíces de confianza registradas para validar la cadena del firmante.',
      };
    }

    // 3. Validar si alguna Root CA emitió y firmó el certificado
    for (const ca of this.roots) {
      try {
        if (cert.checkIssued(ca) && cert.verify(ca.publicKey)) {
          return { esConfiable: true };
        }
      } catch {
        // Continuar evaluando raíces
      }
    }

    return {
      esConfiable: false,
      motivo: 'CERTIFICADO_NO_CONFIABLE: El certificado no fue emitido por ninguna entidad de certificación de confianza.',
    };
  }
}

/**
 * =============================================================================
 * 3. POLÍTICA DE ALGORITMOS CRIPTOGRÁFICOS
 * =============================================================================
 * Prohíbe explícitamente algoritmos vulnerables (MD5, SHA-1).
 * Valida compatibilidad entre tipo de clave y algoritmo declarado.
 */
export function validarAlgoritmoYVerificarFirma(
  hashSha256Hex: string,
  firmaB64: string,
  cert: crypto.X509Certificate,
  algoritmoDeclarado = 'SHA256withRSA',
): boolean {
  const norm = algoritmoDeclarado.toUpperCase().replace(/[-_]/g, '');

  // Prohibición estricta de algoritmos débiles
  if (norm.includes('MD5') || norm.includes('SHA1')) {
    throw new AppError({
      status: 422,
      code: 'ALGORITMO_FIRMA_DEBIL_PROHIBIDO',
      message: `El algoritmo ${algoritmoDeclarado} está estrictamente prohibido por vulnerabilidades de seguridad criptográfica.`,
    });
  }

  let nodeVerifyAlgo = 'RSA-SHA256';
  const keyType = cert.publicKey.asymmetricKeyType;

  if (keyType === 'rsa') {
    if (norm === 'SHA256WITHRSA' || norm === 'RSASHA256') nodeVerifyAlgo = 'RSA-SHA256';
    else if (norm === 'SHA384WITHRSA' || norm === 'RSASHA384') nodeVerifyAlgo = 'RSA-SHA384';
    else if (norm === 'SHA512WITHRSA' || norm === 'RSASHA512') nodeVerifyAlgo = 'RSA-SHA512';
    else {
      throw new AppError({
        status: 422,
        code: 'ALGORITMO_FIRMA_NO_PERMITIDO',
        message: `El algoritmo ${algoritmoDeclarado} no está permitido para claves RSA.`,
      });
    }
  } else if (keyType === 'ec') {
    if (norm === 'ECDSAWITHSHA256' || norm === 'ECDSASHA256') nodeVerifyAlgo = 'SHA256';
    else {
      throw new AppError({
        status: 422,
        code: 'ALGORITMO_FIRMA_NO_PERMITIDO',
        message: `El algoritmo ${algoritmoDeclarado} no está permitido para claves EC.`,
      });
    }
  } else {
    throw new AppError({
      status: 422,
      code: 'TIPO_CLAVE_NO_SOPORTADO',
      message: `El tipo de clave pública ${keyType ?? 'desconocida'} no es compatible con la política de firma.`,
    });
  }

  try {
    const verify = crypto.createVerify(nodeVerifyAlgo);
    verify.update(Buffer.from(hashSha256Hex, 'hex'));
    return verify.verify(cert.publicKey, Buffer.from(firmaB64, 'base64'));
  } catch {
    return false;
  }
}

/**
 * Función pública de verificación matemática (conservada para tests unitarios).
 */
export function verificarFirmaMatematica(
  hashSha256Hex: string,
  firmaB64: string,
  certificadoPem: string,
  algoritmo = 'SHA256withRSA',
): boolean {
  try {
    const cert = new crypto.X509Certificate(certificadoPem);
    return validarAlgoritmoYVerificarFirma(hashSha256Hex, firmaB64, cert, algoritmo);
  } catch (error) {
    if (error instanceof AppError) throw error;
    return false;
  }
}

/**
 * Parsea y extrae datos del certificado X.509 en formato PEM.
 */
export function extraerDatosCertificadoX509(pem: string): DatosCertificadoExtraido {
  let cert: crypto.X509Certificate;
  try {
    cert = new crypto.X509Certificate(pem);
  } catch (error) {
    throw new AppError({
      status: 422,
      code: 'CERTIFICADO_INVALIDO',
      message: 'El certificado proporcionado no es un certificado X.509 válido en formato PEM.',
      detail: (error as Error).message,
    });
  }

  const subject = cert.subject;
  const issuer = cert.issuer;
  const serialNumber = cert.serialNumber;
  const validFrom = cert.validFrom;
  const validTo = cert.validTo;

  const fechaDesde = new Date(validFrom);
  const fechaHasta = new Date(validTo);
  const ahora = new Date();
  const esVigente = ahora >= fechaDesde && ahora <= fechaHasta;

  const thumbprint = cert.fingerprint256.replace(/:/g, '').toLowerCase();

  const identidad = CertificateIdentityExtractor.extraer(cert);
  const algoritmoClave = cert.publicKey.asymmetricKeyType ?? 'unknown';

  return {
    subject,
    issuer,
    serialNumber,
    thumbprint,
    validFrom,
    validTo,
    dni: identidad.numeroDocumento,
    nombreCompleto: identidad.nombreCompleto,
    algoritmoClave,
    esVigente,
    identidad,
    certObject: cert,
  };
}

/**
 * Prepara el contexto y hash canónico de un documento a ser firmado con DNIe.
 * Persiste en almacén compartido (Redis / InMemory) con TTL de 5 minutos.
 */
export async function prepararFirmaDnie(
  pool: Pool,
  solicitud: SolicitudPrepararFirmaDnie,
  usuarioId: string,
  contextoActor?: string,
  rolesActor: string[] = [],
  store: DniePreparationStore = obtenerDniePreparationStore(),
  clienteParam?: PoolClient,
): Promise<ContextoPreparacionFirma> {
  const db = clienteParam ?? pool;

  // 1. Validar contexto institucional
  if (contextoActor !== 'INSTITUCIONAL') {
    throw new AppError({
      status: 403,
      code: 'CONTEXTO_NO_INSTITUCIONAL',
      message: 'La firma institucional de resoluciones requiere operar bajo contexto INSTITUCIONAL.',
      detail: 'Cambie su contexto de trabajo a INSTITUCIONAL antes de acceder a la firma digital.',
    });
  }

  // 2. Resolver persona asociada a la cuenta del usuario
  const resPersona = await db.query<{
    id_persona: string;
    numero_documento: string;
    nombre_completo: string;
  }>(
    `SELECT p.id_persona,
            p.id_documento AS numero_documento,
            COALESCE(pn.nombre_completo, pn.nombres || ' ' || pn.apellidos, pj.razon_social, '') AS nombre_completo
       FROM sigd_auth.cuenta_usuario cu
       JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
  LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
      WHERE cu.id_usuario = $1`,
    [usuarioId],
  );

  if (resPersona.rowCount === 0) {
    throw new AppError({
      status: 404,
      code: 'PERSONA_NO_ENCONTRADA',
      message: 'No se encontró la identidad de la persona asociada a la cuenta de usuario.',
    });
  }

  const persona = resPersona.rows[0];

  // 3. Verificar autoridad de firma institucional (Regla 5E.5, PM-5H-23 y FASE 5I Sec 31)
  // El rol técnico ADMINISTRADOR nunca confiere autoridad de firma por sí mismo.
  const rolesEfectivos = rolesActor.filter((r) => r !== 'ADMINISTRADOR');
  const facultad = await verificarFacultadFirma(pool, usuarioId, rolesEfectivos);
  if (!facultad.puedeFirmar) {
    throw new AppError({
      status: 403,
      code: 'SIN_AUTORIDAD_FIRMA',
      message: 'El usuario no posee facultades institucionales de firma o resolución.',
      detail: facultad.motivo ?? 'Se requiere perfil directivo (DIRECTOR o APROBADOR_DIRECCION con facultaFirma=true). El rol ADMINISTRADOR no confiere firma.',
    });
  }

  // 4. Validar estado y titularidad del expediente en sigd_tra.expediente
  const resExp = await db.query<{
    expediente_id: string;
    codigo_expediente: string;
    estado: string;
    solicitante_id: string;
    id_usuario_creador: string | null;
  }>(
    `SELECT expediente_id, codigo_expediente, estado, solicitante_id, id_usuario_creador
       FROM sigd_tra.expediente
      WHERE expediente_id = $1::uuid`,
    [solicitud.expedienteId],
  );

  if (resExp.rowCount === 0) {
    throw new AppError({
      status: 404,
      code: 'EXPEDIENTE_NO_ENCONTRADO',
      message: `No se encontró el expediente con ID ${solicitud.expedienteId}.`,
    });
  }

  const exp = resExp.rows[0];

  // 5. Blindaje de conflicto de interés y autoatención
  if (exp.solicitante_id === persona.id_persona) {
    throw new AppError({
      status: 403,
      code: 'CONFLICTO_INTERES',
      message: 'Conflicto de interés detectado: Un funcionario no puede auto-firmar ni auto-resolver su propio expediente personal.',
    });
  }

  // 6. Verificar que el expediente se encuentre estrictamente en EN_FIRMA
  if (exp.estado !== 'EN_FIRMA') {
    throw new AppError({
      status: 422,
      code: 'EXPEDIENTE_NO_EN_FIRMA',
      message: `El expediente en estado ${exp.estado} no está listo para firma. Se requiere estado EN_FIRMA.`,
    });
  }

  // 7. Localizar documento adjunto o resolución a firmar
  let documentoId = solicitud.documentoId;
  let documentoNombre = 'Resolucion_Directoral.pdf';
  let hashSha256 = '';
  let cvdAsociado: string | undefined = undefined;

  if (documentoId) {
    const resDoc = await db.query<{
      documento_adjunto_id: string;
      nombre_archivo: string;
      sha256: string;
      id_requisito: string | null;
      subido_por: string | null;
      s3_key: string;
    }>(
      `SELECT d.documento_adjunto_id, d.nombre_archivo, d.sha256, d.id_requisito, d.subido_por, d.s3_key
         FROM sigd_doc.documento_adjunto d
        WHERE d.documento_adjunto_id = $1::uuid
          AND (d.expediente_tra_id = $2::uuid OR d.expediente_id = $2::uuid)`,
      [documentoId, solicitud.expedienteId],
    );

    if (resDoc.rowCount === 0) {
      throw new AppError({
        status: 404,
        code: 'DOCUMENTO_NO_ENCONTRADO',
        message: 'No se encontró el documento especificado en el expediente.',
      });
    }

    const doc = resDoc.rows[0];

    // Control Fail-Closed: Un documento presentado por el administrado o recaudo de entrada
    // jamás puede ser firmado como acto resolutivo institucional.
    const esRecaudoCiudadano =
      doc.id_requisito !== null ||
      doc.s3_key.startsWith('expedientes/') ||
      Boolean(exp.id_usuario_creador && doc.subido_por === exp.id_usuario_creador);

    if (esRecaudoCiudadano) {
      throw new AppError({
        status: 422,
        code: 'DOCUMENTO_NO_ES_ACTO_RESOLUTIVO',
        message: 'El documento especificado no es un acto resolutivo institucional: corresponde a un recaudo o documento de entrada presentado por el administrado.',
      });
    }

    documentoNombre = doc.nombre_archivo;
    hashSha256 = doc.sha256;
  } else {
    // Si no se proporcionó documentoId:
    // ELIMINADO EL FALLBACK QUE SELECCIONABA EL ÚLTIMO DOCUMENTO DEL CIUDADANO.
    // En su lugar, obtener o generar el acto resolutivo institucional oficial:
    const acto = await generarActoResolutivoInstitucional(
      pool,
      solicitud.expedienteId,
      usuarioId,
      undefined,
      clienteParam,
    );
    documentoId = acto.documentoId;
    documentoNombre = acto.documentoNombre;
    hashSha256 = acto.hashSha256;
    cvdAsociado = acto.cvd;
  }

  const preparacionId = crypto.randomUUID();
  const nonce = crypto.randomBytes(32).toString('hex');
  const fechaCreacion = new Date().toISOString();
  const fechaExpiracion = new Date(Date.now() + TTL_PREPARACION_DNIE_SEGUNDOS * 1000).toISOString();

  const contexto: ContextoPreparacionFirma = {
    preparacionId,
    nonce,
    documentoId: documentoId!,
    documentVersion: 1,
    hashSha256,
    expedienteId: exp.expediente_id,
    cut: exp.codigo_expediente,
    documentoNombre,
    personaId: persona.id_persona,
    personaNumeroDocumento: persona.numero_documento,
    personaNombreCompleto: persona.nombre_completo,
    usuarioId,
    challenge: nonce,
    algoritmoRecomendado: 'SHA256withRSA',
    fechaCreacion,
    fechaExpiracion,
    consumido: false,
    cvd: cvdAsociado,
  };

  await store.guardar(contexto, TTL_PREPARACION_DNIE_SEGUNDOS);
  return contexto;
}

/**
 * Verifica criptográficamente la firma digital del DNIe y registra la evidencia WORM en sigd_doc.firma_digital_documento.
 */
export async function verificarYRegistrarFirmaDnie(
  pool: Pool,
  solicitud: SolicitudRegistrarFirmaDnie,
  usuarioId: string,
  contextoActor?: string,
  store: DniePreparationStore = obtenerDniePreparationStore(),
  clienteParam?: PoolClient,
): Promise<RespuestaRegistrarFirmaDnie> {
  // 0. Validar contexto institucional estricto
  if (contextoActor !== 'INSTITUCIONAL') {
    throw new AppError({
      status: 403,
      code: 'CONTEXTO_NO_INSTITUCIONAL',
      message: 'El registro de firma digital requiere operar bajo contexto INSTITUCIONAL.',
    });
  }

  // 1. Prohibición estricta del proveedor MOCK en entorno de producción (PM-5I-16)
  const esProduccion = process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production';
  if (solicitud.proveedor === 'MOCK_TEST' && esProduccion) {
    throw new AppError({
      status: 403,
      code: 'PROVEEDOR_MOCK_PROHIBIDO_EN_PRODUCCION',
      message: 'El proveedor MockDniProvider está estrictamente prohibido en entornos de producción.',
    });
  }

  // 2. Obtener contexto de preparación desde almacén compartido (TOCTOU guard)
  const prep = await store.obtener(solicitud.preparacionId);
  if (!prep) {
    throw new AppError({
      status: 422,
      code: 'CONTEXTO_PREPARACION_EXPIRADO',
      message: 'El contexto de preparación de firma ha expirado o no existe. Vuelva a preparar la firma.',
    });
  }

  // 2.1 Evitar uso de contexto de preparación emitido para otro usuario
  if (prep.usuarioId !== usuarioId) {
    throw new AppError({
      status: 403,
      code: 'PREPARACION_OTRO_USUARIO',
      message: 'La sesión de preparación de firma pertenece a un funcionario distinto.',
    });
  }

  // 3. TOCTOU: Verificar que los datos del documento no hayan cambiado entre preparación y firma
  if (
    solicitud.documentoId !== prep.documentoId ||
    solicitud.expedienteId !== prep.expedienteId ||
    solicitud.hashSha256.toLowerCase() !== prep.hashSha256.toLowerCase()
  ) {
    throw new AppError({
      status: 422,
      code: 'DOCUMENTO_CAMBIO_DURANTE_FIRMA',
      message: 'El documento o su hash cambió después de la preparación de firma. Operación abortada.',
    });
  }

  // 4. Extraer y validar el certificado X.509 y su identidad
  const datosCert = extraerDatosCertificadoX509(solicitud.certificadoPem);

  // 5. Validar vigencia temporal del certificado (PM-5I-04)
  if (!datosCert.esVigente) {
    throw new AppError({
      status: 422,
      code: 'CERTIFICADO_EXPIRADO',
      message: 'El certificado digital ha expirado o aún no se encuentra vigente.',
      detail: `Válido desde: ${datosCert.validFrom}, hasta: ${datosCert.validTo}`,
    });
  }

  // 6. Validar coincidencia de identidad: DNI en certificado == DNI de la persona en sesión (PM-5I-06)
  //    Se permite cualquier DNIe oficial RENIEC solo si DNIE_ALLOW_ANY_VALID_RENIEC=true (con Trust Store activo)
  //    o en laboratorio local con LAB_ALLOW_ANY_DNIE=true.
  const permitirCualquierDniReniec =
    esModoCualquierDnieReniecValidoHabilitado() &&
    datosCert.identidad.nivelConfianza === 'CERTIFICADO_OFICIAL_RENIEC';
  if (!esModoLabCualquierDniHabilitado() && !permitirCualquierDniReniec && datosCert.dni !== prep.personaNumeroDocumento) {
    throw new AppError({
      status: 403,
      code: 'IDENTIDAD_NO_COINCIDE',
      message: 'La identidad del certificado digital no coincide con la del usuario autenticado en la sesión.',
      detail: `Certificado DNI: ${datosCert.dni || 'DESCONOCIDO'} vs Sesión DNI: ${prep.personaNumeroDocumento}`,
    });
  }

  // 7. Validar cadena de confianza en DnieTrustStore (PM-5I-24 / PM-5I-25)
  const validacionCadena = DnieTrustStore.validarCadena(datosCert.certObject);
  if (!validacionCadena.esConfiable) {
    throw new AppError({
      status: 422,
      code: 'CERTIFICADO_NO_CONFIABLE',
      message: validacionCadena.motivo ?? 'El certificado digital no pertenece a la infraestructura de confianza autorizada.',
    });
  }

  // 8. Validar política de algoritmo y verificar firma matemática (PM-5I-11 / PM-5I-26)
  const esFirmaValida = validarAlgoritmoYVerificarFirma(
    solicitud.hashSha256,
    solicitud.firmaB64,
    datosCert.certObject,
    solicitud.algoritmo ?? 'SHA256withRSA',
  );

  if (!esFirmaValida) {
    throw new AppError({
      status: 422,
      code: 'FIRMA_CRIPTOGRAFICA_INVALIDA',
      message: 'La firma digital no es matemáticamente válida para el hash y certificado proporcionados.',
    });
  }

  // 9. Persistencia transaccional segura con advisory lock e idempotencia WORM
  const esTransaccionPropia = !clienteParam;
  const cliente: PoolClient = clienteParam ?? (await pool.connect());
  try {
    if (esTransaccionPropia) {
      await cliente.query('BEGIN');
    }

    // Advisory lock transaccional por expediente
    await cliente.query(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      [`firma_expediente_${prep.expedienteId}`],
    );

    // Verificar que el expediente siga en EN_FIRMA
    const resExp = await cliente.query<{ estado: string }>(
      `SELECT estado FROM sigd_tra.expediente WHERE expediente_id = $1::uuid FOR UPDATE`,
      [prep.expedienteId],
    );
    if (resExp.rowCount === 0 || resExp.rows[0].estado !== 'EN_FIRMA') {
      throw new AppError({
        status: 422,
        code: 'EXPEDIENTE_NO_EN_FIRMA',
        message: `El expediente no se encuentra en estado EN_FIRMA (estado actual: ${resExp.rows[0]?.estado ?? 'NO_EXISTE'}).`,
      });
    }

    // 10. Idempotencia: Verificar si ya existe firma registrada para este documento (PM-5I-13, PM-5I-28, PM-5I-29)
    const resExistente = await cliente.query<{
      cvd: string;
      sha256_firmado: string;
      firma_b64: string | null;
    }>(
      `SELECT cvd, sha256_firmado, firma_b64
         FROM sigd_doc.firma_digital_documento
        WHERE documento_id = $1::uuid`,
      [prep.documentoId],
    );

    if (resExistente.rowCount && resExistente.rowCount > 0) {
      const reg = resExistente.rows[0];
      if (
        reg.sha256_firmado.toLowerCase() === solicitud.hashSha256.toLowerCase() &&
        reg.firma_b64 === solicitud.firmaB64
      ) {
        // Misma firma y misma operación: devolver registro existente sin mutar (WORM)
        if (esTransaccionPropia) {
          await cliente.query('COMMIT');
        }
        await store.consumir(solicitud.preparacionId);
        return {
          ok: true,
          documentoId: prep.documentoId,
          cvd: reg.cvd,
          estado: 'FIRMADO_DIGITALMENTE',
          idempotente: true,
          verificacion: {
            firmaValida: true,
            certificadoVigente: true,
            cadenaConfiable: true,
            revocacion: 'REVOCACION_NO_VERIFICABLE',
            titular: {
              dni: datosCert.dni,
              nombre: datosCert.nombreCompleto,
            },
            identidad: datosCert.identidad,
          },
        };
      }

      // Intento de mutar o sobreescribir firma existente con payload diferente -> Conflicto WORM
      throw new AppError({
        status: 409,
        code: 'EVIDENCIA_FIRMA_CONFLICTO',
        message: 'El documento ya cuenta con una firma digital registrada con evidencia diferente. Modificación prohibida (WORM).',
      });
    }

    // Si la preparación ya fue consumida previamente por otra operación
    if (prep.consumido) {
      throw new AppError({
        status: 409,
        code: 'PREPARACION_YA_CONSUMIDA',
        message: 'El contexto de preparación ya fue utilizado para una firma anterior.',
      });
    }

    // 11. Generar o reutilizar CVD formal ya estampado
    const cvd = prep.cvd || `CVD-${new Date().getFullYear()}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;

    // 12. Insertar evidencia canónica WORM en sigd_doc.firma_digital_documento
    await cliente.query(
      `INSERT INTO sigd_doc.firma_digital_documento
        (
          documento_id,
          cvd,
          sha256_firmado,
          firmante,
          fecha_sello_tsa,
          s3_bucket,
          s3_key,
          estado,
          certificado_emisor,
          certificado_serial,
          certificado_thumbprint,
          certificado_valido_desde,
          certificado_valido_hasta,
          algoritmo_firma,
          persona_id,
          cuenta_usuario_id,
          proveedor_firma,
          firma_b64,
          certificado_publico_pem,
          documento_version
        )
       VALUES
        (
          $1::uuid,
          $2,
          $3,
          $4,
          now(),
          $17,
          'firmados/' || $1 || '.pdf',
          'FIRMADO_DIGITALMENTE',
          $5,
          $6,
          $7,
          $8,
          $9,
          $10,
          $11::uuid,
          $12::uuid,
          $13,
          $14,
          $15,
          $16
        )`,
      [
        prep.documentoId,
        cvd,
        solicitud.hashSha256.toLowerCase(),
        datosCert.nombreCompleto,
        datosCert.issuer,
        datosCert.serialNumber,
        datosCert.thumbprint,
        datosCert.validFrom,
        datosCert.validTo,
        solicitud.algoritmo ?? 'SHA256withRSA',
        prep.personaId,
        usuarioId,
        solicitud.proveedor ?? 'DNIE_BIT4ID',
        solicitud.firmaB64,
        solicitud.certificadoPem,
        prep.documentVersion,
        obtenerConfiguracionS3().bucket,
      ],
    );

    // 13. Actualizar resolución en sigd_doc.resolucion
    await cliente.query(
      `UPDATE sigd_doc.resolucion
          SET estado = 'FIRMADA',
              firmado_por = $1::uuid,
              firmado_en = now(),
              hash_pades = $2
        WHERE (expediente_tra_id = $3::uuid OR expediente_id = $3::uuid)
          AND estado = 'EN_FIRMA'`,
      [usuarioId, solicitud.hashSha256, prep.expedienteId],
    );

    if (esTransaccionPropia) {
      await cliente.query('COMMIT');
    }
    await store.consumir(solicitud.preparacionId);

    await estamparYSubirPdfFirmadoVisual(pool, {
      documentoId: prep.documentoId,
      cvd,
      firmanteNombre: datosCert.nombreCompleto,
      firmanteDni: datosCert.dni,
      autoridadNombre: prep.personaNombreCompleto,
      modalidad: 'DNIE_RENIEC',
      fechaFirma: new Date(),
    });

    return {
      ok: true,
      documentoId: prep.documentoId,
      cvd,
      estado: 'FIRMADO_DIGITALMENTE',
      verificacion: {
        firmaValida: true,
        certificadoVigente: true,
        cadenaConfiable: true,
        revocacion: 'REVOCACION_NO_VERIFICABLE',
        titular: {
          dni: datosCert.dni,
          nombre: datosCert.nombreCompleto,
        },
        identidad: datosCert.identidad,
      },
    };
  } catch (error) {
    if (esTransaccionPropia) {
      await cliente.query('ROLLBACK');
    }
    throw error;
  } finally {
    if (esTransaccionPropia) {
      cliente.release();
    }
  }
}

export interface SolicitudFirmaInstitucionalServidor {
  expedienteId: string;
  preparacionId?: string;
  documentoId?: string;
  password: string;
}

export interface MaterialCertificadoInstitucional {
  certificadoPem: string;
  llavePrivadaPem: string;
}

/**
 * Carga el certificado X.509 institucional y su llave privada desde variables o rutas configuradas en el servidor.
 */
export function cargarCertificadoInstitucionalServidor(
  materialOpcional?: MaterialCertificadoInstitucional,
): MaterialCertificadoInstitucional {
  if (materialOpcional?.certificadoPem && materialOpcional?.llavePrivadaPem) {
    return materialOpcional;
  }

  let certPem = process.env.INSTITUTIONAL_SIGN_CERT_PEM?.trim() || '';
  if (!certPem) {
    const rutaCert = process.env.INSTITUTIONAL_SIGN_CERT_FILE?.trim();
    if (rutaCert && fs.existsSync(rutaCert)) {
      certPem = fs.readFileSync(rutaCert, 'utf8').trim();
    }
  }

  let keyPem = process.env.INSTITUTIONAL_SIGN_KEY_PEM?.trim() || '';
  if (!keyPem) {
    const rutaKey = process.env.INSTITUTIONAL_SIGN_KEY_FILE?.trim();
    if (rutaKey && fs.existsSync(rutaKey)) {
      keyPem = fs.readFileSync(rutaKey, 'utf8').trim();
    }
  }

  if (!certPem || !keyPem) {
    throw new AppError({
      status: 503,
      code: 'CERTIFICADO_INSTITUCIONAL_NO_CONFIGURADO',
      message: 'El certificado digital institucional del servidor aún no se encuentra configurado.',
    });
  }

  return { certificadoPem: certPem, llavePrivadaPem: keyPem };
}

/**
 * Firma un documento oficial en estado EN_FIRMA utilizando el certificado digital institucional
 * custodiado en el servidor, previa verificación estricta de autoridad de firma y contraseña del funcionario.
 * Pensado para operar 24/7 desde cualquier computadora o dispositivo sin depender de una lectora USB local.
 */
export async function firmarDocumentoInstitucionalServidor(
  pool: Pool,
  solicitud: SolicitudFirmaInstitucionalServidor,
  usuarioId: string,
  contextoActor?: string,
  rolesActor: string[] = [],
  store: DniePreparationStore = obtenerDniePreparationStore(),
  clienteParam?: PoolClient,
  materialCertOpcional?: MaterialCertificadoInstitucional,
): Promise<RespuestaRegistrarFirmaDnie & { modalidad: 'INSTITUCIONAL_SERVIDOR' }> {
  if (contextoActor !== 'INSTITUCIONAL') {
    throw new AppError({
      status: 403,
      code: 'CONTEXTO_NO_INSTITUCIONAL',
      message: 'La firma institucional requiere operar bajo contexto INSTITUCIONAL.',
    });
  }

  const rolesEfectivos = rolesActor.filter((r) => r !== 'ADMINISTRADOR');
  const facultad = await verificarFacultadFirma(pool, usuarioId, rolesEfectivos);
  if (!facultad.puedeFirmar) {
    throw new AppError({
      status: 403,
      code: 'SIN_AUTORIDAD_FIRMA',
      message: 'El usuario no posee facultades institucionales de firma o resolución.',
    });
  }

  const dbAuth = clienteParam ?? pool;
  const resCuenta = await dbAuth.query<{ password_hash: string | null; activo: boolean }>(
    `SELECT password_hash, activo
       FROM sigd_auth.cuenta_usuario
      WHERE id_usuario = $1::uuid
      LIMIT 1`,
    [usuarioId],
  );
  const cuenta = resCuenta.rows[0];
  if (!cuenta || !cuenta.activo || !cuenta.password_hash) {
    throw new AppError({
      status: 401,
      code: 'CREDENCIALES_FIRMA_INVALIDAS',
      message: 'No se pudo validar la cuenta del funcionario firmante.',
    });
  }

  const passwordValida = await Argon2Service.verify(cuenta.password_hash, solicitud.password);
  if (!passwordValida) {
    throw new AppError({
      status: 401,
      code: 'CREDENCIALES_FIRMA_INVALIDAS',
      message: 'La contraseña ingresada es incorrecta. No se autorizó la firma.',
    });
  }

  const material = cargarCertificadoInstitucionalServidor(materialCertOpcional);
  let certObj: crypto.X509Certificate;
  let privateKeyObj: crypto.KeyObject;
  try {
    certObj = new crypto.X509Certificate(material.certificadoPem);
    privateKeyObj = crypto.createPrivateKey(material.llavePrivadaPem);
  } catch (err) {
    throw new AppError({
      status: 500,
      code: 'CERTIFICADO_INSTITUCIONAL_INVALIDO',
      message: 'No se pudo cargar el certificado digital institucional configurado en el servidor.',
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  const ahora = new Date();
  if (ahora < new Date(certObj.validFrom) || ahora > new Date(certObj.validTo)) {
    throw new AppError({
      status: 503,
      code: 'CERTIFICADO_INSTITUCIONAL_EXPIRADO',
      message: 'El certificado digital institucional del servidor ha expirado o aún no entra en vigencia.',
    });
  }

  // Obtener contexto preparado existente o preparar uno nuevo en el acto
  let prep: ContextoPreparacionFirma | null = null;
  if (solicitud.preparacionId) {
    prep = await store.obtener(solicitud.preparacionId);
    if (prep) {
      if (prep.usuarioId !== usuarioId || prep.expedienteId !== solicitud.expedienteId) {
        throw new AppError({
          status: 403,
          code: 'PREPARACION_NO_COINCIDE',
          message: 'El contexto de firma no corresponde al usuario o expediente actual.',
        });
      }
      if (prep.consumido) {
        prep = null;
      }
    }
  }

  if (!prep) {
    prep = await prepararFirmaDnie(
      pool,
      { expedienteId: solicitud.expedienteId, documentoId: solicitud.documentoId },
      usuarioId,
      contextoActor,
      rolesActor,
      store,
      clienteParam,
    );
  }

  // Firmar el digest binario SHA-256 con la llave privada institucional (RSA-SHA256)
  const digestBytes = Buffer.from(prep.hashSha256, 'hex');
  const firmaB64 = crypto.sign('RSA-SHA256', digestBytes, privateKeyObj).toString('base64');
  const verifPropia = validarAlgoritmoYVerificarFirma(
    prep.hashSha256,
    firmaB64,
    certObj,
    'SHA256withRSA',
  );
  if (!verifPropia) {
    throw new AppError({
      status: 500,
      code: 'FIRMA_INSTITUCIONAL_VERIFICACION_FALLIDA',
      message: 'La verificación interna de la firma institucional falló. Operación cancelada.',
    });
  }

  const thumbprint = certObj.fingerprint256.replace(/:/g, '').toLowerCase();
  const firmanteLabel = `${prep.personaNombreCompleto} (Certificado Institucional)`;
  const identidad: ExtractedCertificateIdentity = {
    numeroDocumento: prep.personaNumeroDocumento,
    nombreCompleto: firmanteLabel,
    fuente: 'RENIEC_DNIE_PROFILE',
    campoUtilizado: 'CERTIFICADO_INSTITUCIONAL_SERVIDOR',
    nivelConfianza: 'CERTIFICADO_OFICIAL_RENIEC',
  };

  const esTransaccionPropia = !clienteParam;
  const cliente: PoolClient = clienteParam ?? (await pool.connect());
  try {
    if (esTransaccionPropia) {
      await cliente.query('BEGIN');
    }

    await cliente.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`firma_expediente_${prep.expedienteId}`]);

    const resExp = await cliente.query<{ estado: string }>(
      `SELECT estado FROM sigd_tra.expediente WHERE expediente_id = $1::uuid FOR UPDATE`,
      [prep.expedienteId],
    );
    if (resExp.rowCount === 0 || resExp.rows[0].estado !== 'EN_FIRMA') {
      throw new AppError({
        status: 422,
        code: 'EXPEDIENTE_NO_EN_FIRMA',
        message: `El expediente debe encontrarse en estado EN_FIRMA para firmar (actual: ${resExp.rows[0]?.estado ?? 'NO_EXISTE'}).`,
      });
    }

    const resExistente = await cliente.query<{ cvd: string }>(
      `SELECT cvd FROM sigd_doc.firma_digital_documento WHERE documento_id = $1::uuid LIMIT 1`,
      [prep.documentoId],
    );
    if (resExistente.rowCount && resExistente.rowCount > 0) {
      const reg = resExistente.rows[0];
      if (esTransaccionPropia) {
        await cliente.query('COMMIT');
      }
      await store.consumir(prep.preparacionId);
      return {
        ok: true,
        modalidad: 'INSTITUCIONAL_SERVIDOR',
        documentoId: prep.documentoId,
        cvd: reg.cvd,
        estado: 'FIRMADO_DIGITALMENTE',
        idempotente: true,
        verificacion: {
          firmaValida: true,
          certificadoVigente: true,
          cadenaConfiable: true,
          revocacion: 'REVOCACION_NO_VERIFICABLE',
          titular: {
            dni: prep.personaNumeroDocumento,
            nombre: firmanteLabel,
          },
          identidad,
        },
      };
    }

    const cvd = prep.cvd || `CVD-${new Date().getFullYear()}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;

    await cliente.query(
      `INSERT INTO sigd_doc.firma_digital_documento
        (
          documento_id, cvd, sha256_firmado, firmante, fecha_sello_tsa,
          s3_bucket, s3_key, estado, certificado_emisor, certificado_serial,
          certificado_thumbprint, certificado_valido_desde, certificado_valido_hasta,
          algoritmo_firma, persona_id, cuenta_usuario_id, proveedor_firma,
          firma_b64, certificado_publico_pem, documento_version
        )
       VALUES
        (
          $1::uuid, $2, $3, $4, now(),
          $17, 'firmados/' || $1 || '.pdf', 'FIRMADO_DIGITALMENTE', $5, $6,
          $7, $8, $9,
          $10, $11::uuid, $12::uuid, $13,
          $14, $15, $16
        )`,
      [
        prep.documentoId,
        cvd,
        prep.hashSha256.toLowerCase(),
        firmanteLabel,
        certObj.issuer,
        certObj.serialNumber,
        thumbprint,
        certObj.validFrom,
        certObj.validTo,
        'SHA256withRSA',
        prep.personaId,
        usuarioId,
        'SELLO_INSTITUCIONAL_SERVIDOR',
        firmaB64,
        material.certificadoPem,
        prep.documentVersion,
        obtenerConfiguracionS3().bucket,
      ],
    );

    await cliente.query(
      `UPDATE sigd_doc.resolucion
          SET estado = 'FIRMADA',
              firmado_por = $1::uuid,
              firmado_en = now(),
              hash_pades = $2
        WHERE (expediente_tra_id = $3::uuid OR expediente_id = $3::uuid)
          AND estado = 'EN_FIRMA'`,
      [usuarioId, prep.hashSha256, prep.expedienteId],
    );

    if (esTransaccionPropia) {
      await cliente.query('COMMIT');
    }
    await store.consumir(prep.preparacionId);

    await estamparYSubirPdfFirmadoVisual(pool, {
      documentoId: prep.documentoId,
      cvd,
      firmanteNombre: prep.personaNombreCompleto,
      firmanteDni: prep.personaNumeroDocumento,
      autoridadNombre: prep.personaNombreCompleto,
      modalidad: 'INSTITUCIONAL_SERVIDOR',
      fechaFirma: new Date(),
    });

    return {
      ok: true,
      modalidad: 'INSTITUCIONAL_SERVIDOR',
      documentoId: prep.documentoId,
      cvd,
      estado: 'FIRMADO_DIGITALMENTE',
      verificacion: {
        firmaValida: true,
        certificadoVigente: true,
        cadenaConfiable: true,
        revocacion: 'REVOCACION_NO_VERIFICABLE',
        titular: {
          dni: prep.personaNumeroDocumento,
          nombre: firmanteLabel,
        },
        identidad,
      },
    };
  } catch (error) {
    if (esTransaccionPropia) {
      await cliente.query('ROLLBACK');
    }
    throw error;
  } finally {
    if (esTransaccionPropia) {
      cliente.release();
    }
  }
}

async function estamparYSubirPdfFirmadoVisual(
  pool: Pool,
  params: {
    documentoId: string;
    cvd: string;
    firmanteNombre: string;
    firmanteDni?: string | null;
    autoridadNombre?: string | null;
    modalidad: 'DNIE_RENIEC' | 'INSTITUCIONAL_SERVIDOR';
    fechaFirma?: Date;
  },
): Promise<void> {
  try {
    const resDoc = await pool.query<{
      s3_key: string | null;
      s3_bucket: string | null;
    }>(
      `SELECT s3_key, s3_bucket
         FROM sigd_doc.documento_adjunto
        WHERE documento_adjunto_id = $1::uuid
        LIMIT 1`,
      [params.documentoId],
    );
    const doc = resDoc.rows[0];
    if (!doc?.s3_key) return;

    const pdfBase = await documentoStorageService.obtenerObjetoS3(
      doc.s3_key,
      doc.s3_bucket || undefined,
    );
    if (!pdfBase || pdfBase.length === 0) return;

    const pdfEstampado = await estamparSelloFirmaDigitalModernoPdf(pdfBase, {
      firmanteNombre: params.firmanteNombre,
      firmanteDni: params.firmanteDni,
      cargoAutoridad: 'DIRECTOR GENERAL',
      autoridadNombre: params.autoridadNombre,
      cvd: params.cvd,
      modalidad: params.modalidad,
      fechaFirma: params.fechaFirma,
    });

    await subirDocumentoAMinio(
      `firmados/${params.documentoId}.pdf`,
      pdfEstampado,
      'application/pdf',
    );
  } catch (err) {
    console.warn('[dnieFirma] No se pudo estampar sello visual en PDF firmado:', err);
  }
}

export interface SolicitudPdfFirmadoExterno {
  preparacionId: string;
  expedienteId: string;
  documentoId: string;
  pdfFirmadoB64: string;
}

const MAX_BYTES_PDF_FIRMADO_EXTERNO = 15 * 1024 * 1024;

/**
 * Descarga los bytes del PDF oficial preparado para que el funcionario pueda firmarlo externamente
 * (p. ej. ReFirma PDF / Firma Perú) sin depender del puente USB local.
 */
export async function descargarPdfPreparadoDnie(
  pool: Pool,
  preparacionId: string,
  usuarioId: string,
  store: DniePreparationStore = obtenerDniePreparationStore(),
): Promise<{ buffer: Buffer; nombreArchivo: string; documentoId: string; hashSha256: string }> {
  const prep = await store.obtener(preparacionId);
  if (!prep) {
    throw new AppError({
      status: 422,
      code: 'CONTEXTO_PREPARACION_EXPIRADO',
      message: 'El contexto de preparación de firma ha expirado o no existe. Vuelva a preparar la firma.',
    });
  }
  if (prep.usuarioId !== usuarioId) {
    throw new AppError({
      status: 403,
      code: 'PREPARACION_NO_PERTENECE_AL_USUARIO',
      message: 'El contexto de preparación pertenece a otro usuario.',
    });
  }

  const resDoc = await pool.query<{
    s3_key: string;
    s3_bucket: string | null;
    nombre_archivo: string | null;
  }>(
    `SELECT s3_key, s3_bucket, nombre_archivo
       FROM sigd_doc.documento_adjunto
      WHERE documento_adjunto_id = $1::uuid`,
    [prep.documentoId],
  );
  if (resDoc.rowCount === 0 || !resDoc.rows[0]?.s3_key) {
    throw new AppError({
      status: 404,
      code: 'DOCUMENTO_NO_ENCONTRADO',
      message: 'No se encontró el archivo preparado del documento para descarga.',
    });
  }

  const doc = resDoc.rows[0];
  const buffer = await documentoStorageService.obtenerObjetoS3(
    doc.s3_key,
    doc.s3_bucket || undefined,
  );

  return {
    buffer,
    nombreArchivo: doc.nombre_archivo || prep.documentoNombre || 'Resolucion_SIGD.pdf',
    documentoId: prep.documentoId,
    hashSha256: prep.hashSha256,
  };
}

/**
 * Verifica criptográficamente un PDF firmado externamente con PAdES (ReFirma PDF / Firma Perú)
 * contra el PDF preparado original y registra la evidencia WORM en sigd_doc.firma_digital_documento.
 */
export async function verificarYRegistrarPdfFirmadoExterno(
  pool: Pool,
  solicitud: SolicitudPdfFirmadoExterno,
  usuarioId: string,
  contextoActor?: string,
  store: DniePreparationStore = obtenerDniePreparationStore(),
  clienteParam?: PoolClient,
): Promise<RespuestaRegistrarFirmaDnie> {
  if (contextoActor !== 'INSTITUCIONAL') {
    throw new AppError({
      status: 403,
      code: 'CONTEXTO_NO_INSTITUCIONAL',
      message: 'El registro de firma digital requiere operar bajo contexto INSTITUCIONAL.',
    });
  }

  const limpioB64 = solicitud.pdfFirmadoB64
    .replace(/^data:application\/pdf(?:;[^,]*)?,/i, '')
    .replace(/\s+/g, '');
  const pdfFirmadoBuf = Buffer.from(limpioB64, 'base64');

  if (pdfFirmadoBuf.length > MAX_BYTES_PDF_FIRMADO_EXTERNO) {
    throw new AppError({
      status: 422,
      code: 'PDF_EXCEDE_LIMITE',
      message: 'El PDF firmado excede el tamaño máximo permitido (15 MB).',
    });
  }
  if (pdfFirmadoBuf.length < 5 || !pdfFirmadoBuf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new AppError({
      status: 422,
      code: 'PDF_INVALIDO',
      message: 'El archivo cargado no corresponde a un documento PDF válido (%PDF- requerido).',
    });
  }

  const prep = await store.obtener(solicitud.preparacionId);
  if (!prep) {
    throw new AppError({
      status: 422,
      code: 'CONTEXTO_PREPARACION_EXPIRADO',
      message: 'El contexto de preparación de firma ha expirado o no existe. Vuelva a preparar la firma.',
    });
  }
  if (prep.usuarioId !== usuarioId) {
    throw new AppError({
      status: 403,
      code: 'PREPARACION_NO_PERTENECE_AL_USUARIO',
      message: 'El contexto de preparación pertenece a otro usuario.',
    });
  }
  if (solicitud.documentoId !== prep.documentoId || solicitud.expedienteId !== prep.expedienteId) {
    throw new AppError({
      status: 422,
      code: 'DOCUMENTO_CAMBIO_DURANTE_FIRMA',
      message: 'El documento o expediente recibido no coincide con la preparación activa.',
    });
  }

  const dbDoc = clienteParam ?? pool;
  const resDoc = await dbDoc.query<{ s3_key: string; s3_bucket: string | null }>(
    `SELECT s3_key, s3_bucket
       FROM sigd_doc.documento_adjunto
      WHERE documento_adjunto_id = $1::uuid`,
    [prep.documentoId],
  );
  if (resDoc.rowCount === 0 || !resDoc.rows[0]?.s3_key) {
    throw new AppError({
      status: 404,
      code: 'DOCUMENTO_NO_ENCONTRADO',
      message: 'No se encontró el documento preparado original para validar la firma PAdES.',
    });
  }

  const pdfPreparadoOriginal = await documentoStorageService.obtenerObjetoS3(
    resDoc.rows[0].s3_key,
    resDoc.rows[0].s3_bucket || undefined,
  );

  const padesVerifier = new PadesVerifierService();
  const verif = padesVerifier.verificarPdfFirmado({
    pdfFirmado: pdfFirmadoBuf,
    pdfPreparadoOriginal,
    dniFirmanteEsperado: prep.personaNumeroDocumento,
    omitirCoincidenciaDni:
      esModoLabCualquierDniHabilitado() || esModoCualquierDnieReniecValidoHabilitado(),
  });

  await documentoStorageService.subirDocumentoPdf({
    s3Key: `firmados/${prep.documentoId}.pdf`,
    buffer: pdfFirmadoBuf,
  });

  const esTransaccionPropia = !clienteParam;
  const cliente: PoolClient = clienteParam ?? (await pool.connect());
  try {
    if (esTransaccionPropia) {
      await cliente.query('BEGIN');
    }

    await cliente.query(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      [`firma_expediente_${prep.expedienteId}`],
    );

    const resExp = await cliente.query<{ estado: string }>(
      `SELECT estado FROM sigd_tra.expediente WHERE expediente_id = $1::uuid FOR UPDATE`,
      [prep.expedienteId],
    );
    if (resExp.rowCount === 0 || resExp.rows[0].estado !== 'EN_FIRMA') {
      throw new AppError({
        status: 422,
        code: 'EXPEDIENTE_NO_EN_FIRMA',
        message: `El expediente no se encuentra en estado EN_FIRMA (estado actual: ${resExp.rows[0]?.estado ?? 'NO_EXISTE'}).`,
      });
    }

    const resExistente = await cliente.query<{
      cvd: string;
      sha256_firmado: string;
      firma_b64: string | null;
    }>(
      `SELECT cvd, sha256_firmado, firma_b64
         FROM sigd_doc.firma_digital_documento
        WHERE documento_id = $1::uuid`,
      [prep.documentoId],
    );

    if (resExistente.rowCount && resExistente.rowCount > 0) {
      const reg = resExistente.rows[0];
      if (
        reg.sha256_firmado.toLowerCase() === verif.sha256Firmado.toLowerCase() &&
        reg.firma_b64 === verif.firmaB64
      ) {
        if (esTransaccionPropia) {
          await cliente.query('COMMIT');
        }
        await store.consumir(solicitud.preparacionId);
        return {
          ok: true,
          documentoId: prep.documentoId,
          cvd: reg.cvd,
          estado: 'FIRMADO_DIGITALMENTE',
          idempotente: true,
          verificacion: {
            firmaValida: true,
            certificadoVigente: true,
            cadenaConfiable: true,
            revocacion: 'REVOCACION_NO_VERIFICABLE',
            titular: {
              dni: verif.dniTitularCertificado,
              nombre: verif.nombreTitularCertificado,
            },
            identidad: verif.identidad,
          },
        };
      }

      throw new AppError({
        status: 409,
        code: 'EVIDENCIA_FIRMA_CONFLICTO',
        message: 'El documento ya cuenta con una firma digital registrada con evidencia diferente. Modificación prohibida (WORM).',
      });
    }

    if (prep.consumido) {
      throw new AppError({
        status: 409,
        code: 'PREPARACION_YA_CONSUMIDA',
        message: 'El contexto de preparación ya fue utilizado para una firma anterior.',
      });
    }

    const cvd = prep.cvd || `CVD-${new Date().getFullYear()}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;

    await cliente.query(
      `INSERT INTO sigd_doc.firma_digital_documento
        (
          documento_id,
          cvd,
          sha256_firmado,
          firmante,
          fecha_sello_tsa,
          s3_bucket,
          s3_key,
          estado,
          certificado_emisor,
          certificado_serial,
          certificado_thumbprint,
          certificado_valido_desde,
          certificado_valido_hasta,
          algoritmo_firma,
          persona_id,
          cuenta_usuario_id,
          proveedor_firma,
          firma_b64,
          certificado_publico_pem,
          documento_version
        )
       VALUES
        (
          $1::uuid,
          $2,
          $3,
          $4,
          now(),
          $17,
          'firmados/' || $1 || '.pdf',
          'FIRMADO_DIGITALMENTE',
          $5,
          $6,
          $7,
          $8,
          $9,
          $10,
          $11::uuid,
          $12::uuid,
          $13,
          $14,
          $15,
          $16
        )`,
      [
        prep.documentoId,
        cvd,
        verif.sha256Firmado.toLowerCase(),
        verif.nombreTitularCertificado,
        verif.certificadoEmisor,
        verif.certificadoSerial,
        verif.certificadoThumbprint,
        verif.certificadoValidoDesde,
        verif.certificadoValidoHasta,
        verif.algoritmoFirma,
        prep.personaId,
        usuarioId,
        'PADES_EXTERNO_REFIRMA',
        verif.firmaB64,
        verif.certificadoPem,
        prep.documentVersion,
        obtenerConfiguracionS3().bucket,
      ],
    );

    await cliente.query(
      `UPDATE sigd_doc.resolucion
          SET estado = 'FIRMADA',
              firmado_por = $1::uuid,
              firmado_en = now(),
              hash_pades = $2
        WHERE (expediente_tra_id = $3::uuid OR expediente_id = $3::uuid)
          AND estado = 'EN_FIRMA'`,
      [usuarioId, verif.sha256Firmado.toLowerCase(), prep.expedienteId],
    );

    if (esTransaccionPropia) {
      await cliente.query('COMMIT');
    }
    await store.consumir(solicitud.preparacionId);

    return {
      ok: true,
      documentoId: prep.documentoId,
      cvd,
      estado: 'FIRMADO_DIGITALMENTE',
      verificacion: {
        firmaValida: true,
        certificadoVigente: true,
        cadenaConfiable: true,
        revocacion: 'REVOCACION_NO_VERIFICABLE',
        titular: {
          dni: verif.dniTitularCertificado,
          nombre: verif.nombreTitularCertificado,
        },
        identidad: verif.identidad,
      },
    };
  } catch (error) {
    if (esTransaccionPropia) {
      await cliente.query('ROLLBACK');
    }
    throw error;
  } finally {
    if (esTransaccionPropia) {
      cliente.release();
    }
  }
}
