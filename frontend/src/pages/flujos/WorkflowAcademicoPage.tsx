import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import AcademicWorkflowStepper from "../../components/flujos/AcademicWorkflowStepper";
import BuscadorExpedientes from "../../components/flujos/BuscadorExpedientes";
import StageDetailCard from "../../components/flujos/StageDetailCard";
import { useWorkflowAcademico } from "../../hooks/useWorkflowAcademico";
import type { EstadoTramite } from "../../types/workflowAcademico";
import { ETIQUETA_ESTADO_TRAMITE } from "../../types/workflowAcademico";
import { diasHabilesEntre } from "../../utils/diasHabiles";

const ESTILOS_INSIGNIA_TRAMITE: Record<EstadoTramite, string> = {
  BORRADOR: "border-slate-200 bg-slate-100 text-slate-600",
  REGISTRADO: "border-blue-200 bg-blue-50 text-blue-700",
  EN_TRAMITE: "border-indigo-200 bg-indigo-50 text-indigo-700",
  EN_REVISION: "border-purple-200 bg-purple-50 text-purple-700",
  OBSERVADO: "border-amber-200 bg-amber-50 text-amber-700",
  SUBSANADO: "border-cyan-200 bg-cyan-50 text-cyan-700",
  APROBADO: "border-emerald-200 bg-emerald-50 text-emerald-700",
  PARA_FIRMA: "border-rose-200 bg-rose-50 text-rose-700",
  RESUELTO: "border-emerald-200 bg-emerald-50 text-emerald-700",
  ANULADO: "border-red-200 bg-red-50 text-red-700",
};

function formatoFecha(fecha: string): string {
  const fechaLocal = new Date(fecha);
  if (Number.isNaN(fechaLocal.getTime())) return fecha;
  return new Intl.DateTimeFormat("es-PE", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "America/Lima",
  }).format(fechaLocal);
}

function esNoEncontrado(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = (error as { problemDetails?: { status?: number } })
    .problemDetails?.status;
  return status === 404;
}

function mensajeError(error: unknown): string {
  if (!error) return "Ocurrió un error inesperado.";
  if (typeof error === "object") {
    const detail = (error as { problemDetails?: { detail?: string } })
      .problemDetails?.detail;
    if (typeof detail === "string" && detail) return detail;
    const message = (error as { message?: string }).message;
    if (typeof message === "string" && message) return message;
  }
  return "Ocurrió un error inesperado.";
}

const PROCEDIMIENTOS = [
  { value: "PROC-ACA-01", label: "PROC-ACA-01 · Titulación de Egresado" },
  { value: "PROC-ACA-02", label: "PROC-ACA-02 · Obtención de Grado Académico" },
  { value: "PROC-ACA-03", label: "PROC-ACA-03 · Convalidación de Estudios" },
  { value: "PROC-ACA-05", label: "PROC-ACA-05 · Certificación de Estudios" },
  { value: "PROC-ADM-04", label: "PROC-ADM-04 · Trámite Académico-Administrativo" },
] as const;

export default function WorkflowAcademicoPage() {
  const [ahora, setAhora] = useState(() => Date.now());
  const [mostrarGestion, setMostrarGestion] = useState(false);
  const [cutImportar, setCutImportar] = useState("");
  const [programaImportar, setProgramaImportar] = useState("");
  const [errorGestion, setErrorGestion] = useState<string | null>(null);

  const [nuevo, setNuevo] = useState({
    cut: "",
    codigoProcedimiento: "PROC-ACA-01" as (typeof PROCEDIMIENTOS)[number]["value"],
    nombreTramite: "",
    programa: "",
    numeroDocumento: "",
    nombres: "",
    apellidos: "",
    correoElectronico: "",
  });

  useEffect(() => {
    const interval = window.setInterval(() => setAhora(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const {
    workflow,
    etapas,
    estado,
    errorFsm,
    requisitosPendientesEtapaActual,
    expedientesDisponibles,
    puedeTomar,
    puedeAprobar,
    puedeDerivar,
    puedeObservar,
    puedeSubsanar,
    puedeReanudar,
    puedeFirmar,
    puedeAnular,
    conectado,
    backendDisponible,
    cargandoRemoto,
    cargandoLista,
    enviandoTransicion,
    creandoExpediente,
    importandoExpediente,
    errorRemoto,
    errorLista,
    tomarEnRevision,
    cargarExpediente,
    cargarExpedientePorCut,
    crearExpediente,
    importarExpediente,
    aprobarEtapaActual,
    derivarEtapaActual,
    observarEtapaActual,
    subsanar,
    reanudarRevision,
    firmarDocumento,
    anularTramite,
    marcarRequisito,
  } = useWorkflowAcademico();

  const diasConsumidos = useMemo(
    () =>
      workflow
        ? diasHabilesEntre(workflow.fechaRegistro, new Date(ahora).toISOString())
        : 0,
    [ahora, workflow],
  );

  const consumo =
    workflow && workflow.slaDiasTotales > 0
      ? (diasConsumidos / workflow.slaDiasTotales) * 100
      : 0;

  const semaforoClase =
    estado === "RESUELTO" || estado === "ANULADO"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : consumo < 60
        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
        : consumo <= 85
          ? "border-amber-200 bg-amber-50 text-amber-700"
          : "border-red-200 bg-red-50 text-red-700";

  const semaforoTexto =
    estado === "RESUELTO"
      ? "Culminado"
      : estado === "ANULADO"
        ? "Anulado"
        : consumo < 60
          ? `En plazo (${diasConsumidos}/${workflow?.slaDiasTotales ?? 0} d hábiles)`
          : consumo <= 85
            ? `Próximo a vencer (${diasConsumidos}/${workflow?.slaDiasTotales ?? 0} d hábiles)`
            : `Vencido / riesgo (${diasConsumidos}/${workflow?.slaDiasTotales ?? 0} d hábiles)`;

  const observacion = requisitosPendientesEtapaActual.length
    ? `Omisión formal detectada: faltan ${requisitosPendientesEtapaActual.join("; ")}. Plazo perentorio de subsanación de 10 días hábiles (Art. 136 del TUO de la Ley N° 27444).`
    : "Omisión formal detectada. Plazo perentorio de subsanación de 10 días hábiles (Art. 136 del TUO de la Ley N° 27444).";

  const acciones = [
    {
      etiqueta: "Tomar en revisión",
      habilitada: puedeTomar && !enviandoTransicion,
      onClick: () => tomarEnRevision(),
      clases: "bg-blue-700 hover:bg-blue-800 text-white",
    },
    {
      etiqueta: "Aprobar etapa",
      habilitada: puedeAprobar && !enviandoTransicion,
      onClick: () => aprobarEtapaActual(),
      clases: "bg-blue-700 hover:bg-blue-800 text-white",
    },
    {
      etiqueta: "Derivar etapa",
      habilitada: puedeDerivar && !enviandoTransicion,
      onClick: () => derivarEtapaActual(),
      clases: "bg-blue-700 hover:bg-blue-800 text-white",
    },
    {
      etiqueta: "Observar",
      habilitada: puedeObservar && !enviandoTransicion,
      onClick: () => observarEtapaActual(observacion),
      clases: "bg-amber-500 hover:bg-amber-600 text-white",
    },
    {
      etiqueta: "Registrar subsanación",
      habilitada: puedeSubsanar && !enviandoTransicion,
      onClick: () => subsanar(),
      clases: "bg-blue-700 hover:bg-blue-800 text-white",
    },
    {
      etiqueta: "Reanudar revisión",
      habilitada: puedeReanudar && !enviandoTransicion,
      onClick: () => reanudarRevision(),
      clases: "bg-blue-700 hover:bg-blue-800 text-white",
    },
    {
      etiqueta: "Firmar documento (PAdES-BES)",
      habilitada: puedeFirmar && !enviandoTransicion,
      onClick: () => {
        void firmarDocumento();
      },
      clases: "bg-emerald-700 hover:bg-emerald-800 text-white",
    },
  ];

  const sinSeleccion = !workflow && !cargandoRemoto;
  const noEncontrado = sinSeleccion && esNoEncontrado(errorRemoto);

  const manejarImportar = async () => {
    const cut = cutImportar.trim();
    if (!cut) {
      setErrorGestion("Ingrese el CUT del expediente a importar.");
      return;
    }
    setErrorGestion(null);
    try {
      await importarExpediente({
        cut,
        programa: programaImportar.trim() || undefined,
      });
      setCutImportar("");
      setProgramaImportar("");
    } catch (e) {
      setErrorGestion(mensajeError(e));
    }
  };

  const manejarCrear = async () => {
    if (
      !nuevo.nombreTramite.trim() ||
      !nuevo.programa.trim() ||
      !nuevo.numeroDocumento.trim() ||
      !nuevo.nombres.trim() ||
      !nuevo.apellidos.trim()
    ) {
      setErrorGestion(
        "Complete trámite, programa, DNI/n.° documento, nombres y apellidos.",
      );
      return;
    }
    setErrorGestion(null);
    try {
      await crearExpediente({
        cut: nuevo.cut.trim() || undefined,
        codigoProcedimiento: nuevo.codigoProcedimiento,
        nombreTramite: nuevo.nombreTramite.trim(),
        programa: nuevo.programa.trim(),
        solicitante: {
          numeroDocumento: nuevo.numeroDocumento.trim(),
          nombres: nuevo.nombres.trim(),
          apellidos: nuevo.apellidos.trim(),
          correoElectronico: nuevo.correoElectronico.trim() || undefined,
        },
      });
      setNuevo({
        cut: "",
        codigoProcedimiento: "PROC-ACA-01",
        nombreTramite: "",
        programa: "",
        numeroDocumento: "",
        nombres: "",
        apellidos: "",
        correoElectronico: "",
      });
    } catch (e) {
      setErrorGestion(mensajeError(e));
    }
  };

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-6 py-5">
          <Link
            to="/"
            className="mb-4 mr-3 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            ← Volver al inicio
          </Link>
          <Link
            to="/flujo-validez-legal"
            className="mb-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            ← Volver al módulo
          </Link>
          <p className="text-sm font-bold text-blue-700">
            ENT-M04-01 · Adriano David Espinoza Ramírez
          </p>
          <h1 className="text-2xl font-bold">
            Visualizador de Workflows Académicos de 5 Etapas
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Máquina de Estados Finitos (FSM) de 10 estados · Expedientes
            Académicos (titulación, grados, certificaciones, convalidaciones y
            trabajos de investigación).
          </p>
          {workflow && (
            <p className="mt-2 inline-flex flex-wrap items-center gap-2 text-xs">
              <span
                data-testid="numero-expediente"
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1 font-bold text-slate-700"
              >
                N.° expediente: {workflow.idTramite}
              </span>
              <span
                data-testid="cut-expediente"
                className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 font-mono font-bold text-blue-700"
              >
                CUT: {workflow.cut}
              </span>
            </p>
          )}
          <p className="mt-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
                backendDisponible
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-slate-200 bg-slate-100 text-slate-500"
              }`}
              title={
                backendDisponible
                  ? "El módulo consume y persiste workflows en /api/v1/flujos/titulacion"
                  : "Sin backend disponible: no se puede crear/importar ni sincronizar workflows"
              }
            >
              <span
                className={`h-2 w-2 rounded-full ${backendDisponible ? "bg-emerald-500" : "bg-slate-400"}`}
                aria-hidden="true"
              />
              {backendDisponible
                ? conectado
                  ? "FSM backend conectada"
                  : "Backend de titulación disponible"
                : "Backend no disponible"}
            </span>
          </p>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-6 py-8">
        <BuscadorExpedientes
          expedientes={expedientesDisponibles}
          expedienteActualId={workflow?.idTramite ?? null}
          onSeleccionar={cargarExpediente}
          onCargarPorCut={cargarExpedientePorCut}
        />

        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">
                Registrar o importar expediente académico
              </h2>
              <p className="text-sm text-slate-500">
                Cree un expediente en este módulo o impórtelo desde el sistema
                (Ventanilla/Mesa de Partes) por CUT para que aparezca en el
                buscador y pueda gestionarse con la FSM.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setMostrarGestion((v) => !v);
                setErrorGestion(null);
              }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              {mostrarGestion ? "Ocultar" : "Nuevo / Importar"}
            </button>
          </div>

          {mostrarGestion && (
            <div className="mt-4 grid gap-5 lg:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-4">
                <h3 className="font-bold">Importar expediente existente (por CUT)</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Vincula un expediente ya creado en Ventanilla o Mesa de Partes
                  al workflow académico.
                </p>
                <label className="mt-3 block text-sm">
                  <span className="font-semibold">CUT</span>
                  <input
                    value={cutImportar}
                    onChange={(e) => setCutImportar(e.target.value)}
                    placeholder="Ej. EXP-2026-000001"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                <label className="mt-3 block text-sm">
                  <span className="font-semibold">Programa (opcional)</span>
                  <input
                    value={programaImportar}
                    onChange={(e) => setProgramaImportar(e.target.value)}
                    placeholder="Ej. Enfermería Técnica"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void manejarImportar()}
                  disabled={!backendDisponible || importandoExpediente}
                  className="mt-4 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {importandoExpediente ? "Importando…" : "Importar al workflow"}
                </button>
              </div>

              <div className="rounded-lg border border-slate-200 p-4">
                <h3 className="font-bold">Registrar nuevo expediente académico</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="block text-sm sm:col-span-2">
                    <span className="font-semibold">Procedimiento</span>
                    <select
                      value={nuevo.codigoProcedimiento}
                      onChange={(e) =>
                        setNuevo((n) => ({
                          ...n,
                          codigoProcedimiento: e.target
                            .value as (typeof PROCEDIMIENTOS)[number]["value"],
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      {PROCEDIMIENTOS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm sm:col-span-2">
                    <span className="font-semibold">Nombre del trámite</span>
                    <input
                      value={nuevo.nombreTramite}
                      onChange={(e) =>
                        setNuevo((n) => ({ ...n, nombreTramite: e.target.value }))
                      }
                      placeholder="Ej. Titulación de Egresado"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-semibold">CUT (opcional)</span>
                    <input
                      value={nuevo.cut}
                      onChange={(e) =>
                        setNuevo((n) => ({ ...n, cut: e.target.value }))
                      }
                      placeholder="Se genera si se omite"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-semibold">Programa</span>
                    <input
                      value={nuevo.programa}
                      onChange={(e) =>
                        setNuevo((n) => ({ ...n, programa: e.target.value }))
                      }
                      placeholder="Ej. Contabilidad"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-semibold">DNI / N.° documento</span>
                    <input
                      value={nuevo.numeroDocumento}
                      onChange={(e) =>
                        setNuevo((n) => ({
                          ...n,
                          numeroDocumento: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-semibold">Correo (opcional)</span>
                    <input
                      value={nuevo.correoElectronico}
                      onChange={(e) =>
                        setNuevo((n) => ({
                          ...n,
                          correoElectronico: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-semibold">Nombres</span>
                    <input
                      value={nuevo.nombres}
                      onChange={(e) =>
                        setNuevo((n) => ({ ...n, nombres: e.target.value }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-semibold">Apellidos</span>
                    <input
                      value={nuevo.apellidos}
                      onChange={(e) =>
                        setNuevo((n) => ({ ...n, apellidos: e.target.value }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => void manejarCrear()}
                  disabled={!backendDisponible || creandoExpediente}
                  className="mt-4 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {creandoExpediente ? "Registrando…" : "Registrar expediente"}
                </button>
              </div>
            </div>
          )}

          {!backendDisponible && (
            <p className="mt-3 text-sm text-amber-700">
              El backend de titulación no está disponible; no es posible
              registrar, importar ni sincronizar expedientes.
            </p>
          )}
          {errorGestion && (
            <p role="alert" className="mt-3 text-sm text-red-700">
              {errorGestion}
            </p>
          )}
          {Boolean(errorLista) && (
            <p className="mt-2 text-xs text-red-700">
              No fue posible cargar la lista de expedientes: {mensajeError(errorLista)}
            </p>
          )}
        </section>

        {cargandoLista && expedientesDisponibles.length === 0 && (
          <p className="mb-4 text-sm text-slate-500" role="status">
            Cargando expedientes del módulo…
          </p>
        )}

        {cargandoRemoto && !workflow && (
          <p
            role="status"
            className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500"
          >
            Cargando expediente desde el backend…
          </p>
        )}

        {sinSeleccion && (
          <div
            role="status"
            className={`rounded-xl border p-6 text-sm ${
              noEncontrado
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-slate-200 bg-white text-slate-600"
            }`}
          >
            {noEncontrado
              ? "No se encontró el expediente solicitado. Verifique el N.°/CUT o impórtelo desde el sistema."
              : "Busque y cargue un expediente, o regístrelo/impórtelo para que aparezca en el buscador."}
            {Boolean(errorRemoto) && !noEncontrado && (
              <p className="mt-1 text-xs text-red-700">
                No fue posible consultar el expediente: {mensajeError(errorRemoto)}
              </p>
            )}
          </div>
        )}

        {workflow && estado && (
          <>
            <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                  Expediente
                </p>
                <p className="mt-1 text-lg font-bold" data-testid="expediente-cut">
                  {workflow.cut}
                </p>
                <p className="text-xs font-semibold text-slate-600">
                  N.° expediente: {workflow.idTramite} · {workflow.codigoProcedimiento}
                </p>
                <p className="text-xs text-slate-500">{workflow.nombreTramite}</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                  Solicitante
                </p>
                <p className="mt-1 text-lg font-bold">
                  {workflow.solicitante.nombres} {workflow.solicitante.apellidos}
                </p>
                <p className="text-xs text-slate-500">
                  DNI {workflow.solicitante.numeroDocumento} · {workflow.programa}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                  Estado del trámite
                </p>
                <span
                  className={`mt-2 inline-flex rounded-full border px-3 py-1 text-xs font-bold ${ESTILOS_INSIGNIA_TRAMITE[estado]}`}
                >
                  {ETIQUETA_ESTADO_TRAMITE[estado]}
                </span>
                <span
                  className={`mt-2 inline-flex rounded-full border px-3 py-1 text-xs font-bold ${semaforoClase}`}
                >
                  {semaforoTexto}
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                  Plazo legal (LPAG)
                </p>
                <p className="mt-1 text-sm font-bold">
                  Límite: {formatoFecha(workflow.fechaLimiteSla)}
                </p>
                <p className="text-xs text-slate-500">
                  {workflow.slaDiasTotales} días hábiles · 08:00–17:00 America/Lima
                </p>
              </div>
            </div>

            {workflow.certificado && (
              <div className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
                <p className="font-bold">
                  Documento resuelto · CVD {conectado ? "registrado en el backend" : "generado localmente (simulación)"}
                </p>
                <p className="mt-1">
                  CVD: {workflow.certificado.cvd} · HASH SHA-256:{" "}
                  <code className="break-all">{workflow.certificado.hashSha256}</code>
                </p>
                <Link
                  to={`/validador-cvd?cvd=${encodeURIComponent(workflow.certificado.cvd)}`}
                  className="mt-2 inline-block text-sm font-bold underline"
                >
                  Verificar públicamente en el Portal Validador →
                </Link>
              </div>
            )}

            <div className="mb-6">
              <AcademicWorkflowStepper
                etapas={etapas}
                estadoTramite={estado}
                onIrAEtapa={(idEtapa) =>
                  document
                    .getElementById(`etapa-${idEtapa}`)
                    ?.scrollIntoView({ behavior: "smooth", block: "center" })
                }
              />
            </div>

            <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="mr-auto text-lg font-bold">Acciones de la FSM</h2>

              {acciones.map((accion) => (
                <button
                  key={accion.etiqueta}
                  type="button"
                  onClick={accion.onClick}
                  disabled={!accion.habilitada}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none ${accion.clases} ${accion.habilitada ? "" : "cursor-not-allowed opacity-40"}`}
                >
                  {accion.etiqueta}
                </button>
              ))}

              <button
                type="button"
                onClick={() => anularTramite()}
                disabled={!puedeAnular || enviandoTransicion}
                className={`rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-100 focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:outline-none ${puedeAnular && !enviandoTransicion ? "" : "cursor-not-allowed opacity-40"}`}
              >
                Anular trámite
              </button>
            </div>

            {errorFsm && (
              <div
                role="alert"
                className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {errorFsm}
              </div>
            )}

            {estado === "APROBADO" && (
              <div
                role="status"
                className="mb-6 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
              >
                Visto bueno registrado. Derive el expediente a la siguiente etapa o a firma.
              </div>
            )}

            {requisitosPendientesEtapaActual.length > 0 &&
              estado === "EN_REVISION" && (
                <div
                  role="status"
                  className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
                >
                  <p className="font-bold">
                    Bloqueo FSM activo: faltan {requisitosPendientesEtapaActual.length} requisito(s) en la etapa actual
                  </p>
                  <ul className="mt-1 list-inside list-disc">
                    {requisitosPendientesEtapaActual.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs">
                    Marque cada acta/certificado en la tarjeta de la etapa en curso para habilitar “Aprobar etapa”.
                  </p>
                </div>
              )}

            <h2 className="mb-3 text-lg font-bold">Detalle por etapa</h2>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {etapas.map((etapa, indice) => (
                <StageDetailCard
                  key={etapa.idEtapa}
                  etapa={etapa}
                  indice={indice}
                  esActual={etapa.idEtapa === workflow.etapaActualId}
                  onToggleRequisito={marcarRequisito}
                />
              ))}
            </div>

            <p className="mt-6 rounded-xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-500">
              5 fases obligatorias:{" "}
              <strong className="text-slate-700">
                Expedito → Prácticas Preprofesionales (EFSRT) → Jurado y
                Sustentación → Emisión de Resolución → Registro MinEdu
              </strong>
              .<br />
              Transiciones permitidas por la FSM:{" "}
              <code className="text-slate-700">
                REGISTRADO → EN_TRAMITE → EN_REVISION → (OBSERVADO ⇄ SUBSANADO)
                → APROBADO → EN_TRAMITE / PARA_FIRMA → RESUELTO
              </code>
              .
            </p>
          </>
        )}
      </section>
    </main>
  );
}