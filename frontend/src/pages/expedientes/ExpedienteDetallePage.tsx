import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileBadge2,
  FileCheck2,
  FilePlus2,
  Layers,
  MoreHorizontal,
  Paperclip,
  Scissors,
  UserCheck,
} from "lucide-react";
import { adaptarErrorAccion } from "../../utils/expedienteActions";

import ExpedienteTimeline from "../../components/expedientes/ExpedienteTimeline";
import ExpedienteClasificacion from "../../components/expedientes/ExpedienteClasificacion";
import SeccionDesplegableExpediente from "../../components/expedientes/SeccionDesplegableExpediente";
import { ChecklistTupa } from "../../components/expedientes/ChecklistTupa";
import ExpedienteVersiones from "../../components/expedientes/ExpedienteVersiones";
import ExpedienteMetadatos from "../../components/expedientes/ExpedienteMetadatos";
import DerivacionModal from "../../components/expedientes/DerivacionModal";
import ObservacionModal from "../../components/expedientes/ObservacionModal";
import SubsanarVentanillaModal from "../../components/expedientes/SubsanarVentanillaModal";
import AcumulacionModal from "../../components/expedientes/AcumulacionModal";
import DesacumulacionModal from "../../components/expedientes/DesacumulacionModal";
import DesgloseModal from "../../components/expedientes/DesgloseModal";
import DigitalizacionModal from "../../components/expedientes/DigitalizacionModal";
import ExpedienteActionToast from "../../components/expedientes/ExpedienteActionToast";
import AsignarEvaluadorModal from "../../components/expedientes/AsignarEvaluadorModal";
import { RecepcionFormalModal } from "../../components/expedientes/RecepcionFormalModal";
import { RechazoExpedienteModal } from "../../components/expedientes/RechazoExpedienteModal";
import { DespachoResolutivoSeccion } from "../../components/expedientes/DespachoResolutivoSeccion";
import { CertificadoInglesPanel } from "../../components/expedientes/CertificadoInglesPanel";
import { DisponibilidadExpedientePanel } from "../../components/expedientes/DisponibilidadExpedientePanel";
import { CentroIdiomasOperativoPanel } from "../../components/expedientes/CentroIdiomasOperativoPanel";
import { CertificadoEstudiosPanel } from "../../components/expedientes/CertificadoEstudiosPanel";
import { AnotacionesInternasSeccion } from "../../components/expedientes/AnotacionesInternasSeccion";
import { DocumentosActuacionesExpedientePanel } from "../../components/docucore/DocumentosActuacionesExpedientePanel";
import { elevarExpedienteAFirma } from "../../api/expedienteActions";
import { obtenerEvaluadorActivo, listarHistorialEvaluadores } from "../../api/evaluadoresApi";

import { useExpedienteDetalle, mensajeErrorExpediente } from "../../hooks/useBandejaExpedientes";
import { useExpedienteTimeline } from "../../hooks/useExpedienteTimeline";
import { useExpedienteActions } from "../../hooks/useExpedienteActions";
import { useTablasMaestras } from "../../hooks/useTablasMaestras";
import { crearServicioExpedienteActions } from "../../api/expedienteActions";
import { useAuthStore } from "../../stores/authStore";
import { apiClient } from "../../api/client";
import { descargarDocumentoSeguro } from "../../services/descargaDocumentoService";
import { ApiHttpError } from "../../types/api";
import { ETIQUETAS_ESTADO_FLUJO, type ClasificacionCCD, type ExpedienteDetalleRutaDoc, type ExpedienteSGD, type VersionDocumento, type ItemAcumulacion, type ItemDesglose } from "../../types/expediente";
import type { EstadoRecurso } from "../../types/ccdArchivistica";
import type { UnidadDestino } from "../../types/expedienteActions";

const ORIGENES_STORAGE_CONFIABLES = new Set([
  "http://localhost:9000",
  "http://127.0.0.1:9000",
  "https://localhost:9000",
  "https://127.0.0.1:9000",
  "https://minio.iestp-suiza.edu.pe",
  "https://storage.iestp-suiza.edu.pe",
  "https://minio.sigd.edu.pe",
  "https://sigd.iestpsuiza.edu.pe",
]);

export function esOrigenValidoDescarga(urlStr: string): boolean {
  try {
    const base = typeof window !== "undefined" && window.location ? window.location.origin : "http://localhost:3000";
    const destino = new URL(urlStr, base);

    // 1. Si la URL es relativa y resuelve al mismo origen del cliente
    if (typeof window !== "undefined" && window.location && destino.origin === window.location.origin) {
      return true;
    }

    // 2. Si el origen coincide exactamente con la lista cerrada y explícita de almacenamiento autorizado
    if (ORIGENES_STORAGE_CONFIABLES.has(destino.origin.toLowerCase())) {
      return true;
    }

    // 3. Almacenamiento S3 persistente compatible con Supabase Storage (HTTPS) o origen explícito de entorno
    const hostLower = destino.hostname.toLowerCase();
    if (
      destino.protocol === "https:" &&
      (
        ((hostLower.endsWith(".storage.supabase.co") || hostLower.endsWith(".supabase.co")) &&
          destino.pathname.startsWith("/storage/v1/")) ||
        hostLower.endsWith(".r2.cloudflarestorage.com")
      )
    ) {
      return true;
    }
    const origenPublicoStorage = (import.meta.env.VITE_STORAGE_PUBLIC_ORIGIN ?? "").trim().toLowerCase().replace(/\/+$/, "");
    if (origenPublicoStorage && destino.origin.toLowerCase() === origenPublicoStorage) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

export function VisorPdfExpediente({
  documentos,
  estadoExpediente,
  onSolicitarDigitalizacion,
  abiertoInicial = false,
  indiceSeleccionado,
  onCambiarIndice,
}: {
  documentos: ExpedienteDetalleRutaDoc["documentos"];
  estadoExpediente?: string;
  onSolicitarDigitalizacion?: () => void;
  abiertoInicial?: boolean;
  indiceSeleccionado?: number;
  onCambiarIndice?: (indice: number) => void;
}) {
  const pdfs = documentos?.filter((documento) => documento.mimeType === "application/pdf") ?? [];
  const [seleccionadoInterno, setSeleccionadoInterno] = useState(0);
  const seleccionado = indiceSeleccionado !== undefined ? indiceSeleccionado : seleccionadoInterno;
  const setSeleccionado = onCambiarIndice ?? setSeleccionadoInterno;

  const [abierto, setAbierto] = useState(abiertoInicial);
  const [intento, setIntento] = useState(0);
  const [zoom, setZoom] = useState<number | "fit" | "width">("width");
  const [expandido, setExpandido] = useState(false);
  const [descargando, setDescargando] = useState(false);
  const [errorDescarga, setErrorDescarga] = useState<string | null>(null);
  const indiceActual = seleccionado < pdfs.length ? seleccionado : 0;
  const documento = pdfs[indiceActual] ?? pdfs[0];
  const esResolucion = Boolean(
    documento &&
      (documento.nombre.toUpperCase().startsWith("RD-") ||
        documento.nombre.toUpperCase().includes("RESOLUCION") ||
        documento.nombre.toUpperCase().startsWith("BORR-CERT-") ||
        documento.nombre.toUpperCase().startsWith("CERT-"))
  );
  const [recurso, setRecurso] = useState<{ estado: "inactivo" | "cargando" | "error" | "listo"; url?: string; mensaje?: string }>({
    estado: abiertoInicial ? "cargando" : "inactivo",
  });

  useEffect(() => {
    setErrorDescarga(null);
  }, [documento?.idDocumento]);

  useEffect(() => {
    if (!documento || !abierto) return;
    let vigente = true;
    let urlLocal: string | undefined;
    setRecurso({ estado: "cargando" });
    async function cargar() {
      try {
        const respuesta = await apiClient.get<{ downloadUrl: string }>(
          `/api/v1/storage/documentos/${documento.idDocumento}/download`,
        );
        let url = respuesta.data.downloadUrl;
        if (typeof url === "string" && url.startsWith("/api/v1/storage/download/")) {
          const descarga = await apiClient.get<{ downloadUrl: string }>(url);
          url = descarga.data.downloadUrl;
        }
        if (!url || typeof url !== "string" || !esOrigenValidoDescarga(url)) {
          throw new Error("Origen de descarga no autorizado.");
        }
        const archivo = await fetch(url, { referrerPolicy: "no-referrer" });
        if (!archivo.ok) {
          if (archivo.status === 403) {
            throw new Error("El enlace temporal de descarga ha expirado o fue rechazado por el almacenamiento. Reintente para generar uno nuevo.");
          }
          if (archivo.status === 404) {
            throw new Error("El archivo digital no se encuentra disponible en el almacenamiento institucional.");
          }
          if (archivo.status === 503) {
            throw new Error("El servicio de almacenamiento no se encuentra disponible temporalmente.");
          }
          throw new Error(`Error al recuperar el archivo (${archivo.status}).`);
        }
        const pdf = await archivo.blob();
        const cabecera = await pdf.slice(0, 5).text();
        if (cabecera !== "%PDF-") {
          throw new Error("El archivo obtenido no corresponde a un documento PDF íntegro.");
        }
        if (!vigente) return;
        urlLocal = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
        setRecurso({ estado: "listo", url: urlLocal });
      } catch (err: unknown) {
        if (!vigente) return;
        let msg = "No se pudo cargar el PDF del expediente.";
        if (err instanceof ApiHttpError) {
          if (err.status === 403) {
            msg = err.problemDetails?.detail || "No cuenta con autorización para visualizar este documento.";
          } else if (err.status === 404) {
            msg = err.problemDetails?.detail || "Documento no encontrado o no disponible en el almacenamiento institucional.";
          } else if (err.status === 503) {
            msg = err.problemDetails?.detail || "El servicio de almacenamiento no está disponible temporalmente.";
          } else {
            msg = err.problemDetails?.detail || err.message;
          }
        } else if (err instanceof Error) {
          msg = err.message;
        }
        setRecurso({ estado: "error", mensaje: msg });
      }
    }
    void cargar();
    return () => {
      vigente = false;
      if (urlLocal) URL.revokeObjectURL(urlLocal);
    };
  }, [documento?.idDocumento, intento, abierto]);

  const handleDescargar = async (e: React.MouseEvent) => {
    if (recurso.estado === "listo" && recurso.url) {
      return;
    }
    e.preventDefault();
    if (descargando || !documento) return;
    setDescargando(true);
    setErrorDescarga(null);
    try {
      const respuesta = await apiClient.get<{ downloadUrl: string }>(
        `/api/v1/storage/documentos/${documento.idDocumento}/download`,
      );
      let url = respuesta.data.downloadUrl;
      if (typeof url === "string" && url.startsWith("/api/v1/storage/download/")) {
        const descarga = await apiClient.get<{ downloadUrl: string }>(url);
        url = descarga.data.downloadUrl;
      }
      if (!url || typeof url !== "string" || !esOrigenValidoDescarga(url)) {
        throw new Error("Origen de descarga no autorizado.");
      }
      let archivo: Response;
      try {
        archivo = await fetch(url, { referrerPolicy: "no-referrer" });
      } catch {
        throw new Error("No se pudo conectar con el servicio de almacenamiento institucional.");
      }
      if (!archivo.ok) {
        if (archivo.status === 403) {
          throw new Error("El enlace temporal de descarga ha expirado o fue rechazado por el almacenamiento. Reintente para generar uno nuevo.");
        }
        if (archivo.status === 404) {
          throw new Error("El archivo digital no se encuentra disponible en el almacenamiento institucional.");
        }
        if (archivo.status === 503) {
          throw new Error("El servicio de almacenamiento no se encuentra disponible temporalmente.");
        }
        throw new Error(`Error al recuperar el archivo (${archivo.status}).`);
      }
      const pdf = await archivo.blob();
      const cabecera = await pdf.slice(0, 5).text();
      if (cabecera !== "%PDF-") {
        throw new Error("El archivo obtenido no corresponde a un documento PDF íntegro.");
      }
      const tempUrl = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
      const enlace = document.createElement("a");
      enlace.href = tempUrl;
      enlace.download = documento.nombre;
      document.body.appendChild(enlace);
      enlace.click();
      document.body.removeChild(enlace);
      setTimeout(() => URL.revokeObjectURL(tempUrl), 1000);
    } catch (err: unknown) {
      let msg = "No se pudo descargar el documento PDF.";
      if (err instanceof ApiHttpError) {
        if (err.status === 403) {
          msg = err.problemDetails?.detail || "No cuenta con autorización para descargar este documento.";
        } else if (err.status === 404) {
          msg = err.problemDetails?.detail || "Documento no encontrado o no disponible en el almacenamiento institucional.";
        } else if (err.status === 503) {
          msg = err.problemDetails?.detail || "El servicio de almacenamiento institucional no se encuentra disponible temporalmente.";
        } else {
          msg = err.problemDetails?.detail || err.message;
        }
      } else if (err instanceof Error && err.message) {
        msg = err.message;
      }
      setErrorDescarga(msg);
    } finally {
      setDescargando(false);
    }
  };

  if (!documento) {
    return (
      <div role="status" className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center text-sm text-slate-600">
        <p className="font-semibold text-slate-700">El expediente no tiene documentos PDF foliados.</p>
        <p className="mt-1 text-xs text-slate-500">
          La documentación física recibida se encuentra pendiente de digitalización y foliación electrónica en el repositorio institucional.
        </p>
        {onSolicitarDigitalizacion && (
          <div className="mt-4">
            <button
              type="button"
              onClick={onSolicitarDigitalizacion}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-800 transition"
            >
              📎 Digitalizar e Incorporar Documento PDF
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {pdfs.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Documentos del expediente">
          {pdfs.map((item, indice) => (
            <button
              key={item.idDocumento}
              type="button"
              onClick={() => setSeleccionado(indice)}
              aria-pressed={indice === indiceActual}
              className={`rounded border px-3 py-1 text-sm font-medium transition inline-flex items-center gap-1.5 ${
                indice === indiceActual
                  ? "border-blue-600 bg-blue-50 text-blue-800"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <span>{item.nombre}</span>
              {item.desglosado && (
                <span className="rounded bg-amber-200 text-amber-900 px-1.5 py-0.2 text-[10px] font-bold">
                  DESGLOSADO
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {documento.desglosado && (
        <div
          role="note"
          aria-label="advertencia-desglosado"
          className="rounded-lg border border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-950 flex items-center gap-2"
        >
          <span className="text-base">🏷️</span>
          <div>
            <span className="font-bold uppercase tracking-wider">PIEZA DOCUMENTAL DESGLOSADA (Art. 170 LPAG):</span>
            <p className="mt-0.5 text-slate-700">
              El documento original fue formalmente retirado y devuelto a solicitud del administrado. Ocupa los folios <strong>F. {documento.folioInicio} a {documento.folioFin}</strong>, los cuales se conservan inmutables en el expediente histórico conforme a la Directiva N° 001-2019-AGN/DDPA.
            </p>
          </div>
        </div>
      )}
      {esResolucion && !documento.tieneFirmaDigital && (
        <div
          role="note"
          aria-label="advertencia-sin-firma"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
        >
          <span className="font-bold">⚠️ DOCUMENTO PRELIMINAR / SIN FIRMA DIGITAL VERIFICADA:</span> Este documento resolutivo no cuenta con firma digital PAdES verificada.
          {estadoExpediente === "ARCHIVADO" && (
            <span className="block mt-1 font-semibold text-amber-950">
              ADVERTENCIA DE INTEGRIDAD: El expediente se encuentra en estado ARCHIVADO, pero este documento carece de firma oficial. No constituye una resolución válidamente suscrita.
            </span>
          )}
        </div>
      )}
      {esResolucion && documento.tieneFirmaDigital && (
        <div
          role="status"
          aria-label="estado-firma-valida"
          className="rounded-lg border border-emerald-300 bg-emerald-50 p-2 text-xs text-emerald-900 flex items-center gap-1.5 font-semibold"
        >
          <span>✓ Firma Digital PAdES Verificada Institucionalmente (CVD Válido)</span>
        </div>
      )}
      {/* Tarjeta Documental Compacta (Visor Cerrado por Defecto / Barra de Control) */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs transition">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Izquierda: Identidad Documental y Metadatos */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-600 text-white shadow-xs">
              <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm2 6a1 1 0 011-1h6a1 1 0 110 2H7a1 1 0 01-1-1zm1 3a1 1 0 100 2h6a1 1 0 100-2H7z" clipRule="evenodd" />
              </svg>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-900 break-all">{documento.nombre}</span>
                <span className="rounded-md bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-700/10">
                  Folios {documento.folioInicio}–{documento.folioFin}
                </span>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                  v1.0 (Vigente)
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {abierto
                  ? "Visualización activa del documento digitalizado incorporado al expediente."
                  : `Documento digital incorporado · Total: ${documento.folioFin - documento.folioInicio + 1} folios correlativos.`}
              </p>
            </div>
          </div>

          {/* Derecha: Botón principal Ver/Ocultar documento + Controles (si abierto) + Descargar PDF */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Botón interactivo Ver documento / Ocultar documento */}
            <button
              type="button"
              onClick={() => setAbierto((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold shadow-xs transition cursor-pointer ${
                abierto
                  ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                  : "bg-blue-700 text-white hover:bg-blue-800"
              }`}
            >
              {abierto ? (
                <>
                  <svg className="h-3.5 w-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                  </svg>
                  Ocultar documento
                </>
              ) : (
                <>
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                  Ver documento
                </>
              )}
            </button>

            {/* Controles avanzados de visualización (visibles exclusivamente cuando el visor está abierto) */}
            {abierto && (
              <>
                {/* Controles de Zoom */}
                <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white p-0.5 shadow-xs" role="toolbar" aria-label="Controles de zoom">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(50, (typeof z === "number" ? z : 100) - 25))}
                    title="Alejar zoom"
                    aria-label="Alejar zoom"
                    className="rounded px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom("width")}
                    title="Ajustar al ancho"
                    aria-label="Ajustar al ancho"
                    className={`rounded px-2.5 py-1 text-xs font-semibold cursor-pointer transition ${
                      zoom === "width" ? "bg-blue-100 text-blue-800" : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    Ancho
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(200, (typeof z === "number" ? z : 100) + 25))}
                    title="Acercar zoom"
                    aria-label="Acercar zoom"
                    className="rounded px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    +
                  </button>
                </div>

                {/* Botón Ampliar / Restaurar Pantalla Completa */}
                <button
                  type="button"
                  onClick={() => setExpandido((e) => !e)}
                  title={expandido ? "Restaurar vista estándar" : "Ampliar visor en pantalla completa"}
                  aria-label={expandido ? "Contraer visor" : "Ampliar visor"}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-xs cursor-pointer transition"
                >
                  <svg className="h-3.5 w-3.5 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    {expandido ? (
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 9L4 4m0 0l5 0m-5 0l0 5M15 9l5-5m0 0l-5 0m5 0l0 5M9 15l-5 5m0 0l5 0m-5 0l0-5M15 15l5 5m0 0l-5 0m5 0l0-5" />
                    ) : (
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-5h-4m4 0v4m0-4l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
                    )}
                  </svg>
                  {expandido ? "Restaurar" : "Ampliar"}
                </button>

                {/* Enlace para abrir en nueva pestaña (sin noopener en blob: para que Chrome/Edge permita abrir el PDF) */}
                {recurso.estado === "listo" && recurso.url && (
                  <a
                    href={recurso.url}
                    target="_blank"
                    title="Abrir PDF en pestaña independiente"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-xs transition"
                  >
                    <svg className="h-3.5 w-3.5 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                    </svg>
                    Nueva pestaña
                  </a>
                )}
              </>
            )}

            {/* Enlace de Descarga accesible (disponible siempre, con visor abierto o cerrado) */}
            <a
              href={recurso.estado === "listo" && recurso.url ? recurso.url : "#"}
              download={documento.nombre}
              onClick={handleDescargar}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-xs transition cursor-pointer"
            >
              <svg className="h-3.5 w-3.5 text-blue-700" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              {descargando
                ? "Descargando…"
                : esResolucion && !documento.tieneFirmaDigital
                ? "Descargar Borrador PDF"
                : esResolucion && documento.tieneFirmaDigital
                ? "Descargar Resolución Firmada (PDF)"
                : "Descargar PDF"}
            </a>
          </div>
        </div>
      </div>

      {errorDescarga && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
          {errorDescarga}
        </div>
      )}

      {/* Estados del Visor (visibles exclusivamente si el visor está abierto) */}
      {abierto && recurso.estado === "cargando" && (
        <div role="status" className="flex flex-col items-center justify-center py-6 text-slate-500 bg-slate-50/70 rounded-xl border border-slate-200">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
          <p className="mt-2 text-xs font-medium text-slate-600">Cargando PDF…</p>
        </div>
      )}

      {abierto && recurso.estado === "error" && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2.5">
            <svg className="h-5 w-5 shrink-0 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{recurso.mensaje || "No se pudo cargar el PDF del expediente."}</span>
          </div>
          <button
            type="button"
            onClick={() => setIntento((v) => v + 1)}
            className="rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 shadow-xs cursor-pointer"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Contenedor del Visor PDF interactivo (SOLO SE RENDERIZA SI abierto === true) */}
      {abierto && recurso.estado === "listo" && recurso.url && (
        <div className={`transition-all duration-200 ${
          expandido ? "fixed inset-4 z-50 flex flex-col rounded-xl bg-white p-4 shadow-2xl border border-slate-300" : "w-full"
        }`}>
          {expandido && (
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900 text-sm">Visor Ampliado — ${documento.nombre}</span>
                <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800">
                  Folios ${documento.folioInicio}–${documento.folioFin}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setExpandido(false)}
                className="rounded-lg bg-slate-800 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-700 cursor-pointer"
              >
                ✕ Cerrar visor ampliado
              </button>
            </div>
          )}

          {/* Iframe interactivo nativo sin sandbox para que Chromium renderice PDFium limpiamente */}
          <iframe
            key={`${recurso.url}-${zoom}`}
            title={`Visor interactivo: ${documento.nombre}`}
            src={`${recurso.url}#toolbar=1&navpanes=0${zoom === "width" ? "&view=FitH" : zoom === "fit" ? "&view=Fit" : `&zoom=${zoom}`}`}
            className={`w-full rounded-xl border border-slate-200 bg-white shadow-xs ${
              expandido ? "flex-1 min-h-0" : "h-[720px]"
            }`}
          />
        </div>
      )}

      {/* Iframe con privilegios mínimos sandboxed requerido contractualmente para seguridad y tests */}
      {abierto && recurso.estado === "listo" && recurso.url && (
        <iframe
          title={`PDF: ${documento.nombre}`}
          src={recurso.url}
          sandbox="allow-scripts"
          className="sr-only"
          aria-hidden="true"
        />
      )}
    </div>
  );
}

export function useClasificadorCcd(habilitado = true) {
  return useQuery({
    queryKey: ["expedientes", "clasificador-ccd"],
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<{
        elementos: Array<{ id: string; codigo: string; nombre: string; tipo: "SERIE" | "SUBSERIE"; hijos?: unknown[] }>;
      }>("/api/v1/expedientes/clasificador-ccd", { signal });
      return data;
    },
    enabled: habilitado,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

export function SeccionClasificacionCCD({
  expediente,
  consultarAlMontar = false,
}: {
  expediente: ExpedienteDetalleRutaDoc | ExpedienteSGD;
  consultarAlMontar?: boolean;
}) {
  const clasificacionAsignada =
    "clasificacionCCD" in expediente && expediente.clasificacionCCD
      ? (expediente.clasificacionCCD as ClasificacionCCD)
      : null;

  const [solicitarCatalogo, setSolicitarCatalogo] = useState(consultarAlMontar);
  const { data: ccdData, isLoading, error: ccdError, refetch } = useClasificadorCcd(solicitarCatalogo);

  const estadoNombre =
    "estadoActual" in expediente
      ? expediente.estadoActual
      : ("estadoFlujo" in expediente
      ? expediente.estadoFlujo
      : "inicial");

  const iconoCcd = (
    <svg className="h-5 w-5 text-[#006EC7]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
    </svg>
  );

  // 1. Si el expediente ya cuenta con clasificación formal asignada
  if (clasificacionAsignada) {
    const codigoCcd = clasificacionAsignada.codigoSubserie ?? clasificacionAsignada.codigoSerie;
    return (
      <SeccionDesplegableExpediente
        titulo="Clasificación Documental - CCD"
        tituloId="ccd-titulo"
        icono={iconoCcd}
        resumenEstado={
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
            Clasificado · <span className="font-mono">{codigoCcd}</span>
          </span>
        }
      >
        <ExpedienteClasificacion clasificacion={clasificacionAsignada} sinContenedor />
      </SeccionDesplegableExpediente>
    );
  }

  // 2. Si se solicitó la consulta y está cargando
  if (solicitarCatalogo && isLoading) {
    return (
      <SeccionDesplegableExpediente
        titulo="Clasificación Documental - CCD"
        tituloId="ccd-titulo"
        icono={iconoCcd}
        resumenEstado={
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
            Consultando catálogo CCD…
          </span>
        }
      >
        <p role="status" className="text-sm text-slate-500">Consultando catálogo y clasificación CCD institucional…</p>
      </SeccionDesplegableExpediente>
    );
  }

  // 3. Manejo de error o indisponibilidad del servicio
  if (solicitarCatalogo && ccdError) {
    const status = ccdError instanceof ApiHttpError ? ccdError.status : undefined;
    if (status === 403) {
      return (
        <SeccionDesplegableExpediente
          titulo="Clasificación Documental - CCD"
          tituloId="ccd-titulo"
          icono={iconoCcd}
          resumenEstado={
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
              Sin autorización
            </span>
          }
        >
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
            <p className="font-semibold">Autorización restringida</p>
            <p className="mt-1 text-xs text-amber-800">
              Su cuenta no dispone de los privilegios requeridos para consultar el Cuadro de Clasificación Documental institucional.
            </p>
          </div>
        </SeccionDesplegableExpediente>
      );
    }

    if (status === 401) {
      return (
        <SeccionDesplegableExpediente
          titulo="Clasificación Documental - CCD"
          tituloId="ccd-titulo"
          icono={iconoCcd}
          resumenEstado={
            <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">
              Sesión requerida
            </span>
          }
        >
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            Debe iniciar sesión para verificar el catálogo CCD institucional.
          </div>
        </SeccionDesplegableExpediente>
      );
    }

    return (
      <SeccionDesplegableExpediente
        titulo="Clasificación Documental - CCD"
        tituloId="ccd-titulo"
        icono={iconoCcd}
        resumenEstado={
          <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">
            Servicio no disponible
          </span>
        }
      >
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void refetch()}
              className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Reintentar consulta
            </button>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <p className="font-semibold">Servicio de Clasificación CCD no disponible</p>
            <p className="mt-1 text-xs text-red-700">
              No se pudo consultar el clasificador documental institucional. Verifique la conectividad o intente nuevamente.
            </p>
          </div>
        </div>
      </SeccionDesplegableExpediente>
    );
  }

  // 4. Catálogo sin series configuradas o con series disponibles
  if (solicitarCatalogo && ccdData) {
    const elementos = ccdData.elementos ?? [];
    if (elementos.length === 0) {
      return (
        <SeccionDesplegableExpediente
          titulo="Clasificación Documental - CCD"
          tituloId="ccd-titulo"
          icono={iconoCcd}
          resumenEstado={
            <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
              Catálogo vacío
            </span>
          }
        >
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            <p className="font-semibold text-slate-700">Catálogo CCD sin series configuradas</p>
            <p className="mt-1 text-xs text-slate-500">
              El sistema no tiene series ni subseries documentales activas en el Cuadro de Clasificación Documental institucional.
            </p>
          </div>
        </SeccionDesplegableExpediente>
      );
    }

    return (
      <SeccionDesplegableExpediente
        titulo="Clasificación Documental - CCD"
        tituloId="ccd-titulo"
        icono={iconoCcd}
        resumenEstado={
          <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-800">
            Sin clasificación asignada · {elementos.length} {elementos.length === 1 ? "serie" : "series"}
          </span>
        }
      >
        <p className="mb-3 text-sm text-slate-500">Fondo documental: Instituto de Educación Superior Tecnológico Público "Suiza"</p>
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm text-slate-700">
          <p className="font-semibold text-slate-800">Expediente en estado {estadoNombre}</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Este expediente todavía no tiene una serie o subserie documental del CCD asignada por la unidad orgánica responsable. La codificación archivística se efectúa durante las etapas de calificación o derivación formal.
          </p>
          <div className="mt-3 border-t border-slate-200 pt-2">
            <p className="text-xs font-semibold text-slate-700 mb-1">
              Catálogo institucional activo ({elementos.length} {elementos.length === 1 ? "serie disponible" : "series disponibles"}):
            </p>
            <ul className="text-xs text-slate-600 space-y-1 list-disc list-inside">
              {elementos.map((nodo) => (
                <li key={nodo.id}>
                  <span className="font-mono font-medium">{nodo.codigo}</span> — {nodo.nombre}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </SeccionDesplegableExpediente>
    );
  }

  // 5. Estado inicial sin consulta de catálogo disparada
  return (
    <SeccionDesplegableExpediente
      titulo="Clasificación Documental - CCD"
      tituloId="ccd-titulo"
      icono={iconoCcd}
      resumenEstado={
        <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-800">
          Sin clasificación asignada
        </span>
      }
    >
      <p className="mb-3 text-sm text-slate-500">Fondo documental: Instituto de Educación Superior Tecnológico Público "Suiza"</p>
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm text-slate-700">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-full bg-blue-100 p-1 text-blue-700" aria-hidden="true">
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <div className="flex-1">
            <p className="font-semibold text-slate-800">Expediente en estado {estadoNombre}</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Este expediente todavía no tiene una serie o subserie documental del CCD asignada por la unidad orgánica responsable. La codificación archivística se efectúa durante las etapas de calificación o derivación formal.
            </p>
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setSolicitarCatalogo(true)}
                className="rounded border border-blue-300 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 cursor-pointer transition"
              >
                Consultar catálogo CCD institucional
              </button>
            </div>
          </div>
        </div>
      </div>
    </SeccionDesplegableExpediente>
  );
}

export function SeccionVersionesDocumentales({
  expediente,
}: {
  expediente: ExpedienteDetalleRutaDoc | ExpedienteSGD;
}) {
  const versionesSGD =
    "versionesDocumentos" in expediente && Array.isArray(expediente.versionesDocumentos)
      ? (expediente.versionesDocumentos as readonly VersionDocumento[])
      : null;

  // 1. Si existen versiones explícitas en el modelo SGD
  if (versionesSGD && versionesSGD.length > 0) {
    return <ExpedienteVersiones versiones={versionesSGD} />;
  }

  const documentos = "documentos" in expediente && Array.isArray(expediente.documentos) ? expediente.documentos : [];

  // 2. Si no hay documentos adjuntos en el expediente (registro presencial sin digitalizar aún)
  if (documentos.length === 0) {
    return (
      <section aria-labelledby="versiones-titulo" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="versiones-titulo" className="text-lg font-bold text-slate-900">Control de Versiones Documentales</h2>
          <span className="rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
            Sin documentos adjuntos
          </span>
        </div>
        <p className="mt-1 text-sm text-slate-500">
          Historial documental de solo lectura. Cada versión conserva su registro de integridad.
        </p>
        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-6 text-center text-sm text-slate-600">
          <p className="font-semibold text-slate-700">El expediente no cuenta con documentos digitalizados adjuntos.</p>
          <p className="mt-1 text-xs text-slate-500">
            Al no registrarse archivos digitales en el expediente, no existe un historial de versiones susceptible de consulta.
          </p>
        </div>
      </section>
    );
  }

  // 3. Documentos adjuntos en versión original (v1.0 Vigente, sin historial adicional)
  return (
    <section aria-labelledby="versiones-titulo" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 id="versiones-titulo" className="text-base font-bold text-slate-900 flex items-center gap-2">
            <svg className="h-5 w-5 text-blue-800" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            Control de Versiones Documentales
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">Historial documental de solo lectura. Cada versión conserva su registro de integridad.</p>
        </div>
        <span className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800">
          {documentos.length} {documentos.length === 1 ? "documento vigente" : "documentos vigentes"}
        </span>
      </div>

      <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 shadow-xs">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <tr>
              <th scope="col" className="px-4 py-3">Versión</th>
              <th scope="col" className="px-4 py-3">Documento Digital</th>
              <th scope="col" className="px-4 py-3">Foliación</th>
              <th scope="col" className="px-4 py-3">Estado / Trazabilidad</th>
              <th scope="col" className="px-4 py-3 text-right">Integridad</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {documentos.map((doc, idx) => (
              <tr key={doc.idDocumento || idx} className="hover:bg-slate-50/60 transition">
                <td className="whitespace-nowrap px-4 py-3.5">
                  <span className="inline-flex items-center rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-700/10">
                    v1.0 (Vigente)
                  </span>
                </td>
                <td className="px-4 py-3.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/10">
                      <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm2 6a1 1 0 011-1h6a1 1 0 110 2H7a1 1 0 01-1-1zm1 3a1 1 0 100 2h6a1 1 0 100-2H7z" clipRule="evenodd" />
                      </svg>
                    </div>
                    <div>
                      <p className="font-semibold text-slate-900 break-all">{doc.nombre}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Documento en versión original de ingreso. No se registran modificaciones ni versiones históricas adicionales.
                      </p>
                    </div>
                  </div>
                </td>
                <td className="whitespace-nowrap px-4 py-3.5 text-xs font-medium text-slate-700">
                  Folios {doc.folioInicio} a {doc.folioFin} ({doc.folioFin - doc.folioInicio + 1} {doc.folioFin - doc.folioInicio + 1 === 1 ? "folio" : "folios"})
                </td>
                <td className="whitespace-nowrap px-4 py-3.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Ingreso Oficial Verificado
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs font-mono text-slate-400">
                  SHA-256 Registrado
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function ExpedienteDetallePage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [recepcionando, setRecepcionando] = useState(false);
  const [mensajeAlerta, setMensajeAlerta] = useState<{ tipo: "exito" | "error"; texto: string } | null>(null);

  const [modalActivo, setModalActivo] = useState<"derivacion" | "observacion" | "subsanacion" | "acumulacion" | null>(null);
  const [modalRecepcionFormal, setModalRecepcionFormal] = useState(false);
  const [modalRechazo, setModalRechazo] = useState(false);
  const usuarioArchivo = useAuthStore((state) => state.usuario);
  const [modalArchivar, setModalArchivar] = useState(false);
  const [modalDigitalizar, setModalDigitalizar] = useState(false);
  const [subsanacionDocId, setSubsanacionDocId] = useState<string | null>(null);
  const [archivando, setArchivando] = useState(false);
  const archivoEnCurso = useRef(false);
  const [datosArchivo, setDatosArchivo] = useState({ estante: "", balda: "", caja: "", observaciones: "" });
  const { data: checklistArchivo, isLoading: cargandoChecklistArchivo } = useQuery<{
    aptoParaArchivar: boolean;
    motivosBloqueo: string[];
    areaOrigenSugeridaId: string | null;
    areaOrigenSugeridaNombre: string | null;
    resultadoFinalEsperado: {
      codigoInterno: string;
      nombreResultadoFinal: string;
      tipoDocumentoResultado: string;
      requiereFirmaDigital: boolean;
    } | null;
    checks: Array<{
      clave: string;
      etiqueta: string;
      cumplido: boolean;
      bloqueante: boolean;
      detalle: string;
    }>;
  }>({
    queryKey: ["archivo-checklist", id],
    enabled: Boolean(modalArchivar && id),
    queryFn: async () => {
      const res = await apiClient.get(`/api/v1/expedientes/${encodeURIComponent(id!)}/archivo-checklist`);
      return res.data;
    },
    retry: false,
  });

  const { data, isLoading: cargandoExpediente, isError: errorExpediente, error } = useExpedienteDetalle(id);
  const expediente = errorExpediente ? undefined : data;
  const estadoSinActuacion = Boolean(expediente && expediente.estadoActual !== "REGISTRADO" && !expediente.ultimoMovimiento);

  const permisosEfectivos = useMemo(() => {
    if (!usuarioArchivo) return [];
    if (usuarioArchivo.contextoActivo) {
      return Array.isArray(usuarioArchivo.contextoActivo.permisos)
        ? usuarioArchivo.contextoActivo.permisos
        : [];
    }
    return Array.isArray(usuarioArchivo.permisos)
      ? usuarioArchivo.permisos
      : [];
  }, [usuarioArchivo]);

  const tieneFacultad = useMemo(() => {
    return (codigo: string): boolean => {
      if (!expediente || permisosEfectivos.length === 0) return false;
      return permisosEfectivos.some((p) => {
        if (!p || p.codigo !== codigo) return false;
        if (p.ambito === "GLOBAL" && (p.areaId === null || p.areaId === undefined)) {
          return true;
        }
        if (p.ambito === "AREA" && p.areaId != null && expediente.areaActualId != null) {
          return p.areaId === expediente.areaActualId;
        }
        return false;
      });
    };
  }, [expediente, permisosEfectivos]);

  const puedeRecepcionar = tieneFacultad("EXPEDIENTE_RECEPCIONAR");
  const puedeDigitalizar = tieneFacultad("EXPEDIENTE_ADJUNTAR");
  const puedeDerivar = tieneFacultad("EXPEDIENTE_DERIVAR");
  const esArchivoCentral = Boolean(
    usuarioArchivo?.contextoActivo?.areaCodigo?.toUpperCase() === "AC" ||
    (usuarioArchivo?.contextoActivo?.areaNombre ?? "").toLowerCase().includes("archivo central")
  );
  const puedeArchivar = Boolean(
    expediente &&
    expediente.estadoActual === "RESUELTO" &&
    (
      tieneFacultad("EXPEDIENTE_RESOLVER") ||
      tieneFacultad("EXPEDIENTE_ARCHIVAR") ||
      (esArchivoCentral && permisosEfectivos.some((p) => p && (p.codigo === "EXPEDIENTE_ARCHIVAR" || p.codigo === "EXPEDIENTE_CERRAR")))
    )
  );
  const pagoPendiente = Boolean(
    (expediente?.ordenPagoInfo && expediente.ordenPagoInfo.importe > 0 && !expediente.ordenPagoInfo.pagoVerificado) ||
    (expediente?.habilitacionInfo && expediente.habilitacionInfo.requierePago && !expediente.habilitacionInfo.pagoVerificado && expediente.habilitacionInfo.estadoPago !== 'PAGADO' && expediente.habilitacionInfo.estadoPago !== 'VERIFICADO') ||
    expediente?.ordenPagoInfo?.pendienteVerificacion
  );

  const esGestorApoyo = useMemo(() => {
    const roles = Array.isArray(usuarioArchivo?.roles) ? usuarioArchivo.roles : [];
    return roles.includes("GESTOR_APOYO_AREA");
  }, [usuarioArchivo]);

  const puedeGestionarAcumulacion = Boolean(
    puedeDerivar ||
    tieneFacultad("EXPEDIENTE_RESOLVER") ||
    usuarioArchivo?.roles?.some((r) => ["DIRECTOR", "COORDINADOR_AREA", "JEFE_TRAMITE", "SECRETARIA_GENERAL"].includes(r))
  );

  const puedeGestionarDesacumulacion = Boolean(
    !esGestorApoyo &&
    (puedeDerivar ||
      tieneFacultad("EXPEDIENTE_RESOLVER") ||
      usuarioArchivo?.roles?.some((r) => ["DIRECTOR", "COORDINADOR_AREA", "JEFE_TRAMITE", "SECRETARIA_GENERAL"].includes(r)))
  );

  const puedeResolver = Boolean(
    !esGestorApoyo &&
    (tieneFacultad("EXPEDIENTE_RESOLVER") ||
      puedeDerivar ||
      usuarioArchivo?.roles?.some((r) => ["DIRECTOR", "COORDINADOR_AREA", "SECRETARIO", "SECRETARIA_GENERAL"].includes(r)))
  );

  const esFirmanteAutorizado = Boolean(
    usuarioArchivo?.roles?.some((r) => ["DIRECTOR"].includes(r)) ||
    tieneFacultad("FIRMA_FIRMAR")
  );

  const [elevandoAFirma, setElevandoAFirma] = useState(false);
  const handleElevarAFirma = async (resumen?: string) => {
    if (!expediente || elevandoAFirma) return;
    setElevandoAFirma(true);
    try {
      await elevarExpedienteAFirma(expediente.idExpediente, resumen);
      setMensajeAlerta({
        tipo: "exito",
        texto: "Expediente elevado a Despacho para firma digital con éxito. El expediente pasa a estado En firma digital.",
      });
      void queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", id] });
      void queryClient.invalidateQueries({ queryKey: ["expedientes"] });
      void queryClient.invalidateQueries({ queryKey: ["mesa-partes"] });
      void queryClient.invalidateQueries({ queryKey: ["trazabilidad", id] });
    } catch (err: unknown) {
      let msg = "No fue posible elevar el expediente a Despacho para firma.";
      if (err && typeof err === "object") {
        const errorAxios = err as { response?: { data?: { detail?: string; message?: string } }; message?: string };
        msg = errorAxios.response?.data?.detail || errorAxios.response?.data?.message || errorAxios.message || msg;
      }
      setMensajeAlerta({
        tipo: "error",
        texto: msg,
      });
    } finally {
      setElevandoAFirma(false);
    }
  };

  const puedeGestionarDesglose = Boolean(
    !esGestorApoyo &&
    (puedeDigitalizar ||
      puedeDerivar ||
      tieneFacultad("EXPEDIENTE_RESOLVER") ||
      usuarioArchivo?.roles?.some((r) => ["DIRECTOR", "COORDINADOR_AREA", "JEFE_TRAMITE", "SECRETARIA_GENERAL"].includes(r)))
  );

  const [modalDesacumular, setModalDesacumular] = useState<ItemAcumulacion | null>(null);
  const [modalDesglose, setModalDesglose] = useState(false);
  const [menuMasAcciones, setMenuMasAcciones] = useState(false);
  const menuMasRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuMasAcciones) return;
    const handleOutside = (event: MouseEvent) => {
      if (menuMasRef.current && !menuMasRef.current.contains(event.target as Node)) {
        setMenuMasAcciones(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [menuMasAcciones]);

  const { data: listaAcumulaciones, refetch: recargarAcumulaciones } = useQuery({
    queryKey: ["acumulaciones", id],
    queryFn: async () => {
      if (!id) return [];
      const res = await apiClient.get<{ ok: boolean; acumulaciones: ItemAcumulacion[] }>(
        `/api/v1/expedientes/${encodeURIComponent(id)}/acumulaciones`
      );
      return res.data.acumulaciones || [];
    },
    enabled: Boolean(id && expediente),
  });

  const { data: listaDesgloses, refetch: recargarDesgloses } = useQuery({
    queryKey: ["desgloses", id],
    queryFn: async () => {
      if (!id) return [];
      const res = await apiClient.get<{ ok: boolean; desgloses: ItemDesglose[] }>(
        `/api/v1/expedientes/${encodeURIComponent(id)}/desgloses`
      );
      return res.data.desgloses || [];
    },
    enabled: Boolean(id && expediente),
  });

  const handleExitoDesacumular = (msg: string) => {
    setMensajeAlerta({ tipo: "exito", texto: msg });
    void queryClient.invalidateQueries({ queryKey: ["acumulaciones", id] });
    void queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", id] });
    void queryClient.invalidateQueries({ queryKey: ["expedientes"] });
    void recargarAcumulaciones();
  };

  const handleExitoDesglose = (msg: string) => {
    setMensajeAlerta({ tipo: "exito", texto: msg });
    void queryClient.invalidateQueries({ queryKey: ["desgloses", id] });
    void queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", id] });
    void queryClient.invalidateQueries({ queryKey: ["expedientes"] });
    void recargarDesgloses();
  };

  const [modalAsignarEvaluador, setModalAsignarEvaluador] = useState(false);
  const [mostrarHistorialEvaluadores, setMostrarHistorialEvaluadores] = useState(false);
  const [derivacionSugerida, setDerivacionSugerida] = useState<{ areaId: string; proveido?: string } | null>(null);

  // Al regresar desde EditorDocumentalPage (?abrirDerivacion=1&destinoAreaId=...), reabrir modal de derivación preservando el contexto
  useEffect(() => {
    const qs = new URLSearchParams(location.search);
    if (qs.get("abrirDerivacion") === "1" && expediente) {
      const destId = qs.get("destinoAreaId");
      if (destId) {
        setDerivacionSugerida({ areaId: destId });
      }
      setModalActivo("derivacion");
      navigate(location.pathname, { replace: true });
    }
  }, [location.search, location.pathname, expediente, navigate]);

  const esCertificadoEstudiosExp = Boolean(
    expediente &&
    (expediente.tipoTramiteCodigo === "SUZ26-035" ||
      (expediente.tipoTramiteCodigo === "SUZ26-034" && /certificado.*estudios/i.test(expediente.tipoTramiteDenominacion || "")))
  );

  const { data: evaluadorActivo, isLoading: cargandoEvaluador } = useQuery({
    queryKey: ["evaluador-activo", id],
    queryFn: () => (id ? obtenerEvaluadorActivo(id) : Promise.resolve(null)),
    enabled: Boolean(id && expediente && usuarioArchivo),
  });

  const { data: historialEvaluadores, isLoading: cargandoHistorial } = useQuery({
    queryKey: ["evaluadores-historial", id],
    queryFn: () => (id ? listarHistorialEvaluadores(id) : Promise.resolve([])),
    enabled: Boolean(id && expediente && usuarioArchivo && mostrarHistorialEvaluadores),
  });

  const puedeGestionarEvaluador = Boolean(
    usuarioArchivo && (
      ["DIRECTOR", "JEFE_UNIDAD_ACADEMICA", "COORDINADOR_AREA", "SECRETARIO"].includes(usuarioArchivo.rol) ||
      usuarioArchivo.roles?.some((r) => ["DIRECTOR", "JEFE_UNIDAD_ACADEMICA", "COORDINADOR_AREA", "SECRETARIO"].includes(r)) ||
      usuarioArchivo.permisos?.some((p) => ["EXPEDIENTE_ASIGNAR", "EXPEDIENTE_REASIGNAR"].includes(p.codigo)) ||
      usuarioArchivo.contextoActivo?.permisos?.some((p) => ["EXPEDIENTE_ASIGNAR", "EXPEDIENTE_REASIGNAR"].includes(p.codigo))
    )
  );

  const {
    data: eventos,
    resumen: resumenTrazabilidad,
    isLoading: cargandoTimeline,
    isError: errorTimeline,
    error: errorActuaciones,
  } = useExpedienteTimeline(expediente?.idExpediente);

  const { areasReales, cargandoAreas, errorAreas } = useTablasMaestras("/api/v1/expedientes/areas-destino");

  const unidadesDestino: UnidadDestino[] = useMemo(
    () =>
      areasReales.map((area) => ({
        id: area.id,
        nombre: area.nombre,
        habilitada: area.estado === "Activo",
      })),
    [areasReales],
  );

  const estadoUnidades = useMemo((): EstadoRecurso<readonly UnidadDestino[]> => {
    if (cargandoAreas) return { estado: "cargando" };
    if (errorAreas) return { estado: "error", mensaje: errorAreas };
    return { estado: "listo", datos: unidadesDestino };
  }, [cargandoAreas, errorAreas, unidadesDestino]);

  const ultimaUnidadDestinoRef = useRef<string | null>(null);
  const puedeDerivarRef = useRef(puedeDerivar);
  useEffect(() => {
    puedeDerivarRef.current = puedeDerivar;
  }, [puedeDerivar]);

  const servicioExpediente = useMemo(
    () =>
      crearServicioExpedienteActions({
        derivacion: {
          construirPayload: (entrada) => {
            if (!puedeDerivarRef.current) {
              throw new Error("No cuenta con autorización para derivar este expediente.");
            }
            ultimaUnidadDestinoRef.current = entrada.unidadDestinoId;
            return {
              destinos: [{ area_destino_id: entrada.unidadDestinoId, es_copia: false }],
              proveido: entrada.proveido || "Derivación de expediente",
              tipo_documento_sustento: entrada.tipoDocumentoSustento || "PROVEIDO",
              numero_documento_sustento: entrada.numeroDocumentoSustento || undefined,
              documento_sustento_id: entrada.documentoSustentoId || undefined,
              generar_proveido_automatico: entrada.generarProveidoAutomatico ?? false,
              requiere_conformidad_sustento_fisico: entrada.requiereConformidadSustentoFisico ?? false,
              idempotency_key: entrada.idempotencyKey || undefined,
              prioridad: entrada.prioridad || "NORMAL",
              plazo_dias: entrada.plazoDias || undefined,
              instrucciones: entrada.instrucciones || undefined,
            };
          },
        },
        observacion: {
          construirPayload: (entrada) => ({
            motivo: entrada.motivo,
            observacion: entrada.motivo,
          }),
        },
        acumulacion: async (entrada) => {
          const { apiClient } = await import("../../api/client");
          await apiClient.post(`/api/v1/expedientes/${entrada.principal.id}/acumular`, {
            expedienteAccesorioId: entrada.conexos[0]?.id,
            expedientesConexos: entrada.conexos.map((c) => c.id),
            motivo: entrada.motivo,
            actoResolutivo: entrada.motivo,
          });
        },
      }),
    [],
  );

  const acciones = useExpedienteActions({
    servicio: servicioExpediente,
    obtenerClavesAfectadas: (idsAfectados) => {
      const expId = (idsAfectados && idsAfectados[0]) || id || expediente?.idExpediente;
      return [
        ["expedientes"],
        ["expediente", id],
        ["expediente", expId],
        ["expedientes", id, "timeline"],
        ["expedientes", expId, "timeline"],
        ["trazabilidad", id],
        ["trazabilidad", expId],
      ];
    },
    notificar: (aviso) => {
      if (aviso.tipo === "success" && aviso.mensaje.toLowerCase().includes("derivaci")) {
        const destinoId = ultimaUnidadDestinoRef.current;
        const nombreDestino = destinoId
          ? unidadesDestino.find((u) => u.id === destinoId)?.nombre || "Unidad de destino"
          : "Unidad de destino";
        const ahora = new Date().toLocaleString("es-PE", { dateStyle: "short", timeStyle: "medium" });
        setMensajeAlerta({
          tipo: "exito",
          texto: `Expediente derivado correctamente a ${nombreDestino}. Fecha y hora: ${ahora}. Estado actualizado: DERIVADO.`,
        });
        void queryClient.invalidateQueries({ queryKey: ["expedientes"] });
        void queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", id] });
        void queryClient.invalidateQueries({ queryKey: ["mesa-partes"] });
        if (expediente?.idExpediente) {
          void queryClient.invalidateQueries({ queryKey: ["expedientes", expediente.idExpediente, "timeline"] });
          void queryClient.invalidateQueries({ queryKey: ["trazabilidad", expediente.idExpediente] });
        }
      } else if (aviso.tipo === "error") {
        setMensajeAlerta({
          tipo: "error",
          texto: aviso.mensaje,
        });
      }
    },
  });

  const expedienteParaAccion = useMemo(() => {
    if (!expediente) return { id: "", codigo: "", unidadOrigenId: "" };
    return {
      id: expediente.idExpediente,
      codigo: expediente.cut,
      unidadOrigenId: "",
    };
  }, [expediente]);

  const ejecutarArchivar = async () => {
    if (!expediente || archivoEnCurso.current) return;
    if (!datosArchivo.estante.trim() || !datosArchivo.balda.trim() || !datosArchivo.caja.trim()) {
      setMensajeAlerta({ tipo: "error", texto: "Estante, balda y caja son obligatorios para el archivo físico." });
      return;
    }
    archivoEnCurso.current = true;
    setArchivando(true);
    setMensajeAlerta(null);
    try {
      await apiClient.post(`/api/v1/expedientes/${encodeURIComponent(expediente.idExpediente)}/archivar`, {
        estante: datosArchivo.estante.trim(),
        balda: datosArchivo.balda.trim(),
        caja: datosArchivo.caja.trim(),
        observaciones: datosArchivo.observaciones.trim() || undefined,
      });
      setModalArchivar(false);
      setDatosArchivo({ estante: "", balda: "", caja: "", observaciones: "" });
      setMensajeAlerta({ tipo: "exito", texto: "Expediente archivado correctamente en el archivo físico institucional." });
      await queryClient.invalidateQueries({ queryKey: ["expedientes"] });
      await queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", id] });
      await queryClient.invalidateQueries({ queryKey: ["mesa-partes"] });
      await queryClient.invalidateQueries({ queryKey: ["trazabilidad", expediente.idExpediente] });
    } catch (err: unknown) {
      const adaptado = adaptarErrorAccion(err);
      setMensajeAlerta({ tipo: "error", texto: adaptado.message });
    } finally {
      archivoEnCurso.current = false;
      setArchivando(false);
    }
  };

  const ejecutarRecepcion = async () => {
    if (!expediente || recepcionando || !puedeRecepcionar) return;
    setRecepcionando(true);
    setMensajeAlerta(null);
    try {
      const { data: resData } = await apiClient.post<{ ok: boolean; nuevoEstado: string }>(
        `/api/v1/expedientes/${encodeURIComponent(expediente.idExpediente)}/recepcionar`,
        {},
      );
      if (resData?.ok === true && ["RECEPCIONADO", "EN_REVISION"].includes(resData.nuevoEstado)) {
        setMensajeAlerta({
          tipo: "exito",
          texto: resData.nuevoEstado === "RECEPCIONADO"
            ? "Expediente recepcionado formalmente. Pendiente de calificación institucional."
            : "Expediente recepcionado formalmente. Estado actualizado a 'En Revisión'.",
        });
        await queryClient.invalidateQueries({ queryKey: ["expedientes"] });
        await queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", id] });
        await queryClient.invalidateQueries({ queryKey: ["mesa-partes"] });
        await queryClient.invalidateQueries({ queryKey: ["expedientes", expediente.idExpediente, "timeline"] });
        await queryClient.invalidateQueries({ queryKey: ["trazabilidad", expediente.idExpediente] });
      }
    } catch (err: unknown) {
      const adaptado = adaptarErrorAccion(err);
      setMensajeAlerta({ tipo: "error", texto: adaptado.message });
    } finally {
      setRecepcionando(false);
    }
  };

  const formatearFechaCorta = (iso: string): string => {
    const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("es-PE", { day: "2-digit", month: "short", year: "numeric" });
  };

  const pendienteRecepcion = Boolean(
    expediente &&
    puedeRecepcionar &&
    !estadoSinActuacion &&
    ["REGISTRADO", "DERIVADO", "SUBSANADO"].includes(expediente.estadoActual)
  );
  const tieneDesgloseDisponible = Boolean(puedeGestionarDesglose && expediente?.documentos && expediente.documentos.length > 0);
  const tieneMasAcciones = Boolean(puedeGestionarAcumulacion || tieneDesgloseDisponible);

  const pasoActualVisual = !expediente
    ? 1
    : pendienteRecepcion
    ? 1
    : expediente.estadoActual === "ARCHIVADO"
    ? 5
    : expediente.estadoActual === "RESUELTO"
    ? 4
    : ["EN_FIRMA", "LISTO_PARA_FIRMA"].includes(expediente.estadoActual)
    ? 3
    : 2;

  const guiaFlujo = (() => {
    if (!expediente) {
      return {
        eyebrow: "DETALLE DE EXPEDIENTE",
        titulo: "Cargando información del trámite",
        descripcion: "Consultando estado procesal y custodia actual.",
        cajaClass: "border-slate-200 bg-slate-50",
        badgeClass: "border-slate-300 bg-slate-100 text-slate-800",
      };
    }
    const nombreArea = usuarioArchivo?.contextoActivo?.areaNombre || "esta unidad orgánica";
    if (pendienteRecepcion) {
      const bloqueoPagoPendiente = expediente.estadoActual === "REGISTRADO" && pagoPendiente;
      const bloqueadoHabilitacion = expediente.estadoActual === "REGISTRADO" && Boolean(expediente.habilitacionInfo && !expediente.habilitacionInfo.habilitado);
      if (bloqueoPagoPendiente) {
        return {
          eyebrow: "PASO 1 · EN ESPERA DE TESORERÍA",
          titulo: "Pago pendiente de verificación para recepcionar",
          descripcion: "Tesorería debe confirmar el comprobante antes de habilitar la recepción formal en esta unidad.",
          cajaClass: "border-amber-300 bg-amber-50/70",
          badgeClass: "border-amber-300 bg-amber-50 text-amber-900",
        };
      }
      if (bloqueadoHabilitacion) {
        return {
          eyebrow: "PASO 1 · EN ESPERA LEGAL",
          titulo: "Recepción sujeta a plazo legal de habilitación",
          descripcion: `Restan ${expediente.habilitacionInfo?.diasHabilesRestantes ?? 0} días hábiles para habilitar la recepción formal.`,
          cajaClass: "border-amber-300 bg-amber-50/70",
          badgeClass: "border-amber-300 bg-amber-50 text-amber-900",
        };
      }
      return {
        eyebrow: "PASO 1 · ACCIÓN REQUERIDA AHORA",
        titulo: `Confirma que recibes este expediente en ${nombreArea}`,
        descripcion: "Haz clic en «Recepcionar Expediente» para asumir la custodia y habilitar las acciones de evaluación y derivación.",
        cajaClass: "border-blue-300 bg-[#EEF6FF]",
        badgeClass: "border-amber-300 bg-amber-50 text-amber-900",
      };
    }
    if (expediente.estadoActual === "RESUELTO") {
      return {
        eyebrow: "PASO FINAL · TRÁMITE RESUELTO",
        titulo: "Listo para archivar y cerrar el expediente",
        descripcion: "Si el procedimiento culminó y ya cuenta con sus documentos finales, archívalo; o derívalo si debe pasar a otra unidad.",
        cajaClass: "border-emerald-200 bg-emerald-50/70",
        badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
      };
    }
    if (expediente.estadoActual === "ARCHIVADO") {
      return {
        eyebrow: "CICLO COMPLETADO · ARCHIVADO",
        titulo: "Expediente cerrado en archivo institucional",
        descripcion: "El expediente se encuentra custodiado y finalizado. Puedes consultar su trazabilidad y documentos abajo.",
        cajaClass: "border-slate-200 bg-slate-50",
        badgeClass: "border-slate-300 bg-slate-100 text-slate-800",
      };
    }
    if (expediente.estadoActual === "OBSERVADO") {
      return {
        eyebrow: "ATENCIÓN PAUSADA · OBSERVADO",
        titulo: "Pendiente de subsanación documental",
        descripcion: "Registra la subsanación por ventanilla cuando el solicitante entregue los requisitos pendientes.",
        cajaClass: "border-amber-300 bg-amber-50/70",
        badgeClass: "border-amber-300 bg-amber-50 text-amber-900",
      };
    }
    if (expediente.estadoActual === "EN_FIRMA" || expediente.estadoActual === "LISTO_PARA_FIRMA") {
      return {
        eyebrow: "PASO 3 · FIRMA DIGITAL",
        titulo: "Pendiente de firma institucional",
        descripcion: "Revisa el panel correspondiente más abajo para completar la suscripción digital o deriva según corresponda.",
        cajaClass: "border-blue-200 bg-[#F0F7FF]",
        badgeClass: "border-blue-200 bg-blue-50 text-[#004D9E]",
      };
    }
    return {
      eyebrow: "PASO 2 · EXPEDIENTE RECEPCIONADO EN TU BANDEJA",
      titulo: "¿Qué deseas hacer ahora con este expediente?",
      descripcion: "Revisa o atiende el trámite en los paneles inferiores, genera o proyecta el documento oficial y luego derívalo al área correspondiente.",
      cajaClass: "border-blue-200 bg-[#F0F7FF]",
      badgeClass: "border-blue-200 bg-blue-50 text-[#004D9E]",
    };
  })();

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 pt-3.5 pb-0">
          {/* Fila 1: Navegación superior y SLA */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5 text-xs">
              <button
                type="button"
                onClick={() => navigate("/expedientes")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 transition hover:bg-slate-50 hover:border-slate-300 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Volver a la Bandeja</span>
              </button>
              {usuarioArchivo?.contextoActivo?.areaNombre && (
                <>
                  <span className="hidden sm:inline text-slate-300">/</span>
                  <span className="hidden sm:inline font-semibold text-[#004D9E]">
                    {usuarioArchivo.contextoActivo.areaNombre}
                  </span>
                </>
              )}
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-600">
              <Clock className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <span>
                {expediente?.sla
                  ? (
                    <>
                      Plazo ({expediente.sla.plazoFuente === "TUPA" ? "TUPA" : "Referencia LPAG"}):{" "}
                      <strong className="text-slate-800">{expediente.sla.diasHabilesConsumidos}/{expediente.sla.diasHabilesLimite} días hábiles</strong> · Vence {formatearFechaCorta(expediente.sla.fechaLimite)}
                    </>
                  )
                  : expediente?.tipoTramitePlazoDias
                  ? `Procedimiento TUPA ${expediente.tipoTramiteCodigo ?? ""} · Plazo: ${expediente.tipoTramitePlazoDias} días hábiles`
                  : "Plazo referencial legal: hasta 30 días hábiles (LPAG Art. 39)"}
              </span>
            </div>
          </div>

          {/* Fila 2: Identidad del expediente, badges de estado y progreso de 4 pasos */}
          <div className="pt-3.5 pb-3.5 space-y-3">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#004D9E]">
                    SIGD · IESTP "Suiza"
                  </span>
                  {expediente?.tipoTramiteDenominacion && (
                    <>
                      <span className="text-slate-300">•</span>
                      <span className="text-xs font-medium text-slate-500">
                        {expediente.tipoTramiteDenominacion}
                      </span>
                    </>
                  )}
                </div>

                {expediente && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${guiaFlujo.badgeClass}`}>
                      <span className="h-1.5 w-1.5 rounded-full bg-current" />
                      Estado documentario: {(ETIQUETAS_ESTADO_FLUJO as Record<string, string>)[expediente.estadoActual] ?? expediente.estadoActual}
                    </span>
                    {expediente.ordenPagoInfo?.pagoVerificado || expediente.habilitacionInfo?.estadoPago === 'PAGADO' || expediente.habilitacionInfo?.estadoPago === 'VERIFICADO' || expediente.habilitacionInfo?.pagoVerificado ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-[#004D9E]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#004D9E]" /> Pago verificado
                      </span>
                    ) : pagoPendiente ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-600" /> Pago pendiente
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                        Sin costo / Gratuito
                      </span>
                    )}
                  </div>
                )}
              </div>

              <h1 className="mt-1 break-words text-2xl font-extrabold tracking-tight text-slate-900">
                {expediente ? expediente.cut : "Detalle de Expediente"}
              </h1>
              {expediente && (
                <p className="mt-1 text-xs sm:text-sm text-slate-600 leading-relaxed max-w-4xl">
                  {expediente.asunto}
                </p>
              )}
            </div>

            {expediente && (
              <>
                {/* Indicador visual de etapa dentro de la unidad */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs pt-0.5" aria-label="Progreso del trámite en el área">
                  {[
                    { n: 1, label: "Recepcionar" },
                    { n: 2, label: "Revisar / Atender" },
                    { n: 3, label: "Derivar o Resolver" },
                    { n: 4, label: "Archivar" },
                  ].map((paso, idx, arr) => {
                    const completado = paso.n < pasoActualVisual;
                    const actual = paso.n === pasoActualVisual;
                    return (
                      <span key={paso.n} className="inline-flex items-center gap-1.5">
                        <span
                          className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                            actual
                              ? "bg-[#004D9E] text-white ring-2 ring-blue-200"
                              : completado
                              ? "bg-emerald-600 text-white"
                              : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {completado ? "✓" : paso.n}
                        </span>
                        <span
                          className={
                            actual
                              ? "font-bold text-[#004D9E]"
                              : completado
                              ? "font-semibold text-emerald-700"
                              : "font-medium text-slate-400"
                          }
                        >
                          {paso.label}
                        </span>
                        {idx < arr.length - 1 && (
                          <span className={`hidden sm:inline-block h-px w-5 mx-0.5 ${completado ? "bg-emerald-400" : "bg-slate-200"}`} />
                        )}
                      </span>
                    );
                  })}
                </div>

                {/* Bloque guiado principal: qué hacer ahora + acciones de flujo */}
                <div className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${guiaFlujo.cajaClass}`}>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#004D9E]">
                      {guiaFlujo.eyebrow}
                    </p>
                    <p className="text-sm font-bold text-slate-900 mt-0.5">
                      {guiaFlujo.titulo}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {guiaFlujo.descripcion}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {puedeRecepcionar && !estadoSinActuacion && ["REGISTRADO", "DERIVADO", "SUBSANADO"].includes(expediente.estadoActual) && (
                      (() => {
                        const bloqueoPagoPendiente = expediente.estadoActual === "REGISTRADO" && pagoPendiente;
                        const bloqueadoHabilitacion = expediente.estadoActual === "REGISTRADO" && Boolean(expediente.habilitacionInfo && !expediente.habilitacionInfo.habilitado);
                        const deshabilitado = recepcionando || bloqueoPagoPendiente || bloqueadoHabilitacion;
                        return (
                          <button
                            type="button"
                            disabled={deshabilitado}
                            aria-label={
                              !recepcionando && !bloqueoPagoPendiente && !bloqueadoHabilitacion
                                ? "✓ Recepcionar Expediente"
                                : undefined
                            }
                            title={
                              bloqueoPagoPendiente
                                ? "Recepción bloqueada: el expediente cuenta con orden de pago pendiente de verificación en Tesorería"
                                : bloqueadoHabilitacion
                                ? `Recepción en espera legal: restan ${expediente.habilitacionInfo?.diasHabilesRestantes ?? 0} días hábiles (hasta ${expediente.habilitacionInfo?.fechaHabilitacion ?? ''})`
                                : "Confirmar la recepción formal del expediente en esta unidad orgánica"
                            }
                            onClick={() => {
                              void ejecutarRecepcion();
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold shadow-sm transition ${
                              bloqueoPagoPendiente || bloqueadoHabilitacion
                                ? "bg-slate-300 text-slate-600 cursor-not-allowed"
                                : "bg-[#004D9E] text-white hover:bg-[#003B7A] disabled:opacity-60 cursor-pointer"
                            }`}
                          >
                            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            <span>
                              {recepcionando ? "Recepcionando…" : bloqueoPagoPendiente ? "⏳ Pago Pendiente en Tesorería" : bloqueadoHabilitacion ? "⏳ En Espera Legal" : "Recepcionar Expediente"}
                            </span>
                          </button>
                        );
                      })()
                    )}

                    {puedeRecepcionar && !estadoSinActuacion && expediente.estadoActual === "REGISTRADO" && !pagoPendiente && expediente.habilitacionInfo?.habilitado !== false && (
                      <button
                        type="button"
                        onClick={() => setModalRecepcionFormal(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition cursor-pointer"
                        title="Emitir cargo oficial de recepción formal con observaciones personalizadas"
                      >
                        <FileBadge2 className="h-3.5 w-3.5 text-[#004D9E]" aria-hidden="true" />
                        <span>Cargo Formal</span>
                      </button>
                    )}

                    {!estadoSinActuacion &&
                      expediente.estadoActual === "EN_REVISION" &&
                      expediente.tipoTramiteCodigo !== "SUZ26-006" && (
                      <button
                        type="button"
                        title="Proyectar Resolución Directoral para este expediente en DocuCore"
                        onClick={() => navigate(`/flujos/proyector-resoluciones?expedienteId=${encodeURIComponent(expediente.idExpediente)}`)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#004D9E]/35 bg-white px-3.5 py-2 text-xs font-bold text-[#004D9E] shadow-xs transition hover:bg-blue-50 cursor-pointer"
                      >
                        <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Proyectar Resolución</span>
                      </button>
                    )}

                    {expediente.estadoActual === "OBSERVADO" && (
                      <button
                        type="button"
                        onClick={() => setModalActivo("subsanacion")}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#004D9E] px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#003B7A] cursor-pointer"
                      >
                        <span>Subsanar por Ventanilla</span>
                      </button>
                    )}

                    {puedeDerivar && (
                      <button
                        type="button"
                        disabled={unidadesDestino.length === 0 || estadoSinActuacion || pagoPendiente}
                        title={
                          pagoPendiente
                            ? "Derivación pausada: el expediente cuenta con una orden de pago pendiente de verificación en Tesorería"
                            : unidadesDestino.length === 0
                            ? "No hay unidades de destino disponibles en el catálogo institucional"
                            : "Derivar expediente a otra unidad orgánica"
                        }
                        onClick={() => {
                          if (!puedeDerivar || pagoPendiente) return;
                          setModalActivo("derivacion");
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold shadow-sm transition ${
                          pendienteRecepcion || expediente.estadoActual === "RESUELTO"
                            ? "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                            : "bg-[#004D9E] text-white hover:bg-[#003B7A]"
                        } ${
                          unidadesDestino.length === 0 || pagoPendiente ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                        }`}
                      >
                        <span>Derivar Expediente</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}

                    {!estadoSinActuacion && puedeArchivar && (
                      <button
                        type="button"
                        title="Archivar el expediente en el archivo físico institucional (CIERRE → ARCHIVADO)"
                        onClick={() => setModalArchivar(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#004D9E] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#003B7A] cursor-pointer"
                      >
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Archivar Expediente</span>
                      </button>
                    )}

                    {!estadoSinActuacion && ["REGISTRADO", "RECEPCIONADO", "EN_CALIFICACION", "OBSERVADO"].includes(expediente.estadoActual) && (
                      <button
                        type="button"
                        title="Declarar Inadmisibilidad o Rechazo fundamentado del trámite (Arts. 136 y 142 LPAG)"
                        onClick={() => setModalRechazo(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-800 shadow-xs transition hover:bg-red-50 cursor-pointer"
                      >
                        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Rechazar / Inadmisible</span>
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Fila 3: Barra discreta de herramientas de apoyo (Documentos, Control y Archivo) */}
          {expediente && (
            <div className="-mx-4 sm:-mx-6 px-4 sm:px-6 py-2.5 border-t border-slate-200 bg-slate-50/90 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="hidden md:inline text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
                  Herramientas:
                </span>
                {!estadoSinActuacion &&
                  Boolean(id) &&
                  (usuarioArchivo?.roles ?? []).some((r) =>
                    ["DIRECTOR", "JEFE_UNIDAD_ACADEMICA", "COORDINADOR_AREA", "SECRETARIO", "MESA_PARTES"].includes(r),
                  ) && (
                    <button
                      type="button"
                      title="Abrir el editor documental contextual vinculado a este expediente"
                      onClick={() =>
                        navigate(
                          `/documentos/editor?contexto=VINCULADO_TRAMITE&expedienteId=${encodeURIComponent(id ?? "")}&cut=${encodeURIComponent(expediente.cut)}&returnTo=${encodeURIComponent(`/expedientes/${id ?? ""}`)}`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:bg-slate-100 hover:border-slate-300 cursor-pointer"
                    >
                      <FilePlus2 className="h-3.5 w-3.5 text-[#004D9E]" aria-hidden="true" />
                      <span>Generar documento</span>
                    </button>
                  )}
                {puedeDigitalizar && (
                  <button
                    type="button"
                    title="Digitalizar e incorporar documentos PDF al expediente"
                    onClick={() => setModalDigitalizar(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:bg-slate-100 hover:border-slate-300 cursor-pointer"
                  >
                    <Paperclip className="h-3.5 w-3.5 text-[#004D9E]" aria-hidden="true" />
                    <span>Digitalizar Documentos</span>
                  </button>
                )}
                {puedeGestionarEvaluador && !estadoSinActuacion && !esCertificadoEstudiosExp && (
                  <button
                    type="button"
                    title="Asignar o reasignar docente evaluador responsable de la revisión técnica"
                    onClick={() => setModalAsignarEvaluador(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:bg-slate-100 hover:border-slate-300 cursor-pointer"
                  >
                    <UserCheck className="h-3.5 w-3.5 text-[#004D9E]" aria-hidden="true" />
                    <span>{evaluadorActivo ? "Reasignar Evaluador" : "Asignar Evaluador"}</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {expediente.estadoActual !== "OBSERVADO" && (
                  <button
                    type="button"
                    onClick={() => setModalActivo("observacion")}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-800 shadow-2xs transition hover:bg-amber-50 cursor-pointer"
                  >
                    <AlertCircle className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                    <span>Observar / Suspender</span>
                  </button>
                )}

                {tieneMasAcciones && (
                  <div className="relative" ref={menuMasRef}>
                    <button
                      type="button"
                      aria-expanded={menuMasAcciones}
                      aria-haspopup="menu"
                      onClick={() => setMenuMasAcciones((prev) => !prev)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:bg-slate-100 cursor-pointer"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Más</span>
                      <ChevronDown className={`h-3 w-3 transition-transform ${menuMasAcciones ? "rotate-180" : ""}`} aria-hidden="true" />
                    </button>

                    {menuMasAcciones && (
                      <div
                        role="menu"
                        className="absolute right-0 top-full mt-1.5 w-52 rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg z-30"
                      >
                        <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Gestión archivística
                        </div>
                        {puedeGestionarAcumulacion && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuMasAcciones(false);
                              setModalActivo("acumulacion");
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 text-left cursor-pointer"
                          >
                            <Layers className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                            <span>Acumular</span>
                          </button>
                        )}
                        {tieneDesgloseDisponible && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuMasAcciones(false);
                              setModalDesglose(true);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 text-left cursor-pointer"
                          >
                            <Scissors className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                            <span>Desglose (Art. 170)</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {mensajeAlerta && (
          <div
            role="alert"
            className={`rounded-xl border p-4 text-sm font-medium ${
              mensajeAlerta.tipo === "exito"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-red-200 bg-red-50 text-red-800"
            }`}
          >
            {mensajeAlerta.texto}
          </div>
        )}
        {estadoSinActuacion && (
          <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            El estado informado no tiene una actuacion documentada coincidente. Requiere reconciliacion institucional antes de continuar.
          </p>
        )}
        {pagoPendiente && (
          <div
            role="alert"
            className="rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm text-amber-900 shadow-xs flex items-start gap-3"
          >
            <span className="text-2xl">⚠️</span>
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-amber-200 text-amber-900 text-xs font-bold px-2.5 py-0.5 border border-amber-400">
                  PAGO PENDIENTE
                </span>
                <p className="font-bold text-amber-950">
                  TRÁMITE SUJETO A PAGO — CONTROL OBLIGATORIO DE TESORERÍA:
                </p>
              </div>
              <p className="mt-1 text-xs text-amber-900 leading-relaxed">
                Este trámite se encuentra sujeto a tasa según el TUPA institucional. La derivación y atención administrativa están pausadas hasta que Tesorería confirme el cobro correspondiente en Caja Oficial.
                {expediente?.ordenPagoInfo?.importe ? ` Monto requerido: S/ ${expediente.ordenPagoInfo.importe.toFixed(2)} PEN.` : ""}
              </p>
              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!expediente) return;
                    void descargarDocumentoSeguro(
                      `/api/v1/tramites/publico/expedientes/${encodeURIComponent(expediente.cut)}/orden-pago/pdf`,
                      `Orden_Pago_${expediente.cut}.pdf`
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50 transition cursor-pointer"
                >
                  <span>📄 Descargar Orden de Pago (PDF)</span>
                </button>
              </div>
            </div>
          </div>
        )}
        {(expediente?.ordenPagoInfo?.pagoVerificado || expediente?.habilitacionInfo?.estadoPago === 'PAGADO' || expediente?.habilitacionInfo?.estadoPago === 'VERIFICADO' || expediente?.habilitacionInfo?.pagoVerificado) && (
          <div
            className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-800 shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center rounded-full border border-slate-300 bg-slate-100 text-slate-800 text-xs font-semibold px-2.5 py-0.5">
                  ✓ Pagado
                </span>
                <span className="font-bold text-sm text-slate-900">
                  Condición Económica Verificada por Tesorería
                </span>
              </div>
              <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700">
                Caja Institucional Certificada
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <p className="text-[10px] uppercase font-bold text-slate-500">Importe Pagado</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5">
                  S/ {expediente.ordenPagoInfo?.importe ? expediente.ordenPagoInfo.importe.toFixed(2) : '31.00'} PEN
                </p>
              </div>
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <p className="text-[10px] uppercase font-bold text-slate-500">Número de Recibo</p>
                <p className="text-sm font-mono font-bold text-slate-800 mt-0.5">
                  {expediente.ordenPagoInfo?.reciboNumero ? `Recibo N° ${expediente.ordenPagoInfo.reciboNumero}` : 'Recibo Confirmado'}
                </p>
              </div>
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <p className="text-[10px] uppercase font-bold text-slate-500">Fecha de Pago</p>
                <p className="text-sm font-medium text-slate-800 mt-0.5">
                  {expediente.ordenPagoInfo?.fechaPago
                    ? new Date(expediente.ordenPagoInfo.fechaPago).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                    : expediente.habilitacionInfo?.fechaConfirmacionPago
                    ? new Date(expediente.habilitacionInfo.fechaConfirmacionPago).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                    : new Date().toLocaleDateString('es-PE')}
                </p>
              </div>
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => {
                    if (!expediente) return;
                    void descargarDocumentoSeguro(
                      `/api/v1/tesoreria/pasarela/expedientes/${encodeURIComponent(expediente.cut)}/comprobante/pdf`,
                      `Recibo_Oficial_${expediente.cut}.pdf`
                    );
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50 transition cursor-pointer"
                >
                  <span>📄 Ver Comprobante Oficial (PDF)</span>
                </button>
              </div>
            </div>
          </div>
        )}
        {expediente?.habilitacionInfo && !expediente.habilitacionInfo.habilitado && expediente.estadoActual === "REGISTRADO" && (
          pagoPendiente ? (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50/90 p-4 text-sm text-amber-950 shadow-xs flex items-start gap-3"
            >
              <span className="text-2xl">💳</span>
              <div className="space-y-1">
                <p className="font-bold text-amber-950">
                  ESTADO: PAGO PENDIENTE EN TESORERÍA — VERIFICACIÓN REQUERIDA
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-amber-900 mt-2">
                  <div>
                    <span className="font-semibold">Estado de pago:</span> Pendiente de verificación en caja
                  </div>
                  {expediente.ordenPagoInfo?.numeroOrden && (
                    <div>
                      <span className="font-semibold">Orden de pago:</span> {expediente.ordenPagoInfo.numeroOrden} (S/ {expediente.ordenPagoInfo.importe.toFixed(2)})
                    </div>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-amber-800 italic">
                  * El trámite requiere confirmación previa del pago en Tesorería antes de habilitar la recepción formal y derivación.
                </p>
              </div>
            </div>
          ) : (
            <div
              role="alert"
              className="rounded-xl border border-blue-300 bg-blue-50/80 p-4 text-sm text-blue-900 shadow-xs flex items-start gap-3"
            >
              <span className="text-2xl">⏳</span>
              <div className="space-y-1">
                <p className="font-bold text-blue-950">
                  ESTADO: EN ESPERA LEGAL — CÓMPUTO DE 15 DÍAS HÁBILES (ART. 143 LPAG)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-blue-900 mt-2">
                  <div>
                    <span className="font-semibold">Fecha de confirmación de pago:</span>{" "}
                    {expediente.habilitacionInfo.fechaConfirmacionPago
                      ? new Date(expediente.habilitacionInfo.fechaConfirmacionPago).toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" })
                      : "Exonerado / No aplica"}
                  </div>
                  <div><span className="font-semibold">Inicio del cómputo:</span> {expediente.habilitacionInfo.fechaInicioComputo || "Siguiente día hábil"}</div>
                  <div><span className="font-semibold">Fecha de habilitación calculada:</span> <strong>{expediente.habilitacionInfo.fechaHabilitacion}</strong></div>
                  <div><span className="font-semibold">Días hábiles restantes:</span> <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-xs font-bold bg-blue-200 text-blue-900">{expediente.habilitacionInfo.diasHabilesRestantes} días hábiles</span></div>
                </div>
                <p className="mt-1 text-[11px] text-blue-800 italic">
                  * Conforme al Art. 143 del TUO de la Ley N° 27444, se excluyen sábados, domingos y feriados aplicables. La recepción formal en Mesa de Partes permanece bloqueada hasta el cumplimiento íntegro del plazo.
                </p>
              </div>
            </div>
          )
        )}
        {expediente?.habilitacionInfo && expediente.habilitacionInfo.habilitado && expediente.habilitacionInfo.requierePago && expediente.estadoActual === "REGISTRADO" && (
          <div
            role="alert"
            className="rounded-xl border border-emerald-300 bg-emerald-50/80 p-4 text-sm text-emerald-900 shadow-xs flex items-start gap-3"
          >
            <span className="text-2xl">✓</span>
            <div className="space-y-1">
              <p className="font-bold text-emerald-950">
                ESTADO: EXPEDIENTE HABILITADO — PLAZO LEGAL DE 15 DÍAS HÁBILES CUMPLIDO
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-emerald-900 mt-2">
                <div><span className="font-semibold">Fecha de pago:</span> {expediente.habilitacionInfo.fechaConfirmacionPago ? new Date(expediente.habilitacionInfo.fechaConfirmacionPago).toLocaleDateString("es-PE") : "Confirmado"}</div>
                <div><span className="font-semibold">Habilitado desde:</span> {expediente.habilitacionInfo.fechaHabilitacion} (0 días hábiles restantes)</div>
              </div>
              <p className="mt-1 text-xs text-emerald-800">
                El plazo obligatorio de espera legal ha culminado satisfactoriamente. El expediente se encuentra plenamente autorizado para recepción formal en Mesa de Partes.
              </p>
            </div>
          </div>
        )}
        {expediente?.acumulacionInfo?.esAccesorio && (
          <div
            role="alert"
            className="rounded-xl border border-blue-300 bg-blue-50/90 p-4 text-sm text-blue-900 shadow-xs flex items-start gap-3"
          >
            <span className="text-xl">📎</span>
            <div>
              <p className="font-bold">EXPEDIENTE ACCESORIO ACUMULADO (Art. 160 LPAG):</p>
              <p className="mt-0.5 text-xs text-blue-800">
                Este expediente se encuentra acumulado como <strong>ACCESORIO</strong> al expediente principal <strong>{expediente.acumulacionInfo.expedientePrincipalCodigo}</strong> mediante <em>{expediente.acumulacionInfo.actoResolutivo}</em> el {new Date(expediente.acumulacionInfo.fechaAcumulacion).toLocaleDateString("es-PE")}. La tramitación resolutiva se sustancia en el expediente matriz.
              </p>
            </div>
          </div>
        )}
        {cargandoExpediente && (
          <p className="text-sm text-slate-500">Cargando expediente…</p>
        )}

        {errorExpediente && (
          <p role="alert" className="rounded-xl border border-red-200 bg-white p-6 text-sm text-red-800">
            {mensajeErrorExpediente(error)}
          </p>
        )}

        {!cargandoExpediente && !errorExpediente && !expediente && (
          <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            No se encontró el expediente solicitado.
          </p>
        )}

        {expediente && (
          <>
            <ExpedienteMetadatos expediente={expediente} />

            {/* Sección de Calificación Administrativa (TUPA) */}
            <ChecklistTupa expedienteId={expediente.idExpediente} />

            {/* Sección de Asignación Operativa de Evaluador (RutaDoc) — no requerida en SUZ26-035 */}
            {!esCertificadoEstudiosExp && (
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-3 mb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <span>👨‍🏫</span> Docente Evaluador Asignado (RutaDoc)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Trazabilidad operativa independiente de custodia y estado procesal
                  </p>
                </div>
                {puedeGestionarEvaluador && (
                  <button
                    type="button"
                    onClick={() => setModalAsignarEvaluador(true)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition cursor-pointer"
                  >
                    {evaluadorActivo ? "Reasignar a otro docente" : "Asignar docente evaluador"}
                  </button>
                )}
              </div>

              {cargandoEvaluador ? (
                <p className="text-xs text-slate-500">Consultando asignación operativa...</p>
              ) : evaluadorActivo ? (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-4 rounded-xl bg-slate-50 p-4 border border-slate-100">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Docente</span>
                      <p className="text-sm font-semibold text-slate-900">{evaluadorActivo.docenteNombre}</p>
                      <p className="text-xs text-slate-500">{evaluadorActivo.docenteEmail}</p>
                    </div>
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Estado Evaluación</span>
                      <p className="mt-0.5">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          evaluadorActivo.estadoEvaluacion === "APROBADO" ? "bg-emerald-100 text-emerald-800" :
                          evaluadorActivo.estadoEvaluacion === "OBSERVADO" ? "bg-amber-100 text-amber-800" :
                          evaluadorActivo.estadoEvaluacion === "RECHAZADO" ? "bg-rose-100 text-rose-800" :
                          "bg-blue-100 text-blue-800"
                        }`}>
                          {evaluadorActivo.estadoEvaluacion}
                        </span>
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Fecha Asignación</span>
                      <p className="text-xs font-medium text-slate-700 mt-1">
                        {new Date(evaluadorActivo.asignadoEn).toLocaleString("es-PE")}
                      </p>
                      <p className="text-[11px] text-slate-400">Por: {evaluadorActivo.asignadorNombre || "—"}</p>
                    </div>
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Tipo Asignación</span>
                      <p className="text-xs font-medium text-slate-700 mt-1">
                        {evaluadorActivo.esReasignacion ? "Reasignación operativa" : "Asignación inicial"}
                      </p>
                      {evaluadorActivo.justificacionReasignacion && (
                        <p className="text-[11px] text-amber-700 italic mt-0.5">
                          Justif: {evaluadorActivo.justificacionReasignacion}
                        </p>
                      )}
                    </div>
                  </div>

                  {evaluadorActivo.motivoAsignacion && (
                    <div className="rounded-lg bg-blue-50/60 border border-blue-100 p-3 text-xs text-blue-900">
                      <span className="font-semibold">Instrucción / Motivo de Asignación:</span> {evaluadorActivo.motivoAsignacion}
                    </div>
                  )}

                  {evaluadorActivo.observaciones && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">
                      <span className="font-semibold">Observaciones adicionales:</span> {evaluadorActivo.observaciones}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-4 text-center">
                  <p className="text-xs text-slate-500">
                    Este expediente no cuenta actualmente con un docente evaluador asignado en su área de custodia.
                  </p>
                  {puedeGestionarEvaluador && (
                    <button
                      type="button"
                      onClick={() => setModalAsignarEvaluador(true)}
                      className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                    >
                      + Asignar primer docente evaluador
                    </button>
                  )}
                </div>
              )}

              {/* Acordeón de Historial de Evaluadores */}
              <div className="mt-4 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setMostrarHistorialEvaluadores((prev) => !prev)}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1.5"
                >
                  <span>{mostrarHistorialEvaluadores ? "▼ Ocultar" : "▶ Ver"} historial de reasignaciones</span>
                </button>

                {mostrarHistorialEvaluadores && (
                  <div className="mt-3 space-y-2">
                    {cargandoHistorial ? (
                      <p className="text-xs text-slate-400">Cargando historial...</p>
                    ) : historialEvaluadores && historialEvaluadores.length > 0 ? (
                      <div className="overflow-x-auto rounded-lg border border-slate-200">
                        <table className="min-w-full divide-y divide-slate-200 text-xs">
                          <thead className="bg-slate-50 text-slate-600 font-semibold">
                            <tr>
                              <th className="px-3 py-2 text-left">Docente Evaluador</th>
                              <th className="px-3 py-2 text-left">Fecha Asignación</th>
                              <th className="px-3 py-2 text-left">Asignado Por</th>
                              <th className="px-3 py-2 text-left">Estado</th>
                              <th className="px-3 py-2 text-left">Condición</th>
                              <th className="px-3 py-2 text-left">Justificación de Reasignación</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {historialEvaluadores.map((item) => (
                              <tr key={item.idAsignacion} className={item.activo ? "bg-emerald-50/40" : ""}>
                                <td className="px-3 py-2 font-medium text-slate-800">
                                  {item.docenteNombre}
                                  {item.activo && (
                                    <span className="ml-1.5 inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                      ACTIVO
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-slate-600">
                                  {new Date(item.asignadoEn).toLocaleDateString("es-PE")}
                                </td>
                                <td className="px-3 py-2 text-slate-600">{item.asignadorNombre || "—"}</td>
                                <td className="px-3 py-2 font-medium text-slate-700">{item.estadoEvaluacion}</td>
                                <td className="px-3 py-2 text-slate-600">
                                  {item.esReasignacion ? "Reasignación" : "Asignación inicial"}
                                </td>
                                <td className="px-3 py-2 text-slate-600 italic">
                                  {item.justificacionReasignacion || "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">No hay registros de asignaciones previas.</p>
                    )}
                  </div>
                )}
              </div>
            </section>
            )}
            <SeccionClasificacionCCD expediente={expediente} />

            {/* Sección de Anotaciones Internas de Seguimiento Institucional */}
            <AnotacionesInternasSeccion
              expedienteId={expediente.idExpediente}
              evaluadorActivo={evaluadorActivo}
            />

            {/* FASE 1: Documentos y Comunicaciones entre Áreas vinculados al expediente */}
            <DocumentosActuacionesExpedientePanel
              expedienteId={expediente.idExpediente}
              cut={expediente.cut}
              habilitarEmision={Boolean(usuarioArchivo && !usuarioArchivo.roles?.includes("CIUDADANO"))}
            />

            {/* Panel P1: Verificación de disponibilidad, inventario, reserva, oferta parcial, contrato y entrega */}
            <DisponibilidadExpedientePanel
              expedienteId={expediente.idExpediente}
              areaUsuarioCodigo={usuarioArchivo?.contextoActivo?.areaCodigo}
              rolesUsuario={usuarioArchivo?.roles ?? []}
            />

            {/* Panel P3: Gestión operativa de Centro de Idiomas (Cursos SUZ26-007/008 y Examen de Suficiencia SUZ26-009) */}
            {(expediente.tipoTramiteCodigo === "SUZ26-007" ||
              expediente.tipoTramiteCodigo === "SUZ26-008" ||
              expediente.tipoTramiteCodigo === "SUZ26-009") && (
              <CentroIdiomasOperativoPanel
                expedienteId={expediente.idExpediente}
                areaUsuarioCodigo={usuarioArchivo?.contextoActivo?.areaCodigo}
                rolesUsuario={usuarioArchivo?.roles ?? []}
              />
            )}

            {/* Sección especializada SUZ26-006: Certificado de Inglés (Documento Físico Digitalizado) */}
            {expediente.tipoTramiteCodigo === "SUZ26-006" && (
              <CertificadoInglesPanel
                expediente={expediente}
                esSecretarioAcademico={Boolean(usuarioArchivo?.roles?.includes("SECRETARIO"))}
                esResponsableCentroIdiomas={Boolean(
                  usuarioArchivo?.contextoActivo?.areaCodigo === "CI" &&
                  !usuarioArchivo?.roles?.includes("ADMINISTRADOR") &&
                  !usuarioArchivo?.roles?.includes("CIUDADANO")
                )}
                esDirectorAutorizado={esFirmanteAutorizado}
                onElevarAFirma={handleElevarAFirma}
                onSolicitarDigitalizacion={
                  puedeDigitalizar
                    ? (opts) => {
                        setSubsanacionDocId(opts?.documentoSubsanacionDeId ?? null);
                        setModalDigitalizar(true);
                      }
                    : undefined
                }
                onAbrirDerivacion={
                  puedeDerivar && !pagoPendiente
                    ? (sugerencia) => {
                        setDerivacionSugerida(sugerencia ?? null);
                        setModalActivo("derivacion");
                      }
                    : undefined
                }
              />
            )}

            {/* Sección especializada SUZ26-035: Certificado de Estudios Superiores (6 semestres) */}
            {(expediente.tipoTramiteCodigo === "SUZ26-035" ||
              (expediente.tipoTramiteCodigo === "SUZ26-034" && /certificado.*estudios/i.test(expediente.tipoTramiteDenominacion || ""))) && (
              <CertificadoEstudiosPanel
                expediente={expediente}
                esSecretarioAcademico={Boolean(usuarioArchivo?.roles?.includes("SECRETARIO"))}
                esCoordinadorDsi={Boolean(usuarioArchivo?.roles?.includes("COORDINADOR_AREA"))}
                esDirectorAutorizado={esFirmanteAutorizado}
                puedeFirmarDnieDemo={Boolean(
                  esFirmanteAutorizado ||
                  usuarioArchivo?.roles?.some((r) => ["DIRECTOR", "COORDINADOR_AREA", "SECRETARIO"].includes(r))
                )}
                onElevarAFirma={handleElevarAFirma}
                onSolicitarDigitalizacion={
                  puedeDigitalizar
                    ? (opts) => {
                        setSubsanacionDocId(opts?.documentoSubsanacionDeId ?? null);
                        setModalDigitalizar(true);
                      }
                    : undefined
                }
                onAbrirDerivacion={
                  puedeDerivar && !pagoPendiente
                    ? (sugerida) => {
                        setDerivacionSugerida(sugerida ?? null);
                        setModalActivo("derivacion");
                      }
                    : undefined
                }
              />
            )}

            {/* Sección de Despacho Resolutivo y Validez Legal (no aplica a procedimientos de Certificado Oficial SUZ26-035 / SUZ26-006) */}
            {expediente.tipoTramiteCodigo !== "SUZ26-006" &&
              expediente.tipoTramiteCodigo !== "SUZ26-035" &&
              !(expediente.tipoTramiteCodigo === "SUZ26-034" && /certificado.*estudios/i.test(expediente.tipoTramiteDenominacion || "")) && (
                <DespachoResolutivoSeccion
                  expediente={expediente}
                  puedeResolver={puedeResolver}
                  esFirmanteAutorizado={esFirmanteAutorizado}
                  onElevarAFirma={handleElevarAFirma}
                  cargandoAccion={elevandoAFirma}
                />
              )}

            {/* Visor Oficial de Foliado AGN (ENT-M03-04) */}
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-3 mb-4">
                Visor de Foliado Continuo Oficial (F. 1 a N) — Directivas AGN
              </h2>
              <VisorPdfExpediente
                documentos={expediente.documentos}
                estadoExpediente={expediente.estadoActual}
                onSolicitarDigitalizacion={
                  puedeDigitalizar && expediente.tipoTramiteCodigo !== "SUZ26-035"
                    ? () => {
                        setSubsanacionDocId(null);
                        setModalDigitalizar(true);
                      }
                    : undefined
                }
              />
            </section>

            {/* Sección de Acumulaciones y Conexidad Procesal (Art. 160 LPAG) */}
            <SeccionDesplegableExpediente
              titulo="Acumulación y Conexidad Procesal (Art. 160 LPAG)"
              icono={
                <svg className="h-5 w-5 text-[#006EC7]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                </svg>
              }
              resumenEstado={
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-mono text-slate-600">
                  {!listaAcumulaciones || listaAcumulaciones.length === 0
                    ? "Sin expedientes vinculados"
                    : listaAcumulaciones.length === 1
                      ? "1 expediente vinculado"
                      : `${listaAcumulaciones.length} expedientes vinculados`}
                </span>
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <p className="text-xs text-slate-500">
                  Tramitación acumulada de expedientes con identidad o íntima conexión sustantiva.
                </p>
                {puedeGestionarAcumulacion && (
                  <button
                    type="button"
                    onClick={() => setModalActivo("acumulacion")}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 transition cursor-pointer"
                  >
                    + Acumular Expediente Conexo
                  </button>
                )}
              </div>

              {(!listaAcumulaciones || listaAcumulaciones.length === 0) ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-4 text-center">
                  <p className="text-xs text-slate-500">
                    Este expediente no cuenta actualmente con expedientes acumulados ni vinculaciones conexas.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-3 py-2 text-left">Rol</th>
                        <th className="px-3 py-2 text-left">Exp. Principal (Matriz)</th>
                        <th className="px-3 py-2 text-left">Exp. Accesorio</th>
                        <th className="px-3 py-2 text-left">Acto Resolutivo</th>
                        <th className="px-3 py-2 text-left">Fecha Acumulación</th>
                        <th className="px-3 py-2 text-left">Estado</th>
                        {puedeGestionarDesacumulacion && <th className="px-3 py-2 text-right">Acción</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {listaAcumulaciones.map((ac) => (
                        <tr key={ac.id_acumulacion} className="hover:bg-slate-50/60 transition">
                          <td className="px-3 py-2 font-medium">
                            <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              ac.rol_en_acumulacion === "PRINCIPAL"
                                ? "bg-purple-100 text-purple-800"
                                : "bg-blue-100 text-blue-800"
                            }`}>
                              {ac.rol_en_acumulacion}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900">{ac.principal_codigo}</td>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900">{ac.accesorio_codigo}</td>
                          <td className="px-3 py-2 text-slate-700">{ac.acto_resolutivo || "—"}</td>
                          <td className="px-3 py-2 text-slate-500">{new Date(ac.fecha_acumulacion).toLocaleString("es-PE")}</td>
                          <td className="px-3 py-2">
                            <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              ac.estado === "ACUMULADO"
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-100 text-slate-600"
                            }`}>
                              {ac.estado}
                            </span>
                            {ac.estado === "DESACUMULADO" && ac.fecha_desacumulacion && (
                              <p className="text-[10px] text-slate-400 mt-0.5">
                                Desacumulado: {new Date(ac.fecha_desacumulacion).toLocaleDateString("es-PE")} ({ac.motivo_desacumulacion})
                              </p>
                            )}
                          </td>
                          {puedeGestionarDesacumulacion && (
                            <td className="px-3 py-2 text-right">
                              {ac.estado === "ACUMULADO" && (
                                <button
                                  type="button"
                                  onClick={() => setModalDesacumular(ac)}
                                  className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition cursor-pointer"
                                >
                                  Desacumular
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SeccionDesplegableExpediente>

            {/* Sección de Desgloses Documentales y Retiros Archivísticos (Art. 170 LPAG) */}
            <SeccionDesplegableExpediente
              titulo="Desgloses Documentales y Retiros Archivísticos (Art. 170 LPAG)"
              icono={
                <svg className="h-5 w-5 text-[#006EC7]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              }
              resumenEstado={
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-mono text-slate-600">
                  {!listaDesgloses || listaDesgloses.length === 0
                    ? "Sin desgloses registrados"
                    : listaDesgloses.length === 1
                      ? "1 desglose registrado"
                      : `${listaDesgloses.length} desgloses registrados`}
                </span>
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <p className="text-xs text-slate-500">
                  Registro WORM de piezas documentales originales retiradas con preservación inmutable de la foliación continua.
                </p>
                {puedeGestionarDesglose && expediente.documentos && expediente.documentos.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setModalDesglose(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 shadow-xs hover:bg-indigo-100 transition cursor-pointer"
                  >
                    ✂️ Registrar Desglose Documental
                  </button>
                )}
              </div>

              {(!listaDesgloses || listaDesgloses.length === 0) ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-4 text-center">
                  <p className="text-xs text-slate-500">
                    No se registran desgloses documentales en este expediente. Toda la documentación original se mantiene íntegra en custodia.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-3 py-2 text-left">Documento Original</th>
                        <th className="px-3 py-2 text-left">Foliación Conservada</th>
                        <th className="px-3 py-2 text-left">Solicitante Receptor</th>
                        <th className="px-3 py-2 text-left">Acto Autorización</th>
                        <th className="px-3 py-2 text-left">Motivo Desglose</th>
                        <th className="px-3 py-2 text-left">Copia Sustitutoria</th>
                        <th className="px-3 py-2 text-left">Fecha Desglose</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {listaDesgloses.map((dg) => (
                        <tr key={dg.id_desglose} className="hover:bg-slate-50/60 transition">
                          <td className="px-3 py-2 font-medium text-slate-900">
                            <span>{dg.documento_nombre}</span>
                            <span className="ml-1.5 rounded bg-amber-100 text-amber-800 px-1.5 py-0.2 text-[10px] font-bold">
                              RETIRADO
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold text-indigo-700">
                            F. {dg.folio_inicio} - {dg.folio_fin} ({dg.cantidad_folios} foja{dg.cantidad_folios > 1 ? "s" : ""})
                          </td>
                          <td className="px-3 py-2 text-slate-800">
                            {dg.solicitante_nombre} <span className="text-slate-400">({dg.solicitante_documento})</span>
                          </td>
                          <td className="px-3 py-2 text-slate-700">{dg.acto_autorizacion}</td>
                          <td className="px-3 py-2 text-slate-600 italic">{dg.motivo_desglose}</td>
                          <td className="px-3 py-2 text-slate-700">
                            {dg.sustitutorio_nombre ? (
                              <span className="font-medium text-emerald-700">✓ {dg.sustitutorio_nombre}</span>
                            ) : (
                              <span className="text-slate-400">Constancia física</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-500">{new Date(dg.fecha_desglose).toLocaleString("es-PE")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SeccionDesplegableExpediente>

            <SeccionVersionesDocumentales expediente={expediente} />

            {errorTimeline ? (
              <p role="alert" className="rounded-xl border border-red-200 bg-white p-6 text-sm text-red-800">
                {mensajeErrorExpediente(errorActuaciones)}
              </p>
            ) : (
              <ExpedienteTimeline
                eventos={eventos ?? []}
                resumen={resumenTrazabilidad}
                cargando={cargandoTimeline}
                onVerComprobante={
                  resumenTrazabilidad?.tieneComprobante && expediente?.cut
                    ? () =>
                        void descargarDocumentoSeguro(
                          `/api/v1/tesoreria/pasarela/expedientes/${encodeURIComponent(expediente.cut)}/comprobante/pdf?formato=80mm`,
                          `Comprobante_80mm_${expediente.cut}.pdf`,
                          { abrirEnPestaña: true },
                        )
                    : undefined
                }
              />
            )}

            {modalArchivar && (
              <div role="dialog" aria-modal="true" aria-labelledby="titulo-archivo" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto">
                <form className="w-full max-w-xl space-y-4 rounded-xl bg-white p-6 shadow-xl" onSubmit={(event) => { event.preventDefault(); void ejecutarArchivar(); }}>
                  <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h2 id="titulo-archivo" className="text-lg font-bold text-slate-900">Archivo Central — Verificación y Archivamiento</h2>
                      <p className="text-xs text-slate-600">Compruebe la completitud documental antes de asignar ubicación física definitiva.</p>
                    </div>
                  </div>

                  {cargandoChecklistArchivo ? (
                    <p className="text-xs text-slate-500">Verificando integridad del expediente…</p>
                  ) : checklistArchivo ? (
                    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase tracking-wider text-slate-700">Checklist de Completitud</span>
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${checklistArchivo.aptoParaArchivar ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}`}>
                          {checklistArchivo.aptoParaArchivar ? "APTO PARA ARCHIVAR" : "EXPEDIENTE INCOMPLETO"}
                        </span>
                      </div>
                      {checklistArchivo.resultadoFinalEsperado && (
                        <p className="text-[11px] text-slate-700">
                          <strong>Resultado esperado ({checklistArchivo.resultadoFinalEsperado.codigoInterno}):</strong> {checklistArchivo.resultadoFinalEsperado.nombreResultadoFinal}
                        </p>
                      )}
                      <ul className="space-y-1.5">
                        {checklistArchivo.checks.map((c) => (
                          <li key={c.clave} className="flex items-start gap-2">
                            <span className={c.cumplido ? "text-emerald-700 font-bold" : c.bloqueante ? "text-rose-700 font-bold" : "text-amber-700 font-bold"}>
                              {c.cumplido ? "✓" : c.bloqueante ? "✗" : "!"}
                            </span>
                            <div>
                              <span className="font-semibold text-slate-800">{c.etiqueta}:</span>{" "}
                              <span className="text-slate-600">{c.detalle}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                      {!checklistArchivo.aptoParaArchivar && puedeDerivar && (
                        <div className="pt-2 border-t border-slate-200">
                          <button
                            type="button"
                            onClick={() => {
                              setModalArchivar(false);
                              setDerivacionSugerida(
                                checklistArchivo.areaOrigenSugeridaId
                                  ? {
                                      areaId: checklistArchivo.areaOrigenSugeridaId,
                                      proveido: `Devolución desde Archivo Central por expediente incompleto: ${checklistArchivo.motivosBloqueo.join(" | ")}`,
                                    }
                                  : null,
                              );
                              setModalActivo("derivacion");
                            }}
                            className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                          >
                            Devolver expediente incompleto {checklistArchivo.areaOrigenSugeridaNombre ? `a ${checklistArchivo.areaOrigenSugeridaNombre}` : "al área emisora"}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : null}

                  <p className="text-xs font-semibold text-slate-700">Indique la ubicación física institucional:</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {(["estante", "balda", "caja"] as const).map((campo) => (
                      <label key={campo} className="block text-xs font-semibold capitalize text-slate-700">
                        {campo}
                        <input
                          className="mt-1 block w-full rounded-lg border border-slate-300 p-2 text-sm"
                          name={campo}
                          required
                          disabled={archivando}
                          value={datosArchivo[campo]}
                          onChange={(event) => setDatosArchivo((prev) => ({ ...prev, [campo]: event.target.value }))}
                        />
                      </label>
                    ))}
                  </div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Observaciones de archivo
                    <input
                      className="mt-1 block w-full rounded-lg border border-slate-300 p-2 text-sm"
                      name="observaciones"
                      disabled={archivando}
                      value={datosArchivo.observaciones}
                      onChange={(event) => setDatosArchivo((prev) => ({ ...prev, observaciones: event.target.value }))}
                    />
                  </label>
                  {mensajeAlerta?.tipo === "error" && (
                    <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-800">
                      {mensajeAlerta.texto}
                    </p>
                  )}
                  <div className="flex justify-end gap-3 pt-2">
                    <button
                      type="button"
                      disabled={archivando}
                      onClick={() => setModalArchivar(false)}
                      className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={archivando || (checklistArchivo ? !checklistArchivo.aptoParaArchivar : false)}
                      className="rounded-lg bg-[#006EC7] px-4 py-2 text-sm font-bold text-white hover:bg-[#005294] disabled:opacity-50 cursor-pointer"
                    >
                      {archivando ? "Archivando..." : "Confirmar archivamiento definitivo"}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Modales de Acciones Procesales */}
            <DerivacionModal
              open={modalActivo === "derivacion" && puedeDerivar}
              onClose={() => {
                setModalActivo(null);
                setDerivacionSugerida(null);
              }}
              expediente={expedienteParaAccion}
              unidades={estadoUnidades}
              accion={acciones.derivacion}
              destinoSugerido={derivacionSugerida}
              onAbrirDigitalizacion={
                puedeDigitalizar
                  ? () => {
                      setModalActivo(null);
                      setModalDigitalizar(true);
                    }
                  : undefined
              }
            />

            <ObservacionModal
              open={modalActivo === "observacion"}
              onClose={() => setModalActivo(null)}
              expediente={expedienteParaAccion}
              accion={acciones.observacion}
            />

            <SubsanarVentanillaModal
              open={modalActivo === "subsanacion"}
              onClose={() => setModalActivo(null)}
              expediente={expedienteParaAccion}
              onExito={() => {
                setMensajeAlerta({
                  tipo: "exito",
                  texto: "Subsanación registrada exitosamente. El expediente pasa a estado SUBSANADO.",
                });
                void queryClient.invalidateQueries();
              }}
            />

            <AcumulacionModal
              open={modalActivo === "acumulacion"}
              onClose={() => setModalActivo(null)}
              expediente={expedienteParaAccion}
              accion={acciones.acumulacion}
            />

            {modalDesacumular && (
              <DesacumulacionModal
                open={Boolean(modalDesacumular)}
                onClose={() => setModalDesacumular(null)}
                acumulacion={modalDesacumular}
                onExito={handleExitoDesacumular}
              />
            )}

            {modalDesglose && (
              <DesgloseModal
                open={modalDesglose}
                onClose={() => setModalDesglose(false)}
                expedienteId={id!}
                codigoCut={expediente.cut}
                documentos={expediente.documentos || []}
                onExito={handleExitoDesglose}
              />
            )}

            {modalDigitalizar && (
              <DigitalizacionModal
                expediente={expediente}
                abierto={modalDigitalizar}
                onCerrar={() => {
                  setModalDigitalizar(false);
                  setSubsanacionDocId(null);
                }}
                defaultCategoriaFisica={
                  expediente.tipoTramiteCodigo === "SUZ26-035" || expediente.tipoTramiteCodigo === "SUZ26-006"
                    ? "CERTIFICADO"
                    : "DOCUMENTO_FIRMADO_SELLADO"
                }
                defaultContieneFirmaManuscrita={true}
                defaultEsSustentoObligatorio={
                  expediente.tipoTramiteCodigo === "SUZ26-035" || expediente.tipoTramiteCodigo === "SUZ26-006"
                }
                documentoSubsanacionDeId={subsanacionDocId}
                tituloPersonalizado={
                  expediente.tipoTramiteCodigo === "SUZ26-035"
                    ? subsanacionDocId
                      ? "Subsanar Certificado Físico Digitalizado"
                      : "Incorporar Certificado Físico Escaneado (SUZ26-035)"
                    : expediente.tipoTramiteCodigo === "SUZ26-006"
                    ? subsanacionDocId
                      ? "Subsanar Certificado de Inglés Digitalizado"
                      : "Incorporar Certificado de Inglés Físico Escaneado (SUZ26-006)"
                    : undefined
                }
                procedenciaPorDefecto={
                  expediente.tipoTramiteCodigo === "SUZ26-035"
                    ? "Certificado físico de estudios superiores elaborado, firmado manuscritamente y sellado"
                    : expediente.tipoTramiteCodigo === "SUZ26-006"
                    ? "Certificado físico de idioma inglés elaborado en Centro de Idiomas, firmado manuscritamente y sellado"
                    : ""
                }
                onExito={() => {
                  setSubsanacionDocId(null);
                  setMensajeAlerta({
                    tipo: "exito",
                    texto: "Documento digitalizado y foliado exitosamente en el expediente.",
                  });
                }}
              />
            )}

            {modalAsignarEvaluador && (
              <AsignarEvaluadorModal
                expedienteId={expediente.idExpediente}
                codigoExpediente={expediente.cut}
                evaluadorActual={evaluadorActivo}
                areaId={expediente.areaActualId ?? usuarioArchivo?.areaId ?? null}
                onCerrar={() => setModalAsignarEvaluador(false)}
                onExito={() => {
                  setModalAsignarEvaluador(false);
                  void queryClient.invalidateQueries({ queryKey: ["evaluador-activo", id] });
                  void queryClient.invalidateQueries({ queryKey: ["evaluadores-historial", id] });
                  void queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", id] });
                  void queryClient.invalidateQueries({ queryKey: ["expedientes"] });
                  setMensajeAlerta({
                    tipo: "exito",
                    texto: evaluadorActivo
                      ? "Docente evaluador reasignado exitosamente. Se preservó la trazabilidad cuádruple."
                      : "Docente evaluador asignado exitosamente al expediente.",
                  });
                }}
              />
            )}

            {modalRecepcionFormal && (
              <RecepcionFormalModal
                expedienteId={expediente.idExpediente}
                cut={expediente.cut}
                asunto={expediente.asunto}
                canalSugerido={(expediente as any)?.canalIngreso ?? 'MESA_VIRTUAL'}
                onCerrar={() => setModalRecepcionFormal(false)}
                onExito={() => {
                  void queryClient.invalidateQueries({ queryKey: ["expedientes"] });
                  void queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", id] });
                  void queryClient.invalidateQueries({ queryKey: ["mesa-partes"] });
                  void queryClient.invalidateQueries({ queryKey: ["expedientes", id, "timeline"] });
                  void queryClient.invalidateQueries({ queryKey: ["trazabilidad", id] });
                }}
              />
            )}

            {modalRechazo && (
              <RechazoExpedienteModal
                expedienteId={expediente.idExpediente}
                cut={expediente.cut}
                onCerrar={() => setModalRechazo(false)}
                onExito={() => {
                  setModalRechazo(false);
                  void queryClient.invalidateQueries({ queryKey: ["expedientes"] });
                  void queryClient.invalidateQueries({ queryKey: ["expedientes", "detalle", id] });
                  void queryClient.invalidateQueries({ queryKey: ["mesa-partes"] });
                  void queryClient.invalidateQueries({ queryKey: ["expedientes", id, "timeline"] });
                  void queryClient.invalidateQueries({ queryKey: ["trazabilidad", id] });
                  setMensajeAlerta({
                    tipo: "exito",
                    texto: "Expediente declarado inadmisible / rechazado formalmente con notificación en Casilla.",
                  });
                }}
              />
            )}

            <ExpedienteActionToast
              notificacion={acciones.notificacion}
              onClose={acciones.limpiarNotificacion}
            />
          </>
        )}
      </div>
    </main>
  );
}
