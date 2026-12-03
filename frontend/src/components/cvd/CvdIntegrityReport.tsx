/**
 * CvdIntegrityReport — F_ADRIANO / ENT-M04-05 / T-FE-DOC-04.
 * Dictamen visual de autenticidad CVD con valor probatorio formal:
 * escudo institucional, firma PAdES-BES, titular del certificado RENIEC,
 * fecha/hora de sellado TSA (RFC 3161) y descarga del documento cotejado.
 */
import { useState } from "react";
import { env } from "../../config/env";
import type { ValidacionCVDResult } from "../../types/validadorCvd";

interface CvdIntegrityReportProps {
  resultado: ValidacionCVDResult;
}

function formatoFechaHora(valor: string | null): string {
  if (!valor) return "—";
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return valor;
  return new Intl.DateTimeFormat("es-PE", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "America/Lima",
  }).format(d);
}

async function descargarDictamenPdf(resultado: ValidacionCVDResult): Promise<void> {
  const ruta = `/api/v1/public/validar/${encodeURIComponent(resultado.cvd)}/dictamen`;
  const urlEndpoint = ruta.startsWith("http") ? ruta : `${env.apiBaseUrl}${ruta}`;

  const respuesta = await fetch(urlEndpoint, { method: "GET" });
  if (!respuesta.ok) {
    throw new Error(`No se pudo generar el dictamen PDF (HTTP ${respuesta.status}).`);
  }

  const blob = await respuesta.blob();
  const pdfBlob =
    blob.type === "application/pdf"
      ? blob
      : new Blob([blob], { type: "application/pdf" });
  const url = URL.createObjectURL(pdfBlob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `dictamen-cvd-${resultado.cvd}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function EscudoSuiza() {
  return (
    <span
      className="grid h-14 w-14 shrink-0 place-items-center rounded-full border-2 border-blue-800 bg-white text-xl font-black text-blue-800"
      aria-hidden="true"
      title="Escudo institucional IESTP Suiza"
    >
      S
    </span>
  );
}

export default function CvdIntegrityReport({ resultado }: CvdIntegrityReportProps) {
  const { documento } = resultado;
  const [descargandoDictamen, setDescargandoDictamen] = useState(false);
  const [errorDictamen, setErrorDictamen] = useState<string | null>(null);

  const manejarDescargaDictamen = async () => {
    setErrorDictamen(null);
    setDescargandoDictamen(true);
    try {
      await descargarDictamenPdf(resultado);
    } catch (err) {
      setErrorDictamen(
        err instanceof Error
          ? err.message
          : "No se pudo descargar el dictamen PDF.",
      );
    } finally {
      setDescargandoDictamen(false);
    }
  };

  if (resultado.esDemo && documento) {
    return (
      <section
        role="status"
        aria-label={`Registro CVD de demostración ${resultado.cvd}`}
        className="overflow-hidden rounded-xl border-2 border-amber-500 bg-white shadow-sm"
      >
        <header className="flex items-center gap-4 bg-amber-700 p-5 text-white">
          <EscudoSuiza />
          <div>
            <p className="text-xs font-bold uppercase tracking-widest opacity-80">
              IESTP Suiza · Registro CVD de demostración
            </p>
            <h2 className="text-xl font-black">Código localizado · MODO DEMO</h2>
            <p className="font-mono text-sm">CVD {resultado.cvd}</p>
          </div>
        </header>
        <div className="grid gap-4 p-6 text-sm md:grid-cols-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
              Documento de prueba
            </p>
            <p className="mt-1 font-bold text-slate-800">{documento.numeroDocumento}</p>
            <p className="mt-2 text-slate-600">{documento.asunto}</p>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
              Registro simulado
            </p>
            <p className="mt-1 text-slate-700">{documento.firmantes[0]?.nombre}</p>
            <p className="mt-2 break-all font-mono text-xs text-slate-500">
              Hash SHA-256: {documento.hashIntegridadSha256}
            </p>
          </div>
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 font-semibold text-amber-900 md:col-span-2">
            {resultado.mensajeSeguridad}
          </p>
        </div>
      </section>
    );
  }

  if (!resultado.esValido || !documento) {
    return (
      <section
        role="alert"
        aria-live="assertive"
        className="overflow-hidden rounded-xl border-2 border-red-600 bg-white shadow-sm"
      >
        <header className="flex items-center gap-4 bg-red-700 p-5 text-white">
          <EscudoSuiza />
          <div>
            <p className="text-xs font-bold uppercase tracking-widest opacity-80">
              IESTP Suiza · Dictamen de verificación CVD
            </p>
            <h2 className="text-xl font-black">Documento no reconocido o adulterado</h2>
            <p className="text-sm opacity-90">
              CVD {resultado.cvd} · sin validez legal. No lo use como sustento.
            </p>
          </div>
        </header>
        <div className="p-6">
          <p className="text-sm leading-6 text-slate-700">{resultado.mensajeSeguridad}</p>
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            Posible documento apócrifo o alterado tras su emisión. Apersónese a la Secretaría
            Académica del instituto en Pucallpa con el ejemplar físico para el cotejo manual.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-live="polite"
      aria-label={`Dictamen de autenticidad del CVD ${resultado.cvd}`}
      className="overflow-hidden rounded-xl border-2 border-emerald-700 bg-white shadow-sm"
    >
      <header className="flex flex-wrap items-center gap-4 bg-emerald-800 p-5 text-white">
        <EscudoSuiza />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-widest opacity-80">
            IESTP Suiza · Certificado de autenticidad · D.S. N° 070-2013-PCM
          </p>
          <h2 className="text-xl font-black">Documento auténtico y vigente</h2>
          <p className="font-mono text-sm opacity-90">CVD {resultado.cvd}</p>
        </div>
        <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-emerald-800">
          ✓ PAdES-BES VERIFICADO
        </span>
      </header>

      <div className="grid gap-6 p-6 md:grid-cols-2">
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-400">
              Documento emitido
            </dt>
            <dd className="mt-1 font-bold text-slate-800">{documento.numeroDocumento}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-400">Asunto</dt>
            <dd className="mt-1 leading-5 text-slate-700">{documento.asunto}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-400">
              Fecha y hora de emisión
            </dt>
            <dd className="mt-1 text-slate-700">{formatoFechaHora(documento.fechaEmision)}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-400">
              Sellado de tiempo TSA (RFC 3161)
            </dt>
            <dd className="mt-1 font-bold text-slate-800">
              {formatoFechaHora(resultado.selloTiempoTsa)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-400">
              Hash SHA-256 (integridad)
            </dt>
            <dd className="mt-1 break-all font-mono text-xs text-slate-600">
              {documento.hashIntegridadSha256}
            </dd>
          </div>
        </dl>

        <div>
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400">
            Titulares del certificado digital (RENIEC)
          </h3>
          <ul className="mt-3 space-y-3">
            {documento.firmantes.map((f) => (
              <li
                key={`${f.nombre}-${f.cargo}`}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3"
              >
                <p className="font-bold text-slate-800">{f.nombre}</p>
                <p className="text-xs text-slate-500">{f.cargo}</p>
                <p className="mt-1 text-xs text-slate-500">
                  Firma: {formatoFechaHora(f.fechaFirma)} · {f.entidadCertificadora}
                </p>
              </li>
            ))}
          </ul>
          {(() => {
            const rutaCruda = documento.urlDescargaAutentica;
            const rutaPublica =
              !rutaCruda || rutaCruda.startsWith("/api/v1/storage/download/")
                ? `/api/v1/public/validar/${encodeURIComponent(resultado.cvd)}/documento`
                : rutaCruda;
            const href =
              rutaPublica.startsWith("/api/") && env.apiBaseUrl
                ? `${env.apiBaseUrl}${rutaPublica}`
                : rutaPublica;
            const esSpaInterna = rutaPublica.startsWith("/") && !rutaPublica.startsWith("/api/");
            return (
              <a
                href={href}
                {...(esSpaInterna
                  ? {}
                  : { target: "_blank", rel: "noreferrer" })}
                className="mt-3 inline-block text-sm font-bold text-blue-700 underline"
              >
                Abrir documento original cotejado ↗
              </a>
            );
          })()}
        </div>
      </div>

      <footer className="flex flex-wrap items-center gap-3 border-t border-emerald-100 bg-emerald-50 px-6 py-4">
        <div className="mr-auto">
          <p className="text-sm text-emerald-800">{resultado.mensajeSeguridad}</p>
          {errorDictamen && (
            <p role="alert" className="mt-1 text-xs font-medium text-red-700">
              {errorDictamen}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void manejarDescargaDictamen()}
          disabled={descargandoDictamen}
          className="rounded-lg bg-emerald-700 px-5 py-2 text-sm font-semibold text-white transition hover:bg-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        >
          {descargandoDictamen ? "Generando dictamen PDF..." : "Descargar dictamen cotejado"}
        </button>
      </footer>
    </section>
  );
}
