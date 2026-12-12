import { useCallback, useRef, useState } from "react";

import axios, { type AxiosRequestConfig } from "axios";

import { apiClient } from "../api/client";
import { calculateFileSha256 } from "../services/storageService";
import { validatePdfFile } from "../utils/fileValidation";
import { uploadPublicFile } from '../services/radicacionPublicaService';
import { ApiHttpError } from '../types/api';

export interface PresignedUrlRequest {
  nombreArchivo: string;
  mimeType: string;
  tamanoBytes: number;
  checksumSha256: string;
  sha256Hash?: string;
  categoria: string;
}

export interface PresignedUrlResponse {
  uploadUrl: string;
  s3Key: string;
  expiresIn?: number;
  expiraEnSegundos?: number;
  requiredHeaders?: Record<string, string>;
}

export interface UploadedFile {
  file: File;
  sha256: string;
  s3Key: string;
  paginas?: number;
}

export type UploadStatus =
  | "idle"
  | "validating"
  | "hashing"
  | "requesting-url"
  | "uploading"
  | "success"
  | "cancelled"
  | "error";

export class UploadError extends Error {
  constructor(
    message: string,
    public readonly kind:
      | "invalid-file"
      | "invalid-magic-bytes"
      | "hash"
      | "presigned-url"
      | "upload"
      | "confirmation"
      | "cancelled",
  ) {
    super(message);
    this.name = "UploadError";
  }
}

interface UsePresignedUploadOptions {
  publicMode?: boolean;
  publicProcedureId?: string;
  categoria?: string;
  demoMode?: boolean;
  /** La radicación registra los metadatos dentro de su transacción, cuando existe el expediente. */
  diferirRegistroAdjunto?: boolean;
}

interface UploadResult {
  file: File;
  sha256: string;
  s3Key: string;
  /** Conteo calculado por el backend; nunca se recibe como dato autoritativo del navegador. */
  paginas?: number;
}

export async function uploadToPresignedUrl(
  url: string,
  file: File,
  headers: Record<string, string>,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
): Promise<void> {
  const config: AxiosRequestConfig<Blob> = {
    headers,
    signal,
    onUploadProgress: (event) => {
      if (event.total) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    },
  };

  await axios.put(url, file, config);
}

export function usePresignedUpload(
  options: UsePresignedUploadOptions = {},
) {
  const controllerRef = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<UploadStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<UploadError | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);

  const cancel = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.abort();
    }
  }, []);

  const upload = useCallback(
    async (file: File): Promise<UploadResult | null> => {
      const controller = new AbortController();
      controllerRef.current = controller;
      setStatus("validating");
      setProgress(0);
      setError(null);
      setResult(null);

      try {
        if (file.size === 0) {
          throw new UploadError(
            "Seleccione un archivo PDF no vacío.",
            "invalid-file",
          );
        }

        if ((options.publicMode || options.diferirRegistroAdjunto) && file.size > 20 * 1024 * 1024) {
          throw new UploadError('El PDF supera el máximo permitido de 20 MB.', 'invalid-file');
        }
        const lowerName = file.name.toLowerCase();
        const resolvedMime = lowerName.endsWith('.png')
          ? 'image/png'
          : (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg'))
          ? 'image/jpeg'
          : 'application/pdf';
        const esImagen = resolvedMime === 'image/jpeg' || resolvedMime === 'image/png';
        let validation: { valid: true } | { valid: false; reason: string };
        if (esImagen) {
          const headerBytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
          const esJpegValido = resolvedMime === 'image/jpeg' && headerBytes.length >= 3 && headerBytes[0] === 0xff && headerBytes[1] === 0xd8 && headerBytes[2] === 0xff;
          const esPngValido = resolvedMime === 'image/png' && headerBytes.length >= 4 && headerBytes[0] === 0x89 && headerBytes[1] === 0x50 && headerBytes[2] === 0x4e && headerBytes[3] === 0x47;
          validation = esJpegValido || esPngValido
            ? { valid: true }
            : { valid: false, reason: 'El archivo seleccionado no tiene una firma binaria válida de imagen JPG/PNG.' };
        } else {
          validation = await validatePdfFile(file);
        }
        if (!validation.valid) {
          throw new UploadError(
            validation.reason,
            "invalid-magic-bytes",
          );
        }

        if (controller.signal.aborted) {
          throw new UploadError("La carga fue cancelada.", "cancelled");
        }

        setStatus("hashing");
        let sha256: string;
        try {
          sha256 = await calculateFileSha256(file);
        } catch (cause) {
          throw new UploadError(
            cause instanceof Error
              ? cause.message
              : "No fue posible calcular el hash SHA-256.",
            "hash",
          );
        }

        if (controller.signal.aborted) {
          throw new UploadError("La carga fue cancelada.", "cancelled");
        }

        setStatus("requesting-url");
        if (options.publicMode && !options.demoMode) {
          setStatus('uploading');
          if (!options.publicProcedureId) throw new Error('Seleccione primero el procedimiento.');
          const uploaded = await uploadPublicFile(file, controller.signal, options.publicProcedureId);
          if (uploaded.sha256 !== sha256 || uploaded.tamanoBytes !== file.size) throw new UploadError('El almacenamiento no confirmó la integridad del PDF.', 'confirmation');
          if (controller.signal.aborted) throw new UploadError('La carga fue cancelada.', 'cancelled');
          if (!/^expedientes\/\d{4}\/[0-9a-f-]+\.(pdf|jpe?g|png)$/i.test(uploaded.s3Key)) {
            throw new UploadError('El almacenamiento no confirmó una referencia válida para el archivo.', 'confirmation');
          }
          const result: UploadResult = { file, sha256, s3Key: uploaded.s3Key, paginas: uploaded.paginas ?? 1 };
          setResult(result); setProgress(100); setStatus('success');
          return result;
        }
        let presigned: PresignedUrlResponse;
        if (options.demoMode) {
          await new Promise<void>((resolve, reject) => {
            const timeout = window.setTimeout(resolve, 350);
            controller.signal.addEventListener(
              "abort",
              () => {
                window.clearTimeout(timeout);
                reject(new UploadError("La carga fue cancelada.", "cancelled"));
              },
              { once: true },
            );
          });
          presigned = {
            uploadUrl: "demo://minio/presigned-upload",
            s3Key: `demo/${file.name}`,
            expiresIn: 900,
            requiredHeaders: { "Content-Type": "application/pdf" },
          };
        } else {
          try {
            const response = await apiClient.post<PresignedUrlResponse>(
              "/api/v1/storage/presigned-url",
              {
                nombreArchivo: file.name,
                mimeType: resolvedMime,
                tamanoBytes: file.size,
                checksumSha256: sha256,
                sha256Hash: sha256,
                categoria: options.categoria ?? "EXPEDIENTE_INGRESO",
              } satisfies PresignedUrlRequest,
              { signal: controller.signal },
            );
            presigned = response.data;
            if (!presigned || typeof presigned.uploadUrl !== 'string' ||
                typeof presigned.s3Key !== 'string' ||
                !/^expedientes\/\d{4}\/[0-9a-f-]+\.(pdf|jpe?g|png)$/i.test(presigned.s3Key)) {
              throw new Error('El almacenamiento no devolvió una referencia válida para el archivo.');
            }
          } catch (cause) {
            if (controller.signal.aborted) {
              throw new UploadError("La carga fue cancelada.", "cancelled");
            }
            throw new UploadError(
              cause instanceof Error
                ? cause.message
                : "No fue posible solicitar la URL prefirmada.",
              "presigned-url",
            );
          }
        }

        setStatus("uploading");
        try {
          if (options.demoMode) {
            await new Promise<void>((resolve, reject) => {
              let currentProgress = 0;
              const interval = window.setInterval(() => {
                if (controller.signal.aborted) {
                  window.clearInterval(interval);
                  reject(new UploadError("La carga fue cancelada.", "cancelled"));
                  return;
                }
                currentProgress += 10;
                setProgress(currentProgress);
                if (currentProgress >= 100) {
                  window.clearInterval(interval);
                  resolve();
                }
              }, 80);
            });
          } else {
            await uploadToPresignedUrl(
              presigned.uploadUrl,
              file,
              {
                "Content-Type": resolvedMime,
                ...presigned.requiredHeaders,
              },
              controller.signal,
              setProgress,
            );
          }
        } catch (cause) {
          if (controller.signal.aborted) {
            throw new UploadError("La carga fue cancelada.", "cancelled");
          }
          throw new UploadError(
            cause instanceof Error
              ? cause.message
              : "La carga directa al almacenamiento falló.",
            "upload",
          );
        }

        if (!options.demoMode && !options.diferirRegistroAdjunto) {
          try {
            const confirmation = await apiClient.post<{ confirmado?: unknown }>(
              "/api/v1/storage/confirmar-carga",
              {
                s3Key: presigned.s3Key,
                sha256Hash: sha256,
              },
              { signal: controller.signal },
            );
            if (confirmation.data?.confirmado !== true) {
              throw new UploadError(
                "El servidor no confirmó el registro del documento.",
                "confirmation",
              );
            }
          } catch {
            throw new UploadError(
              "La subida terminó, pero no se pudo confirmar el registro del documento. El objeto puede permanecer en almacenamiento.",
              controller.signal.aborted ? "cancelled" : "confirmation",
            );
          }
        }

        let paginas = 1;
        if (!esImagen) {
          try {
            const res = await apiClient.post<{ paginas: number }>(
              "/api/v1/tramites/analizar-pdf",
              file,
              {
                signal: controller.signal,
                headers: { "Content-Type": "application/pdf" },
              },
            );
            if (res.data?.paginas) paginas = res.data.paginas;
          } catch {
            paginas = 1;
          }
        }
const uploaded: UploadResult = { file, sha256, s3Key: presigned.s3Key, paginas };
        setProgress(100);
        setResult(uploaded);
        setStatus("success");
        return uploaded;
      } catch (cause) {
        if (options.publicMode && cause instanceof ApiHttpError) {
          const detalles = cause.problemDetails.invalidParams?.slice(0, 3).map(p => p.reason).join(' ');
          const referencia = /^[0-9a-f-]{32,36}$/i.test(cause.correlationId) ? ` Referencia: ${cause.correlationId}.` : '';
          const publicError = new UploadError(`${detalles || cause.message}${referencia}`, 'upload');
          setError(publicError); setStatus('error'); return null;
        }
        const uploadError =
          cause instanceof UploadError
            ? cause
            : new UploadError(options.publicMode
              ? (controller.signal.aborted ? 'La carga fue cancelada.' : cause instanceof Error && !(cause instanceof TypeError) && !(cause instanceof SyntaxError)
                ? cause.message : 'No se pudo contactar con el servicio de carga pública. Compruebe su conexión y vuelva a intentarlo.')
              : 'La operación de carga falló.', controller.signal.aborted ? 'cancelled' : 'upload');
        setError(uploadError);
        setStatus(uploadError.kind === "cancelled" ? "cancelled" : "error");
        return null;
      } finally {
        controllerRef.current = null;
      }
    },
    [options.categoria, options.demoMode, options.diferirRegistroAdjunto, options.publicMode, options.publicProcedureId],
  );

  return { upload, cancel, status, progress, error, result };
}
