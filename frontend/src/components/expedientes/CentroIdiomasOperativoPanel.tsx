import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../api/client";

interface EstadoCentroIdiomasOperativoResponse {
  aplicaCentroIdiomasOperativo: boolean;
  esTitularSolicitud?: boolean;
  cut?: string;
  codigoProcedimiento?: string;
  denominacion?: string;
  pagoVerificado?: boolean;
  esCurso?: boolean;
  esExamenSuficiencia?: boolean;
  reglaCalificacion?: {
    escalaMin: number;
    escalaMax: number;
    notaMinimaAprobatoria: number;
    fuente: string;
    nota: string;
  };
  curso?: {
    inscripcion_id: string;
    condicion_solicitante: string;
    condicion_verificada: boolean;
    idioma: string;
    turno: string;
    periodo_programado: string | null;
    docente_asignado: string | null;
    asistencia_porcentaje: string | null;
    nota_final: string | null;
    resultado_academico: string;
  } | null;
  examen?: {
    examen_id: string;
    idioma: string;
    evaluador_nombre: string | null;
    documento_designacion: string | null;
    fecha_programada: string | null;
    hora_programada: string | null;
    lugar_evaluacion: string | null;
    confirmacion_solicitante: string;
    asistencia: string;
    nota_obtenida: string | null;
    resultado: string;
    informe_evaluador: string | null;
    conformidad_responsable_ci: boolean;
    reprogramaciones_count: number;
    cobra_reprogramacion: boolean;
    nota_original_previa: string | null;
  } | null;
  habilitaConstanciaSuficiencia?: boolean;
  historialExamen?: Array<{
    historial_id: string;
    evento: string;
    detalle?: Record<string, unknown>;
    creado_en: string;
  }>;
}

export interface CentroIdiomasOperativoPanelProps {
  expedienteId: string;
  areaUsuarioCodigo?: string | null;
  rolesUsuario?: readonly string[];
}

function extraerMsg(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const e = err as { response?: { data?: { detail?: string; message?: string } }; message?: string };
    return e.response?.data?.detail || e.response?.data?.message || e.message || fallback;
  }
  return fallback;
}

export function CentroIdiomasOperativoPanel({
  expedienteId,
  areaUsuarioCodigo,
  rolesUsuario = [],
}: CentroIdiomasOperativoPanelProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [idioma, setIdioma] = useState<"INGLES" | "PORTUGUES">("INGLES");
  const [turno, setTurno] = useState<"MANANA" | "TARDE" | "NOCHE">("MANANA");
  const [condicionVerificada, setCondicionVerificada] = useState(true);
  const [periodo, setPeriodo] = useState("2026-I");
  const [docente, setDocente] = useState("");
  const [notaCurso, setNotaCurso] = useState("");
  const [resCurso, setResCurso] = useState<"EN_CURSO" | "APROBADO" | "DESAPROBADO" | "RETIRADO">("EN_CURSO");

  // Examen de suficiencia
  const [evaluadorNombre, setEvaluadorNombre] = useState("");
  const [docDesignacion, setDocDesignacion] = useState("");
  const [fechaExam, setFechaExam] = useState("");
  const [horaExam, setHoraExam] = useState("09:00");
  const [lugarExam, setLugarExam] = useState("Aula Centro de Idiomas — IESTP Suiza");
  const [asistencia, setAsistencia] = useState<"ASISTIO" | "INASISTENCIA">("ASISTIO");
  const [notaExam, setNotaExam] = useState("");
  const [informeEval, setInformeEval] = useState("");
  const [fechaReprog, setFechaReprog] = useState("");
  const [horaReprog, setHoraReprog] = useState("10:00");
  const [lugarReprog, setLugarReprog] = useState("Aula Centro de Idiomas — IESTP Suiza");
  const [motivoReprog, setMotivoReprog] = useState("");
  const [nuevaNotaRev, setNuevaNotaRev] = useState("");
  const [sustentoRev, setSustentoRev] = useState("");
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

  const esCI = areaUsuarioCodigo?.toUpperCase() === "CI" && !rolesUsuario.includes("CIUDADANO");
  const esCiudadano = rolesUsuario.includes("CIUDADANO");

  const { data, isLoading } = useQuery<EstadoCentroIdiomasOperativoResponse>({
    queryKey: ["centro-idiomas-operativo", expedienteId],
    queryFn: async () => {
      const res = await apiClient.get<EstadoCentroIdiomasOperativoResponse>(
        `/api/v1/centro-idiomas/expediente/${encodeURIComponent(expedienteId)}`
      );
      return res.data;
    },
    retry: false,
  });

  const invalidar = async () => {
    await queryClient.invalidateQueries({ queryKey: ["centro-idiomas-operativo", expedienteId] });
  };

  const inscribirCursoMut = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post(`/api/v1/centro-idiomas/expediente/${encodeURIComponent(expedienteId)}/curso/inscribir`, {
          idioma,
          turno,
          condicionVerificada,
          periodoProgramado: periodo,
          docenteAsignado: docente.trim() || undefined,
        })
      ).data,
    onSuccess: async () => {
      setMensaje({ tipo: "ok", texto: "Inscripción de curso registrada en Centro de Idiomas (estado: INSCRITO)." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMsg(err, "No se pudo registrar la inscripción.") }),
  });

  const resultadoCursoMut = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post(`/api/v1/centro-idiomas/expediente/${encodeURIComponent(expedienteId)}/curso/resultado`, {
          notaFinal: notaCurso.trim() ? Number(notaCurso) : null,
          resultadoAcademico: resCurso,
        })
      ).data,
    onSuccess: async () => {
      setMensaje({ tipo: "ok", texto: "Resultado académico del curso registrado correctamente." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMsg(err, "No se pudo registrar el resultado del curso.") }),
  });

  const programarExamMut = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post(`/api/v1/centro-idiomas/expediente/${encodeURIComponent(expedienteId)}/examen/programar`, {
          idioma,
          evaluadorNombre: evaluadorNombre.trim(),
          documentoDesignacion: docDesignacion.trim() || undefined,
          fechaProgramada: fechaExam,
          horaProgramada: horaExam,
          lugarEvaluacion: lugarExam.trim(),
        })
      ).data,
    onSuccess: async () => {
      setMensaje({ tipo: "ok", texto: "Examen de suficiencia programado con evaluador designado." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMsg(err, "No se pudo programar el examen.") }),
  });

  const evaluarExamMut = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post(`/api/v1/centro-idiomas/expediente/${encodeURIComponent(expedienteId)}/examen/evaluar`, {
          asistencia,
          notaObtenida: asistencia === "ASISTIO" && notaExam.trim() ? Number(notaExam) : null,
          informeEvaluador: informeEval.trim(),
        })
      ).data,
    onSuccess: async () => {
      setMensaje({ tipo: "ok", texto: "Asistencia, calificación e informe del evaluador registrados." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMsg(err, "No se pudo registrar la evaluación.") }),
  });

  const conformidadMut = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post(`/api/v1/centro-idiomas/expediente/${encodeURIComponent(expedienteId)}/examen/conformidad`, {
          observaciones: "Conformidad verificada por el Responsable del Centro de Idiomas.",
        })
      ).data as { mensaje?: string },
    onSuccess: async (resp) => {
      setMensaje({ tipo: "ok", texto: resp.mensaje || "Conformidad del Responsable del Centro de Idiomas registrada." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMsg(err, "No se pudo otorgar conformidad.") }),
  });

  const confirmarTitularMut = useMutation({
    mutationFn: async (decision: "CONFIRMADA" | "REPROGRAMACION_SOLICITADA") =>
      (
        await apiClient.post(`/api/v1/centro-idiomas/expediente/${encodeURIComponent(expedienteId)}/examen/confirmar`, {
          decision,
        })
      ).data,
    onSuccess: async () => {
      setMensaje({ tipo: "ok", texto: "Confirmación del solicitante registrada correctamente." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMsg(err, "No se pudo registrar su confirmación.") }),
  });

  const reprogramarExamMut = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post(`/api/v1/centro-idiomas/expediente/${encodeURIComponent(expedienteId)}/examen/reprogramar`, {
          fechaProgramada: fechaReprog,
          horaProgramada: horaReprog,
          lugarEvaluacion: lugarReprog.trim(),
          motivo: motivoReprog.trim(),
        })
      ).data,
    onSuccess: async () => {
      setMotivoReprog("");
      setMensaje({ tipo: "ok", texto: "Examen reprogramado con trazabilidad (sin cobro adicional automático)." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMsg(err, "No se pudo reprogramar el examen.") }),
  });

  const revisionResultadoMut = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post(`/api/v1/centro-idiomas/expediente/${encodeURIComponent(expedienteId)}/examen/revision`, {
          nuevaNota: nuevaNotaRev.trim() ? Number(nuevaNotaRev) : null,
          sustento: sustentoRev.trim(),
        })
      ).data,
    onSuccess: async () => {
      setSustentoRev("");
      setMensaje({ tipo: "ok", texto: "Revisión de resultado registrada preservando la calificación original previa." });
      await invalidar();
    },
    onError: (err) => setMensaje({ tipo: "err", texto: extraerMsg(err, "No se pudo registrar la revisión de resultado.") }),
  });

  const abrirEditorDocucore = (tipoCodigo: string) => {
    const qs = new URLSearchParams({ expedienteId, tipoCodigo });
    if (data?.cut) qs.set("cut", data.cut);
    navigate(`/documentos/editor?${qs.toString()}`);
  };

  if (isLoading || !data || !data.aplicaCentroIdiomasOperativo) {
    return null;
  }

  return (
    <section
      aria-label="Gestión operativa del Centro de Idiomas"
      className="rounded-2xl border border-indigo-200 bg-white p-6 shadow-sm space-y-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Centro de Idiomas — {data.esExamenSuficiencia ? "Examen de Suficiencia (SUZ26-009)" : `Curso de Idiomas (${data.codigoProcedimiento})`}
          </h2>
          <p className="text-xs text-slate-500">{data.reglaCalificacion?.nota}</p>
        </div>
        <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 font-semibold text-indigo-900">
          Pago Tesorería: {data.pagoVerificado ? "VERIFICADO" : "PENDIENTE"}
        </span>
      </div>

      {mensaje && (
        <div
          className={`rounded-lg border px-3 py-2 font-medium ${
            mensaje.tipo === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {mensaje.texto}
        </div>
      )}

      {/* Flujo Cursos SUZ26-007 / SUZ26-008 */}
      {data.esCurso && (
        <div className="space-y-3">
          {data.curso && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div><span className="block text-[10px] uppercase text-slate-500">Condición</span><strong>{data.curso.condicion_solicitante}</strong></div>
              <div><span className="block text-[10px] uppercase text-slate-500">Idioma / Turno</span><strong>{data.curso.idioma} · {data.curso.turno}</strong></div>
              <div><span className="block text-[10px] uppercase text-slate-500">Nota Final</span><strong>{data.curso.nota_final ?? "Pendiente"}</strong></div>
              <div><span className="block text-[10px] uppercase text-slate-500">Resultado</span><strong>{data.curso.resultado_academico}</strong></div>
            </div>
          )}

          {esCI && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                <h3 className="font-bold uppercase text-slate-700">1. Inscripción y Programación</h3>
                <div className="grid grid-cols-2 gap-2">
                  <select value={idioma} onChange={(e) => setIdioma(e.target.value as "INGLES" | "PORTUGUES")} className="rounded border border-slate-300 px-2 py-1.5">
                    <option value="INGLES">Inglés</option>
                    <option value="PORTUGUES">Portugués</option>
                  </select>
                  <select value={turno} onChange={(e) => setTurno(e.target.value as "MANANA" | "TARDE" | "NOCHE")} className="rounded border border-slate-300 px-2 py-1.5">
                    <option value="MANANA">Mañana</option>
                    <option value="TARDE">Tarde</option>
                    <option value="NOCHE">Noche</option>
                  </select>
                </div>
                <input value={periodo} onChange={(e) => setPeriodo(e.target.value)} placeholder="Periodo (ej. 2026-I)" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                <input value={docente} onChange={(e) => setDocente(e.target.value)} placeholder="Docente asignado" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                <label className="flex items-center gap-2 text-slate-700">
                  <input type="checkbox" checked={condicionVerificada} onChange={(e) => setCondicionVerificada(e.target.checked)} />
                  Condición del solicitante verificada
                </label>
                <button type="button" onClick={() => inscribirCursoMut.mutate()} className="rounded-lg bg-blue-700 px-3 py-1.5 font-bold text-white hover:bg-blue-800 cursor-pointer">
                  Registrar inscripción
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                <h3 className="font-bold uppercase text-slate-700">2. Registro Académico y Resultado</h3>
                <select value={resCurso} onChange={(e) => setResCurso(e.target.value as "EN_CURSO" | "APROBADO" | "DESAPROBADO" | "RETIRADO")} className="w-full rounded border border-slate-300 px-2 py-1.5">
                  <option value="EN_CURSO">EN_CURSO</option>
                  <option value="APROBADO">APROBADO (requiere nota ≥ 13)</option>
                  <option value="DESAPROBADO">DESAPROBADO</option>
                  <option value="RETIRADO">RETIRADO</option>
                </select>
                <input type="number" step="0.5" min="0" max="20" value={notaCurso} onChange={(e) => setNotaCurso(e.target.value)} placeholder="Nota final (0 - 20)" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                <button type="button" onClick={() => resultadoCursoMut.mutate()} className="rounded-lg bg-indigo-700 px-3 py-1.5 font-bold text-white hover:bg-indigo-800 cursor-pointer">
                  Guardar resultado académico
                </button>
                {data.curso && (
                  <button
                    type="button"
                    onClick={() => abrirEditorDocucore("CONSTANCIA")}
                    className="ml-2 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                  >
                    Emitir Constancia en DocuCore
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Flujo Examen de Suficiencia SUZ26-009 */}
      {data.esExamenSuficiencia && (
        <div className="space-y-3">
          {data.examen && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div><span className="block text-[10px] uppercase text-slate-500">Programación</span><strong>{data.examen.fecha_programada ?? "—"} {data.examen.hora_programada ?? ""}</strong></div>
              <div><span className="block text-[10px] uppercase text-slate-500">Evaluador</span><strong>{data.examen.evaluador_nombre ?? "—"}</strong></div>
              <div><span className="block text-[10px] uppercase text-slate-500">Asistencia / Nota</span><strong>{data.examen.asistencia} · {data.examen.nota_obtenida ?? "Sin nota"}</strong></div>
              <div><span className="block text-[10px] uppercase text-slate-500">Resultado / Conformidad</span><strong>{data.examen.resultado} {data.examen.conformidad_responsable_ci ? "(Conforme CI)" : ""}</strong></div>
            </div>
          )}

          {(data.esTitularSolicitud || esCiudadano) && data.examen && data.examen.confirmacion_solicitante === "PENDIENTE" && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-2">
              <p className="font-semibold text-amber-950">
                Su Examen de Suficiencia fue programado para el {data.examen.fecha_programada} a las {data.examen.hora_programada} en {data.examen.lugar_evaluacion}.
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={() => confirmarTitularMut.mutate("CONFIRMADA")} className="rounded-lg bg-emerald-700 px-3 py-1.5 font-bold text-white cursor-pointer">
                  Confirmar asistencia
                </button>
                <button type="button" onClick={() => confirmarTitularMut.mutate("REPROGRAMACION_SOLICITADA")} className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-semibold text-amber-900 cursor-pointer">
                  Solicitar reprogramación (sin cobro automático)
                </button>
              </div>
            </div>
          )}

          {esCI && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                <h3 className="font-bold uppercase text-slate-700">1. Programación y Designación de Evaluador</h3>
                <select value={idioma} onChange={(e) => setIdioma(e.target.value as "INGLES" | "PORTUGUES")} className="w-full rounded border border-slate-300 px-2 py-1.5">
                  <option value="INGLES">Inglés</option>
                  <option value="PORTUGUES">Portugués</option>
                </select>
                <input value={evaluadorNombre} onChange={(e) => setEvaluadorNombre(e.target.value)} placeholder="Nombre completo del evaluador designado" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                <input value={docDesignacion} onChange={(e) => setDocDesignacion(e.target.value)} placeholder="Documento de designación (ej. MEM-2026-CI-001)" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                <div className="grid grid-cols-2 gap-2">
                  <input type="date" value={fechaExam} onChange={(e) => setFechaExam(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5" />
                  <input type="time" value={horaExam} onChange={(e) => setHoraExam(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5" />
                </div>
                <input value={lugarExam} onChange={(e) => setLugarExam(e.target.value)} placeholder="Lugar de evaluación" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                <button type="button" disabled={!evaluadorNombre.trim() || !fechaExam} onClick={() => programarExamMut.mutate()} className="rounded-lg bg-blue-700 px-3 py-1.5 font-bold text-white disabled:opacity-50 cursor-pointer">
                  Programar examen
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                <h3 className="font-bold uppercase text-slate-700">2. Asistencia, Calificación e Informe</h3>
                <select value={asistencia} onChange={(e) => setAsistencia(e.target.value as "ASISTIO" | "INASISTENCIA")} className="w-full rounded border border-slate-300 px-2 py-1.5">
                  <option value="ASISTIO">ASISTIÓ</option>
                  <option value="INASISTENCIA">INASISTENCIA (sin nota, nunca 0 automático)</option>
                </select>
                {asistencia === "ASISTIO" && (
                  <input type="number" step="0.5" min="0" max="20" value={notaExam} onChange={(e) => setNotaExam(e.target.value)} placeholder="Nota vigesimal (0 a 20, mínima 13)" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                )}
                <textarea rows={2} value={informeEval} onChange={(e) => setInformeEval(e.target.value)} placeholder="Informe técnico del evaluador (mínimo 10 caracteres)" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={informeEval.trim().length < 10} onClick={() => evaluarExamMut.mutate()} className="rounded-lg bg-indigo-700 px-3 py-1.5 font-bold text-white disabled:opacity-50 cursor-pointer">
                    Registrar evaluación
                  </button>
                  {data.examen && data.examen.asistencia !== "PENDIENTE" && !data.examen.conformidad_responsable_ci && (
                    <button type="button" onClick={() => conformidadMut.mutate()} className="rounded-lg bg-emerald-700 px-3 py-1.5 font-bold text-white cursor-pointer">
                      Otorgar conformidad CI
                    </button>
                  )}
                  {data.habilitaConstanciaSuficiencia && (
                    <button
                      type="button"
                      onClick={() => abrirEditorDocucore("CERTIFICADO_IDIOMAS")}
                      className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 font-bold text-blue-800 hover:bg-blue-100 cursor-pointer"
                    >
                      Emitir Constancia / Certificado de Suficiencia (DocuCore)
                    </button>
                  )}
                </div>
              </div>

              {data.examen && (
                <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                  <h3 className="font-bold uppercase text-slate-700">3. Reprogramación Trazable (Sin Cobro Automático)</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="date" value={fechaReprog} onChange={(e) => setFechaReprog(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5" />
                    <input type="time" value={horaReprog} onChange={(e) => setHoraReprog(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5" />
                  </div>
                  <input value={lugarReprog} onChange={(e) => setLugarReprog(e.target.value)} placeholder="Nuevo lugar de evaluación" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                  <input value={motivoReprog} onChange={(e) => setMotivoReprog(e.target.value)} placeholder="Motivo justificado de reprogramación (mín. 5 caracteres)" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                  <button
                    type="button"
                    disabled={reprogramarExamMut.isPending || !fechaReprog || motivoReprog.trim().length < 5}
                    onClick={() => reprogramarExamMut.mutate()}
                    className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                  >
                    Registrar reprogramación (reprogramaciones previas: {data.examen.reprogramaciones_count})
                  </button>
                </div>
              )}

              {data.examen && data.examen.asistencia === "ASISTIO" && (
                <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                  <h3 className="font-bold uppercase text-slate-700">4. Revisión de Resultados (Conserva Nota Original)</h3>
                  {data.examen.nota_original_previa && (
                    <p className="text-[11px] text-indigo-800">
                      Calificación original preservada: <strong>{data.examen.nota_original_previa}</strong>
                    </p>
                  )}
                  <input type="number" step="0.5" min="0" max="20" value={nuevaNotaRev} onChange={(e) => setNuevaNotaRev(e.target.value)} placeholder="Nueva calificación revisada (0–20, opcional si se ratifica)" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                  <textarea rows={2} value={sustentoRev} onChange={(e) => setSustentoRev(e.target.value)} placeholder="Sustento formal de la revisión de resultado (mín. 10 caracteres)" className="w-full rounded border border-slate-300 px-2.5 py-1.5" />
                  <button
                    type="button"
                    disabled={revisionResultadoMut.isPending || sustentoRev.trim().length < 10}
                    onClick={() => revisionResultadoMut.mutate()}
                    className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 font-bold text-indigo-900 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                  >
                    Registrar revisión de resultado
                  </button>
                </div>
              )}
            </div>
          )}

          {data.historialExamen && data.historialExamen.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
              <h4 className="font-bold uppercase text-slate-600 text-[11px]">Historial trazable del Examen de Suficiencia</h4>
              <ul className="space-y-1 text-[11px] text-slate-700">
                {data.historialExamen.map((h) => (
                  <li key={h.historial_id}>
                    <strong>{h.evento}</strong> — {new Date(h.creado_en).toLocaleString("es-PE")}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
