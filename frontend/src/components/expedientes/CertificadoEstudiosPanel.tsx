import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../api/client";
import type { ExpedienteDetalleRutaDoc } from "../../types/expediente";

export interface AsignaturaAcreditada {
  codigoUnidad: string;
  unidadDidactica: string;
  creditos: number;
  horas: number;
  calificacion: number;
  condicion: string;
}

export interface SemestreAcreditado {
  semestre: string;
  periodoAcademico: string;
  creditosSemestre: number;
  horasSemestre: number;
  promedioSemestre: number;
  asignaturas: AsignaturaAcreditada[];
}

export interface RegistroEstudiosSuperiores {
  registroId: string;
  dniTitular: string;
  nombreTitular: string;
  codigoEstudiante: string;
  programaEstudios: string;
  planEstudios: string;
  periodoEstudios: string;
  estadoEgreso: string;
  semestresAcreditados: SemestreAcreditado[];
  horasAcademicas: number;
  creditosTotales: number;
  promedioFinal: number;
  actaFinal: string;
  fechaEmisionActa: string;
  certificadoAnterior: string | null;
  antecedentes?: {
    solicitudesPrevias?: number;
    observacion?: string;
    resolucionAprobacionPlan?: string;
  };
  condicionesAcademicas?: {
    observacion?: string;
  };
}

export interface VerificacionAcademicaEstudios {
  verificacionId: string;
  expedienteId: string;
  registroId: string;
  verificadoPor: string;
  verificadorNombre?: string | null;
  verificadoEn: string;
  estado: string;
  observacion: string | null;
  antecedentesConsultados: string;
  cumpleCondicionesAcademicas: boolean;
  cumpleRequisitosReglamentarios: boolean;
  registroAcademico: RegistroEstudiosSuperiores | null;
}

export interface DocumentoDigitalizadoCertificado {
  documentoAdjuntoId: string;
  nombreArchivo: string;
  modalidadOrigen: string;
  categoriaFisica: string;
  procedencia: string;
  paginas: number;
  folioInicio: number | null;
  folioFin: number | null;
  sha256: string;
  tamanoBytes: number;
  incorporadoPorUsuarioId: string;
  incorporadoPorNombre: string;
  fechaIncorporacion: string;
  contieneFirmaManuscritaFisica: boolean;
  esFirmaDigitalCriptografica: false;
  estadoRevision: "PENDIENTE_VERIFICACION" | "CONFORME" | "OBSERVADO" | "SUBSANADO";
  revisadoPorNombre: string | null;
  revisadoEn: string | null;
  observacionRevision: string | null;
  documentoSubsanacionDeId: string | null;
}

export interface CertificadoEstudiosSuperiores {
  certificadoId: string;
  expedienteId: string;
  modalidadDocumento?: "FISICO_DIGITALIZADO" | "ELECTRONICO_PADES_HISTORICO";
  verificacionId: string | null;
  numeroBorrador: string;
  numeroCertificado: string | null;
  referenciaCertificadoFisico?: string | null;
  fechaEmisionFisica?: string | null;
  titularNombre: string;
  titularDocumento: string;
  programaEstudios: string;
  planEstudios: string | null;
  semestresAcreditados: SemestreAcreditado[];
  horasAcademicas: number | null;
  creditosTotales: number | null;
  promedioFinal: number | null;
  periodoEstudios: string | null;
  numeroActa: string | null;
  asunto: string;
  estado: string;
  documentoAdjuntoId: string | null;
  proyectadoPor: string;
  fechaProyeccion: string;
  firmadoPor: string | null;
  firmanteNombre?: string | null;
  firmadoEn: string | null;
  hashPades: string | null;
  cvd: string | null;
  revisadoPor?: string | null;
  revisadoPorNombre?: string | null;
  revisadoEn?: string | null;
  entregadoPor?: string | null;
  entregadoPorNombre?: string | null;
  entregadoEn?: string | null;
  archivoDigitalizado?: DocumentoDigitalizadoCertificado | null;
}

export interface ProgramaSolicitadoCertificado {
  programaId: string;
  codigo: string;
  nombre: string;
  areaCoordinacionId: string | null;
  areaCoordinacionCodigo: string | null;
  areaCoordinacionNombre: string | null;
}

export interface PlanFirmasCertificadoEstudios {
  documentoId: string;
  estadoDocumento: string;
  estadoFirmaResumen: "PENDIENTE_FIRMA" | "FIRMA_PARCIAL" | "FIRMADO";
  firmasRequeridas: number;
  firmasCompletadas: number;
  firmasPendientes: number;
  siguienteFirmanteOrden: number | null;
  siguienteFirmanteAreaCodigo: string | null;
  siguienteFirmanteCargo: string | null;
  puedeFirmarUsuarioActual: boolean;
  yaFirmoUsuarioActual: boolean;
  firmantes: Array<{
    orden: number;
    areaCodigo: string;
    rolEsperado: string;
    etiquetaCargo: string;
    motivo: string | null;
    estadoFirma: "PENDIENTE" | "FIRMADO";
  }>;
}

export interface EstadoCertificadoEstudiosResponse {
  esCertificadoEstudios: boolean;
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
  programaSolicitado?: ProgramaSolicitadoCertificado | null;
  rutasSimplificadas?: {
    areaSecId: string | null;
    areaDgId: string | null;
    requiereDocenteEvaluador: false;
    requiereJefaturaUnidadAcademica: false;
  };
  pagoTesoreria: {
    estado?: "VERIFICADO" | "PENDIENTE_PAGO" | "SIN_ORDEN";
    ordenId?: string | null;
    ordenCodigo?: string | null;
    importe?: string | null;
    moneda?: string | null;
    numeroRecibo?: string | null;
    verificadoEn?: string | null;
    requerido?: boolean;
    verificado?: boolean;
    montoSoles?: number;
    estadoOrdenPago?: string | null;
    reciboNumero?: string | null;
  };
  checklistObligatorioCompleto: boolean;
  observacionesPendientes: number;
  registrosAcademicosDisponibles: RegistroEstudiosSuperiores[];
  verificacionAcademica: VerificacionAcademicaEstudios | null;
  certificado: CertificadoEstudiosSuperiores | null;
  digitalizadosDisponibles?: DocumentoDigitalizadoCertificado[];
  planFirmas?: PlanFirmasCertificadoEstudios | null;
}

export interface DerivacionSugeridaCertificado {
  areaId: string;
  proveido?: string;
}

export interface CertificadoEstudiosPanelProps {
  expediente: ExpedienteDetalleRutaDoc;
  esSecretarioAcademico?: boolean;
  esCoordinadorDsi?: boolean;
  esDirectorAutorizado?: boolean;
  puedeFirmarDnieDemo?: boolean;
  onElevarAFirma?: (resumen?: string) => Promise<void>;
  onAbrirDerivacion?: (sugerida?: DerivacionSugeridaCertificado | null) => void;
  onSolicitarDigitalizacion?: (opts?: { documentoSubsanacionDeId?: string | null }) => void;
  cargandoAccion?: boolean;
}

function extraerMensajeError(err: unknown, fallback: string): string {
  const axiosErr = err as {
    response?: { data?: { detail?: string; message?: string; error?: string } };
    message?: string;
  };
  return (
    axiosErr?.response?.data?.detail ||
    axiosErr?.response?.data?.message ||
    axiosErr?.response?.data?.error ||
    axiosErr?.message ||
    fallback
  );
}

function formatearFechaHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString("es-PE", { timeZone: "America/Lima" });
}

function etiquetaEstadoCertificado(estado: string | undefined): { texto: string; clase: string } {
  switch (estado) {
    case "DIGITALIZADO_PENDIENTE_REVISION":
      return {
        texto: "Digitalizado · Pendiente de revisión SEC",
        clase: "border-amber-200 bg-amber-50 text-amber-900",
      };
    case "DIGITALIZADO_CONFORME":
      return {
        texto: "Digitalizado · Conforme en SEC (listo para entrega)",
        clase: "border-emerald-200 bg-emerald-50 text-emerald-900",
      };
    case "DIGITALIZADO_OBSERVADO":
      return {
        texto: "Digitalizado · Observado (requiere subsanación)",
        clase: "border-red-200 bg-red-50 text-red-900",
      };
    case "NOTIFICADO":
      return {
        texto: "Entregado / Notificado al solicitante",
        clase: "border-emerald-300 bg-emerald-100 text-emerald-950",
      };
    case "EMITIDO_FIRMADO":
      return {
        texto: "Histórico PAdES · Firmado digitalmente",
        clase: "border-slate-300 bg-slate-100 text-slate-900",
      };
    default:
      return {
        texto: estado || "Sin certificado vinculado",
        clase: "border-slate-200 bg-slate-100 text-slate-700",
      };
  }
}

export function CertificadoEstudiosPanel({
  expediente,
  esSecretarioAcademico = false,
  esCoordinadorDsi = false,
  onAbrirDerivacion,
  onSolicitarDigitalizacion,
}: CertificadoEstudiosPanelProps) {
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

  const { data, isLoading, error } = useQuery<EstadoCertificadoEstudiosResponse>({
    queryKey: ["certificado-estudios", expediente.idExpediente],
    queryFn: async () => {
      const res = await apiClient.get<EstadoCertificadoEstudiosResponse>(
        `/api/v1/certificados-estudios/expediente/${encodeURIComponent(expediente.idExpediente)}`
      );
      return res.data;
    },
    enabled: Boolean(expediente.idExpediente),
  });

  useEffect(() => {
    const digis = data?.digitalizadosDisponibles ?? [];
    if (!documentoSeleccionadoId && digis.length > 0) {
      const preferido =
        digis.find((d) => ["CERTIFICADO", "DOCUMENTO_FIRMADO_SELLADO"].includes(d.categoriaFisica) && d.estadoRevision !== "SUBSANADO") ??
        digis[0];
      if (preferido) setDocumentoSeleccionadoId(preferido.documentoAdjuntoId);
    }
    if (data?.certificado?.referenciaCertificadoFisico && !referenciaFisica) {
      setReferenciaFisica(data.certificado.referenciaCertificadoFisico);
    }
    if (data?.certificado?.fechaEmisionFisica && !fechaEmisionFisica) {
      setFechaEmisionFisica(data.certificado.fechaEmisionFisica.slice(0, 10));
    }
  }, [data, documentoSeleccionadoId, referenciaFisica, fechaEmisionFisica]);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  const invalidarConsultas = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["certificado-estudios", expediente.idExpediente] }),
      queryClient.invalidateQueries({ queryKey: ["expediente", expediente.idExpediente] }),
      queryClient.invalidateQueries({ queryKey: ["expediente"] }),
      queryClient.invalidateQueries({ queryKey: ["trazabilidad", expediente.idExpediente] }),
      queryClient.invalidateQueries({ queryKey: ["docucore-expediente-digitalizados", expediente.idExpediente] }),
    ]);
  };

  const vincularMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post(
        `/api/v1/certificados-estudios/expediente/${encodeURIComponent(expediente.idExpediente)}/vincular-digitalizado`,
        {
          documentoAdjuntoId: documentoSeleccionadoId,
          referenciaCertificadoFisico: referenciaFisica.trim(),
          fechaEmisionFisica: fechaEmisionFisica.trim() || undefined,
        }
      );
      return res.data;
    },
    onSuccess: async () => {
      setMensajeLocal({
        tipo: "exito",
        texto: "Certificado físico digitalizado vinculado como documento principal. Queda pendiente de revisión y conformidad de Secretaría Académica.",
      });
      await invalidarConsultas();
    },
    onError: (err) => {
      setMensajeLocal({
        tipo: "error",
        texto: extraerMensajeError(err, "No se pudo vincular el certificado físico digitalizado."),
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
            : "Documento observado. El área responsable deberá incorporar la versión corregida para subsanación.",
      });
      await invalidarConsultas();
    },
    onError: (err) => {
      setMensajeLocal({
        tipo: "error",
        texto: extraerMensajeError(err, "No se pudo registrar la revisión documental."),
      });
    },
  });

  const entregarMutation = useMutation({
    mutationFn: async () => {
      if (entregandoLockRef.current) throw new Error("Entrega en curso, aguarde un instante.");
      entregandoLockRef.current = true;
      const res = await apiClient.post<{
        ok: boolean;
        certificado: { numeroCertificado: string | null; cvd: string | null };
        notificacion?: { destinatario: string | null; canal: string; encolada: boolean };
      }>(`/api/v1/certificados-estudios/expediente/${encodeURIComponent(expediente.idExpediente)}/entregar`, {
        observacionEntrega: observacionEntrega.trim() || undefined,
      });
      return res.data;
    },
    onSuccess: async (res) => {
      const dest = res.notificacion?.destinatario ? ` (notificación ${res.notificacion.canal} a ${res.notificacion.destinatario})` : "";
      setMensajeLocal({
        tipo: "exito",
        texto: `Entrega formal registrada (${res.certificado.numeroCertificado ?? "Certificado"}, CVD ${res.certificado.cvd ?? "—"})${dest}. Expediente concluido y listo para remisión a Archivo Central.`,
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
        <p className="text-sm text-slate-600">Cargando módulo documental del Certificado de Estudios Superiores...</p>
      </section>
    );
  }

  if (error || !data || !data.esCertificadoEstudios) {
    return null;
  }

  const esHistoricoPades =
    data.modalidadDocumento === "ELECTRONICO_PADES_HISTORICO" ||
    data.certificado?.modalidadDocumento === "ELECTRONICO_PADES_HISTORICO";

  const cert = data.certificado;
  const areaActual = (data.expediente?.areaActualCodigo || "").toUpperCase();
  const prog = data.programaSolicitado;
  const areaCoordCodigo = (prog?.areaCoordinacionCodigo || "").toUpperCase();
  const pagoVerificado = Boolean(
    data.pagoTesoreria?.verificado || data.pagoTesoreria?.estado === "VERIFICADO"
  );
  const montoSoles =
    typeof data.pagoTesoreria?.montoSoles === "number"
      ? data.pagoTesoreria.montoSoles
      : Number(data.pagoTesoreria?.importe) || 124;
  const reciboNumero = data.pagoTesoreria?.numeroRecibo ?? data.pagoTesoreria?.reciboNumero ?? null;
  const solicitanteNombre = data.expediente?.solicitanteNombre ?? "Solicitante";
  const solicitanteDocumento = data.expediente?.solicitanteDocumento ?? null;
  const estadoExpedienteActual = data.expediente?.estadoActual ?? expediente.estadoActual;

  // Vista read-only estricta para registros históricos PAdES (ej. EXP-2026-000011 / EST-2026-0008)
  if (esHistoricoPades) {
    return (
      <section
        aria-label="Certificado de Estudios Superiores — Registro Histórico PAdES"
        className="rounded-2xl border border-slate-300 bg-white p-6 shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-800">
                SUZ26-035 · Registro Histórico PAdES (Solo lectura)
              </span>
              <span className="rounded bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                Evidencia histórica conservada sin alteración
              </span>
            </div>
            <h2 className="mt-2 text-lg font-bold text-slate-900">
              Certificado de Estudios Superiores — Modalidad Electrónica Histórica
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
            <dt className="text-xs text-slate-500">Programa de Estudios</dt>
            <dd className="font-semibold text-slate-900">{cert?.programaEstudios || prog?.nombre || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Número / Correlativo</dt>
            <dd className="font-mono font-semibold text-slate-900">
              {cert?.numeroCertificado || cert?.numeroBorrador || "—"}
            </dd>
          </div>
          {cert?.cvd && (
            <div>
              <dt className="text-xs text-slate-500">Código de Verificación (CVD)</dt>
              <dd className="font-mono text-slate-800">{cert.cvd}</dd>
            </div>
          )}
          {cert?.hashPades && (
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-500">SHA-256 PAdES conservado</dt>
              <dd className="break-all font-mono text-xs text-slate-700">{cert.hashPades}</dd>
            </div>
          )}
        </dl>

        {cert?.documentoAdjuntoId && (
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() =>
                descargarPdf(
                  cert.documentoAdjuntoId!,
                  `${cert.numeroCertificado || cert.numeroBorrador || "certificado-historico"}.pdf`
                )
              }
              className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              Descargar PDF histórico conservado
            </button>
          </div>
        )}
      </section>
    );
  }

  const digitalizados = data.digitalizadosDisponibles ?? [];
  const docArchivoVinculado = cert?.archivoDigitalizado ?? null;
  const etiquetaCert = etiquetaEstadoCertificado(cert?.estado);
  const enCustodiaPermitidaCarga =
    areaActual === "SEC" || (Boolean(areaCoordCodigo) && areaActual === areaCoordCodigo);
  const puedeCargarPdf =
    Boolean(onSolicitarDigitalizacion) &&
    enCustodiaPermitidaCarga &&
    cert?.estado !== "NOTIFICADO" &&
    estadoExpedienteActual !== "ARCHIVADO";
  const puedeVincular =
    enCustodiaPermitidaCarga &&
    (esSecretarioAcademico || esCoordinadorDsi) &&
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
      aria-label="Certificado de Estudios Superiores — Documento Físico Digitalizado"
      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5"
    >
      {/* Cabecera */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-900">
              SUZ26-035 · Documento Físico Digitalizado
            </span>
            <span className="rounded bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
              Demostración académica · Sin validez institucional oficial
            </span>
          </div>
          <h2 className="mt-2 text-lg font-bold text-slate-900">
            Certificado de Estudios Superiores (6 semestres)
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Modalidad única documentaria: incorporación del certificado físico previamente elaborado, firmado
            manuscritamente y sellado en PDF escaneado, revisión en Secretaría Académica y entrega formal.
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

      {/* 1. Datos del solicitante, programa de estudios y estado del trámite */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <span className="block text-xs font-medium text-slate-500">Solicitante</span>
          <span className="font-semibold text-slate-900">{solicitanteNombre}</span>
          {solicitanteDocumento && (
            <span className="block font-mono text-xs text-slate-600">
              DNI: {solicitanteDocumento}
            </span>
          )}
        </div>
        <div>
          <span className="block text-xs font-medium text-slate-500">Programa de estudios</span>
          <span className="font-semibold text-slate-900">
            {prog ? `${prog.codigo} — ${prog.nombre}` : cert?.programaEstudios || "No especificado"}
          </span>
        </div>
        <div>
          <span className="block text-xs font-medium text-slate-500">Estado del expediente</span>
          <span className="font-semibold text-slate-900">{estadoExpedienteActual}</span>
          <span className="block text-xs text-slate-600">Custodia actual: {areaActual || "—"}</span>
        </div>
        <div>
          <span className="block text-xs font-medium text-slate-500">Requisitos TUPA y custodia</span>
          <span className={`block text-xs font-semibold ${pagoVerificado ? "text-emerald-700" : "text-amber-700"}`}>
            Pago S/ {montoSoles.toFixed(2)}: {pagoVerificado ? "Verificado" : "Pendiente"}
            {pagoVerificado && reciboNumero ? ` (Recibo N.° ${reciboNumero})` : ""}
          </span>
          <span className="block text-xs text-slate-600">
            Checklist: {data.checklistObligatorioCompleto ? "Completo" : "Pendiente"} · Obs. pendientes: {data.observacionesPendientes ?? 0}
          </span>
        </div>
      </div>

      {/* 2. Derivación entre Secretaría Académica y Coordinación del Programa */}
      {onAbrirDerivacion && cert?.estado !== "NOTIFICADO" && estadoExpedienteActual !== "ARCHIVADO" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-600">
            <p className="font-semibold text-slate-900">Coordinación inter-áreas (SEC ↔ Programa de Estudios)</p>
            <p>
              Secretaría Académica deriva al coordinador del programa ({areaCoordCodigo || "Programa"}) para gestionar e
              incorporar el certificado físico escaneado; luego retorna a SEC para conformidad y entrega.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {esSecretarioAcademico && areaActual === "SEC" && prog?.areaCoordinacionId && cert?.estado !== "DIGITALIZADO_CONFORME" && (
              <button
                type="button"
                disabled={!pagoVerificado}
                onClick={() =>
                  onAbrirDerivacion({
                    areaId: prog.areaCoordinacionId!,
                    proveido: `Elaborar/gestionar certificado físico firmado y sellado para ${prog.nombre} e incorporarlo en PDF al expediente.`,
                  })
                }
                className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
              >
                Derivar a Coordinación ({prog.areaCoordinacionCodigo})
              </button>
            )}
            {areaCoordCodigo && areaActual === areaCoordCodigo && data.rutasSimplificadas?.areaSecId && (
              <button
                type="button"
                onClick={() =>
                  onAbrirDerivacion({
                    areaId: data.rutasSimplificadas!.areaSecId!,
                    proveido:
                      "Certificado físico digitalizado e incorporado en PDF. Remito a Secretaría Académica para revisión documental y entrega.",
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

      {/* 3. Carga del certificado escaneado y vinculación como documento principal */}
      <div className="space-y-3 rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">1. Certificado físico digitalizado (PDF intacto)</h3>
            <p className="text-xs text-slate-600">
              Cargue el PDF escaneado del certificado físico ya firmado y sellado (sin alterar bytes) y vincúlelo con su
              referencia física.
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
            Aún no se ha incorporado un archivo PDF escaneado del certificado físico en este expediente.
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
                    {digitalizados.map((d) => (
                      <option key={d.documentoAdjuntoId} value={d.documentoAdjuntoId}>
                        {d.nombreArchivo} · {d.paginas} pág. · {d.estadoRevision}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Referencia del certificado físico *
                  </label>
                  <input
                    type="text"
                    value={referenciaFisica}
                    onChange={(e) => setReferenciaFisica(e.target.value)}
                    placeholder="Ej. CERT-EST-FIS-2026-001"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Fecha emisión física (opcional)</label>
                  <input
                    type="date"
                    value={fechaEmisionFisica}
                    onChange={(e) => setFechaEmisionFisica(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div className="sm:col-span-3 flex justify-end">
                  <button
                    type="button"
                    disabled={!documentoSeleccionadoId || referenciaFisica.trim().length < 3 || vincularMutation.isPending}
                    onClick={() => vincularMutation.mutate()}
                    className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {vincularMutation.isPending
                      ? "Vinculando..."
                      : cert?.documentoAdjuntoId
                        ? "Actualizar certificado físico vinculado"
                        : "Vincular como certificado principal"}
                  </button>
                </div>
              </div>
            )}

            {/* Metadatos y vista previa del documento vinculado */}
            {docArchivoVinculado && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="text-xs space-y-0.5">
                    <p className="font-bold text-slate-900">
                      {docArchivoVinculado.nombreArchivo}{" "}
                      <span className="font-normal text-slate-600">({docArchivoVinculado.paginas} pág.)</span>
                    </p>
                    <p className="text-slate-700">
                      Referencia física:{" "}
                      <strong className="font-mono">{cert?.referenciaCertificadoFisico || "—"}</strong>
                      {cert?.fechaEmisionFisica ? ` · Emisión física: ${cert.fechaEmisionFisica.slice(0, 10)}` : ""}
                    </p>
                    <p className="text-slate-600">
                      Incorporado por: {docArchivoVinculado.incorporadoPorNombre} el{" "}
                      {formatearFechaHora(docArchivoVinculado.fechaIncorporacion)}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 break-all">
                      SHA-256 custodia: {docArchivoVinculado.sha256}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={cargandoPreview}
                      onClick={() => toggleVistaPreviaPdf(docArchivoVinculado.documentoAdjuntoId)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      {previewBlobUrl ? "Ocultar vista previa" : cargandoPreview ? "Cargando..." : "Vista previa PDF"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        descargarPdf(docArchivoVinculado.documentoAdjuntoId, docArchivoVinculado.nombreArchivo)
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      Descargar PDF
                    </button>
                  </div>
                </div>

                {previewBlobUrl && (
                  <iframe
                    title="Vista previa del certificado físico digitalizado"
                    src={previewBlobUrl}
                    className="mt-2 h-96 w-full rounded-lg border border-slate-300 bg-white"
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. Revisión y conformidad de Secretaría Académica */}
      {docArchivoVinculado && (
        <div className="space-y-3 rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">2. Revisión y conformidad documental (SEC)</h3>
              <p className="text-xs text-slate-600">
                Secretaría Académica verifica manualmente la correspondencia con el solicitante, integridad de páginas,
                firmas manuscritas y sellos físicos antes de autorizar la entrega.
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                docArchivoVinculado.estadoRevision === "CONFORME"
                  ? "bg-emerald-100 text-emerald-900"
                  : docArchivoVinculado.estadoRevision === "OBSERVADO"
                    ? "bg-red-100 text-red-900"
                    : "bg-amber-100 text-amber-900"
              }`}
            >
              {docArchivoVinculado.estadoRevision}
            </span>
          </div>

          {docArchivoVinculado.estadoRevision === "OBSERVADO" && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900 space-y-2">
              <p>
                <strong>Observación SEC:</strong>{" "}
                {docArchivoVinculado.observacionRevision || "Documento observado durante revisión."}
              </p>
              {puedeCargarPdf && (
                <button
                  type="button"
                  onClick={() =>
                    onSolicitarDigitalizacion?.({ documentoSubsanacionDeId: docArchivoVinculado.documentoAdjuntoId })
                  }
                  className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
                >
                  Incorporar nueva versión subsanada (PDF)
                </button>
              )}
            </div>
          )}

          {puedeRevisarSec && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <label className="block text-xs font-semibold text-slate-700">
                Nota u observación de revisión SEC (obligatoria si se observa)
              </label>
              <input
                type="text"
                value={observacionRevision}
                onChange={(e) => setObservacionRevision(e.target.value)}
                placeholder="Ej. Verificado nombres, DNI, 6 semestres, firmas manuscritas y sellos completos."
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
                Certificado entregado formalmente ({cert.numeroCertificado || cert.numeroBorrador})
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

export default CertificadoEstudiosPanel;
