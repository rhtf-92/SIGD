/**
 * ValidadorPublicoCvdPage
 * Portal 100% público y anónimo (/validador-cvd): sin login, sin JWT.
 * Soporta verificación por código CVD, lectura de ?cvd= en URL, escaneo QR
 * con cámara web y cotejo criptográfico SHA-256 de archivos PDF.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import jsQR from "jsqr";

import CvdIntegrityReport from "../../components/cvd/CvdIntegrityReport";
import { useCvdPublicVerification } from "../../hooks/useCvdPublicVerification";
import { useAuthStore } from "../../stores/authStore";
import {
  CVD_INPUT_MASK_HINT,
  aplicarMascaraCvd,
  extraerCvdDeTexto,
  validarCvd,
} from "../../utils/cvdValidator";

const ROLES_GESTION_CVD = new Set([
  "ADMINISTRADOR",
  "DIRECTOR",
  "SECRETARIO",
  "ESPECIALISTA",
]);

export default function ValidadorPublicoCvdPage() {
  const [searchParams] = useSearchParams();
  const { isAuthenticated, usuario } = useAuthStore();
  const [codigo, setCodigo] = useState("");
  const [nombreArchivoAnalizado, setNombreArchivoAnalizado] = useState<string | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [camaraActiva, setCamaraActiva] = useState(false);
  const [camaraError, setCamaraError] = useState<string | null>(null);
  const [modoEscaneo, setModoEscaneo] = useState<"nativo" | "js" | null>(null);
  const {
    resultado,
    error,
    isValidando,
    verificar,
    verificarArchivo,
    limpiar,
  } = useCvdPublicVerification();
  const entradaArchivoRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const escaneoRef = useRef<number | null>(null);
  const ultimaUrlVerificadaRef = useRef<string | null>(null);

  const puedeGestionar =
    isAuthenticated && Boolean(usuario?.rol && ROLES_GESTION_CVD.has(usuario.rol));

  const detenerCamara = () => {
    if (escaneoRef.current) cancelAnimationFrame(escaneoRef.current);
    escaneoRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCamaraActiva(false);
    setModoEscaneo(null);
  };

  useEffect(() => () => detenerCamara(), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const cvdQuery = searchParams.get("cvd")?.trim();
    if (!cvdQuery) return;
    const normalizado = aplicarMascaraCvd(cvdQuery);
    if (ultimaUrlVerificadaRef.current === normalizado) return;
    const chequeo = validarCvd(normalizado);
    setCodigo(normalizado);
    if (chequeo.valido) {
      ultimaUrlVerificadaRef.current = chequeo.normalizado;
      setMensaje(null);
      setNombreArchivoAnalizado(null);
      verificar(chequeo.normalizado);
    } else {
      setMensaje(chequeo.motivo ?? "Código CVD inválido.");
    }
  }, [searchParams, verificar]);

  const verificarCodigo = (valor?: string) => {
    const crudo = (valor ?? codigo).trim().toUpperCase();
    if (!crudo) {
      setMensaje("Ingrese un código CVD para verificar.");
      return;
    }
    const chequeo = validarCvd(crudo);
    if (!chequeo.valido) {
      setMensaje(chequeo.motivo ?? "Código CVD inválido.");
      return;
    }
    setMensaje(null);
    setNombreArchivoAnalizado(null);
    setCodigo(chequeo.normalizado);
    verificar(chequeo.normalizado);
  };

  const manejarArchivoPdf = (archivo: File) => {
    if (
      archivo.type &&
      archivo.type !== "application/pdf" &&
      !archivo.name.toLowerCase().endsWith(".pdf")
    ) {
      setMensaje("Solo se admiten documentos en formato PDF (.pdf).");
      return;
    }
    setMensaje(null);
    setNombreArchivoAnalizado(archivo.name);
    const cvdIngresado = codigo.trim();
    if (cvdIngresado) {
      const chequeo = validarCvd(cvdIngresado);
      if (!chequeo.valido) {
        setMensaje(chequeo.motivo ?? "El código CVD ingresado es inválido.");
        return;
      }
      verificarArchivo(archivo, chequeo.normalizado);
      return;
    }
    verificarArchivo(archivo);
  };

  /** Escaneo QR con cámara: BarcodeDetector nativo con respaldo automático jsQR en canvas. */
  const iniciarCamara = async () => {
    setCamaraError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamaraError("Este navegador no permite acceso a la cámara. Escriba el CVD manualmente.");
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true });
      }
      streamRef.current = stream;
      setCamaraActiva(true);
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          Promise.resolve(video.play()).catch(() => undefined);
          bucleEscaneo(video);
        }
      });
    } catch {
      setCamaraError(
        "No se pudo acceder a la cámara (permiso denegado o sin cámara). Escriba el CVD manualmente.",
      );
    }
  };

  const bucleEscaneo = (video: HTMLVideoElement) => {
    const Detector = (
      window as unknown as {
        BarcodeDetector?: new (o: object) => {
          detect(v: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
        };
      }
    ).BarcodeDetector;

    let detector: { detect(v: HTMLVideoElement): Promise<Array<{ rawValue: string }>> } | null = null;
    if (Detector) {
      try {
        detector = new Detector({ formats: ["qr_code"] });
      } catch {
        detector = null;
      }
    }

    setModoEscaneo(detector ? "nativo" : "js");

    const canvas = !detector ? document.createElement("canvas") : null;
    const ctx = canvas
      ? canvas.getContext("2d", { willReadFrequently: true }) ?? canvas.getContext("2d")
      : null;

    let ultimoEscaneoMs = 0;
    let ultimoTextoNoCvd = "";

    const procesarTextoQr = (texto: string): boolean => {
      if (!texto) return false;
      const cvd = extraerCvdDeTexto(texto);
      if (cvd) {
        detenerCamara();
        setCodigo(cvd);
        setMensaje(null);
        setCamaraError(null);
        setNombreArchivoAnalizado(null);
        verificar(cvd);
        return true;
      }
      if (texto !== ultimoTextoNoCvd) {
        ultimoTextoNoCvd = texto;
        setCamaraError(
          "El código QR escaneado no corresponde a un código CVD válido (ej. CVD-2026-RD-000001-XXXX).",
        );
      }
      return false;
    };

    const escanearFrame = async () => {
      if (!streamRef.current) return;
      const ahora = performance.now();
      if (ahora - ultimoEscaneoMs >= 150 && video.readyState >= 2) {
        ultimoEscaneoMs = ahora;
        try {
          if (detector) {
            const texto = (await detector.detect(video))?.[0]?.rawValue ?? "";
            if (procesarTextoQr(texto)) return;
          } else if (canvas && ctx && video.videoWidth > 0 && video.videoHeight > 0) {
            if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
            }
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const qr = jsQR(imageData.data, canvas.width, canvas.height, {
              inversionAttempts: "attemptBoth",
            });
            if (qr?.data && procesarTextoQr(qr.data)) return;
          }
        } catch {
          /* reintenta en el siguiente frame */
        }
      }
      if (streamRef.current) {
        escaneoRef.current = requestAnimationFrame(escanearFrame);
      }
    };

    escaneoRef.current = requestAnimationFrame(escanearFrame);
  };

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-4xl px-6 py-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <Link
              to="/"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              ← Volver al inicio
            </Link>
            {puedeGestionar && (
              <Link
                to="/administracion/cvd"
                className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-100"
              >
                Gestionar / Emitir CVD →
              </Link>
            )}
          </div>
          <p className="text-sm font-bold text-blue-700">
            SIGD · Acceso público y anónimo (sin inicio de sesión)
          </p>
          <h1 className="text-2xl font-bold">
            Verificador público de Códigos de Verificación Digital (CVD)
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Contraste la autenticidad e integridad criptográfica de resoluciones y documentos
            emitidos por la institución · D.S. N° 070-2013-PCM.
          </p>
        </div>
      </header>

      <section className="mx-auto max-w-4xl px-6 py-8">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <label htmlFor="codigo-cvd" className="text-sm font-bold text-slate-700">
            Código CVD del documento
          </label>
          <p className="mt-1 text-xs text-slate-500">
            Formato: <code className="font-mono font-bold">{CVD_INPUT_MASK_HINT}</code>
          </p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <input
              id="codigo-cvd"
              type="text"
              value={codigo}
              onChange={(e) => {
                setCodigo(aplicarMascaraCvd(e.target.value));
                setMensaje(null);
                limpiar();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") verificarCodigo();
              }}
              placeholder="Ej. CVD-2026-RD-000001-A1B2"
              spellCheck={false}
              autoComplete="off"
              maxLength={40}
              aria-describedby="ayuda-cvd"
              aria-invalid={mensaje ? true : undefined}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-4 py-2.5 font-mono text-sm uppercase placeholder:font-sans placeholder:normal-case focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => verificarCodigo()}
              disabled={isValidando}
              className="rounded-lg bg-blue-700 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isValidando ? "Verificando..." : "Verificar"}
            </button>
          </div>
          <p id="ayuda-cvd" className="mt-1 text-xs text-slate-400">
            El código se encuentra en la estampa marginal o junto al código QR del documento.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={camaraActiva ? detenerCamara : iniciarCamara}
              className="rounded-full border border-blue-300 bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700 transition hover:bg-blue-100"
            >
              {camaraActiva ? "■ Detener cámara" : "◉ Escanear QR con cámara"}
            </button>
            {codigo && (
              <button
                type="button"
                onClick={() => {
                  setCodigo("");
                  setNombreArchivoAnalizado(null);
                  setMensaje(null);
                  limpiar();
                }}
                className="rounded-full border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
              >
                Limpiar
              </button>
            )}
          </div>

          {camaraActiva && (
            <div className="mt-4 rounded-xl border border-blue-200 bg-slate-950 p-3">
              <video
                ref={videoRef}
                muted
                playsInline
                className="h-56 w-full rounded-lg object-cover"
                aria-label="Vista previa de la cámara para escanear el QR del documento"
              />
              <p className="mt-2 text-center text-xs text-slate-300">
                Apunte la cámara al código QR del documento impreso…{" "}
                <span className="text-slate-400">
                  ({modoEscaneo === "nativo" ? "lector nativo activo" : "lector compatible activo"})
                </span>
              </p>
            </div>
          )}
          {camaraError && (
            <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              {camaraError}
            </p>
          )}

          <div className="mt-5 border-t border-slate-100 pt-5">
            <p className="text-sm font-bold text-slate-700">
              ¿Posee el PDF oficial? Coteje su integridad SHA-256 aquí
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              Si ingresó un código CVD arriba, verificaremos que el archivo PDF coincida byte a
              byte con el original emitido. Si lo deja vacío, buscaremos el documento por su huella
              SHA-256 o CVD embebido.
            </p>
            <label
              role="button"
              tabIndex={0}
              onDragOver={(e) => {
                e.preventDefault();
                setArrastrando(true);
              }}
              onDragLeave={() => setArrastrando(false)}
              onDrop={(e) => {
                e.preventDefault();
                setArrastrando(false);
                const archivo = e.dataTransfer.files?.[0];
                if (archivo) manejarArchivoPdf(archivo);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  entradaArchivoRef.current?.click();
                }
              }}
              className={`mt-3 flex cursor-pointer items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-8 text-sm transition ${
                arrastrando
                  ? "border-blue-500 bg-blue-50 text-blue-700"
                  : "border-slate-300 bg-slate-50 text-slate-500 hover:border-blue-400 hover:bg-blue-50"
              }`}
            >
              <span aria-hidden="true" className="text-2xl">⬆</span>
              <span>
                Seleccionar o soltar el documento <b>.PDF</b> — se calculará su huella SHA-256 en el
                navegador para verificar que no haya sido modificado.
              </span>
              <input
                ref={entradaArchivoRef}
                type="file"
                accept="application/pdf"
                className="sr-only"
                onChange={(e) => {
                  const archivo = e.target.files?.[0];
                  if (archivo) manejarArchivoPdf(archivo);
                  e.target.value = "";
                }}
              />
            </label>
            {nombreArchivoAnalizado && (
              <p className="mt-2 text-xs text-slate-600">
                Archivo analizado: <span className="font-mono font-semibold">{nombreArchivoAnalizado}</span>
              </p>
            )}
          </div>

          {mensaje && (
            <p role="status" className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
              {mensaje}
            </p>
          )}

          {isValidando && (
            <div role="status" className="mt-5 flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-700 border-t-transparent" />
              Consultando validador institucional…
            </div>
          )}

          {error && (
            <div role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              <p className="font-bold">{error.titulo}</p>
              <p className="mt-1">{error.detalle}</p>
              <p className="mt-2 text-xs opacity-70">Referencia interna: HTTP {error.codigoEstado}</p>
            </div>
          )}

          {resultado && !isValidando && (
            <div className="mt-5">
              <CvdIntegrityReport resultado={resultado} />
            </div>
          )}
        </div>

        <div className="mt-8 grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-bold text-slate-800">¿Qué es el CVD?</h2>
            <p className="mt-2 text-sm leading-5 text-slate-600">
              El Código de Verificación Digital es el identificador único estampado sobre cada
              documento electrónico emitido en el sistema. Contrastado contra el repositorio
              institucional, permite comprobar autenticidad, integridad criptográfica, vigencia y
              datos del firmante.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-bold text-slate-800">Marco normativo aplicable</h2>
            <ul className="mt-2 list-inside list-disc space-y-1 text-sm leading-5 text-slate-600">
              <li>Ley N° 27269 — Firmas y Certificados Digitales.</li>
              <li>D.S. N° 070-2013-PCM — Representación impresa y CVD.</li>
              <li>Ley N° 27444 — Ley del Procedimiento Administrativo General.</li>
            </ul>
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-slate-400">
          Validador Público CVD · SIGD · Consulta anónima sin credenciales
        </p>
      </section>
    </main>
  );
}
