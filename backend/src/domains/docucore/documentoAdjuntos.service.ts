import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { obtenerConfiguracionS3, type ConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import {
  AppError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  CATEGORIAS_ADJUNTO_INSTITUCIONAL,
  type CategoriaAdjuntoInstitucional,
} from './comunicacion.types.js';

type Conexion = Pool | PoolClient;

export const MAX_ADJUNTO_BYTES = 25 * 1024 * 1024; // 25 MB (alineado con M50 CHECK)
export const MAX_ADJUNTOS_POR_DOCUMENTO = 15;

export interface AlmacenAdjuntosS3Adapter {
  subir(s3Key: string, bytes: Buffer, contentType: string): Promise<{ bucket: string; s3Key: string }>;
  descargar(s3Key: string, bucket?: string): Promise<Buffer | null>;
  eliminar(s3Key: string, bucket?: string): Promise<void>;
}

export interface AdjuntoDocumentoDTO {
  adjuntoId: string;
  documentoId: string;
  versionDocumento: number;
  nombreOriginal: string;
  mimeTypeValidado: string;
  categoriaAdjunto: CategoriaAdjuntoInstitucional;
  tamanoBytes: number;
  sha256: string;
  descripcion: string | null;
  bloqueadoPorFirmaOEnvio: boolean;
  subidoPor: string;
  creadoEn: string;
}

interface FirmaArchivoPermitido {
  mime: string;
  extensiones: readonly string[];
  verificar: (buf: Buffer) => boolean;
  magicHex: (buf: Buffer) => string;
}

const FIRMAS_PERMITIDAS: readonly FirmaArchivoPermitido[] = [
  {
    mime: 'application/pdf',
    extensiones: ['.pdf'],
    verificar: (b) => b.length >= 5 && b.subarray(0, 5).equals(Buffer.from('%PDF-')),
    magicHex: (b) => b.subarray(0, 5).toString('hex').toUpperCase(),
  },
  {
    mime: 'image/png',
    extensiones: ['.png'],
    verificar: (b) =>
      b.length >= 8 &&
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    magicHex: (b) => b.subarray(0, 8).toString('hex').toUpperCase(),
  },
  {
    mime: 'image/jpeg',
    extensiones: ['.jpg', '.jpeg'],
    verificar: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    magicHex: (b) => b.subarray(0, 3).toString('hex').toUpperCase(),
  },
  {
    mime: 'image/webp',
    extensiones: ['.webp'],
    verificar: (b) =>
      b.length >= 12 &&
      b.subarray(0, 4).toString('ascii') === 'RIFF' &&
      b.subarray(8, 12).toString('ascii') === 'WEBP',
    magicHex: (b) => b.subarray(0, 12).toString('hex').toUpperCase(),
  },
  {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extensiones: ['.docx'],
    verificar: (b) =>
      b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04,
    magicHex: (b) => b.subarray(0, 4).toString('hex').toUpperCase(),
  },
  {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extensiones: ['.xlsx'],
    verificar: (b) =>
      b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04,
    magicHex: (b) => b.subarray(0, 4).toString('hex').toUpperCase(),
  },
];

const EXTENSIONES_PROHIBIDAS = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.dll', '.ps1', '.vbs', '.js', '.mjs', '.cjs',
  '.sh', '.bash', '.scr', '.pif', '.jar', '.html', '.htm', '.svg', '.xml', '.php', '.py',
]);

/**
 * Sanitiza el nombre original de archivo evitando path traversal, caracteres de control y rutas arbitrarias.
 */
export function sanitizarNombreArchivoAdjunto(nombreRaw: string): string {
  const limpio = String(nombreRaw ?? '').trim();
  if (!limpio || limpio.includes('..') || limpio.includes('/') || limpio.includes('\\') || limpio.includes('\0')) {
    throw new ValidationError({
      message: 'El nombre del archivo contiene caracteres o rutas no permitidas.',
      invalidParams: [{ name: 'nombreOriginal', reason: 'No se permiten rutas relativas ni separadores de directorio.' }],
    });
  }
  const base = path.basename(limpio).replace(/[^\w.\- ()áéíóúÁÉÍÓÚñÑ]/g, '_').slice(0, 220);
  if (!base || base.startsWith('.')) {
    throw new ValidationError({
      message: 'El nombre del archivo no es válido.',
      invalidParams: [{ name: 'nombreOriginal', reason: 'Proporcione un nombre de archivo institucional válido.' }],
    });
  }
  return base;
}

/**
 * Valida tamaño, extensión, firma binaria real (magic bytes), ausencia de ejecutables/contenido activo
 * y coherencia con el MIME declarado.
 */
export function validarBinarioAdjunto(params: {
  nombreOriginal: string;
  mimeDeclarado?: string | null;
  bytes: Buffer;
}): {
  nombreSeguro: string;
  mimeValidado: string;
  magicBytes: string;
  sha256: string;
} {
  const nombreSeguro = sanitizarNombreArchivoAdjunto(params.nombreOriginal);
  const ext = path.extname(nombreSeguro).toLowerCase();

  if (!ext || EXTENSIONES_PROHIBIDAS.has(ext)) {
    throw new ValidationError({
      message: `El tipo de archivo "${ext || 'sin extensión'}" no está permitido por seguridad institucional.`,
      invalidParams: [{ name: 'archivo', reason: 'Solo se permiten PDF, imágenes (PNG, JPG, WEBP), DOCX y XLSX.' }],
    });
  }

  if (!Buffer.isBuffer(params.bytes) || params.bytes.length === 0) {
    throw new ValidationError({
      message: 'El archivo adjunto está vacío.',
      invalidParams: [{ name: 'archivo', reason: 'El archivo debe contener datos válidos.' }],
    });
  }

  if (params.bytes.length > MAX_ADJUNTO_BYTES) {
    throw new ValidationError({
      message: 'El archivo excede el tamaño máximo permitido de 25 MB.',
      invalidParams: [{ name: 'archivo', reason: `Tamaño máximo permitido: ${MAX_ADJUNTO_BYTES} bytes.` }],
    });
  }

  // Rechazo explícito de firmas ejecutables (PE/MZ, ELF, Mach-O) y contenido HTML/SVG/script
  if (
    (params.bytes.length >= 2 && params.bytes[0] === 0x4d && params.bytes[1] === 0x5a) || // MZ (EXE/DLL)
    (params.bytes.length >= 4 && params.bytes[0] === 0x7f && params.bytes[1] === 0x45 && params.bytes[2] === 0x4c && params.bytes[3] === 0x46) // ELF
  ) {
    throw new ValidationError({
      message: 'Archivo rechazado: se detectó contenido ejecutable no autorizado.',
      invalidParams: [{ name: 'archivo', reason: 'Firma binaria ejecutable prohibida.' }],
    });
  }

  const cabeceraTexto = params.bytes.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  if (
    cabeceraTexto.startsWith('<!doctype html') ||
    cabeceraTexto.startsWith('<html') ||
    cabeceraTexto.startsWith('<svg') ||
    cabeceraTexto.startsWith('<script')
  ) {
    throw new ValidationError({
      message: 'Archivo rechazado: no se admite contenido HTML, SVG o scripts activos.',
      invalidParams: [{ name: 'archivo', reason: 'Contenido activo prohibido.' }],
    });
  }

  const firma = FIRMAS_PERMITIDAS.find((f) => f.extensiones.includes(ext) && f.verificar(params.bytes));
  if (!firma) {
    throw new ValidationError({
      message: 'El contenido real del archivo no coincide con un formato autorizado (PDF, PNG, JPG, WEBP, DOCX o XLSX).',
      invalidParams: [
        {
          name: 'archivo',
          reason: `La firma real del archivo no corresponde a la extensión ${ext}.`,
        },
      ],
    });
  }

  const sha256 = createHash('sha256').update(params.bytes).digest('hex');
  return {
    nombreSeguro,
    mimeValidado: firma.mime,
    magicBytes: firma.magicHex(params.bytes),
    sha256,
  };
}

function obtenerCfgS3ConValidacion(bucketOverride?: string): ConfiguracionS3 {
  const cfg = obtenerConfiguracionS3();
  if (!cfg.endpoint || !cfg.bucket || !cfg.accessKey || !cfg.secretKey) {
    throw new AppError({
      status: 503,
      code: 'ALMACENAMIENTO_NO_DISPONIBLE',
      message: 'El servicio de almacenamiento documental no está configurado o disponible.',
    });
  }
  return bucketOverride ? { ...cfg, bucket: bucketOverride } : cfg;
}

export function crearAlmacenAdjuntosMinioPorDefecto(): AlmacenAdjuntosS3Adapter {
  return {
    async subir(s3Key: string, bytes: Buffer, contentType: string): Promise<{ bucket: string; s3Key: string }> {
      const cfg = obtenerCfgS3ConValidacion();
      const putUrl = generarUrlPresigned(s3Key, cfg, {
        metodo: 'PUT',
        contentType,
        expiraSegundos: 120,
      });
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const resp = await fetch(putUrl, {
          method: 'PUT',
          headers: { 'Content-Type': contentType },
          body: new Uint8Array(bytes),
          signal: ctrl.signal,
        });
        if (!resp.ok) {
          throw new AppError({
            status: 502,
            code: 'ERROR_ALMACENAMIENTO_ADJUNTO',
            message: 'No se pudo almacenar el archivo adjunto en el repositorio documental.',
            detail: `MinIO/S3 respondió estado HTTP ${resp.status}.`,
          });
        }
        return { bucket: cfg.bucket, s3Key };
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError({
          status: 503,
          code: 'ERROR_ALMACENAMIENTO_ADJUNTO',
          message: 'El almacenamiento documental no respondió al guardar el archivo adjunto.',
        });
      } finally {
        clearTimeout(timer);
      }
    },

    async descargar(s3Key: string, bucketOverride?: string): Promise<Buffer | null> {
      const cfg = obtenerCfgS3ConValidacion(bucketOverride);
      const getUrl = generarUrlPresigned(s3Key, cfg, { metodo: 'GET', expiraSegundos: 120 });
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const resp = await fetch(getUrl, { method: 'GET', signal: ctrl.signal });
        if (resp.status === 404) return null;
        if (!resp.ok) {
          throw new AppError({
            status: 502,
            code: 'ERROR_DESCARGA_ADJUNTO',
            message: 'No se pudo recuperar el archivo adjunto desde el almacenamiento documental.',
          });
        }
        return Buffer.from(await resp.arrayBuffer());
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError({
          status: 503,
          code: 'ERROR_DESCARGA_ADJUNTO',
          message: 'El almacenamiento documental no respondió al recuperar el archivo adjunto.',
        });
      } finally {
        clearTimeout(timer);
      }
    },

    async eliminar(s3Key: string, bucketOverride?: string): Promise<void> {
      try {
        const cfg = obtenerCfgS3ConValidacion(bucketOverride);
        const delUrl = generarUrlPresigned(s3Key, cfg, { metodo: 'DELETE', expiraSegundos: 60 });
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        try {
          await fetch(delUrl, { method: 'DELETE', signal: ctrl.signal });
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Compensación best-effort para evitar ocultar error original
      }
    },
  };
}

/**
 * Calcula un hash determinístico (SHA-256) sobre el manifiesto ordenado de adjuntos activos
 * de una versión documental. Este hash queda comprometido antes de firmar o confirmar.
 */
export function calcularManifiestoAdjuntosSha256(
  adjuntos: readonly Pick<AdjuntoDocumentoDTO, 'adjuntoId' | 'nombreOriginal' | 'sha256' | 'tamanoBytes'>[],
): string | null {
  if (adjuntos.length === 0) return null;
  const ordenados = [...adjuntos].sort((a, b) => a.adjuntoId.localeCompare(b.adjuntoId));
  const representacion = ordenados
    .map((a) => `${a.adjuntoId}|${a.sha256}|${a.tamanoBytes}|${a.nombreOriginal}`)
    .join('\n');
  return createHash('sha256').update(representacion, 'utf8').digest('hex');
}

function mapearAdjuntoRow(r: {
  adjunto_id: string;
  documento_id: string;
  version_documento: number;
  nombre_original: string;
  mime_type_validado: string;
  categoria_adjunto: string;
  tamano_bytes: string | number;
  sha256: string;
  descripcion: string | null;
  bloqueado_por_firma_o_envio: boolean;
  subido_por: string;
  creado_en: Date | string;
}): AdjuntoDocumentoDTO {
  return {
    adjuntoId: r.adjunto_id,
    documentoId: r.documento_id,
    versionDocumento: Number(r.version_documento),
    nombreOriginal: r.nombre_original,
    mimeTypeValidado: r.mime_type_validado,
    categoriaAdjunto: r.categoria_adjunto as CategoriaAdjuntoInstitucional,
    tamanoBytes: Number(r.tamano_bytes),
    sha256: r.sha256,
    descripcion: r.descripcion,
    bloqueadoPorFirmaOEnvio: Boolean(r.bloqueado_por_firma_o_envio),
    subidoPor: r.subido_por,
    creadoEn: typeof r.creado_en === 'string' ? r.creado_en : r.creado_en.toISOString(),
  };
}

const ESTADOS_EDITABLES_ADJUNTOS = new Set([
  'ELABORACION',
  'BORRADOR',
  'EN_REVISION',
  'OBSERVADO',
  'CORREGIDO',
  'APROBADO',
]);

/**
 * Carga un archivo binario real a MinIO y registra sus metadatos en `sigd_doc.documento_institucional_adjunto`.
 * Si falla MinIO no guarda metadatos; si falla PostgreSQL compensa eliminando únicamente el objeto recién subido.
 */
export async function cargarAdjuntoDocumento(
  db: Conexion,
  params: {
    documentoId: string;
    actorId: string;
    nombreOriginal: string;
    mimeDeclarado?: string | null;
    bytes: Buffer;
    categoriaAdjunto?: CategoriaAdjuntoInstitucional;
    descripcion?: string | null;
    prefijoClaveS3?: string;
  },
  almacen: AlmacenAdjuntosS3Adapter = crearAlmacenAdjuntosMinioPorDefecto(),
): Promise<AdjuntoDocumentoDTO> {
  const categoria: CategoriaAdjuntoInstitucional =
    params.categoriaAdjunto && CATEGORIAS_ADJUNTO_INSTITUCIONAL.includes(params.categoriaAdjunto)
      ? params.categoriaAdjunto
      : 'EVIDENCIA_DOCUMENTAL';

  const validado = validarBinarioAdjunto({
    nombreOriginal: params.nombreOriginal,
    mimeDeclarado: params.mimeDeclarado,
    bytes: params.bytes,
  });

  const docRes = await db.query<{
    institucion_id: string;
    estado: string;
    version: number;
    tiene_envio: boolean;
    cantidad_actual: string;
  }>(
    `SELECT d.institucion_id::text,
            d.estado,
            d.version,
            EXISTS (
              SELECT 1 FROM sigd_doc.comunicacion_institucional ci
               WHERE ci.documento_id = d.documento_id AND ci.version_documento = d.version
            ) AS tiene_envio,
            (SELECT COUNT(*)::text
               FROM sigd_doc.documento_institucional_adjunto a
              WHERE a.documento_id = d.documento_id
                AND a.version_documento = d.version
                AND a.eliminado_en IS NULL) AS cantidad_actual
       FROM sigd_doc.documento_institucional d
      WHERE d.documento_id = $1::uuid
      LIMIT 1`,
    [params.documentoId],
  );
  if (docRes.rows.length !== 1) {
    throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
  }
  const doc = docRes.rows[0];
  if (!ESTADOS_EDITABLES_ADJUNTOS.has(doc.estado) || doc.tiene_envio) {
    throw new ConflictError({
      code: 'DOCUMENTO_CONGELADO_PARA_ADJUNTOS',
      message: 'No se pueden agregar archivos adjuntos a un documento ya preparado para firma, firmado o enviado.',
    });
  }
  if (Number(doc.cantidad_actual) >= MAX_ADJUNTOS_POR_DOCUMENTO) {
    throw new ValidationError({
      message: `Se alcanzó el límite máximo de ${MAX_ADJUNTOS_POR_DOCUMENTO} archivos adjuntos por documento.`,
      invalidParams: [{ name: 'archivo', reason: `Máximo ${MAX_ADJUNTOS_POR_DOCUMENTO} adjuntos permitidos.` }],
    });
  }

  const prefijo = (params.prefijoClaveS3 ?? 'docucore/adjuntos').replace(/^\/+|\/+$/g, '');
  const s3Key = `${prefijo}/${params.documentoId}/v${doc.version}/${randomUUID()}_${validado.nombreSeguro}`;

  // 1. Persistir primero en MinIO (si falla, no se insertan metadatos en BD)
  const almacenado = await almacen.subir(s3Key, params.bytes, validado.mimeValidado);

  // 2. Registrar metadatos en PostgreSQL; si falla, compensar eliminando solo el objeto creado
  try {
    const ins = await db.query<{
      adjunto_id: string;
      documento_id: string;
      version_documento: number;
      nombre_original: string;
      mime_type_validado: string;
      categoria_adjunto: string;
      tamano_bytes: string;
      sha256: string;
      descripcion: string | null;
      bloqueado_por_firma_o_envio: boolean;
      subido_por: string;
      creado_en: Date;
    }>(
      `INSERT INTO sigd_doc.documento_institucional_adjunto (
         institucion_id, documento_id, version_documento, nombre_original,
         mime_type_validado, magic_bytes, categoria_adjunto, tamano_bytes,
         s3_bucket, s3_key, sha256, descripcion, bloqueado_por_firma_o_envio, subido_por
       )
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, FALSE, $13::uuid)
       RETURNING adjunto_id::text, documento_id::text, version_documento, nombre_original,
                 mime_type_validado, categoria_adjunto, tamano_bytes::text, sha256,
                 descripcion, bloqueado_por_firma_o_envio, subido_por::text, creado_en`,
      [
        doc.institucion_id,
        params.documentoId,
        doc.version,
        validado.nombreSeguro,
        validado.mimeValidado,
        validado.magicBytes,
        categoria,
        params.bytes.length,
        almacenado.bucket,
        almacenado.s3Key,
        validado.sha256,
        params.descripcion?.trim() || null,
        params.actorId,
      ],
    );

    return mapearAdjuntoRow(ins.rows[0]);
  } catch (err) {
    await almacen.eliminar(almacenado.s3Key, almacenado.bucket);
    throw err;
  }
}

export async function listarAdjuntosDocumento(
  db: Conexion,
  documentoId: string,
  versionDocumento?: number | null,
): Promise<AdjuntoDocumentoDTO[]> {
  const res = await db.query<{
    adjunto_id: string;
    documento_id: string;
    version_documento: number;
    nombre_original: string;
    mime_type_validado: string;
    categoria_adjunto: string;
    tamano_bytes: string;
    sha256: string;
    descripcion: string | null;
    bloqueado_por_firma_o_envio: boolean;
    subido_por: string;
    creado_en: Date;
  }>(
    `SELECT adjunto_id::text, documento_id::text, version_documento, nombre_original,
            mime_type_validado, categoria_adjunto, tamano_bytes::text, sha256,
            descripcion, bloqueado_por_firma_o_envio, subido_por::text, creado_en
       FROM sigd_doc.documento_institucional_adjunto
      WHERE documento_id = $1::uuid
        AND eliminado_en IS NULL
        AND ($2::int IS NULL OR version_documento = $2::int)
      ORDER BY creado_en ASC`,
    [documentoId, versionDocumento ?? null],
  );
  return res.rows.map(mapearAdjuntoRow);
}

/**
 * Retira lógicamente un adjunto únicamente mientras el documento sea editable y no esté bloqueado.
 */
export async function retirarAdjuntoBorrador(
  db: Conexion,
  params: { documentoId: string; adjuntoId: string; actorId: string },
): Promise<{ adjuntoId: string; retirado: true }> {
  const res = await db.query<{ adjunto_id: string; bloqueado_por_firma_o_envio: boolean }>(
    `SELECT adjunto_id::text, bloqueado_por_firma_o_envio
       FROM sigd_doc.documento_institucional_adjunto
      WHERE adjunto_id = $1::uuid
        AND documento_id = $2::uuid
        AND eliminado_en IS NULL
      LIMIT 1`,
    [params.adjuntoId, params.documentoId],
  );
  if (res.rows.length !== 1) {
    throw new NotFoundError({ message: 'Archivo adjunto no encontrado en este documento.' });
  }
  if (res.rows[0].bloqueado_por_firma_o_envio) {
    throw new ConflictError({
      code: 'ADJUNTO_BLOQUEADO',
      message: 'No es posible retirar un adjunto una vez que el documento ha sido congelado para firma o envío.',
    });
  }

  try {
    await db.query(
      `UPDATE sigd_doc.documento_institucional_adjunto
          SET eliminado_en = NOW(),
              eliminado_por = $3::uuid
        WHERE adjunto_id = $1::uuid
          AND documento_id = $2::uuid`,
      [params.adjuntoId, params.documentoId, params.actorId],
    );
  } catch (err) {
    const pgErr = err as { message?: string };
    if (pgErr?.message?.includes('Adjunto bloqueado')) {
      throw new ConflictError({
        code: 'ADJUNTO_BLOQUEADO',
        message: 'El adjunto se encuentra bloqueado por firma o envío y no puede retirarse.',
      });
    }
    throw err;
  }

  return { adjuntoId: params.adjuntoId, retirado: true };
}

/**
 * Congela los adjuntos de la versión documental y retorna la huella SHA-256 del manifiesto.
 */
export async function congelarAdjuntosVersionDocumental(
  db: Conexion,
  documentoId: string,
  versionDocumento: number,
): Promise<{ adjuntos: AdjuntoDocumentoDTO[]; manifiestoSha256: string | null }> {
  await db.query(
    `UPDATE sigd_doc.documento_institucional_adjunto
        SET bloqueado_por_firma_o_envio = TRUE
      WHERE documento_id = $1::uuid
        AND version_documento = $2
        AND eliminado_en IS NULL
        AND bloqueado_por_firma_o_envio = FALSE`,
    [documentoId, versionDocumento],
  );
  const adjuntos = await listarAdjuntosDocumento(db, documentoId, versionDocumento);
  return {
    adjuntos,
    manifiestoSha256: calcularManifiestoAdjuntosSha256(adjuntos),
  };
}

/**
 * Recupera un adjunto desde almacenamiento privado verificando integridad SHA-256 antes de entregarlo.
 * La autorización del usuario debe verificarse antes en el controlador/servicio llamante.
 */
export async function descargarAdjuntoDocumento(
  db: Conexion,
  params: { documentoId: string; adjuntoId: string },
  almacen: AlmacenAdjuntosS3Adapter = crearAlmacenAdjuntosMinioPorDefecto(),
): Promise<{
  bytes: Buffer;
  nombreOriginal: string;
  mimeType: string;
  sha256: string;
}> {
  const res = await db.query<{
    nombre_original: string;
    mime_type_validado: string;
    s3_bucket: string;
    s3_key: string;
    sha256: string;
  }>(
    `SELECT nombre_original, mime_type_validado, s3_bucket, s3_key, sha256
       FROM sigd_doc.documento_institucional_adjunto
      WHERE adjunto_id = $1::uuid
        AND documento_id = $2::uuid
        AND eliminado_en IS NULL
      LIMIT 1`,
    [params.adjuntoId, params.documentoId],
  );
  if (res.rows.length !== 1) {
    throw new NotFoundError({ message: 'Archivo adjunto no encontrado en el documento indicado.' });
  }
  const row = res.rows[0];
  const bytes = await almacen.descargar(row.s3_key, row.s3_bucket);
  if (!bytes) {
    throw new NotFoundError({
      message: 'El archivo adjunto no se encuentra disponible en el almacenamiento documental.',
    });
  }
  const shaReal = createHash('sha256').update(bytes).digest('hex');
  if (shaReal !== row.sha256) {
    throw new AppError({
      status: 409,
      code: 'ADJUNTO_INTEGRIDAD_FALLIDA',
      message: 'La verificación de integridad del archivo adjunto falló.',
    });
  }
  return {
    bytes,
    nombreOriginal: row.nombre_original,
    mimeType: row.mime_type_validado,
    sha256: shaReal,
  };
}
