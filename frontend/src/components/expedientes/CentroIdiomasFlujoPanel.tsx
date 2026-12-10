import { useState, type FormEvent } from "react";
import { esModoLaboratorio } from "../../config/env";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../api/client";

const AREA_SDA_ID = "a0000000-0000-0000-0000-000000000001";
const AREA_DIR_ID = "a0000000-0000-0000-0000-000000000002";
const AREA_CI_ID = "a0000000-0000-0000-0000-000000000013";

interface FlujoCertificadoDto {
  idFlujo: string;
  expedienteId: string;
  codigoProcedimiento: string;
  nombreTramite: string;
  idioma?: string | null;
  estadoFlujo: string;
  canalEntrega: "DIGITAL" | "PRESENCIAL";
  especialistaAsignadoUsuarioId?: string | null;
  especialistaAsignadoPersonaId?: string | null;
  fechaEvaluacion: string | null;
  modalidadEvaluacion: "PRESENCIAL" | "VIRTUAL" | "MIXTA" | null;
  lugarEnlaceEvaluacion: string | null;
  evaluacionObservaciones: string | null;
  asistenciaEvaluacion: "ASISTIO" | "NO_SE_PRESENTO" | null;
  notaEvaluacion: number | null;
  nivelMcer: "A1" | "A2" | "B1" | "B2" | "C1" | "C2" | null;
  resultadoEvaluacion: "APROBADO" | "DESAPROBADO" | "NSP" | null;
  calificacionObservaciones: string | null;
  numeroInforme: string | null;
  tipoInforme: "RESULTADOS" | "INASISTENCIA_NSP" | null;
  informeResumen: string | null;
  codigoCertificado: string | null;
  vistoBuenoDireccion?: boolean;
  firmaDigitalCvd?: string | null;
  firmaDigitalDocumentoId?: string | null;
  documentoValido?: boolean;
  descargaHabilitada?: boolean;
}

interface RespuestaFlujoCertificado {
  ok?: boolean;
  estadoRutaDoc?: string;
  areaActualId?: string;
  flujo?: FlujoCertificadoDto | null;
}

interface CandidatoEspecialistaDto {
  idUsuario: string;
  idPersona: string;
  nombreCompleto: string;
  cargo?: string | null;
  areaCodigo?: string | null;
}

interface CentroIdiomasFlujoPanelProps {
  expedienteId: string;
  codigoProcedimiento?: string | null;
  denominacionProcedimiento?: string | null;
  puedeOperar: boolean;
  rolUsuario?: string | null;
  usuarioId?: string | null;
  usuarioAreaId?: string | null;
  areaActualId?: string | null;
  estadoRutaDoc?: string | null;
  onActualizado?: () => void;
}

export default function CentroIdiomasFlujoPanel({
  expedienteId,
  codigoProcedimiento,
  denominacionProcedimiento,
  puedeOperar,
  rolUsuario,
  usuarioId,
  usuarioAreaId,
  areaActualId,
  estadoRutaDoc,
  onActualizado,
}: CentroIdiomasFlujoPanelProps) {
  const queryClient = useQueryClient();
  const [errorAccion, setErrorAccion] = useState<string | null>(null);
  const [mensajeOk, setMensajeOk] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // Inicio
  const [canalInicio, setCanalInicio] = useState<"DIGITAL" | "PRESENCIAL">("DIGITAL");

  // MP / SDA / CI
  const [obsMp, setObsMp] = useState("");
  const [proveidoSda, setProveidoSda] = useState("Derivar a Subdirección Académica para evaluación de idiomas");
  const [numeroMemo, setNumeroMemo] = useState(`MEM-SDA-${new Date().getFullYear()}-001`);
  const [idiomaMemo, setIdiomaMemo] = useState("Inglés");
  const [proveidoMemo, setProveidoMemo] = useState("Se deriva expediente para evaluación de suficiencia en idioma.");

  // Asignar especialista en CI
  const [especialistaSel, setEspecialistaSel] = useState("");
  const [idiomaAsig, setIdiomaAsig] = useState("Inglés");
  const [motivoAsig, setMotivoAsig] = useState("Encargo de evaluación académica y nivel MCER.");

  // Paso 4: Programar evaluación + calificar + informe
  const [fechaEval, setFechaEval] = useState("");
  const [modalidadEval, setModalidadEval] = useState<"PRESENCIAL" | "VIRTUAL" | "MIXTA">("PRESENCIAL");
  const [lugarEnlace, setLugarEnlace] = useState("");

  const [asistio, setAsistio] = useState(true);
  const [nota, setNota] = useState("");
  const [nivelMcer, setNivelMcer] = useState<"A1" | "A2" | "B1" | "B2" | "C1" | "C2">("B1");
  const [resultadoEval, setResultadoEval] = useState<"APROBADO" | "DESAPROBADO">("APROBADO");
  const [obsCalificacion, setObsCalificacion] = useState("");

  const [numeroInforme, setNumeroInforme] = useState("");
  const [resumenInforme, setResumenInforme] = useState("");

  // Paso 5A / 5B: SDA emite certificado o cierra NSP
  const [codigoCert, setCodigoCert] = useState(`CERT-CI-${new Date().getFullYear()}-001`);
  const [selloSda, setSelloSda] = useState("VISTO-ACADEMICO-SDA");
  const [resumenCert, setResumenCert] = useState("Certificado emitido por Subdirección Académica");
  const [motivoNsp, setMotivoNsp] = useState("Declaratoria de improcedencia por inasistencia injustificada (NSP).");

  // Paso 6: Dirección V/B y Firma Digital o PDF Escaneado
  const [vistoBuenoDir, setVistoBuenoDir] = useState(true);
  const [canalDir, setCanalDir] = useState<"DIGITAL" | "PRESENCIAL" | "">("");
  const [resumenDir, setResumenDir] = useState("Visto Bueno y emisión del Certificado de Inglés aprobados por Dirección General");
  const [passwordDir, setPasswordDir] = useState("");
  const [pdfEscaneadoB64, setPdfEscaneadoB64] = useState<string | null>(null);
  const [pdfEscaneadoNombre, setPdfEscaneadoNombre] = useState<string | null>(null);

  // Paso 7: Entrega / Notificación
  const [dniReceptor, setDniReceptor] = useState("");
  const [nombreReceptor, setNombreReceptor] = useState("");

  const { data, isLoading } = useQuery<RespuestaFlujoCertificado | null>({
    queryKey: ["rutadoc", expedienteId, "flujo-certificado"],
    queryFn: async ({ signal }) => {
      try {
        const res = await apiClient.get<RespuestaFlujoCertificado>(
          `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/flujo-certificado`,
          { signal }
        );
        if (res.data && typeof res.data === "object" && !Array.isArray(res.data) && res.data.ok) {
          return res.data;
        }
        return null;
      } catch {
        return null;
      }
    },
    enabled: Boolean(expedienteId),
    retry: false,
  });

  const flujo = data?.flujo ?? null;
  const estadoFlujo = flujo?.estadoFlujo ?? null;
  const areaActualEfectiva = data?.areaActualId || areaActualId || null;
  const estadoRutaDocEfectivo = data?.estadoRutaDoc || estadoRutaDoc || null;
  const esCustodiaUsuario = Boolean(usuarioAreaId && areaActualEfectiva && usuarioAreaId === areaActualEfectiva);

  const esMesaPartes = rolUsuario === "MESA_PARTES";
  const esSecretario = rolUsuario === "SECRETARIO";
  const esEspecialista = rolUsuario === "ESPECIALISTA";
  const esDirector = rolUsuario === "DIRECTOR";

  const puedeAsignarEspecialista = Boolean(
    puedeOperar &&
      estadoFlujo === "DERIVADO_CENTRO_IDIOMAS" &&
      ((esSecretario && esCustodiaUsuario && [AREA_CI_ID, AREA_SDA_ID].includes(usuarioAreaId || "")) ||
        (esEspecialista && [AREA_CI_ID, AREA_SDA_ID].includes(usuarioAreaId || "")) ||
        (esDirector && esCustodiaUsuario))
  );

  const candidatosQuery = useQuery<CandidatoEspecialistaDto[]>({
    queryKey: ["rutadoc", expedienteId, "candidatos-ci"],
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<{ candidatos?: CandidatoEspecialistaDto[] }>(
        `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/asignacion/candidatos`,
        { signal }
      );
      return res.data?.candidatos ?? [];
    },
    enabled: puedeAsignarEspecialista,
    retry: false,
  });

  if (isLoading || data === undefined || data === null) {
    return null;
  }

  const recargar = async () => {
    await queryClient.invalidateQueries({ queryKey: ["rutadoc", expedienteId, "flujo-certificado"] });
    await queryClient.invalidateQueries({ queryKey: ["rutadoc", expedienteId, "resumen"] });
    onActualizado?.();
  };

  const ejecutarAccion = async (
    ruta: string,
    payload: Record<string, unknown>,
    okMsg: string,
    errDefault: string
  ) => {
    setEnviando(true);
    setErrorAccion(null);
    setMensajeOk(null);
    try {
      await apiClient.post(
        `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/flujo-certificado/${ruta}`,
        payload
      );
      setMensajeOk(okMsg);
      await recargar();
    } catch (err: any) {
      setErrorAccion(err?.response?.data?.message || err?.response?.data?.detail || errDefault);
    } finally {
      setEnviando(false);
    }
  };

  const iniciarFlujo = () =>
    ejecutarAccion(
      "iniciar",
      {
        codigo_procedimiento: codigoProcedimiento || "p1-fila-06",
        nombre_tramite: denominacionProcedimiento || "Certificado de Idiomas",
        canal_entrega: canalInicio,
      },
      "Seguimiento académico de Centro de Idiomas iniciado.",
      "No se pudo iniciar el seguimiento del Centro de Idiomas."
    );

  const puedeIniciar = Boolean(
    !flujo &&
      puedeOperar &&
      (esMesaPartes ||
        esDirector ||
        (esSecretario && esCustodiaUsuario && [AREA_SDA_ID, AREA_CI_ID].includes(areaActualEfectiva || "")))
  );

  const puedeValidarMp = Boolean(
    puedeOperar &&
      estadoFlujo === "SOLICITUD_INICIADA" &&
      estadoRutaDocEfectivo !== "PENDIENTE_PAGO" &&
      (esMesaPartes || (esDirector && areaActualEfectiva === AREA_DIR_ID))
  );

  const puedeDerivarSda = Boolean(
    puedeOperar &&
      estadoFlujo === "VALIDADO_MESA_PARTES" &&
      (esMesaPartes || (esDirector && areaActualEfectiva === AREA_DIR_ID))
  );

  const puedeMemorandoSda = Boolean(
    puedeOperar &&
      estadoFlujo === "DERIVADO_SUBDIRECCION" &&
      areaActualEfectiva === AREA_SDA_ID &&
      ((esSecretario && usuarioAreaId === AREA_SDA_ID) || (esDirector && esCustodiaUsuario))
  );

  const puedeEvaluarEspecialista = Boolean(
    puedeOperar &&
      esEspecialista &&
      flujo &&
      ["EN_EVALUACION_ESPECIALISTA", "EVALUACION_PROGRAMADA"].includes(flujo.estadoFlujo) &&
      (!flujo.especialistaAsignadoUsuarioId || !usuarioId || flujo.especialistaAsignadoUsuarioId === usuarioId)
  );

  const puedeEmitirInforme = Boolean(
    puedeOperar &&
      esEspecialista &&
      flujo &&
      [
        "EN_EVALUACION_ESPECIALISTA",
        "EVALUACION_PROGRAMADA",
        "EVALUACION_CALIFICADA",
        "INASISTENCIA_REGISTRADA",
      ].includes(flujo.estadoFlujo) &&
      (!flujo.especialistaAsignadoUsuarioId || !usuarioId || flujo.especialistaAsignadoUsuarioId === usuarioId)
  );

  const puedeEmitirCertificadoSda = Boolean(
    puedeOperar &&
      estadoFlujo === "INFORME_DEVUELTO_SUBDIRECCION" &&
      flujo?.resultadoEvaluacion !== "NSP" &&
      areaActualEfectiva === AREA_SDA_ID &&
      ((esSecretario && usuarioAreaId === AREA_SDA_ID) || (esDirector && esCustodiaUsuario))
  );

  const puedeCerrarInasistenciaSda = Boolean(
    puedeOperar &&
      estadoFlujo === "INFORME_NSP_DEVUELTO_SUBDIRECCION" &&
      areaActualEfectiva === AREA_SDA_ID &&
      ((esSecretario && usuarioAreaId === AREA_SDA_ID) || (esDirector && esCustodiaUsuario))
  );

  // Dirección General solo interviene en el paso 6 cuando SDA ya emitió el certificado y DIR tiene custodia activa
  const puedeVisarDireccion = Boolean(
    puedeOperar &&
      esDirector &&
      estadoFlujo === "CERTIFICADO_EMITIDO_SDA" &&
      esCustodiaUsuario &&
      areaActualEfectiva === AREA_DIR_ID
  );

  const puedeConfirmarEntrega = Boolean(
    puedeOperar &&
      estadoFlujo === "LISTO_PARA_ENTREGA" &&
      (esMesaPartes ||
        (esSecretario && esCustodiaUsuario) ||
        (esDirector && areaActualEfectiva === AREA_DIR_ID))
  );

  const handleProgramar = (e: FormEvent) => {
    e.preventDefault();
    if (!fechaEval || !lugarEnlace.trim()) {
      setErrorAccion("Complete fecha/hora y aula o enlace para programar la evaluación.");
      return;
    }
    void ejecutarAccion(
      "especialista/programar-evaluacion",
      {
        fecha_evaluacion: new Date(fechaEval).toISOString(),
        modalidad: modalidadEval,
        lugar_enlace: lugarEnlace.trim(),
      },
      "Evaluación programada correctamente.",
      "No se pudo programar la evaluación."
    );
  };

  const handleCalificar = (e: FormEvent) => {
    e.preventDefault();
    if (asistio && (nota.trim() === "" || Number.isNaN(Number(nota)))) {
      setErrorAccion("Ingrese la calificación numérica real (0 a 100).");
      return;
    }
    void ejecutarAccion(
      "especialista/calificar",
      asistio
        ? {
            asistio: true,
            nota: Number(nota),
            nivel_mcer: nivelMcer,
            resultado: resultadoEval,
            observaciones: obsCalificacion.trim() || undefined,
          }
        : {
            asistio: false,
            resultado: "NSP",
            observaciones: obsCalificacion.trim() || "Inasistencia registrada (NSP).",
          },
      asistio ? "Calificación y nivel MCER registrados." : "Inasistencia (NSP) registrada.",
      "No se pudo registrar la calificación."
    );
  };

  const handleEmitirInforme = (e: FormEvent) => {
    e.preventDefault();
    if (!numeroInforme.trim() || resumenInforme.trim().length < 10) {
      setErrorAccion("Ingrese número de informe y resumen (mínimo 10 caracteres).");
      return;
    }
    const tipoInforme = flujo?.resultadoEvaluacion === "NSP" ? "INASISTENCIA_NSP" : "RESULTADOS";
    void ejecutarAccion(
      "especialista/emitir-informe",
      {
        numero_informe: numeroInforme.trim(),
        tipo_informe: tipoInforme,
        resumen: resumenInforme.trim(),
      },
      "Informe técnico devuelto a Subdirección Académica.",
      "No se pudo emitir el informe."
    );
  };

  const handleDescargarCertificado = async () => {
    setEnviando(true);
    setErrorAccion(null);
    try {
      const meta = await apiClient.get<{
        documentoId?: string | null;
        urlDescarga?: string | null;
      }>(`/api/v1/expedientes/${encodeURIComponent(expedienteId)}/flujo-certificado/descargar-certificado`);

      const docId = meta.data?.documentoId || flujo?.firmaDigitalDocumentoId;
      if (docId) {
        const pdfRes = await apiClient.get<Blob>(
          `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/documentos/${encodeURIComponent(docId)}/archivo`,
          { responseType: "blob" }
        );
        const blobUrl = URL.createObjectURL(pdfRes.data);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = `Certificado_Idiomas_${flujo?.codigoCertificado || expedienteId}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
        setMensajeOk("Certificado demostrativo descargado.");
        return;
      }
      if (meta.data?.urlDescarga) {
        window.open(meta.data.urlDescarga, "_blank", "noopener,noreferrer");
      }
    } catch (err: any) {
      setErrorAccion(err?.response?.data?.message || "No se pudo descargar el certificado.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <section
      aria-label="Seguimiento Académico del Centro de Idiomas"
      className="rounded-2xl border border-sky-200 bg-white p-5 sm:p-6 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-sm sm:text-base font-bold text-[#052c65] uppercase tracking-wide">
            Centro de Idiomas — Evaluación, Asistencia y Calificación MCER
          </h2>
          <p className="text-xs text-slate-500">
            Registro académico vinculado al circuito oficial (flujo-certificado)
          </p>
        </div>
        {flujo && (
          <span className="rounded-full bg-sky-50 border border-sky-200 px-3 py-1 text-xs font-bold text-sky-900">
            {flujo.estadoFlujo}
          </span>
        )}
      </div>

      {errorAccion && (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
          {errorAccion}
        </p>
      )}
      {mensajeOk && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
          {mensajeOk}
        </p>
      )}

      {!flujo ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs">
          <span className="text-slate-700">
            Este trámite de idiomas aún no tiene registro en la ficha de evaluación académica (expediente_flujo_certificado).
          </span>
          {puedeIniciar && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Canal de entrega"
                value={canalInicio}
                onChange={(e) => setCanalInicio(e.target.value as "DIGITAL" | "PRESENCIAL")}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="DIGITAL">Canal Digital</option>
                <option value="PRESENCIAL">Canal Presencial</option>
              </select>
              <button
                type="button"
                disabled={enviando}
                onClick={() => void iniciarFlujo()}
                className="rounded-lg bg-[#052c65] px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-950 transition disabled:opacity-50"
              >
                {enviando ? "Iniciando..." : "Iniciar Ficha Centro de Idiomas"}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Programación Examen</span>
              <span className="font-semibold text-slate-800">
                {flujo.fechaEvaluacion
                  ? `${new Date(flujo.fechaEvaluacion).toLocaleString("es-PE")} (${flujo.modalidadEvaluacion || "PRESENCIAL"})`
                  : "Pendiente de programación"}
              </span>
              {flujo.lugarEnlaceEvaluacion && (
                <span className="block text-[11px] text-slate-500 mt-0.5 truncate">{flujo.lugarEnlaceEvaluacion}</span>
              )}
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Asistencia</span>
              <span className="font-bold text-slate-900">{flujo.asistenciaEvaluacion || "Sin registrar"}</span>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Nota y Nivel MCER</span>
              <span className="font-bold text-slate-900">
                {flujo.notaEvaluacion !== null && flujo.notaEvaluacion !== undefined
                  ? `${flujo.notaEvaluacion} / 100 · ${flujo.nivelMcer || "Sin MCER"}`
                  : "Sin calificación registrada"}
              </span>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Resultado / Informe</span>
              <span className="font-bold text-slate-900">
                {flujo.resultadoEvaluacion || "Pendiente"}
                {flujo.numeroInforme ? ` · ${flujo.numeroInforme}` : ""}
              </span>
            </div>
          </div>

          {estadoFlujo === "SOLICITUD_INICIADA" && estadoRutaDocEfectivo === "PENDIENTE_PAGO" && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Pendiente de confirmación de pago en Tesorería antes de validar y derivar a Subdirección Académica.
            </p>
          )}

          {puedeValidarMp && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void ejecutarAccion(
                  "mesa-partes/validar",
                  { observaciones: obsMp.trim() || "Requisitos verificados y conformes en Mesa de Partes" },
                  "Requisitos validados en Mesa de Partes.",
                  "No se pudo validar requisitos."
                );
              }}
              className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-xs"
            >
              <h3 className="font-bold text-slate-900 uppercase">Paso 2A — Validar Requisitos (Mesa de Partes)</h3>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  placeholder="Observaciones de verificación documental (opcional)"
                  value={obsMp}
                  onChange={(e) => setObsMp(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  disabled={enviando}
                  className="rounded-lg bg-[#052c65] px-3.5 py-1.5 font-bold text-white hover:bg-blue-950 disabled:opacity-50"
                >
                  Validar Requisitos
                </button>
              </div>
            </form>
          )}

          {puedeDerivarSda && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void ejecutarAccion(
                  "mesa-partes/derivar-sda",
                  { proveido: proveidoSda.trim() || "Pase formal a Subdirección Académica", requisitos_validados: true },
                  "Expediente derivado a Subdirección Académica (SDA).",
                  "No se pudo derivar a Subdirección Académica."
                );
              }}
              className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-xs"
            >
              <h3 className="font-bold text-slate-900 uppercase">Paso 2B — Derivar a Subdirección Académica (SDA)</h3>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={proveidoSda}
                  onChange={(e) => setProveidoSda(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  disabled={enviando}
                  className="rounded-lg bg-sky-700 px-3.5 py-1.5 font-bold text-white hover:bg-sky-800 disabled:opacity-50"
                >
                  Derivar a SDA
                </button>
              </div>
            </form>
          )}

          {puedeMemorandoSda && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!numeroMemo.trim() || proveidoMemo.trim().length < 5) {
                  setErrorAccion("Ingrese número de memorándum y proveído.");
                  return;
                }
                void ejecutarAccion(
                  "sda/memorandum-centro-idiomas",
                  {
                    numero_memorandum: numeroMemo.trim(),
                    idioma: idiomaMemo.trim() || "Inglés",
                    proveido: proveidoMemo.trim(),
                  },
                  "Memorándum emitido y derivado al Centro de Idiomas.",
                  "No se pudo emitir el memorándum al Centro de Idiomas."
                );
              }}
              className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-xs"
            >
              <h3 className="font-bold text-slate-900 uppercase">Paso 3A — Memorándum al Centro de Idiomas (SDA)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  placeholder="N° Memorándum"
                  value={numeroMemo}
                  onChange={(e) => setNumeroMemo(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <input
                  type="text"
                  placeholder="Idioma (ej. Inglés)"
                  value={idiomaMemo}
                  onChange={(e) => setIdiomaMemo(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <input
                  type="text"
                  placeholder="Proveído de derivación"
                  value={proveidoMemo}
                  onChange={(e) => setProveidoMemo(e.target.value)}
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <button
                type="submit"
                disabled={enviando}
                className="rounded-lg bg-indigo-700 px-3.5 py-1.5 font-bold text-white hover:bg-indigo-800 disabled:opacity-50"
              >
                Emitir Memorándum y Derivar a CI
              </button>
            </form>
          )}

          {puedeAsignarEspecialista && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const sel = (candidatosQuery.data ?? []).find((c) => c.idUsuario === especialistaSel);
                if (!sel) {
                  setErrorAccion("Seleccione el especialista responsable de la evaluación.");
                  return;
                }
                void ejecutarAccion(
                  "centro-idiomas/asignar-especialista",
                  {
                    especialista_usuario_id: sel.idUsuario,
                    especialista_persona_id: sel.idPersona,
                    idioma: idiomaAsig.trim() || "Inglés",
                    motivo: motivoAsig.trim() || "Encargo de evaluación académica",
                  },
                  "Especialista asignado para la evaluación académica.",
                  "No se pudo asignar el especialista."
                );
              }}
              className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-xs"
            >
              <h3 className="font-bold text-slate-900 uppercase">Paso 3B — Asignar Especialista del Centro de Idiomas</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  aria-label="Especialista responsable"
                  value={especialistaSel}
                  onChange={(e) => setEspecialistaSel(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                >
                  <option value="">Seleccione especialista...</option>
                  {(candidatosQuery.data ?? []).map((c) => (
                    <option key={c.idUsuario} value={c.idUsuario}>
                      {c.nombreCompleto} {c.areaCodigo ? `(${c.areaCodigo})` : ""}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Idioma"
                  value={idiomaAsig}
                  onChange={(e) => setIdiomaAsig(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <input
                  type="text"
                  placeholder="Motivo de asignación"
                  value={motivoAsig}
                  onChange={(e) => setMotivoAsig(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <button
                type="submit"
                disabled={enviando || candidatosQuery.isLoading}
                className="rounded-lg bg-sky-700 px-3.5 py-1.5 font-bold text-white hover:bg-sky-800 disabled:opacity-50"
              >
                Encargar a Especialista
              </button>
            </form>
          )}

          {puedeEvaluarEspecialista && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <form onSubmit={handleProgramar} className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-xs">
                <h3 className="font-bold text-slate-900 uppercase">1. Programar Evaluación</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="datetime-local"
                    value={fechaEval}
                    onChange={(e) => setFechaEval(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                    aria-label="Fecha y hora de evaluación"
                  />
                  <select
                    value={modalidadEval}
                    onChange={(e) => setModalidadEval(e.target.value as "PRESENCIAL" | "VIRTUAL" | "MIXTA")}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                    aria-label="Modalidad de evaluación"
                  >
                    <option value="PRESENCIAL">Presencial</option>
                    <option value="VIRTUAL">Virtual</option>
                    <option value="MIXTA">Mixta</option>
                  </select>
                </div>
                <input
                  type="text"
                  placeholder="Aula, laboratorio o enlace de videollamada"
                  value={lugarEnlace}
                  onChange={(e) => setLugarEnlace(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  disabled={enviando}
                  className="rounded-lg bg-sky-700 px-3 py-1.5 font-bold text-white hover:bg-sky-800 disabled:opacity-50"
                >
                  Guardar Programación
                </button>
              </form>

              <form onSubmit={handleCalificar} className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-xs">
                <h3 className="font-bold text-slate-900 uppercase">2. Registrar Asistencia y Calificación</h3>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-1.5 font-semibold">
                    <input type="radio" checked={asistio} onChange={() => setAsistio(true)} /> Asistió
                  </label>
                  <label className="flex items-center gap-1.5 font-semibold text-rose-700">
                    <input type="radio" checked={!asistio} onChange={() => setAsistio(false)} /> No se presentó (NSP)
                  </label>
                </div>
                {asistio && (
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      placeholder="Nota (0-100)"
                      value={nota}
                      onChange={(e) => setNota(e.target.value)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                    />
                    <select
                      aria-label="Nivel MCER"
                      value={nivelMcer}
                      onChange={(e) => setNivelMcer(e.target.value as any)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                    >
                      {["A1", "A2", "B1", "B2", "C1", "C2"].map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Resultado evaluación"
                      value={resultadoEval}
                      onChange={(e) => setResultadoEval(e.target.value as "APROBADO" | "DESAPROBADO")}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                    >
                      <option value="APROBADO">Aprobado</option>
                      <option value="DESAPROBADO">Desaprobado</option>
                    </select>
                  </div>
                )}
                <input
                  type="text"
                  placeholder="Observaciones de evaluación (opcional)"
                  value={obsCalificacion}
                  onChange={(e) => setObsCalificacion(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  disabled={enviando}
                  className="rounded-lg bg-emerald-700 px-3 py-1.5 font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {asistio ? "Registrar Calificación" : "Registrar Inasistencia NSP"}
                </button>
              </form>
            </div>
          )}

          {puedeEmitirInforme && (
            <form onSubmit={handleEmitirInforme} className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-xs">
              <h3 className="font-bold text-slate-900 uppercase">3. Emitir Informe de Especialista a SDA</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="N° de Informe (ej. INF-CI-2026-001)"
                  value={numeroInforme}
                  onChange={(e) => setNumeroInforme(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <input
                  type="text"
                  placeholder="Resumen técnico de resultados o NSP"
                  value={resumenInforme}
                  onChange={(e) => setResumenInforme(e.target.value)}
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <button
                type="submit"
                disabled={enviando}
                className="rounded-lg bg-indigo-700 px-3 py-1.5 font-bold text-white hover:bg-indigo-800 disabled:opacity-50"
              >
                Emitir Informe a SDA
              </button>
            </form>
          )}

          {puedeEmitirCertificadoSda && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!codigoCert.trim() || !selloSda.trim()) {
                  setErrorAccion("Complete el código de certificado y la constancia SDA.");
                  return;
                }
                void ejecutarAccion(
                  "sda/emitir-certificado",
                  {
                    codigo_certificado: codigoCert.trim(),
                    sello_firma_sda: selloSda.trim(),
                    resultado_resumen: resumenCert.trim() || "Certificado emitido por SDA",
                  },
                  "Certificado emitido por Subdirección Académica y elevado a Dirección General.",
                  "No se pudo emitir el certificado."
                );
              }}
              className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-xs"
            >
              <h3 className="font-bold text-slate-900 uppercase">
                Paso 5A — Emitir Certificado y Elevar a Dirección (SDA)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Código Certificado"
                  value={codigoCert}
                  onChange={(e) => setCodigoCert(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <input
                  type="text"
                  placeholder="Sello/Referencia SDA"
                  value={selloSda}
                  onChange={(e) => setSelloSda(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <input
                  type="text"
                  placeholder="Resumen para Dirección General"
                  value={resumenCert}
                  onChange={(e) => setResumenCert(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <button
                type="submit"
                disabled={enviando}
                className="rounded-lg bg-emerald-700 px-3.5 py-1.5 font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                Emitir Certificado y Elevar a Dirección
              </button>
            </form>
          )}

          {puedeCerrarInasistenciaSda && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (motivoNsp.trim().length < 10) {
                  setErrorAccion("Ingrese el motivo de improcedencia (mínimo 10 caracteres).");
                  return;
                }
                void ejecutarAccion(
                  "sda/cerrar-inasistencia",
                  { motivo_improcedencia: motivoNsp.trim(), solo_improcedente: false },
                  "Expediente cerrado por inasistencia (NSP).",
                  "No se pudo cerrar por inasistencia."
                );
              }}
              className="rounded-xl border border-rose-200 bg-rose-50/40 p-3.5 space-y-2.5 text-xs"
            >
              <h3 className="font-bold text-rose-900 uppercase">Paso 5B — Cerrar por Inasistencia NSP (SDA)</h3>
              <input
                type="text"
                value={motivoNsp}
                onChange={(e) => setMotivoNsp(e.target.value)}
                className="w-full rounded-lg border border-rose-300 bg-white px-2.5 py-1.5"
              />
              <button
                type="submit"
                disabled={enviando}
                className="rounded-lg bg-rose-700 px-3.5 py-1.5 font-bold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                Cerrar Expediente por NSP
              </button>
            </form>
          )}

          {puedeVisarDireccion && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!vistoBuenoDir) {
                  setErrorAccion("Debe marcar el Visto Bueno (V/B) para aprobar la emisión.");
                  return;
                }
                if (!flujo.firmaDigitalCvd && !passwordDir.trim() && !pdfEscaneadoB64) {
                  setErrorAccion("Ingresa tu contraseña de sesión para firmar o adjunta el Certificado de Inglés escaneado en PDF.");
                  return;
                }
                setErrorAccion(null);
                setMensajeOk(null);
                setEnviando(true);
                try {
                  let docFirmadoId = flujo.firmaDigitalDocumentoId || undefined;
                  let cvdFirmado = flujo.firmaDigitalCvd || undefined;

                  if (!cvdFirmado && !pdfEscaneadoB64) {
                    const resFirma = await apiClient.post<{
                      ok: boolean;
                      documentoId: string;
                      cvd: string;
                    }>("/api/v1/firma/dnie/firmar-institucional", {
                      expedienteId,
                      password: passwordDir,
                    });
                    docFirmadoId = resFirma.data.documentoId;
                    cvdFirmado = resFirma.data.cvd;
                    setPasswordDir("");
                  }

                  await apiClient.post(
                    `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/flujo-certificado/direccion/visar-y-firmar`,
                    {
                      visto_bueno: vistoBuenoDir,
                      canal_entrega: (canalDir || flujo.canalEntrega || "DIGITAL") as "DIGITAL" | "PRESENCIAL",
                      resultado_resumen:
                        resumenDir.trim() || "Visto Bueno y emisión del Certificado de Inglés aprobados por Dirección General",
                      ...(docFirmadoId ? { documento_firmado_id: docFirmadoId } : {}),
                      ...(cvdFirmado ? { cvd: cvdFirmado } : {}),
                      ...(pdfEscaneadoB64
                        ? {
                            pdf_escaneado_b64: pdfEscaneadoB64,
                            ...(pdfEscaneadoNombre ? { nombre_archivo: pdfEscaneadoNombre } : {}),
                          }
                        : {}),
                    }
                  );

                  setPdfEscaneadoB64(null);
                  setPdfEscaneadoNombre(null);
                  setMensajeOk("Visto Bueno y Certificado oficial registrados por Dirección General.");
                  await queryClient.invalidateQueries({ queryKey: ["rutadoc", expedienteId, "flujo-certificado"] });
                  await queryClient.invalidateQueries({ queryKey: ["rutadoc", expedienteId, "resumen"] });
                  await queryClient.invalidateQueries({ queryKey: ["rutadoc", expedienteId] });
                } catch (err: any) {
                  setErrorAccion(
                    err?.response?.data?.message ||
                      err?.response?.data?.detail ||
                      "No se pudo visar y emitir el certificado en Dirección."
                  );
                } finally {
                  setEnviando(false);
                }
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-slate-900 uppercase">
                  Paso 6 — Visto Bueno y Emisión Final (Dirección General)
                </h3>
                <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                  Certificado Institucional / Escaneado
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={vistoBuenoDir}
                    onChange={(e) => setVistoBuenoDir(e.target.checked)}
                  />
                  Otorgo Visto Bueno (V/B)
                </label>
                <select
                  aria-label="Canal de entrega final"
                  value={canalDir || flujo.canalEntrega}
                  onChange={(e) => setCanalDir(e.target.value as "DIGITAL" | "PRESENCIAL")}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="DIGITAL">Canal Digital</option>
                  <option value="PRESENCIAL">Canal Presencial</option>
                </select>
              </div>
              {!flujo.firmaDigitalCvd && (
                <div className="space-y-2.5">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Adjuntar Certificado de Inglés escaneado (PDF con firma y sello físico)
                    </label>
                    <input
                      type="file"
                      accept="application/pdf"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) {
                          setPdfEscaneadoB64(null);
                          setPdfEscaneadoNombre(null);
                          return;
                        }
                        if (f.size > 15 * 1024 * 1024) {
                          setErrorAccion("El archivo PDF escaneado supera los 15 MB.");
                          return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === "string") {
                            setPdfEscaneadoB64(reader.result);
                            setPdfEscaneadoNombre(f.name);
                          }
                        };
                        reader.readAsDataURL(f);
                      }}
                      className="block w-full text-[11px] text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-100"
                    />
                    {pdfEscaneadoNombre && (
                      <p className="mt-1 text-[11px] text-emerald-800">
                        Certificado escaneado listo: <strong>{pdfEscaneadoNombre}</strong>
                      </p>
                    )}
                  </div>
                  {!pdfEscaneadoB64 && (
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        O ingresa tu contraseña de sesión para autorizar la firma digital
                      </label>
                      <input
                        type="password"
                        value={passwordDir}
                        onChange={(e) => setPasswordDir(e.target.value)}
                        placeholder="Ingresa tu contraseña de SIGD"
                        autoComplete="current-password"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                    </div>
                  )}
                </div>
              )}
              <input
                type="text"
                value={resumenDir}
                onChange={(e) => setResumenDir(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
              />
              <button
                type="submit"
                disabled={enviando || !vistoBuenoDir || (!flujo.firmaDigitalCvd && !passwordDir.trim() && !pdfEscaneadoB64)}
                className="rounded-lg bg-emerald-700 px-4 py-2 font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {enviando ? "Procesando emisión..." : "Otorgar V/B y Emitir Certificado"}
              </button>
            </form>
          )}

          {puedeConfirmarEntrega && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (dniReceptor.trim().length < 8 || nombreReceptor.trim().length < 3) {
                  setErrorAccion("Ingrese DNI (8+ dígitos) y nombre completo del receptor/titular.");
                  return;
                }
                void ejecutarAccion(
                  "entrega-presencial",
                  {
                    dni_receptor: dniReceptor.trim(),
                    nombre_receptor: nombreReceptor.trim(),
                    observaciones: "Entrega y notificación confirmada.",
                  },
                  "Entrega / notificación confirmada. Descarga habilitada.",
                  "No se pudo confirmar la entrega."
                );
              }}
              className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-xs"
            >
              <h3 className="font-bold text-slate-900 uppercase">
                Paso 7 — Confirmar Entrega / Notificación Final ({flujo.canalEntrega})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="DNI del receptor / solicitante"
                  value={dniReceptor}
                  onChange={(e) => setDniReceptor(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <input
                  type="text"
                  placeholder="Nombre completo del receptor"
                  value={nombreReceptor}
                  onChange={(e) => setNombreReceptor(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <button
                type="submit"
                disabled={enviando}
                className="rounded-lg bg-[#052c65] px-3.5 py-1.5 font-bold text-white hover:bg-blue-950 disabled:opacity-50"
              >
                Confirmar Entrega y Habilitar Descarga
              </button>
            </form>
          )}

          {estadoFlujo === "ATENDIDO_NOTIFICADO" && flujo.descargaHabilitada && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-emerald-950 uppercase">
                    {flujo.firmaDigitalCvd || !esModoLaboratorio()
                      ? "Certificado Disponible para Descarga"
                      : "Certificado Disponible (Pendiente de Firma Digital)"}
                  </h3>
                  <p className="text-emerald-900">
                    Código: <strong>{flujo.codigoCertificado || "PROVISIONAL"}</strong> · CVD:{" "}
                    <strong className="font-mono">{flujo.firmaDigitalCvd || "-"}</strong>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={enviando}
                    onClick={() => void handleDescargarCertificado()}
                    className="rounded-lg bg-emerald-700 px-3.5 py-1.5 font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Descargar Certificado (PDF)
                  </button>
                  {flujo.firmaDigitalCvd && (
                    <Link
                      to={`/validador-cvd/${encodeURIComponent(flujo.firmaDigitalCvd)}`}
                      className="rounded-lg border border-emerald-700 bg-white px-3.5 py-1.5 font-bold text-emerald-900 hover:bg-emerald-100"
                    >
                      Verificar en Buscador CVD
                    </Link>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
