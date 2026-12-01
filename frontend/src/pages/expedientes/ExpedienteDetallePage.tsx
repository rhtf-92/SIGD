import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import ExpedienteTimeline from "../../components/expedientes/ExpedienteTimeline";
import ExpedienteClasificacion from "../../components/expedientes/ExpedienteClasificacion";
import ExpedienteMetadatos from "../../components/expedientes/ExpedienteMetadatos";
import ExpedienteVersiones from "../../components/expedientes/ExpedienteVersiones";
import FoliadoDocumentoViewer from "../../components/expedientes/FoliadoDocumentoViewer";
import DerivacionModal from "../../components/expedientes/DerivacionModal";
import ObservacionModal from "../../components/expedientes/ObservacionModal";
import AcumulacionModal from "../../components/expedientes/AcumulacionModal";
import ExpedienteActionToast from "../../components/expedientes/ExpedienteActionToast";
import SlaBadge from "../../components/expedientes/SlaBadge";
import { useExpedientesBase } from "../../hooks/useBandejaExpedientes";
import { useExpedienteTimeline } from "../../hooks/useExpedienteTimeline";
import { useExpedienteActions } from "../../hooks/useExpedienteActions";
import {
  extraerSiglaUnidad,
  obtenerDestinosFrecuentes,
  useUnidadesDestino,
} from "../../hooks/useUnidadesDestino";
import { crearServicioExpedienteActions } from "../../api/expedienteActions";
import { useAuthStore } from "../../stores/authStore";
import type { DocumentoExpediente } from "../../types/ccdArchivistica";

const ROLES_FIRMANTES = new Set(["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "ESPECIALISTA"]);

export default function ExpedienteDetallePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { usuario } = useAuthStore();
  const puedeFirmar = Boolean(usuario?.rol && ROLES_FIRMANTES.has(usuario.rol));

  const [modalActivo, setModalActivo] = useState<"derivacion" | "observacion" | "acumulacion" | null>(null);
  const [destinoPreseleccionado, setDestinoPreseleccionado] = useState<string | undefined>(undefined);

  const { data: expedientes, isLoading: cargandoExpediente, isError: errorExpediente } =
    useExpedientesBase();
  const expediente = expedientes?.find((exp) => exp.id === id);

  const { data: eventos, isLoading: cargandoTimeline, isError: errorTimeline } =
    useExpedienteTimeline(id);

  const servicioExpediente = useMemo(
    () =>
      crearServicioExpedienteActions({
        derivacion: {
          construirPayload: (entrada) => ({
            destinos: [{ area_destino_id: entrada.unidadDestinoId, es_copia: false }],
            proveido: entrada.proveido || "Derivación de expediente",
          }),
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
            expedientesConexos: entrada.conexos.map((c) => c.id),
            motivo: entrada.motivo,
          });
        },
      }),
    [],
  );

  const acciones = useExpedienteActions({
    servicio: servicioExpediente,
    obtenerClavesAfectadas: () => [
      ["expedientes", "base"],
      ["expedientes"],
      ["expediente", id],
      ["expedientes", id, "timeline"],
    ],
  });

  const expedienteParaAccion = useMemo(() => {
    if (!expediente) return { id: "", codigo: "", unidadOrigenId: "" };
    return {
      id: expediente.id,
      codigo: expediente.codigoExpediente,
      unidadOrigenId: expediente.areaOrigen,
    };
  }, [expediente]);

  const { unidades: unidadesDestino } = useUnidadesDestino();

  const destinosRapidos = useMemo(
    () => obtenerDestinosFrecuentes(unidadesDestino, expediente?.areaOrigen),
    [unidadesDestino, expediente?.areaOrigen],
  );

  function abrirDerivacion(destinoId?: string) {
    setDestinoPreseleccionado(destinoId);
    setModalActivo("derivacion");
  }

  const documentosFoliados: DocumentoExpediente[] = useMemo(() => {
    if (!expediente || expediente.versionesDocumentos.length === 0) {
      return [
        {
          id: "doc-folio-1",
          nombre: "Expediente_Principal_Foliado.pdf",
          folios: [
            { numero: 1, pagina: 1, urlImagen: "/src/dev/folio-ejemplo.svg" },
            { numero: 2, pagina: 2, urlImagen: "/src/dev/folio-ejemplo.svg" },
          ],
        },
      ];
    }
    return expediente.versionesDocumentos.map((ver, idx) => ({
      id: ver.versionId,
      nombre: ver.nombreArchivo,
      folios: [
        {
          numero: idx + 1,
          pagina: 1,
          urlImagen: "/src/dev/folio-ejemplo.svg",
        },
      ],
    }));
  }, [expediente]);

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-6 py-5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => navigate("/expedientes")}
              className="mb-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              ← Volver a la Bandeja
            </button>
            {expediente && (
              <SlaBadge
                fechaIngreso={expediente.fechaIngreso}
                fechaLimiteAtencion={expediente.fechaLimiteAtencion}
              />
            )}
          </div>

          <p className="text-sm font-bold text-blue-700">SIGD · IESTP "Suiza"</p>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="break-words text-2xl font-bold">
                {expediente ? expediente.codigoExpediente : "Detalle de Expediente"}
              </h1>
              {expediente && (
                <p className="mt-1 text-sm text-slate-500">{expediente.asunto}</p>
              )}
            </div>

            {expediente && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => abrirDerivacion()}
                  className="rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-800 transition"
                >
                  Derivar Expediente
                </button>
                <Link
                  to={`/administracion/atencion?cut=${encodeURIComponent(expediente.codigoExpediente)}`}
                  className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-900 hover:bg-blue-100 transition"
                >
                  Atención / Estados
                </Link>
                {puedeFirmar && (
                  <Link
                    to={`/administracion/firma-dnie?cut=${encodeURIComponent(expediente.codigoExpediente)}&asunto=${encodeURIComponent(expediente.asunto)}`}
                    className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-800 transition"
                  >
                    Firmar con DNIe →
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => setModalActivo("observacion")}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 transition"
                >
                  Observar / Suspender
                </button>
                <button
                  type="button"
                  onClick={() => setModalActivo("acumulacion")}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  Acumular
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {cargandoExpediente && (
          <p className="text-sm text-slate-500">Cargando expediente…</p>
        )}

        {errorExpediente && (
          <p role="alert" className="rounded-xl border border-red-200 bg-white p-6 text-sm text-red-800">
            No se pudo cargar el expediente. Vuelve a la bandeja e inténtalo nuevamente.
          </p>
        )}

        {!cargandoExpediente && !errorExpediente && !expediente && (
          <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            No se encontró el expediente solicitado.
          </p>
        )}

        {expediente && (
          <>
            <section
              aria-label="Derivación rápida por botones"
              className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-blue-900">
                    Derivación rápida por botones
                  </h2>
                  <p className="text-xs text-slate-500">
                    Elige el área de destino en un clic para precargar la derivación y su proveído.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => abrirDerivacion()}
                  className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                >
                  Más áreas…
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {destinosRapidos.map((unidad) => {
                  const { titulo, sigla } = extraerSiglaUnidad(unidad.nombre);
                  return (
                    <button
                      key={unidad.id}
                      type="button"
                      onClick={() => abrirDerivacion(unidad.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-semibold text-blue-950 transition hover:border-blue-600 hover:bg-blue-700 hover:text-white"
                    >
                      <span>→ {titulo}</span>
                      {sigla && (
                        <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-800">
                          {sigla}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            <ExpedienteMetadatos expediente={expediente} />
            <ExpedienteClasificacion clasificacion={expediente.clasificacionCCD} />

            {/* Visor Oficial de Foliado AGN (ENT-M03-04) */}
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-3 mb-4">
                Visor de Foliado Continuo Oficial (F. 1 a N) — Directivas AGN
              </h2>
              <FoliadoDocumentoViewer
                recurso={{ estado: "listo", datos: documentosFoliados }}
              />
            </section>

            <ExpedienteVersiones versiones={expediente.versionesDocumentos} />

            {errorTimeline ? (
              <p role="alert" className="rounded-xl border border-red-200 bg-white p-6 text-sm text-red-800">
                No se pudo cargar la Hoja de Ruta y Trazabilidad.
              </p>
            ) : (
              <ExpedienteTimeline eventos={eventos ?? []} cargando={cargandoTimeline} />
            )}

            {/* Modales de Acciones Procesales */}
            <DerivacionModal
              open={modalActivo === "derivacion"}
              onClose={() => {
                setModalActivo(null);
                setDestinoPreseleccionado(undefined);
              }}
              expediente={expedienteParaAccion}
              unidades={{ estado: "listo", datos: unidadesDestino }}
              accion={acciones.derivacion}
              destinoInicialId={destinoPreseleccionado}
            />

            <ObservacionModal
              open={modalActivo === "observacion"}
              onClose={() => setModalActivo(null)}
              expediente={expedienteParaAccion}
              accion={acciones.observacion}
            />

            <AcumulacionModal
              open={modalActivo === "acumulacion"}
              onClose={() => setModalActivo(null)}
              expediente={expedienteParaAccion}
              accion={acciones.acumulacion}
            />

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
