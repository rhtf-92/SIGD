import { useEffect, useRef, useState } from "react";
import { etiquetaEstadoPago } from "../../services/tesoreriaService";
import type { CargoOficialTramite } from "../../types/cargoOficial";
import type { CargoDigitalResponse } from "../../types/tramiteWizardState";

export type CargoModalPayload = CargoOficialTramite | CargoDigitalResponse;

export interface CargoDigitalModalProps {
  isOpen: boolean;
  onClose: () => void;
  cargo: CargoModalPayload;
}

function formatoLima(fechaISO: string | null | undefined): string {
  if (!fechaISO) return "No registrado";
  const d = new Date(fechaISO);
  if (Number.isNaN(d.getTime())) return fechaISO;
  return new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export default function CargoDigitalModal({
  isOpen,
  onClose,
  cargo,
}: CargoDigitalModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    focusable?.item(0)?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }

      if (e.key !== "Tab" || !focusable?.length) return;

      const first = focusable.item(0);
      const last = focusable.item(focusable.length - 1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [isOpen, onClose]);

  if (!isOpen || !cargo) return null;

  const isDigitalResponse = "cut" in cargo;
  const codigoCut = isDigitalResponse ? cargo.cut : cargo.codigoExpediente;
  const solicitanteNombre = isDigitalResponse
    ? cargo.remitente
    : cargo.solicitante.nombreOrazonSocial;
  const tipoDoc = isDigitalResponse ? "DOC" : cargo.solicitante.tipoDocumento;
  const numDoc = isDigitalResponse ? "" : cargo.solicitante.numeroDocumento;
  const asunto = cargo.asunto;
  const folios = isDigitalResponse ? (cargo.totalFolios ?? 0) : cargo.cantidadFolios;
  const docPrincipalTipo = isDigitalResponse ? "SOLICITUD DIGITAL" : cargo.documentoPrincipalTipo;
  const horaRecepcion = isDigitalResponse
    ? cargo.fechaRecepcionOficial
    : cargo.horaRecepcion;
  const fechaLegal = isDigitalResponse
    ? cargo.fechaRadicacion
    : cargo.horaRecepcion;
  const operador = isDigitalResponse
    ? "Mesa de Partes Virtual 24×7"
    : cargo.operadorVentanillaNombre;
  const hashSha256 = isDigitalResponse
    ? cargo.hashTransaccion
    : cargo.hashSha256Recepcion;
  const pago = isDigitalResponse ? cargo.pago ?? null : null;
  const radicadoDiaSiguiente = !isDigitalResponse && cargo.radicadoDiaSiguiente;
  const horaCorteAplicada = !isDigitalResponse ? cargo.horaCorteAplicada : "16:30";

  function handleImprimirPdf() {
    window.print();
  }

  async function handleCopiarCut() {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(codigoCut);
      }
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    }
  }

  function handleIrTesoreria() {
    window.location.href = `/tesoreria?cut=${encodeURIComponent(codigoCut)}`;
  }

  function handleConsultarSeguimiento() {
    window.location.href = `/consulta/${encodeURIComponent(codigoCut)}`;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-cargo-modal"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/65 p-4 backdrop-blur-sm print:static print:inset-auto print:block print:overflow-visible print:bg-white print:p-0 print:backdrop-blur-none"
    >
      <div
        ref={dialogRef}
        className="relative w-full max-w-2xl rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200 print:w-full print:max-w-none print:rounded-none print:border print:border-slate-300 print:shadow-none"
      >
        {/* Barra modal (solo pantalla) */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3 print:hidden">
          <div>
            <h3 id="titulo-cargo-modal" className="text-sm font-bold text-slate-900">
              Constancia de Recepción de Trámite (CUT)
            </h3>
            <p className="text-xs text-slate-500">
              Documento institucional listo para guardar o imprimir en PDF
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition"
            aria-label="Cerrar ventana de cargo"
          >
            ✕
          </button>
        </div>

        {/* COMPROBANTE / CARGO OFICIAL INSTITUCIONAL (1 página A4 limpia) */}
        <div className="bg-white text-slate-900 [print-color-adjust:exact] [-webkit-print-color-adjust:exact]">
          {/* Encabezado Institucional Navy + Dorado */}
          <div className="bg-[#0B2545] text-white px-6 py-4 border-b-4 border-amber-400">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <img
                  src="/img/logo.jpg"
                  alt='Escudo oficial del IESTP "Suiza"'
                  className="h-14 w-14 rounded-xl border-2 border-amber-400/80 bg-white object-cover p-0.5 shrink-0"
                />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-300">
                    República del Perú · Gobierno Digital
                  </p>
                  <p className="text-sm sm:text-base font-extrabold leading-tight">
                    INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO &ldquo;SUIZA&rdquo;
                  </p>
                  <p className="text-[11px] text-blue-100 mt-0.5">
                    Pucallpa — Coronel Portillo — Ucayali · Mesa de Partes y Trámite Documentario
                  </p>
                </div>
              </div>
              <div className="hidden sm:block text-right shrink-0">
                <span className="inline-block rounded-md border border-amber-300/60 bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-200">
                  Constancia Oficial
                </span>
                <p className="mt-1 text-[10px] text-blue-200">TUO Ley N.° 27444</p>
              </div>
            </div>
          </div>

          <div className="p-6 space-y-5 print:p-5 print:space-y-4">
            {/* Bloque destacado: CUT + Orden de Pago */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border-2 border-[#1D63B8]/30 bg-blue-50/70 px-4 py-3 text-center sm:text-left">
                <p className="text-[10px] font-bold uppercase tracking-wider text-blue-800">
                  Código Único de Trámite (CUT)
                </p>
                <p className="mt-1 font-mono text-2xl font-black tracking-wide text-[#0B2545]">
                  {codigoCut}
                </p>
                <p className="mt-0.5 text-[10px] text-slate-600">
                  Use este código para consultar su avance y pagos
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-center sm:text-left flex flex-col justify-center">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Estado de Tesorería TUPA
                </p>
                {pago ? (
                  <>
                    <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                      {pago.codigoOrden} · S/ {pago.montoRequerido.toFixed(2)}
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-amber-800">
                      Estado: {etiquetaEstadoPago(pago.estado)}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="mt-1 text-sm font-bold text-slate-900">
                      Recepción documentaria registrada
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      Verifique detalle de orden en Consulta o Tesorería
                    </p>
                  </>
                )}
              </div>
            </div>

            {/* Tabla de Datos del Expediente */}
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <div className="bg-slate-100 px-4 py-2 border-b border-slate-200">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#0B2545]">
                  Datos del Expediente Asentado
                </p>
              </div>
              <dl className="divide-y divide-slate-200 text-xs">
                <div className="grid grid-cols-3 gap-2 px-4 py-2.5">
                  <dt className="font-bold text-slate-600">Solicitante / Administrado</dt>
                  <dd className="col-span-2 font-semibold text-slate-900">{solicitanteNombre}</dd>
                </div>
                {numDoc ? (
                  <div className="grid grid-cols-3 gap-2 px-4 py-2.5">
                    <dt className="font-bold text-slate-600">{tipoDoc}</dt>
                    <dd className="col-span-2 font-mono text-slate-900">{numDoc}</dd>
                  </div>
                ) : null}
                <div className="grid grid-cols-3 gap-2 px-4 py-2.5">
                  <dt className="font-bold text-slate-600">Asunto del trámite</dt>
                  <dd className="col-span-2 text-slate-900">{asunto}</dd>
                </div>
                <div className="grid grid-cols-3 gap-2 px-4 py-2.5">
                  <dt className="font-bold text-slate-600">Documento y folios</dt>
                  <dd className="col-span-2 text-slate-900">
                    {docPrincipalTipo} · {folios} foja(s)
                  </dd>
                </div>
                <div className="grid grid-cols-3 gap-2 px-4 py-2.5">
                  <dt className="font-bold text-slate-600">Recepción real (Lima)</dt>
                  <dd className="col-span-2 font-mono text-slate-900">{formatoLima(horaRecepcion)}</dd>
                </div>
                <div className="grid grid-cols-3 gap-2 px-4 py-2.5">
                  <dt className="font-bold text-slate-600">Fecha de cómputo legal</dt>
                  <dd className="col-span-2 font-mono text-slate-900">{formatoLima(fechaLegal)}</dd>
                </div>
                <div className="grid grid-cols-3 gap-2 px-4 py-2.5">
                  <dt className="font-bold text-slate-600">Canal / Operador</dt>
                  <dd className="col-span-2 text-slate-900">{operador}</dd>
                </div>
              </dl>
            </div>

            {radicadoDiaSiguiente && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-950">
                <p className="font-bold">Nota normativa LPAG (TUO Ley N.° 27444):</p>
                <p className="mt-0.5 leading-snug">
                  Ingreso registrado fuera del horario de corte de las {horaCorteAplicada} hrs. La radicación formal se computa a partir de las 08:00 hrs del día hábil siguiente.
                </p>
              </div>
            )}

            {/* Indicaciones de continuidad + Integridad */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[11px] text-slate-700 space-y-1.5">
              <p className="font-bold text-[#0B2545]">Indicaciones para continuar su trámite:</p>
              <p>
                1. Si su trámite tiene derecho de pago pendiente, ingrese a{" "}
                <strong className="font-mono">/tesoreria</strong> con el código{" "}
                <strong className="font-mono">{codigoCut}</strong> para registrar su comprobante (Caja, Banco o Yape).
              </p>
              <p>
                2. Consulte el avance y la resolución final firmada digitalmente en{" "}
                <strong className="font-mono">/consulta</strong> con su CUT.
              </p>
              <p className="pt-1 border-t border-slate-200 font-mono text-[10px] text-slate-500 break-all">
                Huella SHA-256 del cargo: {hashSha256 || "registrada en servidor SIGD"}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-[10px] text-slate-500">
              <span>Sistema Integral de Gestión Documentaria (SIGD) · IESTP &ldquo;Suiza&rdquo;</span>
              <span>Conserve este comprobante oficial para todo reclamo</span>
            </div>
          </div>
        </div>

        {/* Acciones del Modal (Ocultas en Impresión) */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4 print:hidden">
          <button
            type="button"
            onClick={handleCopiarCut}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            {copiado ? "✓ ¡Copiado!" : "Copiar CUT"}
          </button>
          {pago && pago.estado !== "VALIDADO" && pago.estado !== "EXONERADO" && (
            <button
              type="button"
              onClick={handleIrTesoreria}
              className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-700 transition cursor-pointer"
            >
              Pagar en Tesorería →
            </button>
          )}
          <button
            type="button"
            onClick={handleConsultarSeguimiento}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            Consultar seguimiento
          </button>
          <button
            type="button"
            onClick={handleImprimirPdf}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B2545] px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#134074] transition cursor-pointer"
          >
            Descargar / Imprimir Cargo (PDF)
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            Finalizar y Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
