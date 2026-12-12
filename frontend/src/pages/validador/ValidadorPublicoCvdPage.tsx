/**
 * ValidadorPublicoCvdPage — SIGD RENATO · IMP-04.
 * Portal público y anónimo (/validador-cvd y /validador-cvd/:cvd): sin inicio de sesión ni JWT.
 * Presentación sobria en lenguaje natural para el ciudadano, con detalles técnicos plegables.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import CvdIntegrityReport from "../../components/cvd/CvdIntegrityReport";
import { useCvdPublicVerification } from "../../hooks/useCvdPublicVerification";
import {
  aplicarMascaraCvd,
  extraerCvdDeTexto,
  validarCvd,
} from "../../utils/cvdValidator";

interface CotejoLocalPdf {
  nombreArchivo: string;
  tamanoBytes: number;
  sha256Local: string;
  cvdDetectadoEnPdf: string | null;
}

type BarcodeDetectorCtor = {
  new (o: { formats: string[] }): {
    detect(v: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
  };
  getSupportedFormats?: () => Promise<string[]>;
};

const MENSAJE_QR_NO_COMPATIBLE =
  "Este navegador no cuenta con lector QR compatible. Puede escanear el código QR con la cámara de su celular o ingresar manualmente el código del documento.";

async function detectarSoporteQrNativo(): Promise<boolean> {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (!navigator.mediaDevices?.getUserMedia) return false;
  const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (typeof Detector !== "function") return false;
  if (typeof Detector.getSupportedFormats === "function") {
    try {
      const formatos = await Detector.getSupportedFormats();
      return Array.isArray(formatos) && formatos.includes("qr_code");
    } catch {
      return false;
    }
  }
  return true;
}

async function calcularSha256Navegador(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("El navegador actual no permite comprobar el archivo localmente.");
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export default function ValidadorPublicoCvdPage() {
  const { cvd: cvdParam } = useParams<{ cvd?: string }>();
  const [searchParams] = useSearchParams();
  const [codigo, setCodigo] = useState("");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [camaraActiva, setCamaraActiva] = useState(false);
  const [camaraError, setCamaraError] = useState<string | null>(null);
  const [soportaQrNativo, setSoportaQrNativo] = useState<boolean | null>(null);
  const [cotejoLocal, setCotejoLocal] = useState<CotejoLocalPdf | null>(null);
  const [errorArchivoLocal, setErrorArchivoLocal] = useState<string | null>(null);
  const [calculandoHash, setCalculandoHash] = useState(false);

  const { resultado, error, isValidando, verificar, limpiar } = useCvdPublicVerification();
  const entradaArchivoRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const escaneoRef = useRef<number | null>(null);
  const ultimoAutoConsultadoRef = useRef<string | null>(null);

  const detenerCamara = () => {
    if (escaneoRef.current) cancelAnimationFrame(escaneoRef.current);
    escaneoRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCamaraActiva(false);
  };

  useEffect(() => {
    let cancelado = false;
    void detectarSoporteQrNativo().then((ok) => {
      if (!cancelado) setSoportaQrNativo(ok);
    });
    const onOcultar = () => {
      if (document.visibilityState === "hidden") detenerCamara();
    };
    const onSalir = () => detenerCamara();
    document.addEventListener("visibilitychange", onOcultar);
    window.addEventListener("pagehide", onSalir);
    return () => {
      cancelado = true;
      document.removeEventListener("visibilitychange", onOcultar);
      window.removeEventListener("pagehide", onSalir);
      detenerCamara();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const candidato = (cvdParam ?? searchParams.get("cvd") ?? "").trim().toUpperCase();
    if (!candidato || ultimoAutoConsultadoRef.current === candidato) return;
    ultimoAutoConsultadoRef.current = candidato;
    setCodigo(candidato);
    const chequeo = validarCvd(candidato);
    if (chequeo.valido) {
      setMensaje(null);
      verificar(chequeo.normalizado);
    } else {
      setMensaje(chequeo.motivo ?? "El código recibido no tiene un formato válido.");
    }
  }, [cvdParam, searchParams, verificar]);

  const verificarCodigo = (valor?: string) => {
    const crudo = (valor ?? codigo).trim().toUpperCase();
    if (!crudo) {
      setMensaje("Ingrese el código de verificación del documento.");
      return;
    }
    const chequeo = validarCvd(crudo);
    if (!chequeo.valido) {
      setMensaje(chequeo.motivo ?? "El código ingresado no es válido.");
      return;
    }
    setMensaje(null);
    setCodigo(chequeo.normalizado);
    verificar(chequeo.normalizado);
  };

  const manejarArchivoPdfLocal = async (archivo: File) => {
    setErrorArchivoLocal(null);
    setCalculandoHash(true);
    try {
      const buffer = await archivo.arrayBuffer();
      const cabecera = new TextDecoder("latin1").decode(buffer.slice(0, 8));
      if (!cabecera.startsWith("%PDF-")) {
        setCotejoLocal(null);
        setErrorArchivoLocal("El archivo seleccionado no es un documento PDF válido.");
        return;
      }

      const sha256Local = await calcularSha256Navegador(buffer);
      const muestraTexto = new TextDecoder("latin1").decode(
        buffer.slice(0, Math.min(buffer.byteLength, 2_000_000)),
      );
      const cvdDetectado = extraerCvdDeTexto(muestraTexto);

      setCotejoLocal({
        nombreArchivo: archivo.name,
        tamanoBytes: archivo.size,
        sha256Local,
        cvdDetectadoEnPdf: cvdDetectado,
      });

      if (!resultado && !codigo.trim() && cvdDetectado) {
        setCodigo(cvdDetectado);
        setMensaje(null);
        verificar(cvdDetectado);
      }
    } catch (err: unknown) {
      setCotejoLocal(null);
      setErrorArchivoLocal(
        err instanceof Error
          ? err.message
          : "No se pudo comprobar el archivo seleccionado.",
      );
    } finally {
      setCalculandoHash(false);
    }
  };

  const iniciarCamara = async () => {
    setCamaraError(null);
    const compatible = soportaQrNativo ?? (await detectarSoporteQrNativo());
    setSoportaQrNativo(compatible);
    if (!compatible) {
      setCamaraError(MENSAJE_QR_NO_COMPATIBLE);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      streamRef.current = stream;
      setCamaraActiva(true);
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.play()?.catch?.(() => undefined);
          bucleEscaneo(video);
        }
      });
    } catch {
      detenerCamara();
      setCamaraError(
        "No se pudo acceder a la cámara. Puede escanear el código QR con su celular o ingresar manualmente el código.",
      );
    }
  };

  const bucleEscaneo = (video: HTMLVideoElement) => {
    const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    if (!Detector) {
      detenerCamara();
      setCamaraError(MENSAJE_QR_NO_COMPATIBLE);
      return;
    }
    const detector = new Detector({ formats: ["qr_code"] });
    const escanearFrame = async () => {
      if (!streamRef.current) return;
      try {
        if (video.readyState >= 2) {
          const texto = (await detector.detect(video))?.[0]?.rawValue ?? "";
          const cvd = texto ? extraerCvdDeTexto(texto) : null;
          if (cvd) {
            detenerCamara();
            setCodigo(cvd);
            setMensaje(null);
            verificar(cvd);
            return;
          }
        }
      } catch {
        /* reintenta en el siguiente frame */
      }
      if (streamRef.current) {
        escaneoRef.current = requestAnimationFrame(escanearFrame);
      }
    };
    escaneoRef.current = requestAnimationFrame(escanearFrame);
  };

  const sha256Referencia =
    resultado?.integridadCustodia?.sha256Referencia ??
    (resultado?.documento?.hashIntegridadSha256 || null);

  const estadoComparacionLocal: "COINCIDE" | "NO_COINCIDE" | "SIN_REFERENCIA" | null = (() => {
    if (!cotejoLocal) return null;
    if (!sha256Referencia) return "SIN_REFERENCIA";
    return cotejoLocal.sha256Local.toLowerCase() === sha256Referencia.toLowerCase()
      ? "COINCIDE"
      : "NO_COINCIDE";
  })();

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
              IESTP Suiza · Portal Ciudadano
            </p>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              Verificación de documentos
            </h1>
            <p className="text-sm text-slate-600">
              Confirme la autenticidad y estado de un documento emitido o registrado en SIGD.
            </p>
          </div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            ← Volver al inicio
          </Link>
        </div>
      </header>

      <section className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6">
        {/* Barra principal de verificación */}
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Verificar documento por código o QR */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">Verificar documento</h2>
              <button
                type="button"
                onClick={camaraActiva ? detenerCamara : iniciarCamara}
                className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800 transition hover:bg-blue-100"
              >
                {camaraActiva ? "■ Detener cámara" : "◉ Escanear QR"}
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Ingrese el código impreso junto al QR en la parte inferior del documento.
            </p>

            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row">
              <input
                id="codigo-cvd"
                type="text"
                value={codigo}
                onChange={(e) => {
                  setCodigo(aplicarMascaraCvd(e.target.value));
                  limpiar();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") verificarCodigo();
                }}
                placeholder="Ej. CVD-2026-A1B2C3D4E5F60718"
                spellCheck={false}
                autoComplete="off"
                maxLength={40}
                aria-label="Código de verificación del documento"
                aria-invalid={mensaje ? true : undefined}
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm uppercase placeholder:font-sans placeholder:normal-case focus:border-blue-600 focus:ring-2 focus:ring-blue-100 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => verificarCodigo()}
                disabled={isValidando}
                className="rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isValidando ? "Verificando..." : "Verificar"}
              </button>
            </div>

            {camaraActiva && (
              <div className="mt-3 rounded-lg border border-blue-200 bg-slate-950 p-2.5">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className="h-48 w-full rounded object-cover"
                  aria-label="Vista previa de la cámara para escanear el QR del documento"
                />
                <p className="mt-1.5 text-center text-xs text-slate-300">
                  Apunte la cámara al código QR del documento…
                </p>
              </div>
            )}

            {camaraError && (
              <p
                role="status"
                className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900"
              >
                {camaraError}
              </p>
            )}

            {mensaje && (
              <p
                role="status"
                className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-sm text-blue-900"
              >
                {mensaje}
              </p>
            )}
          </div>

          {/* Comprobar archivo PDF en el dispositivo del usuario */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
            <h2 className="text-base font-bold text-slate-900">Comprobar archivo PDF</h2>
            <p className="mt-1 text-xs text-slate-500">
              Su archivo permanece en su dispositivo y no se envía al servidor.
            </p>

            <label
              role="button"
              tabIndex={0}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const archivo = e.dataTransfer.files?.[0];
                if (archivo) void manejarArchivoPdfLocal(archivo);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  entradaArchivoRef.current?.click();
                }
              }}
              className="mt-3 flex cursor-pointer items-center justify-center gap-3 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm text-slate-600 transition hover:border-blue-400 hover:bg-blue-50"
            >
              <span aria-hidden="true" className="text-xl">
                📄
              </span>
              <span>
                {calculandoHash
                  ? "Comprobando archivo..."
                  : "Seleccionar o arrastrar su archivo .PDF para comprobación del documento"}
              </span>
              <input
                ref={entradaArchivoRef}
                type="file"
                accept="application/pdf"
                className="sr-only"
                onChange={(e) => {
                  const archivo = e.target.files?.[0];
                  if (archivo) void manejarArchivoPdfLocal(archivo);
                  e.target.value = "";
                }}
              />
            </label>

            {errorArchivoLocal && (
              <p
                role="alert"
                className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-800"
              >
                {errorArchivoLocal}
              </p>
            )}

            {cotejoLocal && (
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate font-medium text-slate-800">
                    {cotejoLocal.nombreArchivo}{" "}
                    <span className="text-xs font-normal text-slate-500">
                      ({(cotejoLocal.tamanoBytes / 1024).toFixed(1)} KB)
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setCotejoLocal(null)}
                    className="shrink-0 text-xs font-semibold text-slate-500 hover:text-slate-800"
                  >
                    Quitar
                  </button>
                </div>

                {estadoComparacionLocal === "COINCIDE" && (
                  <div
                    role="status"
                    className="mt-2.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900"
                  >
                    ✓ El documento coincide con el original registrado en SIGD
                  </div>
                )}

                {estadoComparacionLocal === "NO_COINCIDE" && (
                  <div
                    role="alert"
                    className="mt-2.5 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold text-red-900"
                  >
                    ✕ El documento no coincide con el original. Puede corresponder a otra versión o
                    haber sido modificado
                  </div>
                )}

                {estadoComparacionLocal === "SIN_REFERENCIA" && (
                  <p role="status" className="mt-2 text-xs text-slate-600">
                    Ingrese el código del documento y pulse «Verificar» para comprobar si este archivo
                    coincide con el original.
                  </p>
                )}

                <details className="mt-2 text-xs text-slate-500">
                  <summary className="cursor-pointer select-none font-medium text-slate-600 hover:text-blue-800">
                    Detalles técnicos del archivo
                  </summary>
                  <p className="mt-1 break-all rounded bg-white px-2 py-1 font-mono text-[11px] text-slate-700">
                    SHA-256 local: {cotejoLocal.sha256Local}
                  </p>
                </details>
              </div>
            )}
          </div>
        </div>

        {/* Estado de consulta / error / dictamen */}
        {isValidando && (
          <div
            role="status"
            className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600 shadow-sm"
          >
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-700 border-t-transparent" />
            Verificando documento…
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 shadow-sm"
          >
            <p className="font-bold">{error.titulo}</p>
            <p className="mt-0.5">{error.detalle}</p>
          </div>
        )}

        {resultado && !isValidando && <CvdIntegrityReport resultado={resultado} />}

        <p className="pb-2 text-center text-xs text-slate-500">
          SIGD RENATO · IESTP Suiza · Consulta pública sin inicio de sesión · Ley N° 27269 y D.S. N° 070-2013-PCM
        </p>
      </section>
    </main>
  );
}
