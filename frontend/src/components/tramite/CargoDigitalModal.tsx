import { useEffect, useRef, useState } from "react";
import QrCodeView from "../common/QrCodeView";
import PasarelaPagoModal from "../tesoreria/PasarelaPagoModal";
import type { CargoOficialTramite } from "../../types/cargoOficial";
import type { CargoDigitalResponse, NotificacionCorreoFutEstado } from "../../types/tramiteWizardState";
import {
  descargarDocumentoSeguro,
  descargarFutSeguro,
  reenviarCorreoFutSeguro,
} from "../../services/descargaDocumentoService";
import { formatearFechaPeru, formatearHoraPeru } from "../../utils/fechaPeru";

export type CargoModalPayload = CargoOficialTramite | CargoDigitalResponse;

export interface CargoDigitalModalProps {
  isOpen: boolean;
  onClose: () => void;
  cargo: CargoModalPayload;
  modoVentanilla?: boolean;
  modoPublico?: boolean;
  ordenPago?: any;
  onIrBandeja?: () => void;
  onConsultarSeguimiento?: (cut: string) => void;
  onNuevoRegistro?: () => void;
}

function obtenerCodigoOrdenLegible(codigoRaw: string | undefined, cut: string): string {
  const c = (codigoRaw ?? "").trim();
  const sufijoCut = cut.replace(/^EXP-/i, "");
  if (!c) return `PAG-${sufijoCut}`;
  // Si el código es un UUID extenso (ej. OP/PAG-xxxxxxxx-xxxx-...), presentar versión institucional legible
  if (/^(?:OP|PAG)-[0-9a-f]{8}-[0-9a-f]{4}-/i.test(c)) {
    return `PAG-${sufijoCut}`;
  }
  return c;
}

export default function CargoDigitalModal({
  isOpen,
  onClose,
  cargo,
  modoVentanilla = false,
  modoPublico = false,
  ordenPago,
  onIrBandeja,
  onConsultarSeguimiento,
  onNuevoRegistro,
}: CargoDigitalModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [copiado, setCopiado] = useState(false);
  const [pasarelaAbierta, setPasarelaAbierta] = useState(false);
  const [ordenActual, setOrdenActual] = useState<any>(
    ordenPago ?? (cargo && "tesoreria" in cargo ? (cargo as any).tesoreria : undefined)
  );
  const [descargando, setDescargando] = useState(false);
  const [descargandoFut, setDescargandoFut] = useState(false);
  const [reenviandoCorreo, setReenviandoCorreo] = useState(false);
  const [correoEstado, setCorreoEstado] = useState<NotificacionCorreoFutEstado | undefined>(
    cargo && "notificacionCorreo" in cargo ? cargo.notificacionCorreo : undefined,
  );
  const [errorDescarga, setErrorDescarga] = useState<{ mensaje: string; detalle: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
  const numeroExpediente = isDigitalResponse ? (cargo.numeroExpediente ?? cargo.cut) : cargo.codigoExpediente;
  const solicitanteNombre = isDigitalResponse ? cargo.remitente : cargo.solicitante.nombreOrazonSocial;
  const procedimientoNombre = isDigitalResponse ? cargo.procedimientoNombre : cargo.documentoPrincipalTipo;
  const asunto = cargo.asunto;
  const folios = isDigitalResponse ? (cargo.totalFolios ?? 1) : cargo.cantidadFolios;
  const futResumen = isDigitalResponse ? cargo.fut : undefined;
  const correoActual = correoEstado ?? (isDigitalResponse ? cargo.notificacionCorreo : undefined);
  const fechaPresentacionRaw = isDigitalResponse ? cargo.fechaRecepcionOficial : cargo.horaRecepcion;
  const fechaPeru = formatearFechaPeru(fechaPresentacionRaw);
  const horaPeru = formatearHoraPeru(fechaPresentacionRaw);
  const canalPresentacion = modoVentanilla ? "Ventanilla Presencial" : "Mesa de Partes Virtual";
  const operadorPresencial = !isDigitalResponse ? cargo.operadorVentanillaNombre : null;

  const esExterno = isDigitalResponse ? (cargo.esUsuarioExterno ?? modoPublico) : modoPublico;
  const categoria = isDigitalResponse ? (cargo.categoriaProcedimiento ?? "TRAMITE") : "TRAMITE";
  const areaDestinataria = isDigitalResponse
    ? (cargo.areaDestinatariaNombre || "Secretaría Académica / Mesa de Partes")
    : "Mesa de Partes";
  const areaActual = isDigitalResponse
    ? (cargo.areaActualNombre || areaDestinataria)
    : "Mesa de Partes";
  const etapaActual = isDigitalResponse
    ? (cargo.etapaActual || (categoria === "VENTA"
        ? "Verificación de stock y disponibilidad"
        : categoria === "ALQUILER"
          ? "Verificación de disponibilidad y autorización"
          : "En espera de recepción formal"))
    : "Recepcionado en ventanilla";
  const estadoExpediente = isDigitalResponse ? (cargo.estadoExpediente || "REGISTRADO") : "RECEPCIONADO";
  const proximaAccion = isDigitalResponse
    ? (cargo.proximaAccion || (esExterno
        ? "Un funcionario recepcionará formalmente tu solicitud y te enviará el Cargo de Recepción por correo electrónico."
        : "Un funcionario recepcionará formalmente tu solicitud y recibirás el Cargo de Recepción en tu casilla institucional."))
    : "Tu expediente ha sido derivado para atención administrativa.";

  const recursoSolicitado = isDigitalResponse ? cargo.recursoSolicitado : undefined;
  const fechaSolicitada = isDigitalResponse ? cargo.fechaSolicitada : undefined;
  const horarioSolicitado = isDigitalResponse ? cargo.horarioSolicitado : undefined;

  const urlSeguimiento = isDigitalResponse ? cargo.qrValidationUrl : cargo.urlSeguimiento;
  const radicadoDiaSiguiente = !isDigitalResponse && cargo.radicadoDiaSiguiente;
  const horaCorteAplicada = !isDigitalResponse ? cargo.horaCorteAplicada : "16:30";
  const tokenValido =
    (cargo as any).tokenSeguimiento ||
    (typeof urlSeguimiento === "string" ? urlSeguimiento.match(/(?:token|constancia)=([a-f0-9]{64})/i)?.[1] : undefined);

  const tieneOrdenConImporte = Boolean(
    ordenActual &&
      ordenActual.estado !== "GRATUITO" &&
      ordenActual.estado !== "PENDIENTE_DISPONIBILIDAD" &&
      ordenActual.importe &&
      Number(ordenActual.importe) > 0,
  );
  const ordenPagada = ordenActual?.estado === "PAGADO" || ordenActual?.estado === "VERIFICADO";
  const codigoOrdenLegible = obtenerCodigoOrdenLegible(ordenActual?.codigo, codigoCut);

  async function handleCopiarCut() {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(codigoCut);
      }
    } finally {
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    }
  }

  function handleSeguimientoPublico() {
    if (onConsultarSeguimiento) {
      onConsultarSeguimiento(codigoCut);
      return;
    }
    const targetUrl =
      urlSeguimiento ||
      `/tramites/consulta-publica/${encodeURIComponent(codigoCut)}${tokenValido ? `#constancia=${tokenValido}` : ""}`;
    window.location.href = targetUrl;
  }

  async function handleDescargarFutPdf(abrirEnPestana = false) {
    setErrorDescarga(null);
    setDescargandoFut(true);
    try {
      const expedienteId = (cargo as any).expedienteId || (cargo as any).idExpediente;
      const target = expedienteId || codigoCut;
      const res = await descargarFutSeguro(target, codigoCut, {
        tokenSeguimiento: tokenValido,
        publico: esExterno,
        abrirEnPestaña: abrirEnPestana,
      });
      if (!res.ok) setErrorDescarga({ mensaje: res.mensaje, detalle: res.detalle });
    } catch (err: any) {
      setErrorDescarga({
        mensaje: "No se pudo descargar el FUT (PDF)",
        detalle: err?.message || "Intenta nuevamente en unos segundos.",
      });
    } finally {
      setDescargandoFut(false);
    }
  }

  async function handleReintentarCorreoFut() {
    setErrorDescarga(null);
    setReenviandoCorreo(true);
    try {
      const expedienteId = (cargo as any).expedienteId || (cargo as any).idExpediente;
      const target = expedienteId || codigoCut;
      const res = await reenviarCorreoFutSeguro(target, codigoCut, {
        tokenSeguimiento: tokenValido,
        publico: esExterno,
      });
      if (res.ok && res.data) {
        setCorreoEstado(res.data);
      } else {
        setErrorDescarga({
          mensaje: "No se pudo reintentar el envío de correo",
          detalle: res.error || "Puedes descargar tu FUT PDF directamente desde esta pantalla.",
        });
      }
    } finally {
      setReenviandoCorreo(false);
    }
  }

  async function handleDescargarOrdenPdf() {
    setErrorDescarga(null);
    setDescargando(true);
    try {
      const expedienteId = (cargo as any).expedienteId || (cargo as any).idExpediente;
      const target = ordenActual?.ordenId || expedienteId || codigoCut;
      const baseUrl = `/api/v1/tramites/publico/expedientes/${encodeURIComponent(target)}/orden-pago/pdf`;
      const res = await descargarDocumentoSeguro(baseUrl, `Orden_Pago_${codigoCut}.pdf`, {
        tokenSeguimiento: tokenValido,
        abrirEnPestaña: true,
      });
      if (!res.ok) setErrorDescarga({ mensaje: res.mensaje, detalle: res.detalle });
    } catch (err: any) {
      setErrorDescarga({
        mensaje: "No se pudo descargar la Orden de Pago",
        detalle: err?.message || "Intenta nuevamente en unos segundos.",
      });
    } finally {
      setDescargando(false);
    }
  }

  async function handleDescargarComprobantePdf() {
    setErrorDescarga(null);
    setDescargando(true);
    try {
      const baseUrl = esExterno
        ? `/api/v1/tramites/publico/expedientes/${encodeURIComponent(codigoCut)}/comprobante/pdf`
        : `/api/v1/tesoreria/pasarela/expedientes/${encodeURIComponent(codigoCut)}/comprobante/pdf`;
      const res = await descargarDocumentoSeguro(baseUrl, `Comprobante_${codigoCut}.pdf`, {
        tokenSeguimiento: tokenValido,
        abrirEnPestaña: true,
      });
      if (!res.ok) setErrorDescarga({ mensaje: res.mensaje, detalle: res.detalle });
    } catch (err: any) {
      setErrorDescarga({
        mensaje: "No se pudo descargar el Comprobante",
        detalle: err?.message || "Intenta nuevamente en unos segundos.",
      });
    } finally {
      setDescargando(false);
    }
  }

  const handlePagoExitoso = (res: any) => {
    setOrdenActual((prev: any) => ({
      ...prev,
      estado: "PAGADO",
      referenciaRecibo: res.referencia,
      reciboNumero: res.numeroRecibo,
    }));
  };

  const estadoCorreoBadge = (() => {
    if (!correoActual) return null;
    if (correoActual.estado === "ACEPTADO_GMAIL" || correoActual.enviado) {
      return {
        clase: "border-emerald-200 bg-emerald-50 text-emerald-900",
        titulo: "Correo aceptado para envío",
        detalle: `Enviado a ${correoActual.destinatario} con tu FUT PDF adjunto.`,
      };
    }
    if (correoActual.estado === "PENDIENTE" || correoActual.estado === "ENVIANDO") {
      return {
        clase: "border-blue-200 bg-blue-50 text-blue-950",
        titulo: "Confirmación pendiente de envío",
        detalle: `Estamos procesando el envío hacia ${correoActual.destinatario}.`,
      };
    }
    return {
      clase: "border-slate-300 bg-slate-50 text-slate-800",
      titulo: "No se pudo enviar la confirmación por correo",
      detalle:
        "Tu solicitud quedó registrada correctamente. Puedes descargar tu FUT PDF y consultar el seguimiento desde aquí sin volver a enviar el formulario.",
    };
  })();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-cargo-modal"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-3 sm:p-5 backdrop-blur-xs"
    >
      <div
        ref={dialogRef}
        className="relative w-full max-w-2xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
      >
        {/* SECCIÓN A — CONFIRMACIÓN INSTITUCIONAL */}
        <header className="bg-gradient-to-r from-[#002855] to-[#003B8B] px-6 py-5 text-white shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <img
                src="/images/insignia-suiza.png"
                alt="Insignia oficial del IESTP Público Suiza"
                className="h-12 w-12 rounded-xl bg-white p-1.5 object-contain shadow-sm shrink-0"
              />
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-300/40 px-2.5 py-0.5 text-[11px] font-bold text-emerald-100">
                  <span aria-hidden="true">✓</span>
                  <span>Constancia de Presentación</span>
                </div>
                <h2 id="titulo-cargo-modal" className="mt-1 text-lg sm:text-xl font-extrabold tracking-tight text-white">
                  Solicitud registrada correctamente
                </h2>
                <p className="text-xs text-blue-100 mt-0.5">
                  {esExterno
                    ? "Tu solicitud ha sido presentada al IESTP Público «Suiza»."
                    : "Tu solicitud fue registrada y se encuentra disponible en Mis Expedientes."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-blue-100 hover:bg-white/15 hover:text-white transition cursor-pointer print:hidden"
              aria-label="Cerrar constancia"
            >
              ✕
            </button>
          </div>
        </header>

        {/* CUERPO SCROLLEABLE */}
        <div className="overflow-y-auto p-5 sm:p-6 space-y-5 text-sm text-slate-800">
          {/* SECCIÓN B — IDENTIFICACIÓN */}
          <section aria-label="Identificación de la solicitud" className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Código Único de Trámite (CUT)
                </span>
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-xl sm:text-2xl font-black tracking-tight text-[#003B8B] font-mono">
                    {codigoCut}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopiarCut}
                    aria-label="Copiar CUT"
                    title={copiado ? "CUT copiado" : "Copiar CUT"}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#006EC7] hover:text-[#003B8B] transition cursor-pointer print:hidden"
                  >
                    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                    </svg>
                    <span>{copiado ? "Copiado" : "Copiar"}</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3 self-start sm:self-center">
                <div className="rounded-lg border border-slate-200 bg-white p-1.5 shadow-2xs">
                  <QrCodeView
                    value={urlSeguimiento || codigoCut}
                    size={72}
                    ariaLabel={`Código QR de seguimiento para ${codigoCut}`}
                  />
                </div>
              </div>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div>
                <dt className="text-slate-500 font-medium">N.° de Expediente</dt>
                <dd className="font-bold text-slate-900 font-mono">{numeroExpediente}</dd>
              </div>
              <div>
                <dt className="text-slate-500 font-medium">Solicitante</dt>
                <dd className="font-bold text-slate-900">{solicitanteNombre}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-slate-500 font-medium">Procedimiento</dt>
                <dd className="font-semibold text-slate-900">{procedimientoNombre || asunto}</dd>
              </div>
              <div>
                <dt className="text-slate-500 font-medium">Fecha de presentación</dt>
                <dd className="font-semibold text-slate-900">{fechaPeru}</dd>
              </div>
              <div>
                <dt className="text-slate-500 font-medium">Hora (Perú)</dt>
                <dd className="font-semibold text-slate-900">{horaPeru}</dd>
              </div>
              <div>
                <dt className="text-slate-500 font-medium">Canal de presentación</dt>
                <dd className="font-semibold text-slate-900">{canalPresentacion}</dd>
              </div>
              <div>
                <dt className="text-slate-500 font-medium">Folios definitivos</dt>
                <dd className="font-semibold text-slate-900">{folios} {folios === 1 ? "folio" : "folios"}</dd>
              </div>
            </dl>

            {radicadoDiaSiguiente && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                <strong>Horario institucional:</strong> Ingreso registrado después de las {horaCorteAplicada}. La radicación legal se computa a partir del siguiente día hábil.
              </div>
            )}
          </section>

          {/* SECCIÓN C — DESTINO Y ESTADO */}
          <section aria-label="Destino y estado" className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#003B8B]">
                Destino y estado del expediente
              </h3>
              <span className="inline-flex items-center rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[11px] font-bold text-[#003B8B]">
                {estadoExpediente === "PENDIENTE_DISPONIBILIDAD" ? "Pendiente de disponibilidad" : estadoExpediente}
              </span>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div>
                <dt className="text-slate-500 font-medium">Área destinataria</dt>
                <dd className="font-bold text-slate-900">{areaDestinataria}</dd>
              </div>
              <div>
                <dt className="text-slate-500 font-medium">Área actualmente responsable</dt>
                <dd className="font-semibold text-slate-900">{areaActual}</dd>
              </div>
              <div>
                <dt className="text-slate-500 font-medium">Etapa actual</dt>
                <dd className="font-semibold text-slate-900">{etapaActual}</dd>
              </div>
              <div>
                <dt className="text-slate-500 font-medium">Recepción formal</dt>
                <dd className="font-semibold text-slate-900">
                  {operadorPresencial
                    ? `Recepcionado por ${operadorPresencial}`
                    : "Pendiente de recepción formal por un funcionario"}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-slate-500 font-medium">Próxima acción</dt>
                <dd className="text-slate-700 leading-relaxed mt-0.5">{proximaAccion}</dd>
              </div>
            </dl>
          </section>

          {/* SECCIÓN D — PAGO O VERIFICACIÓN DE DISPONIBILIDAD (ADAPTADA A LAS 3 CATEGORÍAS TUPA) */}
          {categoria === "VENTA" ? (
            <section aria-label="Verificación de disponibilidad de venta" className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-extrabold uppercase tracking-wider text-[#003B8B]">
                  Verificación de stock y disponibilidad
                </h3>
                <span className="rounded-full bg-white border border-blue-200 px-2.5 py-0.5 text-[11px] font-bold text-[#003B8B]">
                  Pago todavía no habilitado
                </span>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <div>
                  <dt className="text-slate-500">Área responsable</dt>
                  <dd className="font-bold text-slate-900">{areaDestinataria}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Producto solicitado</dt>
                  <dd className="font-semibold text-slate-900">{recursoSolicitado || procedimientoNombre || "Producto productivo"}</dd>
                </div>
              </dl>
              <p className="text-slate-700 leading-relaxed">
                No se ha generado ninguna orden de pago anticipada. Cuando {areaDestinataria} confirme stock disponible (total o parcial), recibirás una notificación para aprobar y proceder al pago. Si no hubiese stock, se te informará sin generar deuda.
              </p>
            </section>
          ) : categoria === "ALQUILER" ? (
            <section aria-label="Verificación de disponibilidad de alquiler" className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-extrabold uppercase tracking-wider text-[#003B8B]">
                  Disponibilidad y autorización de alquiler
                </h3>
                <span className="rounded-full bg-white border border-blue-200 px-2.5 py-0.5 text-[11px] font-bold text-[#003B8B]">
                  Pago todavía no habilitado
                </span>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <div>
                  <dt className="text-slate-500">Recurso solicitado</dt>
                  <dd className="font-bold text-slate-900">{recursoSolicitado || procedimientoNombre || "Ambiente institucional"}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Área responsable</dt>
                  <dd className="font-semibold text-slate-900">{areaDestinataria}</dd>
                </div>
                {fechaSolicitada && (
                  <div>
                    <dt className="text-slate-500">Fecha solicitada</dt>
                    <dd className="font-semibold text-slate-900">{fechaSolicitada}</dd>
                  </div>
                )}
                {horarioSolicitado && (
                  <div>
                    <dt className="text-slate-500">Horario solicitado</dt>
                    <dd className="font-semibold text-slate-900">{horarioSolicitado}</dd>
                  </div>
                )}
              </dl>
              <p className="text-slate-700 leading-relaxed">
                El área responsable evaluará la disponibilidad del horario y las condiciones institucionales antes de habilitar la orden de pago.
              </p>
            </section>
          ) : tieneOrdenConImporte ? (
            <section aria-label="Información de pago TUPA" className="rounded-xl border border-blue-200 bg-white p-4 space-y-3 text-xs shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div>
                  <h3 className="font-extrabold uppercase tracking-wider text-[#003B8B]">
                    Orden de pago TUPA
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    {ordenActual.concepto || "Derecho de tramitación institucional"}
                  </p>
                </div>
                <span className="font-mono text-xs font-bold bg-slate-100 text-slate-900 px-2.5 py-1 rounded-lg border border-slate-200">
                  {codigoOrdenLegible}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-slate-500 block">Importe</span>
                  <span className="text-lg font-black text-[#003B8B]">
                    S/ {Number(ordenActual.importe).toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Estado</span>
                  <span className={`inline-flex items-center mt-0.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    ordenPagada ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-800"
                  }`}>
                    {ordenPagada ? "✓ Pago verificado" : "Pendiente de pago en Tesorería"}
                  </span>
                </div>
              </div>

              {!ordenPagada && (
                <p className="text-slate-600 leading-relaxed">
                  Acércate a la Caja de Tesorería del IESTP «Suiza» indicando tu CUT (<strong className="font-mono">{codigoCut}</strong>) o presentando la orden de pago. No necesitas subir el comprobante manualmente; Tesorería lo registrará en tu expediente.
                </p>
              )}
            </section>
          ) : null}

          {/* SECCIÓN E — DOCUMENTACIÓN DISPONIBLE (UN BOTÓN ÚNICO POR DOCUMENTO REAL) */}
          <section aria-label="Documentación disponible" className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 print:hidden">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#003B8B]">
              Documentación disponible
            </h3>
            <div className="flex flex-wrap gap-2.5">
              {isDigitalResponse && !modoVentanilla && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleDescargarFutPdf(true)}
                    disabled={descargandoFut}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#003B8B] bg-white px-3.5 py-2 text-xs font-bold text-[#003B8B] hover:bg-blue-50 transition cursor-pointer disabled:opacity-60"
                  >
                    {descargandoFut ? "Abriendo FUT…" : "Ver FUT"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDescargarFutPdf(false)}
                    disabled={descargandoFut}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#003B8B] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#002855] transition cursor-pointer disabled:opacity-60"
                  >
                    {descargandoFut ? "Descargando FUT…" : "Descargar FUT"}
                  </button>
                </>
              )}
              {tieneOrdenConImporte && (
                <button
                  type="button"
                  onClick={handleDescargarOrdenPdf}
                  disabled={descargando}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#003B8B] bg-white px-3.5 py-2 text-xs font-bold text-[#003B8B] hover:bg-blue-50 transition cursor-pointer disabled:opacity-60"
                >
                  {descargando ? "Descargando orden…" : "Descargar Orden de Pago (PDF)"}
                </button>
              )}
              {ordenPagada && (
                <button
                  type="button"
                  onClick={handleDescargarComprobantePdf}
                  disabled={descargando}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100 transition cursor-pointer disabled:opacity-60"
                >
                  Descargar Comprobante (PDF)
                </button>
              )}
            </div>
            {futResumen && (
              <p className="text-[11px] text-slate-500">
                FUT generado automáticamente: {futResumen.nombreArchivo} ({futResumen.paginas} {futResumen.paginas === 1 ? "página" : "páginas"}).
              </p>
            )}
            {errorDescarga && (
              <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                <strong>{errorDescarga.mensaje}:</strong> {errorDescarga.detalle}
              </p>
            )}
          </section>

          {/* SECCIÓN F — COMUNICACIONES Y SEGUIMIENTO (EXTERNO VS INTERNO) */}
          <section aria-label="Comunicaciones y seguimiento" className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
            <h3 className="font-extrabold uppercase tracking-wider text-[#003B8B]">
              Comunicaciones y seguimiento
            </h3>

            {esExterno ? (
              <div className="space-y-2.5 text-slate-700 leading-relaxed">
                <p>
                  <strong className="text-slate-900">Confirmación por correo electrónico:</strong> Recibirás el FUT de tu solicitud, tu CUT y tu enlace seguro de seguimiento en el correo proporcionado.
                </p>
                <p>
                  <strong className="text-slate-900">Cargo de Recepción formal:</strong> Cuando un funcionario recepcione formalmente tu solicitud, recibirás el Cargo de Recepción en tu correo electrónico, con los datos del responsable que te atendió.
                </p>
                <p>
                  <strong className="text-slate-900">Seguimiento sin cuenta:</strong> Podrás consultar el estado de tu expediente en línea sin necesidad de crear una cuenta.
                </p>
              </div>
            ) : (
              <div className="space-y-2 text-slate-700 leading-relaxed">
                <p>
                  <strong className="text-slate-900">Mis Expedientes:</strong> Tu solicitud y su FUT ya se encuentran disponibles dentro de tu cuenta institucional.
                </p>
                <p>
                  <strong className="text-slate-900">Cargo de Recepción formal:</strong> Cuando tu solicitud sea recepcionada formalmente, recibirás el Cargo de Recepción en tu casilla institucional.
                </p>
              </div>
            )}

            {estadoCorreoBadge && (
              <div role="status" className={`rounded-lg border p-3 space-y-1.5 ${estadoCorreoBadge.clase}`}>
                <p className="font-bold">{estadoCorreoBadge.titulo}</p>
                <p className="text-[11px] leading-snug">{estadoCorreoBadge.detalle}</p>
                {correoActual && !correoActual.enviado && correoActual.puedeReintentar && (
                  <button
                    type="button"
                    onClick={handleReintentarCorreoFut}
                    disabled={reenviandoCorreo}
                    className="mt-1 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer disabled:opacity-60"
                  >
                    {reenviandoCorreo ? "Reintentando…" : "Reintentar envío de correo"}
                  </button>
                )}
              </div>
            )}
          </section>
        </div>

        {/* PIE DE ACCIONES — CERO BOTONES DUPLICADOS */}
        <footer className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-4 shrink-0 print:hidden">
          <div>
            {modoVentanilla && (
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              >
                Imprimir ticket presencial
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {modoVentanilla ? (
              <>
                {onIrBandeja && (
                  <button
                    type="button"
                    onClick={onIrBandeja}
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                  >
                    Ir a Bandeja
                  </button>
                )}
                <button
                  type="button"
                  onClick={onNuevoRegistro ?? onClose}
                  className="rounded-lg bg-[#003B8B] px-4 py-2 text-xs font-bold text-white hover:bg-[#002855] transition cursor-pointer"
                >
                  Registrar nuevo trámite
                </button>
              </>
            ) : esExterno ? (
              <>
                <button
                  type="button"
                  onClick={handleSeguimientoPublico}
                  className="rounded-lg border border-[#003B8B] bg-white px-4 py-2 text-xs font-bold text-[#003B8B] hover:bg-blue-50 transition cursor-pointer"
                >
                  Consultar mi solicitud
                </button>
                <button
                  type="button"
                  onClick={onNuevoRegistro ?? onClose}
                  className="rounded-lg bg-[#003B8B] px-4 py-2 text-xs font-bold text-white hover:bg-[#002855] transition cursor-pointer"
                >
                  Finalizar y volver al inicio
                </button>
              </>
            ) : (
              <>
                <a
                  href="/mis-expedientes"
                  className="rounded-lg border border-[#003B8B] bg-white px-4 py-2 text-xs font-bold text-[#003B8B] hover:bg-blue-50 transition"
                >
                  Ir a Mis Expedientes
                </a>
                <a
                  href="/casilla"
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                >
                  Casilla Institucional
                </a>
                <button
                  type="button"
                  onClick={onNuevoRegistro ?? onClose}
                  className="rounded-lg bg-[#003B8B] px-4 py-2 text-xs font-bold text-white hover:bg-[#002855] transition cursor-pointer"
                >
                  Finalizar
                </button>
              </>
            )}
          </div>
        </footer>
      </div>

      {pasarelaAbierta && ordenActual && (
        <PasarelaPagoModal
          isOpen={pasarelaAbierta}
          onClose={() => setPasarelaAbierta(false)}
          ordenId={ordenActual.ordenId || (cargo as any).ordenId || ""}
          codigoOrden={codigoOrdenLegible}
          cut={codigoCut}
          concepto={ordenActual.concepto || asunto}
          importe={ordenActual.importe || "0.00"}
          moneda={ordenActual.moneda || "PEN"}
          procedimiento={ordenActual.procedimiento}
          titularInicial={solicitanteNombre}
          tokenSeguimiento={tokenValido}
          esPublico={esExterno}
          onPagoExitoso={handlePagoExitoso}
        />
      )}
    </div>
  );
}
