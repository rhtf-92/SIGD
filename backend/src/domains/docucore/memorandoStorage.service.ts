import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { AppError, ConflictError } from '../../shared/domain/errors/index.js';
import type {
  MemorandoContenidoBorrador,
  MemorandoContenidoCongelado,
} from './memorandos.types.js';

export interface OpcionesMemorandoStorage {
  dirBase?: string;
  soloLocal?: boolean;
  deshabilitarDiscoLocal?: boolean;
}

function obtenerDirectorioBasePorDefecto(): string {
  if (process.env.MEMORANDO_STORAGE_DIR && process.env.MEMORANDO_STORAGE_DIR.trim().length > 0) {
    return path.resolve(process.env.MEMORANDO_STORAGE_DIR.trim());
  }
  const moduloActual = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(moduloActual, '../../../storage/documentos-internos');
}

function crearS3ClientDesdeEntorno(): S3Client | undefined {
  const modo = (process.env.MEMORANDO_STORAGE_MODE ?? '').trim().toLowerCase();
  if (modo === 'local') {
    return undefined;
  }

  const esTest = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
  const tieneEndpointS3 = Boolean(process.env.S3_ENDPOINT || process.env.MINIO_ENDPOINT);

  if (esTest && process.env.MEMORANDO_STORAGE_S3_AUTO !== 'true') {
    return undefined;
  }

  if (!tieneEndpointS3 && esTest) {
    return undefined;
  }

  try {
    const cfg = obtenerConfiguracionS3();
    return new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      credentials: {
        accessKeyId: cfg.accessKey,
        secretAccessKey: cfg.secretKey,
      },
      forcePathStyle: cfg.forcePathStyle,
    });
  } catch {
    return undefined;
  }
}

function esErrorNoEncontradoS3(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e.name === 'NoSuchKey' ||
    e.name === 'NotFound' ||
    e.Code === 'NoSuchKey' ||
    e.$metadata?.httpStatusCode === 404
  );
}

export class MemorandoStorageService {
  private readonly s3Client?: S3Client;
  private readonly bucket: string;
  private readonly dirBase: string;
  private readonly discoHabilitado: boolean;

  constructor(s3Client?: S3Client, opciones: OpcionesMemorandoStorage = {}) {
    this.s3Client = opciones.soloLocal ? undefined : s3Client ?? crearS3ClientDesdeEntorno();
    this.dirBase = opciones.dirBase ?? obtenerDirectorioBasePorDefecto();
    this.discoHabilitado = opciones.deshabilitarDiscoLocal !== true;
    try {
      const s3Cfg = obtenerConfiguracionS3();
      this.bucket = s3Cfg.bucketDocumentos ?? s3Cfg.bucket;
    } catch {
      this.bucket = process.env.S3_BUCKET_DOCUMENTOS || process.env.S3_BUCKET || 'sigd-expedientes';
    }
  }

  public obtenerModoActivo(): 'S3_Y_LOCAL' | 'SOLO_S3' | 'SOLO_LOCAL' {
    if (this.s3Client && this.discoHabilitado) return 'S3_Y_LOCAL';
    if (this.s3Client) return 'SOLO_S3';
    return 'SOLO_LOCAL';
  }

  private asegurarDirectorio(subruta: string): string {
    const dir = path.join(this.dirBase, subruta);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private escribirArchivoAtomico(rutaDestino: string, datos: string | Buffer): void {
    const dir = path.dirname(rutaDestino);
    fs.mkdirSync(dir, { recursive: true });
    const rutaTmp = `${rutaDestino}.${process.pid}.${Date.now()}.tmp`;
    if (typeof datos === 'string') {
      fs.writeFileSync(rutaTmp, datos, 'utf8');
    } else {
      fs.writeFileSync(rutaTmp, datos);
    }
    fs.renameSync(rutaTmp, rutaDestino);
  }

  /**
   * Genera el hash SHA-256 canónico del contenido redactado del borrador.
   */
  public calcularSha256(contenido: MemorandoContenidoBorrador): string {
    const baseObj: Record<string, unknown> = {
      documento_interno_id: contenido.documento_interno_id,
      cuerpo: contenido.cuerpo,
      remitente_cargo: contenido.remitente_cargo ?? null,
      remitente_nombre: contenido.remitente_nombre ?? null,
      destinatario_cargo: contenido.destinatario_cargo ?? null,
      destinatario_nombre: contenido.destinatario_nombre ?? null,
    };
    if (contenido.contenido_estructurado) {
      baseObj.contenido_estructurado = contenido.contenido_estructurado;
    }
    if (contenido.datos_oficio) {
      baseObj.datos_oficio = contenido.datos_oficio;
    }
    if (contenido.datos_constancia) {
      baseObj.datos_constancia = contenido.datos_constancia;
    }
    if (contenido.datos_resolucion) {
      baseObj.datos_resolucion = contenido.datos_resolucion;
    }
    const raw = JSON.stringify(baseObj);
    return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
  }

  public calcularSha256Buffer(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  public obtenerBucket(): string {
    return this.bucket;
  }

  private rutaBorradorLocal(id: string): string {
    return path.join(this.dirBase, 'borradores', `${id}.json`);
  }

  private claveBorradorS3(id: string): string {
    return `documentos-internos/borradores/${id}.json`;
  }

  private rutaPreparadoJsonLocal(id: string): string {
    return path.join(this.dirBase, 'preparados', id, 'contenido-congelado.json');
  }

  private rutaPreparadoPdfLocal(id: string): string {
    return path.join(this.dirBase, 'preparados', id, 'memorando-preparado.pdf');
  }

  private clavePreparadoJsonS3(id: string): string {
    return `documentos-internos/preparados/${id}/contenido-congelado.json`;
  }

  private clavePreparadoPdfS3(id: string): string {
    return `documentos-internos/preparados/${id}/memorando-preparado.pdf`;
  }

  private rutaFirmableCvdLocal(id: string): string {
    return path.join(this.dirBase, 'firmables', id, 'memorando-firmable-cvd.pdf');
  }

  private claveFirmableCvdS3(id: string): string {
    return `documentos-internos/firmables/${id}/memorando-firmable-cvd.pdf`;
  }

  private rutaFirmadoLocal(id: string): string {
    return path.join(this.dirBase, 'firmados', id, 'memorando-firmado.pdf');
  }

  public claveFirmadoS3(id: string): string {
    return `documentos-internos/firmados/${id}/memorando-firmado.pdf`;
  }

  /**
   * Guarda o actualiza el contenido textual y metadatos de redacción del borrador.
   * Falla cerrado (sin pérdida silenciosa) si ningún medio durable puede persistir el archivo,
   * o si S3 está activo y rechaza la escritura.
   */
  public async guardarContenido(contenido: MemorandoContenidoBorrador): Promise<{ sha256: string }> {
    const id = contenido.documento_interno_id;
    const sha256 = this.calcularSha256(contenido);
    const dataJson = JSON.stringify(contenido, null, 2);

    if (!this.discoHabilitado && !this.s3Client) {
      throw new AppError({
        status: 500,
        code: 'ALMACENAMIENTO_NO_CONFIGURADO',
        message: 'No existe un medio de almacenamiento durable habilitado para persistir el documento.',
      });
    }

    if (this.s3Client) {
      try {
        await this.s3Client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: this.claveBorradorS3(id),
            Body: Buffer.from(dataJson, 'utf8'),
            ContentType: 'application/json',
            Metadata: {
              documento_interno_id: id,
              sha256,
            },
          }),
        );
      } catch (err) {
        throw new AppError({
          status: 503,
          code: 'ERROR_ALMACENAMIENTO_S3',
          message: 'No fue posible persistir el contenido documental en el repositorio S3/MinIO.',
          detail: (err as Error).message,
        });
      }
    }

    if (this.discoHabilitado) {
      try {
        this.asegurarDirectorio('borradores');
        this.escribirArchivoAtomico(this.rutaBorradorLocal(id), dataJson);
      } catch (err) {
        throw new AppError({
          status: 500,
          code: 'ERROR_ALMACENAMIENTO_LOCAL',
          message: 'No fue posible persistir el borrador en el almacenamiento local del servidor.',
          detail: (err as Error).message,
        });
      }
    }

    return { sha256 };
  }

  /**
   * Elimina el archivo de borrador como acción compensatoria ante rollback de PostgreSQL.
   */
  public async eliminarBorradorCompensatorio(id: string): Promise<void> {
    if (this.discoHabilitado) {
      try {
        const ruta = this.rutaBorradorLocal(id);
        if (fs.existsSync(ruta)) {
          fs.unlinkSync(ruta);
        }
      } catch {
        // Mejor esfuerzo durante compensación de rollback
      }
    }
    if (this.s3Client) {
      try {
        await this.s3Client.send(
          new DeleteObjectCommand({
            Bucket: this.bucket,
            Key: this.claveBorradorS3(id),
          }),
        );
      } catch {
        // Mejor esfuerzo durante compensación de rollback
      }
    }
  }

  /**
   * Obtiene el contenido textual y metadatos de redacción del borrador.
   * Si se especifica `sha256Esperado`, valida integridad estricta y falla cerrado ante divergencia o pérdida.
   */
  public async obtenerContenido(
    id: string,
    sha256Esperado?: string | null,
  ): Promise<MemorandoContenidoBorrador | null> {
    let parsed: MemorandoContenidoBorrador | null = null;

    if (this.s3Client) {
      try {
        const res = await this.s3Client.send(
          new GetObjectCommand({
            Bucket: this.bucket,
            Key: this.claveBorradorS3(id),
          }),
        );
        if (res.Body) {
          const raw = await res.Body.transformToString('utf8');
          parsed = JSON.parse(raw) as MemorandoContenidoBorrador;
        }
      } catch (err) {
        if (!esErrorNoEncontradoS3(err)) {
          throw new AppError({
            status: 503,
            code: 'ERROR_LECTURA_ALMACENAMIENTO_S3',
            message: 'Fallo al recuperar el contenido del memorando desde S3/MinIO.',
            detail: (err as Error).message,
          });
        }
      }
    }

    if (!parsed && this.discoHabilitado) {
      const rutaArchivo = this.rutaBorradorLocal(id);
      if (fs.existsSync(rutaArchivo)) {
        try {
          const raw = fs.readFileSync(rutaArchivo, 'utf8');
          parsed = JSON.parse(raw) as MemorandoContenidoBorrador;
        } catch (err) {
          throw new AppError({
            status: 500,
            code: 'CONTENIDO_BORRADOR_CORRUPTO',
            message: 'El archivo JSON del borrador está dañado o ilegible.',
            detail: (err as Error).message,
          });
        }
      }
    }

    if (!parsed) {
      if (sha256Esperado) {
        throw new AppError({
          status: 500,
          code: 'CONTENIDO_DOCUMENTAL_NO_ENCONTRADO',
          message:
            'El registro en base de datos declara un hash preliminar válido pero el contenido almacenado no existe o se perdió.',
        });
      }
      return null;
    }

    if (sha256Esperado) {
      const shaReal = this.calcularSha256(parsed);
      if (shaReal.toLowerCase() !== sha256Esperado.toLowerCase()) {
        throw new AppError({
          status: 500,
          code: 'INTEGRIDAD_CONTENIDO_COMPROMETIDA',
          message:
            'Inconsistencia detectada: el hash SHA-256 del cuerpo almacenado no coincide con la huella registrada en PostgreSQL.',
        });
      }
    }

    return parsed;
  }

  /**
   * Congela de manera inmutable el JSON completo y el PDF A4 preparado para firma (PENDIENTE_FIRMA).
   * Impide sobrescribir artefactos congelados ya existentes con distinto contenido (protección WORM).
   */
  public async guardarPreparadoCongelado(params: {
    documento_interno_id: string;
    contenidoCongelado: MemorandoContenidoCongelado;
    pdfBytes: Buffer;
  }): Promise<{ sha256Pdf: string; sha256Contenido: string; claveS3Pdf: string; claveS3Json: string }> {
    const id = params.documento_interno_id;
    const sha256Pdf = this.calcularSha256Buffer(params.pdfBytes);
    const sha256Contenido = params.contenidoCongelado.sha256_contenido;
    const jsonString = JSON.stringify(params.contenidoCongelado, null, 2);
    const claveS3Json = this.clavePreparadoJsonS3(id);
    const claveS3Pdf = this.clavePreparadoPdfS3(id);

    if (!this.discoHabilitado && !this.s3Client) {
      throw new AppError({
        status: 500,
        code: 'ALMACENAMIENTO_NO_CONFIGURADO',
        message: 'No existe un medio de almacenamiento durable habilitado para congelar el memorando.',
      });
    }

    // Guardia de inmutabilidad en almacenamiento local
    if (this.discoHabilitado) {
      const rutaPdf = this.rutaPreparadoPdfLocal(id);
      if (fs.existsSync(rutaPdf)) {
        const existente = fs.readFileSync(rutaPdf);
        if (this.calcularSha256Buffer(existente) !== sha256Pdf) {
          throw new ConflictError({
            code: 'ARTEFACTO_CONGELADO_INMUTABLE',
            message: 'Ya existe una versión congelada diferente para este documento interno y no puede sobrescribirse.',
          });
        }
      }
    }

    // Guardia de inmutabilidad en S3
    if (this.s3Client) {
      try {
        await this.s3Client.send(
          new HeadObjectCommand({
            Bucket: this.bucket,
            Key: claveS3Pdf,
          }),
        );
        const resExist = await this.s3Client.send(
          new GetObjectCommand({ Bucket: this.bucket, Key: claveS3Pdf }),
        );
        if (resExist.Body) {
          const bytes = Buffer.from(await resExist.Body.transformToByteArray());
          if (this.calcularSha256Buffer(bytes) !== sha256Pdf) {
            throw new ConflictError({
              code: 'ARTEFACTO_CONGELADO_INMUTABLE',
              message: 'Ya existe un PDF preparado inmutable diferente en S3 para este documento.',
            });
          }
        }
      } catch (err) {
        if (err instanceof ConflictError) throw err;
        if (!esErrorNoEncontradoS3(err)) {
          throw new AppError({
            status: 503,
            code: 'ERROR_ALMACENAMIENTO_S3',
            message: 'Error al verificar inmutabilidad del documento preparado en S3/MinIO.',
            detail: (err as Error).message,
          });
        }
      }

      try {
        await this.s3Client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: claveS3Json,
            Body: Buffer.from(jsonString, 'utf8'),
            ContentType: 'application/json',
            Metadata: {
              documento_interno_id: id,
              sha256_contenido: sha256Contenido,
              sha256_pdf: sha256Pdf,
            },
          }),
        );
        await this.s3Client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: claveS3Pdf,
            Body: params.pdfBytes,
            ContentType: 'application/pdf',
            Metadata: {
              documento_interno_id: id,
              sha256_pdf: sha256Pdf,
              numero_correlativo: String(params.contenidoCongelado.numero_correlativo),
              anio_fiscal: String(params.contenidoCongelado.anio_fiscal),
              sigla_emisor: params.contenidoCongelado.sigla_emisor.replace(/[^\x20-\x7E]/g, ''),
            },
          }),
        );
      } catch (err) {
        await this.eliminarPreparadoCompensatorio(id);
        throw new AppError({
          status: 503,
          code: 'ERROR_ALMACENAMIENTO_S3',
          message: 'No fue posible congelar el PDF preparado para firma en S3/MinIO.',
          detail: (err as Error).message,
        });
      }
    }

    if (this.discoHabilitado) {
      try {
        this.asegurarDirectorio(path.join('preparados', id));
        this.escribirArchivoAtomico(this.rutaPreparadoJsonLocal(id), jsonString);
        this.escribirArchivoAtomico(this.rutaPreparadoPdfLocal(id), params.pdfBytes);
      } catch (err) {
        await this.eliminarPreparadoCompensatorio(id);
        throw new AppError({
          status: 500,
          code: 'ERROR_ALMACENAMIENTO_LOCAL',
          message: 'No fue posible escribir los artefactos congelados en el disco local.',
          detail: (err as Error).message,
        });
      }
    }

    return { sha256Pdf, sha256Contenido, claveS3Pdf, claveS3Json };
  }

  /**
   * Compensación ante error SQL luego de escribir artefactos preparados antes del COMMIT.
   */
  public async eliminarPreparadoCompensatorio(id: string): Promise<void> {
    if (this.discoHabilitado) {
      for (const ruta of [this.rutaPreparadoJsonLocal(id), this.rutaPreparadoPdfLocal(id)]) {
        try {
          if (fs.existsSync(ruta)) fs.unlinkSync(ruta);
        } catch {
          // Mejor esfuerzo en compensación
        }
      }
    }
    if (this.s3Client) {
      for (const key of [this.clavePreparadoJsonS3(id), this.clavePreparadoPdfS3(id)]) {
        try {
          await this.s3Client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
        } catch {
          // Mejor esfuerzo en compensación
        }
      }
    }
  }

  /**
   * Recupera el JSON congelado del documento preparado verificando su SHA-256 canónico.
   */
  public async obtenerContenidoPreparado(
    id: string,
    sha256ContenidoEsperado?: string | null,
  ): Promise<MemorandoContenidoCongelado> {
    let parsed: MemorandoContenidoCongelado | null = null;

    if (this.s3Client) {
      try {
        const res = await this.s3Client.send(
          new GetObjectCommand({ Bucket: this.bucket, Key: this.clavePreparadoJsonS3(id) }),
        );
        if (res.Body) {
          const raw = await res.Body.transformToString('utf8');
          parsed = JSON.parse(raw) as MemorandoContenidoCongelado;
        }
      } catch (err) {
        if (!esErrorNoEncontradoS3(err)) {
          throw new AppError({
            status: 503,
            code: 'ERROR_LECTURA_ALMACENAMIENTO_S3',
            message: 'Error al recuperar el contenido congelado desde S3/MinIO.',
            detail: (err as Error).message,
          });
        }
      }
    }

    if (!parsed && this.discoHabilitado) {
      const ruta = this.rutaPreparadoJsonLocal(id);
      if (fs.existsSync(ruta)) {
        try {
          parsed = JSON.parse(fs.readFileSync(ruta, 'utf8')) as MemorandoContenidoCongelado;
        } catch (err) {
          throw new AppError({
            status: 500,
            code: 'CONTENIDO_CONGELADO_CORRUPTO',
            message: 'El manifiesto JSON congelado del memorando está corrupto.',
            detail: (err as Error).message,
          });
        }
      }
    }

    if (!parsed) {
      throw new AppError({
        status: 500,
        code: 'CONTENIDO_CONGELADO_NO_ENCONTRADO',
        message: 'No se encontró el contenido congelado del documento preparado para firma.',
      });
    }

    const shaCalculado = this.calcularSha256(parsed);
    const esperado = sha256ContenidoEsperado || parsed.sha256_contenido;
    if (shaCalculado.toLowerCase() !== esperado.toLowerCase()) {
      throw new AppError({
        status: 500,
        code: 'INTEGRIDAD_CONTENIDO_COMPROMETIDA',
        message: 'Inconsistencia crítica: el contenido congelado del documento fue alterado o no coincide con su SHA-256.',
      });
    }

    return parsed;
  }

  /**
   * Recupera los bytes exactos del PDF preparado congelado, validando cabecera %PDF- y SHA-256 contra BD.
   */
  public async obtenerPdfPreparado(id: string, sha256PdfEsperado: string): Promise<Buffer> {
    let buffer: Buffer | null = null;

    if (this.s3Client) {
      try {
        const res = await this.s3Client.send(
          new GetObjectCommand({ Bucket: this.bucket, Key: this.clavePreparadoPdfS3(id) }),
        );
        if (res.Body) {
          buffer = Buffer.from(await res.Body.transformToByteArray());
        }
      } catch (err) {
        if (!esErrorNoEncontradoS3(err)) {
          throw new AppError({
            status: 503,
            code: 'ERROR_LECTURA_ALMACENAMIENTO_S3',
            message: 'Error al recuperar el PDF preparado desde S3/MinIO.',
            detail: (err as Error).message,
          });
        }
      }
    }

    if (!buffer && this.discoHabilitado) {
      const rutaPdf = this.rutaPreparadoPdfLocal(id);
      if (fs.existsSync(rutaPdf)) {
        buffer = fs.readFileSync(rutaPdf);
      }
    }

    if (!buffer || buffer.length < 100) {
      throw new AppError({
        status: 500,
        code: 'PDF_PREPARADO_NO_ENCONTRADO',
        message: 'El PDF preparado congelado no se encuentra disponible en almacenamiento.',
      });
    }

    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new AppError({
        status: 500,
        code: 'INTEGRIDAD_PDF_COMPROMETIDA',
        message: 'El archivo recuperado no posee cabecera PDF válida.',
      });
    }

    const shaReal = this.calcularSha256Buffer(buffer);
    if (shaReal.toLowerCase() !== sha256PdfEsperado.toLowerCase()) {
      throw new AppError({
        status: 500,
        code: 'INTEGRIDAD_PDF_COMPROMETIDA',
        message:
          'Inconsistencia crítica: el hash SHA-256 del PDF preparado no coincide con el hash congelado en PostgreSQL.',
      });
    }

    return buffer;
  }

  /**
   * Almacena el PDF preparado con CVD/QR pre-estampado (antes de firmar) para entregarlo al componente firmador.
   */
  public async guardarPdfFirmableCvd(params: {
    documento_interno_id: string;
    pdfBytes: Buffer;
    cvd: string;
  }): Promise<{ sha256PdfFirmable: string; claveS3: string }> {
    const id = params.documento_interno_id;
    const sha256PdfFirmable = this.calcularSha256Buffer(params.pdfBytes);
    const claveS3 = this.claveFirmableCvdS3(id);

    if (!this.discoHabilitado && !this.s3Client) {
      throw new AppError({
        status: 500,
        code: 'ALMACENAMIENTO_NO_CONFIGURADO',
        message: 'No existe un medio de almacenamiento durable habilitado.',
      });
    }

    if (this.s3Client) {
      try {
        await this.s3Client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: claveS3,
            Body: params.pdfBytes,
            ContentType: 'application/pdf',
            Metadata: {
              documento_interno_id: id,
              sha256_firmable: sha256PdfFirmable,
              cvd: params.cvd.replace(/[^\x20-\x7E]/g, ''),
            },
          }),
        );
      } catch (err) {
        throw new AppError({
          status: 503,
          code: 'ERROR_ALMACENAMIENTO_S3',
          message: 'No fue posible persistir el PDF firmable en S3/MinIO.',
          detail: (err as Error).message,
        });
      }
    }

    if (this.discoHabilitado) {
      try {
        this.asegurarDirectorio(path.join('firmables', id));
        this.escribirArchivoAtomico(this.rutaFirmableCvdLocal(id), params.pdfBytes);
      } catch (err) {
        throw new AppError({
          status: 500,
          code: 'ERROR_ALMACENAMIENTO_LOCAL',
          message: 'No fue posible persistir el PDF firmable en el almacenamiento local.',
          detail: (err as Error).message,
        });
      }
    }

    return { sha256PdfFirmable, claveS3 };
  }

  /**
   * Recupera el PDF firmable (pre-firma con QR/CVD estampado) verificando su SHA-256 exacto.
   */
  public async obtenerPdfFirmableCvd(id: string, sha256Esperado?: string | null): Promise<Buffer> {
    let buffer: Buffer | null = null;

    if (this.s3Client) {
      try {
        const res = await this.s3Client.send(
          new GetObjectCommand({ Bucket: this.bucket, Key: this.claveFirmableCvdS3(id) }),
        );
        if (res.Body) {
          buffer = Buffer.from(await res.Body.transformToByteArray());
        }
      } catch (err) {
        if (!esErrorNoEncontradoS3(err)) {
          throw new AppError({
            status: 503,
            code: 'ERROR_LECTURA_ALMACENAMIENTO_S3',
            message: 'Error al recuperar el PDF firmable desde S3/MinIO.',
            detail: (err as Error).message,
          });
        }
      }
    }

    if (!buffer && this.discoHabilitado) {
      const ruta = this.rutaFirmableCvdLocal(id);
      if (fs.existsSync(ruta)) {
        buffer = fs.readFileSync(ruta);
      }
    }

    if (!buffer || buffer.length < 100) {
      throw new AppError({
        status: 404,
        code: 'PDF_FIRMABLE_NO_ENCONTRADO',
        message: 'No se encontró el paquete PDF firmable con CVD/QR preparado para esta sesión.',
      });
    }

    if (sha256Esperado) {
      const shaReal = this.calcularSha256Buffer(buffer);
      if (shaReal.toLowerCase() !== sha256Esperado.toLowerCase()) {
        throw new AppError({
          status: 500,
          code: 'INTEGRIDAD_PDF_COMPROMETIDA',
          message: 'El paquete PDF firmable con QR/CVD fue alterado respecto al hash de preparación.',
        });
      }
    }

    return buffer;
  }

  /**
   * Almacena de manera inmutable (WORM) el PDF definitivamente firmado recibido tras verificación criptográfica.
   * Nunca modifica ni re-serializa los bytes recibidos. Impide sobrescritura con contenido distinto.
   */
  public async guardarPdfFirmadoInmutable(params: {
    documento_interno_id: string;
    pdfFirmadoBytes: Buffer;
    sha256Firmado: string;
    cvd: string;
  }): Promise<{ bucket: string; claveS3: string; sha256Firmado: string }> {
    const id = params.documento_interno_id;
    const sha256Real = this.calcularSha256Buffer(params.pdfFirmadoBytes);
    if (sha256Real.toLowerCase() !== params.sha256Firmado.toLowerCase()) {
      throw new AppError({
        status: 500,
        code: 'INTEGRIDAD_PDF_COMPROMETIDA',
        message: 'El hash SHA-256 calculado del PDF firmado no coincide con el declarado.',
      });
    }

    const claveS3 = this.claveFirmadoS3(id);
    const rutaLocal = this.rutaFirmadoLocal(id);

    if (!this.discoHabilitado && !this.s3Client) {
      throw new AppError({
        status: 500,
        code: 'ALMACENAMIENTO_NO_CONFIGURADO',
        message: 'No existe un medio de almacenamiento durable habilitado para resguardar el documento firmado.',
      });
    }

    if (this.discoHabilitado && fs.existsSync(rutaLocal)) {
      const existente = fs.readFileSync(rutaLocal);
      if (this.calcularSha256Buffer(existente) !== sha256Real) {
        throw new ConflictError({
          code: 'DOCUMENTO_FIRMADO_INMUTABLE',
          message: 'Ya existe un PDF firmado diferente registrado para este documento interno (protección WORM).',
        });
      }
    }

    if (this.s3Client) {
      let existeIgualEnS3 = false;
      try {
        await this.s3Client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: claveS3 }));
        const resExist = await this.s3Client.send(new GetObjectCommand({ Bucket: this.bucket, Key: claveS3 }));
        if (resExist.Body) {
          const bufExist = Buffer.from(await resExist.Body.transformToByteArray());
          if (this.calcularSha256Buffer(bufExist) !== sha256Real) {
            throw new ConflictError({
              code: 'DOCUMENTO_FIRMADO_INMUTABLE',
              message: 'Ya existe un PDF firmado diferente en S3 para este documento interno (protección WORM).',
            });
          }
          existeIgualEnS3 = true;
        }
      } catch (err) {
        if (err instanceof ConflictError) throw err;
        if (!esErrorNoEncontradoS3(err)) {
          throw new AppError({
            status: 503,
            code: 'ERROR_ALMACENAMIENTO_S3',
            message: 'Error al validar inmutabilidad WORM del PDF firmado en S3/MinIO.',
            detail: (err as Error).message,
          });
        }
      }

      if (!existeIgualEnS3) {
        try {
          await this.s3Client.send(
            new PutObjectCommand({
              Bucket: this.bucket,
              Key: claveS3,
              Body: params.pdfFirmadoBytes,
              ContentType: 'application/pdf',
              Metadata: {
                documento_interno_id: id,
                sha256_firmado: sha256Real,
                cvd: params.cvd.replace(/[^\x20-\x7E]/g, ''),
              },
            }),
          );
        } catch (err) {
          throw new AppError({
            status: 503,
            code: 'ERROR_ALMACENAMIENTO_S3',
            message: 'No fue posible guardar el PDF firmado en S3/MinIO.',
            detail: (err as Error).message,
          });
        }
      }
    }

    if (this.discoHabilitado && !fs.existsSync(rutaLocal)) {
      try {
        this.asegurarDirectorio(path.join('firmados', id));
        this.escribirArchivoAtomico(rutaLocal, params.pdfFirmadoBytes);
      } catch (err) {
        await this.eliminarFirmadoCompensatorio(id);
        throw new AppError({
          status: 500,
          code: 'ERROR_ALMACENAMIENTO_LOCAL',
          message: 'No fue posible guardar el PDF firmado en el almacenamiento local.',
          detail: (err as Error).message,
        });
      }
    }

    return { bucket: this.bucket, claveS3, sha256Firmado: sha256Real };
  }

  /**
   * Compensación exclusiva cuando falla el COMMIT en PostgreSQL tras escribir un archivo firmado recién creado.
   */
  public async eliminarFirmadoCompensatorio(id: string): Promise<void> {
    if (this.discoHabilitado) {
      try {
        const ruta = this.rutaFirmadoLocal(id);
        if (fs.existsSync(ruta)) fs.unlinkSync(ruta);
      } catch {
        // Mejor esfuerzo
      }
    }
    if (this.s3Client) {
      try {
        await this.s3Client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.claveFirmadoS3(id) }));
      } catch {
        // Mejor esfuerzo
      }
    }
  }

  /**
   * Recupera los bytes exactos del PDF definitivamente firmado validando integridad SHA-256 contra PostgreSQL.
   */
  public async obtenerPdfFirmado(id: string, sha256FirmadoEsperado: string): Promise<Buffer> {
    let buffer: Buffer | null = null;

    if (this.s3Client) {
      try {
        const res = await this.s3Client.send(
          new GetObjectCommand({ Bucket: this.bucket, Key: this.claveFirmadoS3(id) }),
        );
        if (res.Body) {
          buffer = Buffer.from(await res.Body.transformToByteArray());
        }
      } catch (err) {
        if (!esErrorNoEncontradoS3(err)) {
          throw new AppError({
            status: 503,
            code: 'ERROR_LECTURA_ALMACENAMIENTO_S3',
            message: 'Error al recuperar el PDF firmado desde S3/MinIO.',
            detail: (err as Error).message,
          });
        }
      }
    }

    if (!buffer && this.discoHabilitado) {
      const ruta = this.rutaFirmadoLocal(id);
      if (fs.existsSync(ruta)) {
        buffer = fs.readFileSync(ruta);
      }
    }

    if (!buffer || buffer.length < 100) {
      throw new AppError({
        status: 500,
        code: 'PDF_FIRMADO_NO_ENCONTRADO',
        message: 'El documento PDF firmado no se encuentra disponible en almacenamiento.',
      });
    }

    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new AppError({
        status: 500,
        code: 'INTEGRIDAD_PDF_COMPROMETIDA',
        message: 'El archivo firmado recuperado no posee cabecera PDF válida.',
      });
    }

    const shaReal = this.calcularSha256Buffer(buffer);
    if (shaReal.toLowerCase() !== sha256FirmadoEsperado.toLowerCase()) {
      throw new AppError({
        status: 500,
        code: 'INTEGRIDAD_PDF_COMPROMETIDA',
        message:
          'Inconsistencia crítica: el hash SHA-256 del PDF firmado no coincide con el registrado en PostgreSQL.',
      });
    }

    return buffer;
  }
}
