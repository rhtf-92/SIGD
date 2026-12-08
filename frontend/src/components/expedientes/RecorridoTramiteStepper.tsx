import React from "react";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  CircleDashed,
  Clock,
  Compass,
  Info,
  ShieldAlert,
  UserCheck,
  XCircle,
} from "lucide-react";
import { etiquetaExpediente, formatearFechaLima } from "../../utils/expedientePresentacion";
import type {
  EstadoEtapaRecorrido,
  EtapaRecorridoDto,
  ModoRecorridoInstitucional,
  RecorridoInstitucionalDto,
} from "../../pages/expedientes/rutadoc/rutadoc.service";

export interface RecorridoTramiteStepperProps {
  recorrido: RecorridoInstitucionalDto;
  modoPublico?: boolean;
  className?: string;
}

const ESTILOS_ESTADO: Record<
  EstadoEtapaRecorrido,
  {
    card: string;
    badge: string;
    badgeLabel: string;
    iconBg: string;
    iconText: string;
  }
> = {
  COMPLETADO: {
    card: "border-emerald-200/90 bg-emerald-50/45 shadow-2xs",
    badge: "bg-emerald-100 text-emerald-800 border-emerald-200",
    badgeLabel: "Completada",
    iconBg: "bg-emerald-600 text-white",
    iconText: "text-emerald-700",
  },
  ACTUAL: {
    card: "border-blue-400 bg-blue-50/65 shadow-sm ring-1 ring-blue-200",
    badge: "bg-blue-700 text-white border-blue-800",
    badgeLabel: "En curso",
    iconBg: "bg-blue-700 text-white ring-4 ring-blue-100",
    iconText: "text-blue-800",
  },
  OBSERVADO: {
    card: "border-amber-300 bg-amber-50/75 shadow-xs",
    badge: "bg-amber-100 text-amber-900 border-amber-300",
    badgeLabel: "Observada",
    iconBg: "bg-amber-500 text-white",
    iconText: "text-amber-800",
  },
  DESFAVORABLE: {
    card: "border-rose-300 bg-rose-50/75 shadow-xs",
    badge: "bg-rose-100 text-rose-900 border-rose-300",
    badgeLabel: "Desfavorable",
    iconBg: "bg-rose-600 text-white",
    iconText: "text-rose-800",
  },
  PENDIENTE: {
    card: "border-slate-200 bg-white",
    badge: "bg-slate-100 text-slate-600 border-slate-200",
    badgeLabel: "Pendiente",
    iconBg: "bg-slate-100 text-slate-500 border border-slate-300",
    iconText: "text-slate-600",
  },
  PREVISTA: {
    card: "border-dashed border-slate-300 bg-slate-50/60",
    badge: "bg-slate-100 text-slate-700 border-slate-300",
    badgeLabel: "Ruta prevista",
    iconBg: "bg-white text-slate-500 border border-dashed border-slate-400",
    iconText: "text-slate-600",
  },
};

const DESCRIPCION_MODO: Record<
  ModoRecorridoInstitucional,
  { etiqueta: string; tono: string }
> = {
  WORKFLOW_INSTANCIA_ACTIVA: {
    etiqueta: "Circuito institucional activo",
    tono: "bg-blue-50 text-blue-800 border-blue-200",
  },
  RUTA_PREVISTA_SIN_INICIO: {
    etiqueta: "Ruta TUPA prevista (sin inicio formal)",
    tono: "bg-indigo-50 text-indigo-800 border-indigo-200",
  },
  HISTORIAL_MOVIMIENTOS_RUTADOC: {
    etiqueta: "Basado en actuaciones registradas",
    tono: "bg-slate-100 text-slate-700 border-slate-200",
  },
  ESTADO_INICIAL_SIN_MOVIMIENTOS: {
    etiqueta: "Solo estado inicial persistido",
    tono: "bg-slate-100 text-slate-700 border-slate-200",
  },
};

function formatearFechaCorta(iso: string | null): string | null {
  if (!iso) return null;
  const f = formatearFechaLima(iso, true);
  return f === "No disponible" ? null : f;
}

function etiquetaFuenteDefinicion(codigo: string | null): string | null {
  if (!codigo) return null;
  if (codigo === "WF_TUPA_DOC_SDA_DIR") return "Flujo TUPA institucional";
  if (codigo.startsWith("WF_")) return "Flujo institucional configurado";
  return codigo;
}

function renderIconoEstado(etapa: EtapaRecorridoDto) {
  switch (etapa.estadoVisual) {
    case "COMPLETADO":
      return <CheckCircle2 className="h-4 w-4" aria-hidden="true" />;
    case "ACTUAL":
      return <Clock className="h-4 w-4" aria-hidden="true" />;
    case "OBSERVADO":
      return <AlertTriangle className="h-4 w-4" aria-hidden="true" />;
    case "DESFAVORABLE":
      return <XCircle className="h-4 w-4" aria-hidden="true" />;
    case "PREVISTA":
      return <Compass className="h-3.5 w-3.5" aria-hidden="true" />;
    default:
      return <CircleDashed className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

function resolverGridCols(cantidad: number): string {
  if (cantidad <= 1) return "grid-cols-1";
  if (cantidad === 2) return "grid-cols-1 sm:grid-cols-2";
  if (cantidad === 3) return "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";
  if (cantidad === 4) return "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4";
  return "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3";
}

export const RecorridoTramiteStepper: React.FC<RecorridoTramiteStepperProps> = ({
  recorrido,
  modoPublico = false,
  className = "",
}) => {
  const metaModo = DESCRIPCION_MODO[recorrido.modo];
  const etapas = Array.isArray(recorrido.etapas) ? recorrido.etapas : [];
  const esEstadoInicialSinCircuito = recorrido.modo === "ESTADO_INICIAL_SIN_MOVIMIENTOS";
  const esRutaPrevista = recorrido.modo === "RUTA_PREVISTA_SIN_INICIO";
  const completadas = recorrido.totalEtapasCompletadas;
  const totalDefinidas = recorrido.totalPasosDefinidos;
  const enCursoCount = etapas.filter(
    (e) => e.estadoVisual === "ACTUAL" || e.estadoVisual === "OBSERVADO",
  ).length;
  const pendientesCount = etapas.filter(
    (e) => e.estadoVisual === "PENDIENTE" || e.estadoVisual === "PREVISTA",
  ).length;

  const porcentaje =
    !esEstadoInicialSinCircuito && totalDefinidas > 0
      ? Math.min(100, Math.round((completadas / totalDefinidas) * 100))
      : 0;

  return (
    <section
      aria-label="Recorrido institucional del expediente"
      data-testid="recorrido-institucional-stepper"
      data-modo={recorrido.modo}
      className={`rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-2xs space-y-4 ${className}`}
    >
      {/* Cabecera de resumen e integridad */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
              Recorrido Institucional del Expediente
            </h3>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${metaModo.tono}`}
            >
              {metaModo.etiqueta}
            </span>
            {recorrido.fuenteDefinicion && !modoPublico && (
              <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                {etiquetaFuenteDefinicion(recorrido.fuenteDefinicion)}
              </span>
            )}
          </div>
          {recorrido.procedimientoNombre && (
            <p className="text-sm font-semibold text-slate-900 truncate" title={recorrido.procedimientoNombre}>
              {recorrido.procedimientoNombre}
            </p>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {esEstadoInicialSinCircuito ? (
            <div className="text-right">
              <span className="block text-[11px] font-medium text-slate-500">
                Situación actual persistida
              </span>
              <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                Sin circuito de etapas · 1 registro inicial
              </span>
            </div>
          ) : esRutaPrevista ? (
            <div className="text-right">
              <span className="block text-[11px] font-medium text-indigo-700">
                Ruta configurada (sin inicio en RutaDoc)
              </span>
              <span className="text-sm font-bold text-slate-900">
                {completadas} completadas · {totalDefinidas}{" "}
                {totalDefinidas === 1 ? "etapa prevista" : "etapas previstas"}
              </span>
            </div>
          ) : (
            <div className="text-right">
              <span className="block text-[11px] font-medium text-slate-500">
                Etapas completadas con evidencia
              </span>
              <span className="text-sm font-bold text-slate-900">
                {completadas} de {totalDefinidas} completadas
              </span>
              {(enCursoCount > 0 || pendientesCount > 0) && (
                <span className="block text-[10px] font-medium text-slate-500">
                  {enCursoCount > 0 ? `${enCursoCount} iniciada en curso` : ""}
                  {enCursoCount > 0 && pendientesCount > 0 ? " · " : ""}
                  {pendientesCount > 0
                    ? `${pendientesCount} ${pendientesCount === 1 ? "pendiente" : "pendientes"}`
                    : ""}
                </span>
              )}
            </div>
          )}

          {!esEstadoInicialSinCircuito && (
            <div
              className="w-24 h-2 rounded-full bg-slate-100 overflow-hidden border border-slate-200"
              role="progressbar"
              aria-valuenow={porcentaje}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Porcentaje de etapas completadas con evidencia"
            >
              <div
                className={`h-full transition-all duration-300 ${
                  recorrido.resultadoDesfavorable
                    ? "bg-rose-600"
                    : porcentaje === 100
                      ? "bg-emerald-600"
                      : "bg-blue-700"
                }`}
                style={{ width: `${porcentaje}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Aviso explícito cuando existe resultado desfavorable acreditado */}
      {recorrido.resultadoDesfavorable && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-rose-700 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-bold">Resultado desfavorable o incidencia concluyente registrada</p>
            {recorrido.motivoResultadoDesfavorable && (
              <p className="text-rose-800">{recorrido.motivoResultadoDesfavorable}</p>
            )}
          </div>
        </div>
      )}

      {/* Aviso obligatorio cuando existe ruta prevista distinta al historial ejecutado */}
      {recorrido.modo === "RUTA_PREVISTA_SIN_INICIO" && (
        <div className="flex items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/75 px-3.5 py-2.5 text-xs text-indigo-950">
          <Info className="h-4 w-4 shrink-0 text-indigo-700 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-bold">Separación entre ruta TUPA prevista y actuaciones ejecutadas</p>
            <p className="text-indigo-900 mt-0.5">
              Las etapas siguientes corresponden a la ruta configurada para este procedimiento. Ninguna etapa marcada como «Ruta prevista» se considera ejecutada hasta registrar su actuación en RutaDoc.
            </p>
          </div>
        </div>
      )}

      {/* Aviso cuando solo existe estado inicial sin circuito ni movimientos */}
      {recorrido.modo === "ESTADO_INICIAL_SIN_MOVIMIENTOS" && (
        <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
          <Info className="h-4 w-4 shrink-0 text-slate-500 mt-0.5" aria-hidden="true" />
          <p>
            Este expediente no registra movimientos adicionales ni circuito predefinido iniciado en RutaDoc; se muestra únicamente su estado persistido actual sin suponer etapas intermedias.
          </p>
        </div>
      )}

      {/* Grilla adaptativa al número real de etapas */}
      {etapas.length > 0 && (
        <ol className={`grid gap-3 ${resolverGridCols(etapas.length)}`}>
          {etapas.map((etapa) => {
            const st = ESTILOS_ESTADO[etapa.estadoVisual];
            const fechaTexto = formatearFechaCorta(etapa.fechaEvidencia);

            return (
              <li
                key={`${etapa.orden}-${etapa.clave}`}
                aria-current={etapa.estadoVisual === "ACTUAL" ? "step" : undefined}
                className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 transition-colors ${st.card}`}
              >
                <div className="space-y-2">
                  {/* Número + Badge estado */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${st.iconBg}`}
                        title={`Etapa ${etapa.orden}`}
                      >
                        {renderIconoEstado(etapa)}
                      </span>
                      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        Paso {etapa.orden}
                      </span>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold shrink-0 ${st.badge}`}
                    >
                      {etapa.estadoVisual === "ACTUAL" && (
                        <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" aria-hidden="true" />
                      )}
                      {st.badgeLabel}
                    </span>
                  </div>

                  {/* Título + Descripción */}
                  <div>
                    <h4 className={`text-xs font-bold leading-snug ${st.iconText === "text-slate-600" ? "text-slate-900" : st.iconText}`}>
                      {etapa.titulo}
                    </h4>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                      {etapa.descripcion}
                    </p>
                  </div>
                </div>

                {/* Metadatos reales de evidencia y custodia */}
                <div className="pt-2 border-t border-slate-200/70 space-y-1 text-[11px] text-slate-600">
                  {etapa.unidadResponsableNombre && (
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                      <span className="truncate font-medium text-slate-700" title={etapa.unidadResponsableNombre}>
                        {etapa.unidadResponsableNombre}
                      </span>
                    </div>
                  )}

                  {!modoPublico && etapa.responsableAsignadoNombre && (
                    <div className="flex items-center gap-1.5 min-w-0">
                      <UserCheck className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                      <span className="truncate text-slate-700" title={etapa.responsableAsignadoNombre}>
                        {etapa.responsableAsignadoNombre}
                      </span>
                    </div>
                  )}

                  {fechaTexto ? (
                    <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 pt-0.5">
                      <span className="inline-flex items-center gap-1">
                        <CalendarClock className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                        <span>{fechaTexto}</span>
                      </span>
                      {etapa.eventoRelacionado && (
                        <span className="rounded bg-white/90 border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                          {etiquetaExpediente(etapa.eventoRelacionado)}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="text-[10px] text-slate-400 italic pt-0.5">
                      {etapa.estadoVisual === "PREVISTA"
                        ? "Etapa prevista sin ejecución aún"
                        : etapa.estadoVisual === "ACTUAL"
                          ? "Etapa activa pendiente de cierre"
                          : "Sin actuación registrada aún"}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {/* Historial ejecutado separado cuando el modo es ruta prevista */}
      {recorrido.modo === "RUTA_PREVISTA_SIN_INICIO" && recorrido.historialEjecutadoResumen.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
            Historial realmente ejecutado ({recorrido.historialEjecutadoResumen.length})
          </p>
          <ul className="divide-y divide-slate-200/70 text-xs">
            {recorrido.historialEjecutadoResumen.map((h, idx) => (
              <li key={`${h.fechaHora}-${idx}`} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800">
                  {h.evento.replace(/_/g, " ")} <span className="text-slate-500 font-normal">→ {h.estadoNuevo}</span>
                  {h.areaNombre ? ` · ${h.areaNombre}` : ""}
                </span>
                <span className="text-[11px] text-slate-500 font-mono">
                  {formatearFechaCorta(h.fechaHora) ?? h.fechaHora}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

export default RecorridoTramiteStepper;
