import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Skeleton from "../components/Skeleton";
import { normalizarTexto, textoCoincideBusqueda } from "../services/normalizarTexto";
import { mensajeError, tupaApi, type TupaTramite, type TupaVersion } from "../services/tupaApi";
import { useAuthStore } from "../stores/authStore";

function formatoMonto(tramite: TupaTramite): string {
  if (tramite.derecho_monto !== null) {
    return `S/ ${Number(tramite.derecho_monto).toFixed(2)}`;
  }
  return tramite.derecho_texto || "No especificado";
}

function tramiteCoincideBusqueda(tramite: TupaTramite, consulta: string): boolean {
  return [tramite.codigo, tramite.denominacion, tramite.rubro, tramite.descripcion ?? ""]
    .some((campo) => textoCoincideBusqueda(campo, consulta));
}

interface ModalEditarTramiteVigenteProps {
  tramite: TupaTramite;
  token: string;
  onCerrar: () => void;
  onGuardado: (tramiteActualizado: TupaTramite) => void;
}

function ModalEditarTramiteVigente({
  tramite,
  token,
  onCerrar,
  onGuardado,
}: ModalEditarTramiteVigenteProps) {
  const [denominacion, setDenominacion] = useState(tramite.denominacion);
  const [rubro, setRubro] = useState(tramite.rubro);
  const [descripcion, setDescripcion] = useState(tramite.descripcion ?? "");
  const [derechoMonto, setDerechoMonto] = useState(
    tramite.derecho_monto !== null && tramite.derecho_monto !== undefined
      ? String(tramite.derecho_monto)
      : "",
  );
  const [derechoPorcentajeUit, setDerechoPorcentajeUit] = useState(
    tramite.derecho_porcentaje_uit !== null && tramite.derecho_porcentaje_uit !== undefined
      ? String(tramite.derecho_porcentaje_uit)
      : "",
  );
  const [derechoTexto, setDerechoTexto] = useState(tramite.derecho_texto ?? "");
  const [cuentaPago, setCuentaPago] = useState(tramite.cuenta_pago ?? "");
  const [plazoDiasHabiles, setPlazoDiasHabiles] = useState(
    tramite.plazo_dias_habiles !== null && tramite.plazo_dias_habiles !== undefined
      ? String(tramite.plazo_dias_habiles)
      : "",
  );
  const [plazoTexto, setPlazoTexto] = useState(tramite.plazo_texto ?? "");
  const [calificacion, setCalificacion] = useState<
    "EVALUACION_PREVIA" | "APROBACION_AUTOMATICA" | "NO_APLICA"
  >(
    tramite.calificacion === "APROBACION_AUTOMATICA" || tramite.calificacion === "NO_APLICA"
      ? tramite.calificacion
      : "EVALUACION_PREVIA",
  );
  const [silencio, setSilencio] = useState<"POSITIVO" | "NEGATIVO" | "NO_APLICA">(
    tramite.silencio_administrativo === "NEGATIVO" ||
      tramite.silencio_administrativo === "NO_APLICA"
      ? tramite.silencio_administrativo
      : "POSITIVO",
  );
  const [unidadRecibe, setUnidadRecibe] = useState(tramite.unidad_recibe ?? "");
  const [autoridadResuelve, setAutoridadResuelve] = useState(tramite.autoridad_resuelve ?? "");
  const [recursos, setRecursos] = useState(tramite.recursos ?? "");
  const [baseLegal, setBaseLegal] = useState(tramite.base_legal ?? "");
  const [observaciones, setObservaciones] = useState(tramite.observaciones ?? "");
  const [requiereAdjuntos, setRequiereAdjuntos] = useState(tramite.requiere_adjuntos !== false);
  const [requisitos, setRequisitos] = useState<string[]>(() =>
    (tramite.requisitos ?? []).map((r) => r.texto),
  );
  const [guardando, setGuardando] = useState(false);
  const [errorModal, setErrorModal] = useState("");

  function actualizarRequisito(indice: number, texto: string) {
    setRequisitos((prev) => prev.map((item, idx) => (idx === indice ? texto : item)));
  }

  function agregarRequisito() {
    setRequisitos((prev) => [...prev, ""]);
  }

  function quitarRequisito(indice: number) {
    setRequisitos((prev) => prev.filter((_, idx) => idx !== indice));
  }

  async function handleSubmit(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setErrorModal("");

    if (!denominacion.trim() || !rubro.trim()) {
      setErrorModal("La denominación y el rubro son obligatorios.");
      return;
    }

    const requisitosLimpios = requisitos
      .map((texto) => texto.trim())
      .filter((texto) => texto.length > 0)
      .map((texto, idx) => ({ orden: idx + 1, texto }));

    const montoNum = derechoMonto.trim() === "" ? null : Number(derechoMonto);
    const pctNum = derechoPorcentajeUit.trim() === "" ? null : Number(derechoPorcentajeUit);
    const plazoNum = plazoDiasHabiles.trim() === "" ? null : Number(plazoDiasHabiles);

    if (montoNum !== null && (!Number.isFinite(montoNum) || montoNum < 0)) {
      setErrorModal("El monto del derecho de tramitación no es válido.");
      return;
    }
    if (pctNum !== null && (!Number.isFinite(pctNum) || pctNum < 0)) {
      setErrorModal("El porcentaje de UIT no es válido.");
      return;
    }
    if (plazoNum !== null && (!Number.isInteger(plazoNum) || plazoNum <= 0)) {
      setErrorModal("El plazo en días hábiles debe ser un entero positivo.");
      return;
    }

    setGuardando(true);
    try {
      const actualizado = await tupaApi.actualizarTramiteVigente(
        token,
        tramite.tramite_version_id,
        {
          denominacion: denominacion.trim(),
          rubro: rubro.trim(),
          descripcion: descripcion.trim() || null,
          derecho_monto: montoNum,
          derecho_porcentaje_uit: pctNum,
          derecho_texto: derechoTexto.trim() || null,
          cuenta_pago: cuentaPago.trim() || null,
          plazo_dias_habiles: plazoNum,
          plazo_texto: plazoTexto.trim() || null,
          calificacion,
          silencio_administrativo: silencio,
          unidad_recibe: unidadRecibe.trim() || null,
          autoridad_resuelve: autoridadResuelve.trim() || null,
          recursos: recursos.trim() || null,
          base_legal: baseLegal.trim() || null,
          observaciones: observaciones.trim() || null,
          requiere_adjuntos: requiereAdjuntos,
          requisitos: requisitosLimpios,
        },
      );
      onGuardado(actualizado);
    } catch (motivo) {
      setErrorModal(mensajeError(motivo));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Editar trámite ${tramite.codigo}`}
    >
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 pb-3">
          <div>
            <p className="font-mono text-xs font-bold text-blue-700">{tramite.codigo}</p>
            <h2 className="mt-0.5 text-lg font-bold text-slate-900">
              Editar información del trámite TUPA
            </h2>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-md px-2 py-1 text-lg font-bold text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar modal de edición"
          >
            ×
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4 text-sm">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block font-medium text-slate-700 sm:col-span-2">
              Denominación *
              <input
                type="text"
                required
                maxLength={300}
                value={denominacion}
                onChange={(e) => setDenominacion(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700">
              Rubro *
              <input
                type="text"
                required
                maxLength={200}
                value={rubro}
                onChange={(e) => setRubro(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700">
              Cuenta de pago
              <input
                type="text"
                maxLength={60}
                value={cuentaPago}
                onChange={(e) => setCuentaPago(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700">
              Monto derecho (S/)
              <input
                type="number"
                step="0.01"
                min="0"
                value={derechoMonto}
                onChange={(e) => setDerechoMonto(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700">
              % UIT
              <input
                type="number"
                step="0.01"
                min="0"
                value={derechoPorcentajeUit}
                onChange={(e) => setDerechoPorcentajeUit(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700 sm:col-span-2">
              Texto de derecho de tramitación
              <input
                type="text"
                maxLength={2000}
                value={derechoTexto}
                onChange={(e) => setDerechoTexto(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700">
              Plazo (días hábiles)
              <input
                type="number"
                min="1"
                step="1"
                value={plazoDiasHabiles}
                onChange={(e) => setPlazoDiasHabiles(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700">
              Texto de plazo
              <input
                type="text"
                maxLength={300}
                value={plazoTexto}
                onChange={(e) => setPlazoTexto(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700">
              Calificación
              <select
                value={calificacion}
                onChange={(e) =>
                  setCalificacion(
                    e.target.value as "EVALUACION_PREVIA" | "APROBACION_AUTOMATICA" | "NO_APLICA",
                  )
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                <option value="EVALUACION_PREVIA">Evaluación previa</option>
                <option value="APROBACION_AUTOMATICA">Aprobación automática</option>
                <option value="NO_APLICA">No aplica</option>
              </select>
            </label>

            <label className="block font-medium text-slate-700">
              Silencio administrativo
              <select
                value={silencio}
                onChange={(e) =>
                  setSilencio(e.target.value as "POSITIVO" | "NEGATIVO" | "NO_APLICA")
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                <option value="POSITIVO">Positivo</option>
                <option value="NEGATIVO">Negativo</option>
                <option value="NO_APLICA">No aplica</option>
              </select>
            </label>

            <label className="block font-medium text-slate-700">
              Unidad que recibe
              <input
                type="text"
                maxLength={200}
                value={unidadRecibe}
                onChange={(e) => setUnidadRecibe(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700">
              Autoridad que resuelve
              <input
                type="text"
                maxLength={200}
                value={autoridadResuelve}
                onChange={(e) => setAutoridadResuelve(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700 sm:col-span-2">
              Descripción
              <textarea
                rows={2}
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700 sm:col-span-2">
              Recursos
              <textarea
                rows={2}
                value={recursos}
                onChange={(e) => setRecursos(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700 sm:col-span-2">
              Base legal
              <textarea
                rows={2}
                value={baseLegal}
                onChange={(e) => setBaseLegal(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="block font-medium text-slate-700 sm:col-span-2">
              Observaciones
              <textarea
                rows={2}
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </label>

            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-700 sm:col-span-2 cursor-pointer">
              <input
                type="checkbox"
                checked={requiereAdjuntos}
                onChange={(e) => setRequiereAdjuntos(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              Exige documentos PDF y folios adjuntos obligatorios en Mesa de Partes
            </label>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-800">Requisitos del trámite</h3>
              <button
                type="button"
                onClick={agregarRequisito}
                className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
              >
                + Agregar requisito
              </button>
            </div>
            {requisitos.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">Sin requisitos registrados.</p>
            ) : (
              <div className="mt-2 space-y-2">
                {requisitos.map((reqTexto, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="w-6 text-right text-xs font-semibold text-slate-400">
                      {idx + 1}.
                    </span>
                    <input
                      type="text"
                      value={reqTexto}
                      onChange={(e) => actualizarRequisito(idx, e.target.value)}
                      placeholder="Descripción del requisito"
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => quitarRequisito(idx)}
                      className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                    >
                      Quitar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {errorModal && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {errorModal}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onCerrar}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {guardando ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function TupaVigentePage() {
  const [searchParams] = useSearchParams();
  const { isAuthenticated, accessToken, usuario } = useAuthStore();
  const [version, setVersion] = useState<TupaVersion | null>(null);
  const [tramites, setTramites] = useState<TupaTramite[]>([]);
  const [rubros, setRubros] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [porPagina, setPorPagina] = useState(20);
  const [pagina, setPagina] = useState(1);
  const [rubro, setRubro] = useState("");
  const [q, setQ] = useState(() => searchParams.get("q") ?? "");
  const [seleccionado, setSeleccionado] = useState<TupaTramite | null>(null);
  const [tramiteEnEdicion, setTramiteEnEdicion] = useState<TupaTramite | null>(null);
  const [mensajeExito, setMensajeExito] = useState("");
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  const puedeEditar =
    isAuthenticated &&
    Boolean(accessToken) &&
    (usuario?.rol === "ADMINISTRADOR" || usuario?.rol === "DIRECTOR");

  useEffect(() => {
    let activo = true;
    const qNormalizado = normalizarTexto(q);
    Promise.all([tupaApi.vigente(), tupaApi.listarVigente({ q: qNormalizado, rubro, pagina })])
      .then(async ([versionActual, respuesta]) => {
        if (!activo) return;
        setVersion(versionActual);
        setRubros(respuesta.rubros);
        setPorPagina(respuesta.porPagina);
        let lista = respuesta.tramites;
        let totalLista = respuesta.total;
        if (qNormalizado && lista.length === 0) {
          const amplia = await tupaApi.listarVigente({ q: "", rubro, pagina: 1 });
          if (!activo) return;
          lista = amplia.tramites.filter((tramite) => tramiteCoincideBusqueda(tramite, qNormalizado));
          totalLista = lista.length;
        }
        setTramites(lista);
        setTotal(totalLista);
      })
      .catch((motivo: unknown) => {
        if (activo) setError(mensajeError(motivo));
      })
      .finally(() => {
        if (activo) setCargando(false);
      });
    return () => {
      activo = false;
    };
  }, [q, rubro, pagina]);

  useEffect(() => {
    const codigo = searchParams.get("codigo");
    if (!codigo) return;
    let activo = true;
    tupaApi.detalle(codigo)
      .then((tramite) => {
        if (activo) setSeleccionado(tramite);
      })
      .catch((motivo: unknown) => {
        if (activo) setError(mensajeError(motivo));
      });
    return () => {
      activo = false;
    };
  }, [searchParams]);

  async function mostrarDetalle(codigo: string) {
    setError("");
    try {
      setSeleccionado(await tupaApi.detalle(codigo));
    } catch (motivo) {
      setError(mensajeError(motivo));
    }
  }

  async function abrirEdicion(codigo: string) {
    setError("");
    setMensajeExito("");
    try {
      const detalle = await tupaApi.detalle(codigo);
      setTramiteEnEdicion(detalle);
    } catch (motivo) {
      setError(mensajeError(motivo));
    }
  }

  function handleGuardado(actualizado: TupaTramite) {
    setTramites((prev) =>
      prev.map((item) =>
        item.tramite_version_id === actualizado.tramite_version_id
          ? { ...item, ...actualizado }
          : item,
      ),
    );
    if (seleccionado?.tramite_version_id === actualizado.tramite_version_id) {
      setSeleccionado(actualizado);
    }
    setTramiteEnEdicion(null);
    setMensajeExito(`Se actualizó la información del trámite ${actualizado.codigo} en el TUPA vigente.`);
  }

  return (
    <main className="sigd-tupa mx-auto min-h-screen max-w-7xl px-4 py-8 text-slate-900 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-blue-700">IESTP &quot;Suiza&quot; · Pucallpa</p>
          <h1 className="mt-1 text-3xl font-bold">TUPA vigente</h1>
          <p className="mt-2 text-sm text-slate-600">
            {version ? `${version.nombre} · ${version.codigo}` : "Información pública de trámites y servicios."}
          </p>
        </div>
        <Link className="rounded-lg border border-blue-200 bg-white px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50" to="/tupa/gestion">
          Gestión de versiones
        </Link>
      </div>

      {mensajeExito && (
        <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-800">
          {mensajeExito}
        </p>
      )}

      <section className="sigd-card rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="grid gap-3 sm:grid-cols-[1fr_20rem]">
          <label className="text-sm font-medium text-slate-700">
            Buscar trámite
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              onChange={(evento) => { setCargando(true); setError(""); setPagina(1); setQ(evento.target.value); }}
              placeholder="Código o denominación"
              value={q}
            />
          </label>
          <label className="text-sm font-medium text-slate-700">
            Rubro
            <select className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" onChange={(evento) => { setCargando(true); setError(""); setPagina(1); setRubro(evento.target.value); }} value={rubro}>
              <option value="">Todos los rubros</option>
              {rubros.map((opcion) => <option key={opcion} value={opcion}>{opcion}</option>)}
            </select>
          </label>
        </div>

        {error && <p className="sigd-alert-error mt-4" role="alert">{error}</p>}
        {cargando ? (
          <div className="py-6 space-y-3" role="status" aria-busy="true" aria-label="Cargando trámites">
            <span className="sr-only">Cargando trámites desde el servicio institucional…</span>
            <Skeleton variant="lines" lines={5} />
          </div>
        ) : tramites.length === 0 ? (
          <p className="sigd-empty py-8 text-sm">No se encontraron trámites para esos filtros.</p>
        ) : (
          <div className="mt-5 overflow-x-auto">
            <table className="sigd-table w-full min-w-[42rem] border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="p-3">Código</th>
                  <th className="p-3">Trámite</th>
                  <th className="p-3">Plazo</th>
                  {puedeEditar && <th className="p-3 text-right">Acciones</th>}
                </tr>
              </thead>
              <tbody>
                {tramites.map((tramite) => (
                  <tr className="border-t border-slate-100 hover:bg-blue-50/50" key={tramite.tramite_version_id}>
                    <td className="p-3 font-mono text-xs">{tramite.codigo}</td>
                    <td className="p-3"><button className="text-left font-semibold text-blue-800 hover:underline" onClick={() => void mostrarDetalle(tramite.codigo)}>{tramite.denominacion}</button></td>
                    <td className="p-3">{tramite.plazo_texto || "No especificado"}</td>
                    {puedeEditar && (
                      <td className="p-3 text-right">
                        <button
                          type="button"
                          onClick={() => void abrirEdicion(tramite.codigo)}
                          className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"
                        >
                          Editar
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!cargando && total > porPagina && (
          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-sm">
            <span className="text-slate-600">{total} trámites · página {pagina} de {Math.ceil(total / porPagina)}</span>
            <div className="flex gap-2">
              <button className="rounded-md border px-3 py-1.5 disabled:opacity-40" disabled={pagina <= 1} onClick={() => setPagina((actual) => actual - 1)} type="button">Anterior</button>
              <button className="rounded-md border px-3 py-1.5 disabled:opacity-40" disabled={pagina >= Math.ceil(total / porPagina)} onClick={() => setPagina((actual) => actual + 1)} type="button">Siguiente</button>
            </div>
          </div>
        )}
      </section>

      {seleccionado && (
        <section className="sigd-card mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Detalle del trámite">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="font-mono text-xs text-blue-700">{seleccionado.codigo}</p><h2 className="mt-1 text-xl font-bold">{seleccionado.denominacion}</h2></div>
            <div className="flex flex-wrap gap-2">
              {puedeEditar && (
                <button
                  type="button"
                  onClick={() => {
                    setMensajeExito("");
                    setTramiteEnEdicion(seleccionado);
                  }}
                  className="rounded-md bg-blue-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-800"
                >
                  Editar información
                </button>
              )}
              <button className="rounded-md border px-3 py-1 text-sm" onClick={() => setSeleccionado(null)}>Cerrar detalle</button>
            </div>
          </div>
          {seleccionado.observaciones?.includes("[VALIDAR]") && <p className="sigd-badge sigd-badge-borrador mt-4">Pendiente de validación</p>}
          {seleccionado.observaciones && /\[REVISAR(?:\s*:|\])/i.test(seleccionado.observaciones) && <p className="sigd-alert-warning mt-3">Esta ficha contiene datos transcritos que deben revisarse con el documento fuente.</p>}
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><dt className="text-xs font-semibold uppercase text-slate-500">Requisitos</dt><dd className="mt-1">{seleccionado.requisitos.length ? <ol className="list-decimal space-y-1 pl-5">{seleccionado.requisitos.map((requisito) => <li key={requisito.requisito_id}>{requisito.texto}</li>)}</ol> : "No figuran requisitos."}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Derecho de tramitación</dt><dd className="mt-1">{formatoMonto(seleccionado)}{seleccionado.derecho_porcentaje_uit != null && ` (${seleccionado.derecho_porcentaje_uit} % UIT)`}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Plazo</dt><dd className="mt-1">{seleccionado.plazo_texto || "No especificado"}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Rubro</dt><dd className="mt-1">{seleccionado.rubro}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Cuenta de pago</dt><dd className="mt-1">{seleccionado.cuenta_pago || "No especificada"}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Calificación / silencio</dt><dd className="mt-1">{seleccionado.calificacion} / {seleccionado.silencio_administrativo}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Unidad que recibe</dt><dd className="mt-1">{seleccionado.unidad_recibe || "No especificada"}</dd></div>
            <div><dt className="text-xs font-semibold uppercase text-slate-500">Autoridad que resuelve</dt><dd className="mt-1">{seleccionado.autoridad_resuelve || "No especificada"}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs font-semibold uppercase text-slate-500">Recursos</dt><dd className="mt-1 whitespace-pre-wrap">{seleccionado.recursos || "No especificados"}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs font-semibold uppercase text-slate-500">Base legal</dt><dd className="mt-1 whitespace-pre-wrap">{seleccionado.base_legal || "No especificada"}</dd></div>
          </dl>
        </section>
      )}

      {tramiteEnEdicion && accessToken && (
        <ModalEditarTramiteVigente
          tramite={tramiteEnEdicion}
          token={accessToken}
          onCerrar={() => setTramiteEnEdicion(null)}
          onGuardado={handleGuardado}
        />
      )}
    </main>
  );
}
