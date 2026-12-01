import { useId, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";

import {
  PROVEIDOS_RAPIDOS,
  extraerSiglaUnidad,
  obtenerDestinosFrecuentes,
  obtenerProveidoSugerido,
} from "../../hooks/useUnidadesDestino";
import { useFormularioExpediente } from "../../hooks/useFormularioExpediente";
import type { EstadoRecurso } from "../../types/ccdArchivistica";
import type {
  ModalAccionProps,
  ResultadoDerivacion,
  SolicitudDerivacion,
  UnidadDestino,
} from "../../types/expedienteActions";
import { normalizarMotivo, validarDerivacion } from "../../utils/expedienteActions";
import AccionModal from "./AccionModal";

export interface DerivacionModalProps
  extends ModalAccionProps<SolicitudDerivacion, ResultadoDerivacion> {
  unidades: EstadoRecurso<readonly UnidadDestino[]>;
  destinoInicialId?: string;
}

type CategoriaDestino =
  | "FRECUENTES"
  | "DIRECCION"
  | "APOYO"
  | "COORDINACIONES"
  | "CARRERAS"
  | "TODAS";

const CATEGORIAS_LABELS: ReadonlyArray<{ id: CategoriaDestino; label: string }> = [
  { id: "FRECUENTES", label: "Frecuentes" },
  { id: "DIRECCION", label: "Dirección" },
  { id: "APOYO", label: "Apoyo" },
  { id: "COORDINACIONES", label: "Coordinaciones" },
  { id: "CARRERAS", label: "Carreras" },
  { id: "TODAS", label: "Todas" },
];

function clasificarUnidad(unidad: UnidadDestino): Exclude<CategoriaDestino, "FRECUENTES" | "TODAS"> {
  const n = unidad.nombre.toUpperCase();
  if (
    n.includes("ARE_DIR") ||
    n.includes("ARE_SUBDIR") ||
    n.includes("DIRECCIÓN GENERAL") ||
    n.includes("SUB DIRECCIÓN")
  ) {
    return "DIRECCION";
  }
  if (
    n.includes("ARE_MPV") ||
    n.includes("ARE_ABA") ||
    n.includes("ARE_SEC") ||
    n.includes("ARE_CAL") ||
    n.includes("ARE_ADM") ||
    n.includes("MESA DE PARTES") ||
    n.includes("SECRETARÍA ACADÉMICA") ||
    n.includes("ABASTECIMIENTO") ||
    n.includes("CALIDAD") ||
    n.includes("ARCHIVO CENTRAL") ||
    n.includes("SISTEMAS")
  ) {
    return "APOYO";
  }
  if (
    n.includes("ARE_ACAD") ||
    n.includes("ARE_BIE") ||
    n.includes("ARE_INV") ||
    n.includes("COORDINACIÓN ACADÉMICA") ||
    n.includes("BIENESTAR") ||
    n.includes("INVESTIGACIÓN")
  ) {
    return "COORDINACIONES";
  }
  if (n.includes("COORDINACIÓN") || n.includes("ARE_C")) {
    return "CARRERAS";
  }
  return "APOYO";
}

export default function DerivacionModal(props: DerivacionModalProps) {
  return props.open ? (
    <FormularioDerivacion
      key={`${props.expediente.id}-${props.destinoInicialId ?? ""}`}
      {...props}
    />
  ) : null;
}

function FormularioDerivacion({
  expediente,
  unidades,
  accion,
  onClose,
  destinoInicialId,
}: DerivacionModalProps) {
  const id = useId();
  const opciones = useMemo(
    () => (unidades.estado === "listo" ? unidades.datos : []),
    [unidades],
  );

  const unidadInicial = useMemo(
    () =>
      destinoInicialId
        ? opciones.find(
            (u) => u.id === destinoInicialId && u.habilitada && u.id !== expediente.unidadOrigenId,
          )
        : undefined,
    [destinoInicialId, opciones, expediente.unidadOrigenId],
  );

  const tieneEstructuraInstitucional = useMemo(
    () =>
      opciones.length > 6 &&
      opciones.some(
        (u) =>
          u.nombre.includes("ARE_") ||
          u.nombre.includes("Coordinación") ||
          u.nombre.includes("Dirección") ||
          u.nombre.includes("Sub Dirección"),
      ),
    [opciones],
  );

  const [destino, setDestino] = useState(() => unidadInicial?.id ?? "");
  const [proveido, setProveido] = useState(() =>
    unidadInicial ? obtenerProveidoSugerido(unidadInicial.nombre) : "",
  );
  const [proveidoAutoPrevio, setProveidoAutoPrevio] = useState(() =>
    unidadInicial ? obtenerProveidoSugerido(unidadInicial.nombre) : "",
  );
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState<CategoriaDestino>(() =>
    tieneEstructuraInstitucional ? "FRECUENTES" : "TODAS",
  );
  const [errores, setErrores] = useState({ unidadDestinoId: "", proveido: "" });

  const filtroRef = useRef<HTMLInputElement>(null);
  const proveidoRef = useRef<HTMLTextAreaElement>(null);
  const formulario = useFormularioExpediente(accion);

  const destinosFrecuentes = useMemo(
    () => obtenerDestinosFrecuentes(opciones, expediente.unidadOrigenId),
    [opciones, expediente.unidadOrigenId],
  );

  const opcionesVisibles = useMemo(() => {
    const termino = busqueda.trim().toLowerCase();
    if (termino) {
      return opciones.filter((u) => u.nombre.toLowerCase().includes(termino));
    }
    if (!tieneEstructuraInstitucional || categoria === "TODAS") {
      return opciones;
    }
    if (categoria === "FRECUENTES") {
      if (unidadInicial && !destinosFrecuentes.some((u) => u.id === unidadInicial.id)) {
        return [unidadInicial, ...destinosFrecuentes];
      }
      return destinosFrecuentes;
    }
    return opciones.filter((u) => clasificarUnidad(u) === categoria);
  }, [
    busqueda,
    categoria,
    destinosFrecuentes,
    opciones,
    tieneEstructuraInstitucional,
    unidadInicial,
  ]);

  const unidadSeleccionada = useMemo(
    () => opciones.find((u) => u.id === destino) ?? null,
    [opciones, destino],
  );

  const seleccionarUnidad = (unidad: UnidadDestino) => {
    if (!unidad.habilitada || unidad.id === expediente.unidadOrigenId || formulario.pending) {
      return;
    }
    setDestino(unidad.id);
    setErrores((prev) => ({ ...prev, unidadDestinoId: "" }));

    const sugerido = obtenerProveidoSugerido(unidad.nombre);
    if (!proveido.trim() || proveido.trim() === proveidoAutoPrevio) {
      setProveido(sugerido);
      setProveidoAutoPrevio(sugerido);
      setErrores((prev) => ({ ...prev, proveido: "" }));
    }
  };

  function cerrar() {
    if (!formulario.pending) {
      accion.restablecer();
      onClose();
    }
  }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (formulario.pending) return;
    const validacion = validarDerivacion(destino, proveido, expediente, opciones);
    setErrores(validacion);
    if (validacion.unidadDestinoId) {
      filtroRef.current?.focus();
      return;
    }
    if (validacion.proveido) {
      proveidoRef.current?.focus();
      return;
    }
    void formulario.enviar(
      { expediente, unidadDestinoId: destino, proveido: normalizarMotivo(proveido) },
      () => {
        setDestino("");
        setProveido("");
        onClose();
      },
    );
  }

  const tituloDestinoSeleccionado = unidadSeleccionada
    ? extraerSiglaUnidad(unidadSeleccionada.nombre).titulo
    : null;

  return (
    <AccionModal
      titulo="Derivar expediente"
      descripcion={`Expediente ${expediente.codigo}. Elige el área de destino con un botón y confirma la derivación.`}
      pending={formulario.pending}
      onClose={cerrar}
    >
      <form noValidate onSubmit={enviar} className="space-y-4">
        {/* Paso 1: Selección por botones */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`${id}-filtro`} className="text-sm font-semibold text-slate-900">
              1. Unidad de destino (obligatoria)
            </label>
            {unidadSeleccionada && (
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-bold text-blue-800 border border-blue-200">
                ✓ {unidadSeleccionada.nombre}
              </span>
            )}
          </div>

          {tieneEstructuraInstitucional && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar áreas por categoría">
              {CATEGORIAS_LABELS.map((cat) => {
                const activa = categoria === cat.id && !busqueda.trim();
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setCategoria(cat.id);
                      setBusqueda("");
                    }}
                    disabled={formulario.pending}
                    aria-pressed={activa}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                      activa
                        ? "border-blue-700 bg-blue-700 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
          )}

          {opciones.length > 5 && (
            <input
              id={`${id}-filtro`}
              ref={filtroRef}
              data-foco-inicial
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar área o sigla (ej: Sub Dirección, Secretaría, Enfermería)..."
              disabled={formulario.pending}
              className="input-sigd w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          )}

          {unidades.estado === "cargando" ? (
            <p role="status" className="text-sm text-slate-500">
              Cargando unidades…
            </p>
          ) : unidades.estado === "error" ? (
            <p role="alert" className="m03-alert">
              {unidades.mensaje}
            </p>
          ) : opciones.length === 0 ? (
            <p role="status" className="text-sm text-slate-500">
              No hay unidades de destino disponibles.
            </p>
          ) : opcionesVisibles.length === 0 ? (
            <p role="status" className="rounded-lg border border-dashed border-slate-300 p-3 text-center text-xs text-slate-500">
              Ningún área coincide con "{busqueda}".
            </p>
          ) : (
            <div
              className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2"
              role="group"
              aria-label="Unidades de destino"
            >
              {opcionesVisibles.map((unidad, index) => {
                const esOrigen = unidad.id === expediente.unidadOrigenId;
                const deshabilitada = !unidad.habilitada || esOrigen || formulario.pending;
                const seleccionada = destino === unidad.id;
                const { titulo, sigla } = extraerSiglaUnidad(unidad.nombre);

                return (
                  <button
                    key={unidad.id}
                    type="button"
                    data-foco-inicial={opciones.length <= 5 && index === 0 ? "" : undefined}
                    onClick={() => seleccionarUnidad(unidad)}
                    disabled={deshabilitada}
                    aria-pressed={seleccionada}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                      seleccionada
                        ? "border-blue-700 bg-blue-700 text-white shadow-sm"
                        : esOrigen || !unidad.habilitada
                          ? "border-slate-200 bg-slate-100 text-slate-400"
                          : "border-slate-300 bg-white text-slate-800 hover:border-blue-500 hover:bg-blue-50"
                    }`}
                  >
                    <span className="font-semibold leading-snug">
                      {seleccionada ? "✓ " : ""}
                      {titulo}
                      {esOrigen ? " (origen)" : !unidad.habilitada ? " (inactiva)" : ""}
                    </span>
                    {sigla && (
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          seleccionada
                            ? "bg-white/20 text-white"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {sigla}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {errores.unidadDestinoId ? (
            <p id={`${id}-destino-error`} className="m03-error">
              {errores.unidadDestinoId}
            </p>
          ) : null}
        </div>

        {/* Paso 2: Proveído rápido por botones + texto editable */}
        <div className="space-y-2 border-t border-slate-200 pt-3">
          <label htmlFor={`${id}-proveido`} className="block text-sm font-semibold text-slate-900">
            2. Proveído motivado (obligatorio)
          </label>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Proveídos rápidos">
            {PROVEIDOS_RAPIDOS.map((item) => {
              const activo = proveido.trim() === item.texto;
              return (
                <button
                  key={item.etiqueta}
                  type="button"
                  disabled={formulario.pending}
                  onClick={() => {
                    setProveido(item.texto);
                    setProveidoAutoPrevio(item.texto);
                    setErrores((prev) => ({ ...prev, proveido: "" }));
                  }}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                    activo
                      ? "border-emerald-700 bg-emerald-50 text-emerald-900"
                      : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  + {item.etiqueta}
                </button>
              );
            })}
          </div>

          <textarea
            id={`${id}-proveido`}
            ref={proveidoRef}
            rows={2}
            className="input-sigd w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            placeholder="Elige un área o un proveído rápido arriba, o escribe el motivo..."
            value={proveido}
            onChange={(event) => {
              setProveido(event.target.value);
              if (errores.proveido) {
                setErrores((prev) => ({ ...prev, proveido: "" }));
              }
            }}
            required
            disabled={formulario.pending}
            aria-invalid={Boolean(errores.proveido)}
            aria-describedby={errores.proveido ? `${id}-proveido-error` : undefined}
          />
          {errores.proveido ? (
            <p id={`${id}-proveido-error`} className="m03-error">
              {errores.proveido}
            </p>
          ) : null}
        </div>

        {!accion.disponible ? (
          <p className="m03-notice" role="status">
            Derivación no disponible: pendiente de integración con el servidor.
          </p>
        ) : null}

        {formulario.error ? (
          <p role="alert" className="m03-alert">
            {formulario.error}
          </p>
        ) : null}

        <div className="m03-actions">
          <button
            type="button"
            className="btn-secondary"
            disabled={formulario.pending}
            onClick={cerrar}
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={formulario.pending || !accion.disponible || opciones.length === 0}
          >
            {formulario.pending
              ? "Derivando…"
              : tituloDestinoSeleccionado
                ? `Derivar a ${tituloDestinoSeleccionado} →`
                : "Confirmar derivación"}
          </button>
        </div>
      </form>
    </AccionModal>
  );
}
