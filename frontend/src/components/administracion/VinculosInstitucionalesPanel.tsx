import { useState, type FormEvent } from "react";
import { useAuthStore } from "../../stores/authStore";
import { useCatalogosOperativosQuery } from "../../services/asignacionesService";
import {
  useIdentidadInstitucionalQuery,
  useRegistrarVinculoMutation,
  useVerificarEvidenciaMutation,
  useValidarVinculoMutation,
  useCambiarEstadoVinculoMutation,
} from "../../services/adminUsuariosService";
import { ApiHttpError } from "../../types/api";
import type {
  FuenteValidacionVinculo,
  ModalidadPracticaInterna,
  TipoMembresiaInstitucion,
  TipoVinculoInstitucional,
  VinculoInstitucional,
} from "../../types/usuarioAdmin";

const TIPOS_VINCULO_OPCIONES: Array<{ valor: TipoVinculoInstitucional; label: string }> = [
  { valor: "ESTUDIANTE", label: "Estudiante matriculado" },
  { valor: "EGRESADO", label: "Egresado (validación académica SEC, sin casillero automático)" },
  { valor: "TITULADO", label: "Titulado (validación académica SEC, sin casillero automático)" },
  { valor: "DOCENTE_NOMBRADO", label: "Docente nombrado" },
  { valor: "DOCENTE_CONTRATADO", label: "Docente contratado (con fecha fin)" },
  { valor: "ADMINISTRATIVO", label: "Personal administrativo" },
  { valor: "DIRECTIVO", label: "Directivo" },
  { valor: "PRACTICANTE_INTERNO", label: "Practicante interno (modalidad académica o administrativa)" },
];

const FUENTES_VALIDACION_OPCIONES: Array<{ valor: FuenteValidacionVinculo; label: string }> = [
  { valor: "SECRETARIA_ACADEMICA", label: "Secretaría Académica" },
  { valor: "RRHH_ADMINISTRACION", label: "RR.HH. / Administración" },
  { valor: "DIRECCION_GENERAL", label: "Dirección General" },
  { valor: "NOMINA_INSTITUCIONAL", label: "Nómina / Padrón institucional" },
  { valor: "VERIFICACION_PRESENCIAL", label: "Verificación presencial documentada" },
];

const PROGRAMAS_OPCIONES = [
  "AOT", "ASAD", "CONT", "CCIV", "DSI", "EIND", "ENF", "GAD", "MFOR", "MAUT", "PAGR",
];

function etiquetaMembresia(tipo?: TipoMembresiaInstitucion): { texto: string; clase: string } {
  if (tipo === "INTERNO_VALIDADO") {
    return { texto: "Interno validado", clase: "bg-emerald-50 text-emerald-700 border-emerald-200" };
  }
  if (tipo === "EXTERNO_PORTAL") {
    return { texto: "Externo portal", clase: "bg-sky-50 text-sky-700 border-sky-200" };
  }
  return { texto: "Sin clasificar (sin validación interna)", clase: "bg-amber-50 text-amber-800 border-amber-200" };
}

function extraerMensajeError(err: unknown, respaldo: string): string {
  if (err instanceof ApiHttpError) {
    return err.problemDetails.detail || err.problemDetails.title || respaldo;
  }
  if (err instanceof Error && err.message) return err.message;
  return respaldo;
}

export default function VinculosInstitucionalesPanel({ usuarioId }: { usuarioId: string }) {
  const usuarioAutenticado = useAuthStore((s) => s.usuario);
  const puedeValidarVinculos =
    !usuarioAutenticado ||
    (Array.isArray(usuarioAutenticado.permisos) &&
      usuarioAutenticado.permisos.some((p) => p?.codigo === "IDENTIDAD_VINCULO_VALIDAR"));
  const { data, isLoading, error } = useIdentidadInstitucionalQuery(usuarioId);
  const registrarMutation = useRegistrarVinculoMutation();
  const verificarEvidenciaMutation = useVerificarEvidenciaMutation();
  const validarMutation = useValidarVinculoMutation();
  const estadoMutation = useCambiarEstadoVinculoMutation();

  const [tipoVinculo, setTipoVinculo] = useState<TipoVinculoInstitucional>("ESTUDIANTE");
  const [programaCodigo, setProgramaCodigo] = useState("");
  const [codigoMatricula, setCodigoMatricula] = useState("");
  const [fechaInicio, setFechaInicio] = useState(() => new Date().toISOString().slice(0, 10));
  const [fechaFin, setFechaFin] = useState("");
  const [modalidadPractica, setModalidadPractica] = useState<ModalidadPracticaInterna>("ACADEMICA");
  const [areaReceptoraId, setAreaReceptoraId] = useState("");
  const [supervisorId, setSupervisorId] = useState("");
  const [observaciones, setObservaciones] = useState("");
  const { data: catalogosOperativos } = useCatalogosOperativosQuery(tipoVinculo === "PRACTICANTE_INTERNO");

  const [verificandoId, setVerificandoId] = useState<string | null>(null);
  const [evidenciaReferencia, setEvidenciaReferencia] = useState("");

  const [validandoId, setValidandoId] = useState<string | null>(null);
  const [fuenteValidacion, setFuenteValidacion] = useState<FuenteValidacionVinculo>("SECRETARIA_ACADEMICA");
  const [documentoSustento, setDocumentoSustento] = useState("");

  const [cesandoId, setCesandoId] = useState<string | null>(null);
  const [nuevoEstadoCese, setNuevoEstadoCese] = useState<"SUSPENDIDO" | "CESADO">("SUSPENDIDO");
  const [motivoCese, setMotivoCese] = useState("");

  const [feedback, setFeedback] = useState("");
  const [feedbackError, setFeedbackError] = useState("");

  const badge = etiquetaMembresia(data?.tipoMembresia);

  async function manejarVerificarEvidencia(v: VinculoInstitucional) {
    setFeedback("");
    setFeedbackError("");
    if (evidenciaReferencia.trim().length < 5) {
      setFeedbackError("Indique la referencia de evidencia verificada (mínimo 5 caracteres).");
      return;
    }
    try {
      await verificarEvidenciaMutation.mutateAsync({
        id: usuarioId,
        vinculoId: v.vinculoId,
        dto: { evidenciaReferencia: evidenciaReferencia.trim() },
      });
      setVerificandoId(null);
      setEvidenciaReferencia("");
      setFeedback("Evidencia verificada en bitácora (el vínculo permanece pendiente hasta validación con autoridad institucional).");
    } catch (err) {
      setFeedbackError(extraerMensajeError(err, "No se pudo registrar la verificación de evidencia."));
    }
  }

  async function manejarRegistro(e: FormEvent) {
    e.preventDefault();
    setFeedback("");
    setFeedbackError("");
    if (tipoVinculo === "DOCENTE_CONTRATADO" && !fechaFin) {
      setFeedbackError("Un docente contratado requiere fecha fin contractual obligatoria.");
      return;
    }
    if (tipoVinculo === "PRACTICANTE_INTERNO") {
      if (!fechaInicio || !fechaFin) {
        setFeedbackError("Un practicante interno requiere fecha de inicio y fecha de finalización obligatorias.");
        return;
      }
      if (!areaReceptoraId || !supervisorId) {
        setFeedbackError("Seleccione área receptora y supervisor/responsable para la práctica interna.");
        return;
      }
    }
    try {
      await registrarMutation.mutateAsync({
        id: usuarioId,
        dto: {
          tipoVinculo,
          programaCodigo: programaCodigo || null,
          codigoMatriculaOModular: codigoMatricula.trim() || null,
          ...(tipoVinculo === "PRACTICANTE_INTERNO" && fechaInicio
            ? { fechaInicio: new Date(`${fechaInicio}T00:00:00Z`).toISOString() }
            : {}),
          fechaFin: fechaFin ? new Date(`${fechaFin}T23:59:59Z`).toISOString() : null,
          ...(tipoVinculo === "PRACTICANTE_INTERNO"
            ? { modalidadPractica, areaReceptoraId, supervisorId }
            : {}),
          observaciones: observaciones.trim() || null,
        },
      });
      setProgramaCodigo("");
      setCodigoMatricula("");
      setFechaFin("");
      setAreaReceptoraId("");
      setSupervisorId("");
      setObservaciones("");
      setFeedback("Vínculo registrado en estado PENDIENTE_VALIDACION.");
    } catch (err) {
      setFeedbackError(extraerMensajeError(err, "No se pudo registrar el vínculo institucional."));
    }
  }

  async function manejarValidacion(v: VinculoInstitucional) {
    setFeedback("");
    setFeedbackError("");
    if (documentoSustento.trim().length < 5) {
      setFeedbackError("Indique el documento sustento (mínimo 5 caracteres).");
      return;
    }
    try {
      await validarMutation.mutateAsync({
        id: usuarioId,
        vinculoId: v.vinculoId,
        dto: {
          fuenteValidacion,
          documentoSustento: documentoSustento.trim(),
        },
      });
      setValidandoId(null);
      setDocumentoSustento("");
      setFeedback("Vínculo validado formalmente en estado ACTIVO y membresía actualizada a INTERNO_VALIDADO.");
    } catch (err) {
      setFeedbackError(extraerMensajeError(err, "No se pudo validar el vínculo."));
    }
  }

  async function manejarCambioEstado(v: VinculoInstitucional) {
    setFeedback("");
    setFeedbackError("");
    if (motivoCese.trim().length < 5) {
      setFeedbackError("Indique el motivo institucional (mínimo 5 caracteres).");
      return;
    }
    try {
      await estadoMutation.mutateAsync({
        id: usuarioId,
        vinculoId: v.vinculoId,
        dto: {
          estado: nuevoEstadoCese,
          motivoCese: motivoCese.trim(),
        },
      });
      setCesandoId(null);
      setMotivoCese("");
      setFeedback(`Vínculo actualizado a ${nuevoEstadoCese} con revocación inmediata de sesiones.`);
    } catch (err) {
      setFeedbackError(extraerMensajeError(err, "No se pudo actualizar el estado del vínculo."));
    }
  }

  return (
    <section className="mt-6 border-t border-slate-200 pt-5" aria-label="Identidad y vínculos institucionales">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h4 className="text-sm font-bold uppercase tracking-wider text-slate-800">
            Identidad y Vínculos Institucionales
          </h4>
          <p className="text-xs text-slate-600">
            La validación interna nunca se asigna por defecto. Los postulantes operan como ciudadanos externos sin vínculo ni evolución automática.
          </p>
          {data?.idPersona && (
            <p className="mt-1 text-[11px] font-mono text-slate-500">
              Persona: {data.idPersona} · {data.tieneCuenta ? "Con cuenta de acceso" : "Persona sin cuenta aún"}
            </p>
          )}
        </div>
        <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.clase}`}>
          {badge.texto}
        </span>
      </div>

      {isLoading && <p className="text-xs text-slate-500">Consultando identidad institucional…</p>}
      {error && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2 mb-3">
          {extraerMensajeError(error, "No se pudo consultar la identidad institucional.")}
        </p>
      )}

      {data && !data.esquemaMigrado && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2.5 mb-3">
          Migración 41 pendiente de aplicación en PostgreSQL: el alta y validación persistente de vínculos requiere aplicar `backend/migraciones/pendientes/41_sigd_auth_vinculo_institucional.sql` cuando sea autorizada.
        </p>
      )}
      {data && data.esquemaMigrado && data.modeloActivado === false && (
        <p className="text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded p-2.5 mb-3">
          Esquema M41/M48 activo: la Casilla Electrónica exige siempre un vínculo interno ACTIVO validado; la restricción global de contextos por vínculo (<code>SIGD_IDENTIDAD_MODELO_ACTIVO</code>) permanece desactivada hasta ratificación institucional.
        </p>
      )}
      <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded p-2 mb-3">
        Separación de autoridad: administrar cuentas (<code>ADMIN_USUARIOS</code>) registra solicitudes pendientes y verifica evidencia; la validación y el cese definitivos están reservados a la autoridad competente con facultad <code>IDENTIDAD_VINCULO_VALIDAR</code> (bandeja <code>/validacion-vinculos</code>).
      </p>

      {feedback && (
        <p role="status" className="mb-3 rounded border border-emerald-200 bg-emerald-50 p-2 text-xs font-medium text-emerald-800">
          {feedback}
        </p>
      )}
      {feedbackError && (
        <p role="alert" className="mb-3 rounded border border-red-200 bg-red-50 p-2 text-xs font-medium text-red-700">
          {feedbackError}
        </p>
      )}

      {data && data.vinculos.length > 0 && (
        <div className="space-y-2 mb-4">
          {data.vinculos.map((v) => (
            <div key={v.vinculoId} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-800">{v.tipoVinculo}</span>
                  {v.modalidadPractica && (
                    <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800 border border-indigo-200">
                      {v.modalidadPractica}
                    </span>
                  )}
                  {v.programaCodigo && <span className="ml-1.5 text-slate-600">({v.programaCodigo})</span>}
                  <span className="ml-2 rounded bg-white px-2 py-0.5 border border-slate-300 font-semibold">
                    {v.estado}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(v.estado === "PENDIENTE_VALIDACION" || v.estado === "SUSPENDIDO") && (
                    <button
                      type="button"
                      onClick={() => { setVerificandoId(v.vinculoId); setValidandoId(null); setCesandoId(null); }}
                      className="rounded border border-sky-300 bg-white px-2.5 py-1 font-semibold text-sky-700 hover:bg-sky-50"
                    >
                      Verificar evidencia
                    </button>
                  )}
                  {puedeValidarVinculos && (v.estado === "PENDIENTE_VALIDACION" || v.estado === "SUSPENDIDO") && (
                    <button
                      type="button"
                      onClick={() => { setValidandoId(v.vinculoId); setVerificandoId(null); setCesandoId(null); }}
                      className="rounded border border-emerald-300 bg-white px-2.5 py-1 font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      Validar vínculo
                    </button>
                  )}
                  {puedeValidarVinculos && (v.estado === "ACTIVO" || v.estado === "PENDIENTE_VALIDACION" || v.estado === "SUSPENDIDO") && (
                    <button
                      type="button"
                      onClick={() => { setCesandoId(v.vinculoId); setValidandoId(null); setVerificandoId(null); }}
                      className="rounded border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      Suspender / Cesar
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-1 text-slate-600">
                Inicio: {v.fechaInicio.slice(0, 10)}
                {v.fechaFin ? ` · Fin: ${v.fechaFin.slice(0, 10)}` : ""}
                {v.evidenciaVerificada ? ` · Evidencia verificada: ${v.evidenciaReferencia ?? "Sí"}` : " · Evidencia pendiente"}
                {v.fuenteValidacion ? ` · Fuente: ${v.fuenteValidacion}` : ""}
                {v.documentoSustento ? ` · Sustento: ${v.documentoSustento}` : ""}
                {v.motivoCese ? ` · Motivo cese: ${v.motivoCese}` : ""}
              </div>

              {verificandoId === v.vinculoId && (
                <div className="mt-2 flex flex-col gap-2 border-t border-slate-200 pt-2 sm:flex-row">
                  <input
                    aria-label="Referencia de evidencia verificada"
                    type="text"
                    value={evidenciaReferencia}
                    onChange={(e) => setEvidenciaReferencia(e.target.value)}
                    placeholder="Ej. Constancia / Acta verificada en archivo"
                    className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void manejarVerificarEvidencia(v)}
                    disabled={verificarEvidenciaMutation.isPending}
                    className="rounded bg-sky-700 px-3 py-1.5 font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
                  >
                    Guardar evidencia
                  </button>
                </div>
              )}

              {validandoId === v.vinculoId && (
                <div className="mt-2 flex flex-col gap-2 border-t border-slate-200 pt-2 sm:flex-row">
                  <select
                    aria-label="Fuente de validación"
                    value={fuenteValidacion}
                    onChange={(e) => setFuenteValidacion(e.target.value as FuenteValidacionVinculo)}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    {FUENTES_VALIDACION_OPCIONES.map((op) => (
                      <option key={op.valor} value={op.valor}>{op.label}</option>
                    ))}
                  </select>
                  <input
                    aria-label="Documento sustento de validación"
                    type="text"
                    value={documentoSustento}
                    onChange={(e) => setDocumentoSustento(e.target.value)}
                    placeholder="Ej. RD N° 012-2026 / Nómina 2026-I"
                    className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void manejarValidacion(v)}
                    disabled={validarMutation.isPending}
                    className="rounded bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Confirmar validación
                  </button>
                </div>
              )}

              {cesandoId === v.vinculoId && (
                <div className="mt-2 flex flex-col gap-2 border-t border-slate-200 pt-2 sm:flex-row">
                  <select
                    aria-label="Nuevo estado de vínculo"
                    value={nuevoEstadoCese}
                    onChange={(e) => setNuevoEstadoCese(e.target.value as "SUSPENDIDO" | "CESADO")}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="SUSPENDIDO">Suspender</option>
                    <option value="CESADO">Cesar definitivamente</option>
                  </select>
                  <input
                    aria-label="Motivo de suspensión o cese"
                    type="text"
                    value={motivoCese}
                    onChange={(e) => setMotivoCese(e.target.value)}
                    placeholder="Motivo documentado del cese o suspensión"
                    className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void manejarCambioEstado(v)}
                    disabled={estadoMutation.isPending}
                    className="rounded bg-rose-700 px-3 py-1.5 font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    Aplicar estado
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <form onSubmit={(e) => void manejarRegistro(e)} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2">
        <div>
          <label htmlFor="vinculo-tipo" className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
            Tipo de vínculo institucional
          </label>
          <select
            id="vinculo-tipo"
            value={tipoVinculo}
            onChange={(e) => setTipoVinculo(e.target.value as TipoVinculoInstitucional)}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            {TIPOS_VINCULO_OPCIONES.map((op) => (
              <option key={op.valor} value={op.valor}>{op.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="vinculo-programa" className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
            Programa (opcional)
          </label>
          <select
            id="vinculo-programa"
            value={programaCodigo}
            onChange={(e) => setProgramaCodigo(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Sin programa específico</option>
            {PROGRAMAS_OPCIONES.map((cod) => (
              <option key={cod} value={cod}>{cod}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="vinculo-codigo" className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
            Código matrícula / modular (opcional)
          </label>
          <input
            id="vinculo-codigo"
            type="text"
            value={codigoMatricula}
            onChange={(e) => setCodigoMatricula(e.target.value)}
            placeholder="Opcional"
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
        </div>

        <div>
          <label htmlFor="vinculo-fecha-fin" className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
            Fecha fin {(tipoVinculo === "DOCENTE_CONTRATADO" || tipoVinculo === "PRACTICANTE_INTERNO") ? "(obligatoria)" : "(opcional)"}
          </label>
          <input
            id="vinculo-fecha-fin"
            type="date"
            value={fechaFin}
            required={tipoVinculo === "DOCENTE_CONTRATADO" || tipoVinculo === "PRACTICANTE_INTERNO"}
            onChange={(e) => setFechaFin(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
        </div>

        {tipoVinculo === "PRACTICANTE_INTERNO" && (
          <>
            <div>
              <label htmlFor="vinculo-fecha-inicio" className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
                Fecha inicio (obligatoria)
              </label>
              <input
                id="vinculo-fecha-inicio"
                type="date"
                value={fechaInicio}
                required
                onChange={(e) => setFechaInicio(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="vinculo-modalidad-practica" className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
                Modalidad de práctica interna (obligatoria)
              </label>
              <select
                id="vinculo-modalidad-practica"
                value={modalidadPractica}
                onChange={(e) => setModalidadPractica(e.target.value as ModalidadPracticaInterna)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ACADEMICA">Práctica académica (valida SEC)</option>
                <option value="ADMINISTRATIVA">Práctica administrativa (valida PER / ADM)</option>
              </select>
            </div>
            <div>
              <label htmlFor="vinculo-area-receptora" className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
                Área receptora (obligatoria)
              </label>
              <select
                id="vinculo-area-receptora"
                value={areaReceptoraId}
                required
                onChange={(e) => setAreaReceptoraId(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Seleccionar área receptora…</option>
                {(catalogosOperativos?.areas ?? []).map((a) => (
                  <option key={a.id} value={a.id}>{a.codigo} — {a.nombre}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="vinculo-supervisor" className="block text-[11px] font-bold uppercase text-slate-700 mb-1">
                Responsable / supervisor de práctica (obligatorio)
              </label>
              <select
                id="vinculo-supervisor"
                value={supervisorId}
                required
                onChange={(e) => setSupervisorId(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Seleccionar responsable / supervisor…</option>
                {(catalogosOperativos?.supervisoresHabilitados ?? catalogosOperativos?.personas ?? []).map((p) => (
                  <option key={p.id} value={p.id}>{p.nombreCompleto} ({p.username})</option>
                ))}
              </select>
            </div>
          </>
        )}

        <div className="sm:col-span-2">
          <input
            aria-label="Observaciones del vínculo"
            type="text"
            value={observaciones}
            onChange={(e) => setObservaciones(e.target.value)}
            placeholder="Observación breve de registro (se crea en PENDIENTE_VALIDACION)"
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="sm:col-span-2 flex justify-end">
          <button
            type="submit"
            disabled={registrarMutation.isPending}
            className="rounded-lg border border-blue-700 bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {registrarMutation.isPending ? "Registrando…" : "Registrar vínculo pendiente"}
          </button>
        </div>
      </form>
    </section>
  );
}
