import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../api/client";
import type { ExpedienteDetalleRutaDoc } from "../../types/expediente";
import type { DocumentoDigitalizadoCertificado } from "./CertificadoEstudiosPanel";

interface CertificadoInglesDTO {
  certificadoId: string;
  expedienteId: string;
  modalidadDocumento: "FISICO_DIGITALIZADO" | "ELECTRONICO_PADES_HISTORICO";
  numeroBorrador: string;
  numeroCertificado: string | null;
  referenciaCertificadoFisico?: string | null;
  fechaEmisionFisica?: string | null;
  titularNombre: string;
  titularDocumento: string;
  programaOCentro: string;
  asunto: string;
  estado: string;
  documentoAdjuntoId: string | null;
  fechaProyeccion: string;
  hashPades: string | null;
  cvd: string | null;
  revisadoPorNombre?: string | null;
  revisadoEn?: string | null;
  entregadoPorNombre?: string | null;
  entregadoEn?: string | null;
  archivoDigitalizado?: DocumentoDigitalizadoCertificado | null;
}

interface EstadoCertificadoInglesResponse {
  esCertificadoIngles: boolean;
  modalidadDocumento?: "FISICO_DIGITALIZADO" | "ELECTRONICO_PADES_HISTORICO";
  codigoProcedimiento: string | null;
  procedimientoNombre: string | null;
  expediente: {
    expedienteId: string;
    cut: string;
    estadoActual: string;
    areaActualId: string | null;
    areaActualCodigo: string | null;
    solicitanteId: string;
    solicitanteNombre: string;
    solicitanteDocumento: string | null;
  };
  pagoTesoreria: {
    estado: "VERIFICADO" | "PENDIENTE_PAGO" | "SIN_ORDEN";
    ordenId: string | null;
    ordenCodigo: string | null;
    importe: string | null;
    moneda: string | null;
    numeroRecibo: string | null;
    verificadoEn: string | null;
  };
  checklistObligatorioCompleto: boolean;
  observacionesPendientes: number;
  certificado: CertificadoInglesDTO | null;
  digitalizadosDisponibles?: DocumentoDigitalizadoCertificado[];
  rutasSimplificadas?: {
    areaSecId: string | null;
    areaCiId: string | null;
  };
}

export interface CertificadoInglesPanelProps {
  expediente: ExpedienteDetalleRutaDoc;
  esSecretarioAcademico: boolean;
  esResponsableCentroIdiomas?: boolean;
  esDirectorAutorizado?: boolean;
  onElevarAFirma?: (resumen?: string) => Promise<void>;
  onAbrirDerivacion?: (sugerencia?: { areaId: string; proveido?: string }) => void;
  onSolicitarDigitalizacion?: (opts?: { documentoSubsanacionDeId?: string }) => void;
}

function extraerMensajeError(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const e = err as { response?: { data?: { detail?: string; message?: string } }; message?: string };
    return e.response?.data?.detail || e.response?.data?.message || e.message || fallback;
  }
  return fallback;
}

function formatearFechaHora(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short" });
}

function etiquetaEstadoCertificado(estado?: string): { texto: string; clase: string } {
  switch (estado) {
    case "DIGITALIZADO_PENDIENTE_REVISION":
      return { texto: "Digitalizado · Pendiente de revisión SEC", clase: "bg-amber-100 text-amber-900 border-amber-300" };
    case "DIGITALIZADO_OBSERVADO":
      return { texto: "Digitalizado · Observado (requiere subsanación)", clase: "bg-red-100 text-red-900 border-red-300" };
    case "DIGITALIZADO_CONFORME":
      return { texto: "Conforme SEC · Listo para entrega", clase: "bg-blue-100 text-blue-900 border-blue-300" };
    case "NOTIFICADO":
      return { texto: "Entregado y notificado al solicitante", clase: "bg-emerald-100 text-emerald-900 border-emerald-300" };
    default:
      return { texto: "Pendiente de incorporación PDF", clase: "bg-slate-100 text-slate-700 border-slate-300" };
  }
}

export function CertificadoInglesPanel({
  expediente,
  esSecretarioAcademico,
  esResponsableCentroIdiomas = false,
  onAbrirDerivacion,
  onSolicitarDigitalizacion,
}: CertificadoInglesPanelProps) {
  const queryClient = useQueryClient();
  const [documentoSeleccionadoId, setDocumentoSeleccionadoId] = useState("");
  const [referenciaFisica, setReferenciaFisica] = useState("");
  const [fechaEmisionFisica, setFechaEmisionFisica] = useState("");
  const [observacionRevision, setObservacionRevision] = useState("");
  const [observacionEntrega, setObservacionEntrega] = useState("");
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [cargandoPreview, setCargandoPreview] = useState(false);
  const [mensajeLocal, setMensajeLocal] = useState<{ tipo: "exito" | "error"; texto: string } | null>(null);
  const entregandoLockRef = useRef(false);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  const { data, isLoading, error } = useQuery<EstadoCertificadoInglesResponse>({
    queryKey: ["certificado-ingles", expediente.idExpediente],
    queryFn: async () => {
      const res = await apiClient.get<EstadoCertificadoInglesResponse>(
        `/api/v1/certificados-ingles/expediente/${encodeURIComponent(expediente.idExpediente)}`
      );
      return res.data;
    },
    retry: false,
  });

  useEffect(() => {
    const activos = (data?.digitalizadosDisponibles ?? []).filter(
      (d) => d.estadoRevision !== "OBSERVADO" && d.estadoRevision !== "SUBSANADO"
    );
    if (!documentoSeleccionadoId && activos.length > 0) {
      setDocumentoSeleccionadoId(activos[0].documentoAdjuntoId);
    }
    if (!referenciaFisica && data?.certificado?.referenciaCertificadoFisico) {
      setReferenciaFisica(data.certificado.referenciaCertificadoFisico);
    }
    if (!fechaEmisionFisica && data?.certificado?.fechaEmisionFisica) {
      setFechaEmisionFisica(data.certificado.fechaEmisionFisica);
    }
  }, [data, documentoSeleccionadoId, referenciaFisica, fechaEmisionFisica]);

  const invalidarConsultas = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["certificado-ingles", expediente.idExpediente] }),
      queryClient.invalidateQueries({ queryKey: ["expediente"] }),
      queryClient.invalidateQueries({ queryKey: ["expedientes"] }),
      queryClient.invalidateQueries({ queryKey: ["trazabilidad", expediente.idExpediente] }),
    ]);
  };

  const vincularMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post(
        `/api/v1/certificados-ingles/expediente/${encodeURIComponent(expediente.idExpediente)}/vincular-digitalizado`,
        {
          documentoAdjuntoId: documentoSeleccionadoId,
          referenciaCertificadoFisico: referenciaFisica.trim(),
          fechaEmisionFisica: fechaEmisionFisica.trim() || null,
        }
      );
      return res.data;
    },
    onSuccess: async () => {
      setMensajeLocal({
        tipo: "exito",
        texto: "Certificado de Inglés físico digitalizado vinculado al expediente. Queda pendiente de revisión y conformidad en Secretaría Académica.",
      });
      await invalidarConsultas();
    },
    onError: (err) => {
      setMensajeLocal({
        tipo: "error",
        texto: extraerMensajeError(err, "No se pudo vincular el certificado de inglés digitalizado."),
      });
    },
  });

  const revisarMutation = useMutation({
    mutationFn: async (payload: { documentoAdjuntoId: string; resultado: "CONFORME" | "OBSERVADO"; observacion?: string }) => {
      const res = await apiClient.post(
        `/api/v1/docucore/documentos-digitalizados/${encodeURIComponent(payload.documentoAdjuntoId)}/revisar`,
        {
          resultado: payload.resultado,
          observacion: payload.observacion?.trim() || undefined,
        }
      );
      return res.data;
    },
    onSuccess: async (_res, vars) => {
      setObservacionRevision("");
      setMensajeLocal({
        tipo: "exito",
        texto:
          vars.resultado === "CONFORME"
            ? "Conformidad documental registrada por Secretaría Académica. Puede proceder con la entrega formal al solicitante."
            : "Documento observado. El Centro de Idiomas deberá incorporar la versión corregida para subsanación.",
      });
      await invalidarConsultas();
    },
    onError: (err) => {
      setMensajeLocal({
        tipo: "error",
        texto: extraerMensajeError(err, "No fue posible registrar la revisión documental."),
      });
    },
  });

  const entregarMutation = useMutation({
    mutationFn: async () => {
      if (entregandoLockRef.current) throw new Error("Entrega en curso, aguarde un instante.");
      entregandoLockRef.current = true;
      const res = await apiClient.post<{
        ok: boolean;
        numeroCertificado?: string | null;
        cvd?: string | null;
        correoDestinatario?: string | null;
      }>(`/api/v1/certificados-ingles/expediente/${encodeURIComponent(expediente.idExpediente)}/entregar`, {
        observacionEntrega: observacionEntrega.trim() || undefined,
      });
      return res.data;
    },
    onSuccess: async (res) => {
      const dest = res.correoDestinatario ? ` (notificación a ${res.correoDestinatario})` : "";
      setMensajeLocal({
        tipo: "exito",
        texto: `Entrega formal registrada (${res.numeroCertificado ?? "Certificado"}, CVD ${res.cvd ?? "—"})${dest}. Expediente concluido y listo para Archivo Central.`,
      });
      setObservacionEntrega("");
      await invalidarConsultas();
    },
    onError: (err) => {
      setMensajeLocal({
        tipo: "error",
        texto: extraerMensajeError(err, "No se pudo registrar la entrega formal ni concluir el expediente."),
      });
    },
    onSettled: () => {
      entregandoLockRef.current = false;
    },
  });

  const obtenerBlobPdf = async (documentoAdjuntoId: string): Promise<Blob> => {
    const res = await apiClient.get<{ downloadUrl: string }>(
      `/api/v1/storage/documentos/${encodeURIComponent(documentoAdjuntoId)}/download`
    );
    const respuesta = await fetch(res.data.downloadUrl, { credentials: "omit" });
    if (!respuesta.ok) throw new Error("Archivo PDF no disponible.");
    return respuesta.blob();
  };

  const toggleVistaPreviaPdf = async (documentoAdjuntoId: string) => {
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
      return;
    }
    setCargandoPreview(true);
    try {
      const blob = await obtenerBlobPdf(documentoAdjuntoId);
      setPreviewBlobUrl(URL.createObjectURL(blob));
    } catch (err) {
      setMensajeLocal({
        tipo: "error",
        texto: extraerMensajeError(err, "No se pudo cargar la vista previa del PDF."),
      });
    } finally {
      setCargandoPreview(false);
    }
  };

  const descargarPdf = async (documentoAdjuntoId: string, nombreArchivo: string) => {
    try {
      const blob = await obtenerBlobPdf(documentoAdjuntoId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = nombreArchivo;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setMensajeLocal({
        tipo: "error",
        texto: extraerMensajeError(err, "No se pudo descargar el archivo PDF."),
      });
    }
  };

  if (isLoading) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-sm text-slate-600">Cargando módulo documental de Certificado de Inglés...</p>
      </section>
    );
  }

  if (error || !data || !data.esCertificadoIngles) {
    return null;
  }

  const esHistoricoPades =
    data.modalidadDocumento === "ELECTRONICO_PADES_HISTORICO" ||
    data.certificado?.modalidadDocumento === "ELECTRONICO_PADES_HISTORICO";
  const cert = data.certificado;

  if (esHistoricoPades) {
    return (
      <section
        aria-label="Certificado de Inglés — Registro Histórico PAdES"
        className="rounded-2xl border border-slate-300 bg-white p-6 shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <span className="rounded bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-800">
              SUZ26-006 · Registro Histórico PAdES (Solo lectura)
            </span>
            <h2 className="mt-2 text-lg font-bold text-slate-900">
              Certificado de Idioma Inglés — Modalidad Electrónica Histórica
            </h2>
          </div>
          <span className="rounded-full border border-slate-300 bg-slate-100 px-3 py-1 text-xs font-bold text-slate-800">
            {cert?.estado || data.expediente.estadoActual}
          </span>
        </div>
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-xs text-slate-500">Solicitante</dt>
            <dd className="font-semibold text-slate-900">{cert?.titularNombre || data.expediente.solicitanteNombre}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Número / Correlativo</dt>
            <dd className="font-mono font-semibold text-slate-900">
              {cert?.numeroCertificado || cert?.numeroBorrador || "—"}
            </dd>
          </div>
          {cert?.cvd && (
            <div>
              <dt className="text-xs text-slate-500">CVD</dt>
              <dd className="font-mono text-slate-800">{cert.cvd}</dd>
            </div>
          )}
          {cert?.hashPades && (
            <div className="sm:col-span-3">
              <dt className="text-xs text-slate-500">SHA-256 PAdES conservado</dt>
              <dd className="break-all font-mono text-xs text-slate-700">{cert.hashPades}</dd>
            </div>
          )}
        </dl>
      </section>
    );
  }

  const areaActual = (data.expediente.areaActualCodigo || "").toUpperCase();
  const pagoVerificado = data.pagoTesoreria.estado === "VERIFICADO";
  const montoSoles = Number(data.pagoTesoreria.importe) || 100;
  const digitalizados = data.digitalizadosDisponibles ?? [];
  const docArchivoVinculado = cert?.archivoDigitalizado ?? null;
  const etiquetaCert = etiquetaEstadoCertificado(cert?.estado);
  const enCustodiaPermitidaCarga = areaActual === "CI" || areaActual === "SEC";
  const puedeCargarPdf =
    Boolean(onSolicitarDigitalizacion) &&
    enCustodiaPermitidaCarga &&
    cert?.estado !== "NOTIFICADO" &&
    data.expediente.estadoActual !== "ARCHIVADO";
  const puedeVincular =
    enCustodiaPermitidaCarga &&
    (esResponsableCentroIdiomas || esSecretarioAcademico) &&
    digitalizados.length > 0 &&
    cert?.estado !== "DIGITALIZADO_CONFORME" &&
    cert?.estado !== "NOTIFICADO";
  const puedeRevisarSec =
    esSecretarioAcademico &&
    areaActual === "SEC" &&
    Boolean(docArchivoVinculado) &&
    cert?.estado !== "NOTIFICADO" &&
    docArchivoVinculado?.estadoRevision !== "CONFORME";
  const puedeEntregarSec =
    esSecretarioAcademico &&
    areaActual === "SEC" &&
    pagoVerificado &&
    data.checklistObligatorioCompleto &&
    data.observacionesPendientes === 0 &&
    cert?.estado === "DIGITALIZADO_CONFORME";

  return (
    <section
      aria-label="Certificado de Inglés — Documento Físico Digitalizado"
      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-900">
              SUZ26-006 · Documento Físico Digitalizado
            </span>
            <span className="rounded bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
              Demostración académica · Sin validez institucional oficial
            </span>
          </div>
          <h2 className="mt-2 text-lg font-bold text-slate-900">
            Certificado de Idioma Inglés (Centro de Idiomas)
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Modalidad única documentaria: certificado físico elaborado, firmado manuscritamente y sellado en Centro de
            Idiomas fuera de SIGD, incorporado en PDF escaneado y verificado por Secretaría Académica para su entrega.
          </p>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs font-bold ${etiquetaCert.clase}`}>
          {etiquetaCert.texto}
        </span>
      </div>

      {mensajeLocal && (
        <div
          role={mensajeLocal.tipo === "error" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-sm ${
            mensajeLocal.tipo === "error"
              ? "border-red-200 bg-red-50 text-red-900"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          }`}
        >
          {mensajeLocal.texto}
        </div>
      )}

      {/* 1. Datos del solicitante, área competente y estado del trámite */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <span className="block text-xs font-medium text-slate-500">Solicitante</span>
          <span className="font-semibold text-slate-900">{data.expediente.solicitanteNombre}</span>
          {data.expediente.solicitanteDocumento && (
            <span className="block font-mono text-xs text-slate-600">
              DNI: {data.expediente.solicitanteDocumento}
            </span>
          )}
        </div>
        <div>
          <span className="block text-xs font-medium text-slate-500">Área académica competente</span>
          <span className="font-semibold text-slate-900">Centro de Idiomas (CI)</span>
        </div>
        <div>
          <span className="block text-xs font-medium text-slate-500">Estado del expediente</span>
          <span className="font-semibold text-slate-900">{data.expediente.estadoActual}</span>
          <span className="block text-xs text-slate-600">Custodia actual: {areaActual || "—"}</span>
        </div>
        <div>
          <span className="block text-xs font-medium text-slate-500">Requisitos TUPA y Tesorería</span>
          <span className={`block text-xs font-semibold ${pagoVerificado ? "text-emerald-700" : "text-amber-700"}`}>
            Pago S/ {montoSoles.toFixed(2)}: {pagoVerificado ? "Verificado" : "Pendiente"}
            {pagoVerificado && data.pagoTesoreria.numeroRecibo ? ` (Recibo N.° ${data.pagoTesoreria.numeroRecibo})` : ""}
          </span>
          <span className="block text-xs text-slate-600">
            Checklist: {data.checklistObligatorioCompleto ? "Completo" : "Pendiente"} · Obs. pendientes:{" "}
            {data.observacionesPendientes ?? 0}
          </span>
        </div>
      </div>

      {/* 2. Derivación SEC ↔ Centro de Idiomas (CI) */}
      {onAbrirDerivacion && cert?.estado !== "NOTIFICADO" && data.expediente.estadoActual !== "ARCHIVADO" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-600">
            <p className="font-semibold text-slate-900">Coordinación inter-áreas (SEC ↔ Centro de Idiomas)</p>
            <p>
              Secretaría Académica deriva al Centro de Idiomas (CI) para emitir el certificado físico e incorporar el PDF
              escaneado; luego retorna a SEC para revisión documental y entrega formal.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {esSecretarioAcademico && areaActual === "SEC" && data.rutasSimplificadas?.areaCiId && cert?.estado !== "DIGITALIZADO_CONFORME" && (
              <button
                type="button"
                disabled={!pagoVerificado}
                onClick={() =>
                  onAbrirDerivacion({
                    areaId: data.rutasSimplificadas!.areaCiId!,
                    proveido:
                      "Gestionar certificado físico de idioma inglés firmado y sellado e incorporarlo digitalizado en PDF.",
                  })
                }
                className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
              >
                Derivar a Centro de Idiomas (CI)
              </button>
            )}
            {areaActual === "CI" && data.rutasSimplificadas?.areaSecId && (
              <button
                type="button"
                onClick={() =>
                  onAbrirDerivacion({
                    areaId: data.rutasSimplificadas!.areaSecId!,
                    proveido:
                      "Certificado de inglés físico digitalizado e incorporado en PDF. Remito a Secretaría Académica para conformidad y entrega.",
                  })
                }
                className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100"
              >
                Remitir a Secretaría Académica (SEC)
              </button>
            )}
          </div>
        </div>
      )}

      {/* 3. Incorporación y vinculación del certificado escaneado */}
      <div className="space-y-3 rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">1. Certificado físico digitalizado (PDF intacto)</h3>
            <p className="text-xs text-slate-600">
              Incorpore el PDF escaneado del certificado de inglés ya firmado y sellado (sin alterar bytes) y vincúlelo
              con su referencia física.
            </p>
          </div>
          {puedeCargarPdf && (
            <button
              type="button"
              onClick={() => onSolicitarDigitalizacion?.({})}
              className="rounded-lg bg-[#006EC7] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0059a3]"
            >
              Incorporar certificado físico escaneado (PDF)
            </button>
          )}
        </div>

        {digitalizados.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
            Aún no se ha incorporado un archivo PDF escaneado del certificado físico de inglés en este expediente.
          </p>
        ) : (
          <div className="space-y-3">
            {puedeVincular && (
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">PDF digitalizado incorporado</label>
                  <select
                    value={documentoSeleccionadoId}
                    onChange={(e) => setDocumentoSeleccionadoId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    {digitalizados
                      .filter((d) => d.estadoRevision !== "OBSERVADO" && d.estadoRevision !== "SUBSANADO")
                      .map((d) => (
                        <option key={d.documentoAdjuntoId} value={d.documentoAdjuntoId}>
                          {d.nombreArchivo} ({d.paginas} pág.)
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Referencia física del certificado *
                  </label>
                  <input
                    type="text"
                    value={referenciaFisica}
                    onChange={(e) => setReferenciaFisica(e.target.value)}
                    placeholder="Ej. CI-CERT-2026-0001"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Fecha de emisión física (opcional)
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input
                      type="date"
                      value={fechaEmisionFisica}
                      onChange={(e) => setFechaEmisionFisica(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      disabled={
                        vincularMutation.isPending || !documentoSeleccionadoId || referenciaFisica.trim().length < 3
                      }
                      onClick={() => vincularMutation.mutate()}
                      className="shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {vincularMutation.isPending ? "Vinculando..." : "Vincular PDF"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. Vista previa, revisión y conformidad SEC */}
      {docArchivoVinculado && (
        <div className="space-y-3 rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                2. Revisión documental y conformidad en Secretaría Académica
              </h3>
              <p className="text-xs text-slate-600">
                Verifique que el PDF corresponda al solicitante y contenga páginas, firmas manuscritas y sellos requeridos.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={cargandoPreview}
                onClick={() => toggleVistaPreviaPdf(docArchivoVinculado.documentoAdjuntoId)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                {previewBlobUrl ? "Ocultar vista previa" : cargandoPreview ? "Cargando PDF..." : "Vista previa PDF"}
              </button>
              <button
                type="button"
                onClick={() =>
                  descargarPdf(
                    docArchivoVinculado.documentoAdjuntoId,
                    docArchivoVinculado.nombreArchivo || "certificado-ingles.pdf"
                  )
                }
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Descargar PDF
              </button>
              {docArchivoVinculado.estadoRevision === "OBSERVADO" && puedeCargarPdf && (
                <button
                  type="button"
                  onClick={() =>
                    onSolicitarDigitalizacion?.({
                      documentoSubsanacionDeId: docArchivoVinculado.documentoAdjuntoId,
                    })
                  }
                  className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  Subsanar PDF observado
                </button>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-2 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-slate-500">Archivo / Referencia física</dt>
              <dd className="font-semibold text-slate-900">
                {docArchivoVinculado.nombreArchivo} ({cert?.referenciaCertificadoFisico || "—"})
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Foliación y páginas</dt>
              <dd className="font-mono text-slate-800">
                {docArchivoVinculado.paginas} pág.
                {docArchivoVinculado.folioInicio
                  ? ` · Folios ${docArchivoVinculado.folioInicio}–${docArchivoVinculado.folioFin}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">SHA-256 bajo custodia</dt>
              <dd className="truncate font-mono text-slate-700" title={docArchivoVinculado.sha256}>
                {docArchivoVinculado.sha256}
              </dd>
            </div>
          </dl>

          {previewBlobUrl && (
            <div className="overflow-hidden rounded-xl border border-slate-300 bg-slate-900">
              <iframe
                title="Vista previa del certificado de inglés digitalizado"
                src={previewBlobUrl}
                className="h-[520px] w-full bg-white"
              />
            </div>
          )}

          {puedeRevisarSec && (
            <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/70 p-3">
              <label className="block text-xs font-semibold text-slate-800">
                Observación o nota de verificación SEC
              </label>
              <input
                type="text"
                value={observacionRevision}
                onChange={(e) => setObservacionRevision(e.target.value)}
                placeholder="Ej. Verificado nombres, documento, nivel acreditado, firmas manuscritas y sellos completos."
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={revisarMutation.isPending}
                  onClick={() =>
                    revisarMutation.mutate({
                      documentoAdjuntoId: docArchivoVinculado.documentoAdjuntoId,
                      resultado: "CONFORME",
                      observacion: observacionRevision,
                    })
                  }
                  className="rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  Dar conformidad documental
                </button>
                <button
                  type="button"
                  disabled={revisarMutation.isPending || observacionRevision.trim().length < 5}
                  onClick={() =>
                    revisarMutation.mutate({
                      documentoAdjuntoId: docArchivoVinculado.documentoAdjuntoId,
                      resultado: "OBSERVADO",
                      observacion: observacionRevision,
                    })
                  }
                  className="rounded-lg border border-red-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50"
                >
                  Observar documento
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. Entrega formal al solicitante */}
      {cert && (
        <div className="space-y-3 rounded-xl border border-slate-200 p-4">
          <h3 className="text-sm font-bold text-slate-900">3. Entrega formal y cierre documental</h3>

          {cert.estado === "NOTIFICADO" ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950 space-y-1.5">
              <p className="font-bold">
                Certificado de Inglés entregado formalmente ({cert.numeroCertificado || cert.numeroBorrador})
              </p>
              <p>
                Entregado por: {cert.entregadoPorNombre || "Secretaría Académica"} el{" "}
                {formatearFechaHora(cert.entregadoEn)}
              </p>
              {cert.cvd && (
                <p>
                  CVD de custodia e integridad:{" "}
                  <a
                    href={`/validador-cvd?cvd=${encodeURIComponent(cert.cvd)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono font-bold underline text-emerald-900"
                  >
                    {cert.cvd}
                  </a>{" "}
                  <span className="text-emerald-800">
                    (verifica integridad SHA-256 bajo custodia; sin firma digital criptográfica PAdES)
                  </span>
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {!puedeEntregarSec && (
                <p className="text-xs text-slate-600">
                  La entrega formal se habilita únicamente en Secretaría Académica (SEC) cuando el pago esté verificado,
                  el certificado digitalizado cuente con conformidad documental, el checklist esté completo y no existan
                  observaciones pendientes.
                </p>
              )}
              {puedeEntregarSec && (
                <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                  <input
                    type="text"
                    value={observacionEntrega}
                    onChange={(e) => setObservacionEntrega(e.target.value)}
                    placeholder="Observación de entrega (opcional)"
                    className="w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <button
                    type="button"
                    disabled={entregarMutation.isPending}
                    onClick={() => entregarMutation.mutate()}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {entregarMutation.isPending
                      ? "Registrando entrega..."
                      : "Registrar entrega formal y concluir trámite"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 6. Historial documental */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">Historial documental</h3>
        <ul className="space-y-1 text-xs text-slate-700">
          <li>
            • <strong>Incorporación PDF:</strong>{" "}
            {docArchivoVinculado
              ? `${docArchivoVinculado.incorporadoPorNombre} · ${formatearFechaHora(docArchivoVinculado.fechaIncorporacion)}`
              : "Pendiente"}
          </li>
          <li>
            • <strong>Vinculación al trámite:</strong>{" "}
            {cert
              ? `${cert.numeroCertificado || cert.numeroBorrador} (Ref. ${cert.referenciaCertificadoFisico || "—"}) · ${formatearFechaHora(cert.fechaProyeccion)}`
              : "Pendiente"}
          </li>
          <li>
            • <strong>Revisión SEC:</strong>{" "}
            {cert?.revisadoEn || docArchivoVinculado?.revisadoEn
              ? `${cert?.revisadoPorNombre || docArchivoVinculado?.revisadoPorNombre || "SEC"} · ${docArchivoVinculado?.estadoRevision || cert?.estado} · ${formatearFechaHora(cert?.revisadoEn || docArchivoVinculado?.revisadoEn)}`
              : "Pendiente de revisión"}
          </li>
          <li>
            • <strong>Entrega al solicitante:</strong>{" "}
            {cert?.entregadoEn
              ? `${cert.entregadoPorNombre || "SEC"} · ${formatearFechaHora(cert.entregadoEn)}`
              : "Pendiente"}
          </li>
        </ul>
      </div>
    </section>
  );
}

export default CertificadoInglesPanel;
