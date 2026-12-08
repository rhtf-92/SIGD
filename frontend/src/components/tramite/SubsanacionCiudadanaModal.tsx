import React, { useEffect, useState } from "react";
import {
  archivoPdfABase64,
  subsanacionCiudadanaService,
  type ArchivoSubsanacionPayload,
  type DtoObservacionActualCiudadana,
  type ResultadoSubsanacionCiudadanaDto,
} from "../../services/subsanacionCiudadana.service";
import { formatearFechaHoraLegible } from "../../utils/expedientePresentacion";

interface SubsanacionCiudadanaModalProps {
  isOpen: boolean;
  expedienteId: string;
  tokenSubsanacion?: string | null;
  onClose: () => void;
  onSubsanadoSuccess?: (resultado: ResultadoSubsanacionCiudadanaDto) => void;
}

export default function SubsanacionCiudadanaModal({
  isOpen,
  expedienteId,
  tokenSubsanacion,
  onClose,
  onSubsanadoSuccess,
}: SubsanacionCiudadanaModalProps) {
  const [cargando, setCargando] = useState(false);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<DtoObservacionActualCiudadana | null>(null);

  const [textoRespuesta, setTextoRespuesta] = useState("");
  const [archivosPorRequisito, setArchivosPorRequisito] = useState<
    Record<string, { nombreArchivo: string; contenidoBase64: string; tamanoBytes: number }>
  >({});
  const [archivosGenerales, setArchivosGenerales] = useState<
    Array<{ nombreArchivo: string; contenidoBase64: string; tamanoBytes: number }>
  >([]);
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultadoEnvio, setResultadoEnvio] = useState<ResultadoSubsanacionCiudadanaDto | null>(null);
  const [descargandoConstancia, setDescargandoConstancia] = useState(false);

  useEffect(() => {
    if (!isOpen || !expedienteId) return;
    let cancelado = false;

    setCargando(true);
    setErrorCarga(null);
    setErrorForm(null);
    setResultadoEnvio(null);
    setTextoRespuesta("");
    setArchivosPorRequisito({});
    setArchivosGenerales([]);

    subsanacionCiudadanaService
      .obtenerObservacionActual(expedienteId, tokenSubsanacion)
      .then((data) => {
        if (!cancelado) setDetalle(data);
      })
      .catch((err: unknown) => {
        if (!cancelado) {
          const msg =
            (err as { response?: { data?: { message?: string; detail?: string } } })?.response?.data?.message ||
            (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
            (err instanceof Error ? err.message : "No se pudo consultar el detalle de la observación.");
          setErrorCarga(msg);
        }
      })
      .finally(() => {
        if (!cancelado) setCargando(false);
      });

    return () => {
      cancelado = true;
    };
  }, [isOpen, expedienteId, tokenSubsanacion]);

  if (!isOpen) return null;

  const obs = detalle?.observacionActual ?? null;
  const reqsAfectados = obs?.requisitosAfectadosDetalle ?? [];
  const reqsConArchivo = reqsAfectados.filter((r) => r.requiereArchivo);
  const reqsSinArchivo = reqsAfectados.filter((r) => !r.requiereArchivo);

  const handleSeleccionArchivoRequisito = async (idRequisito: string, files: FileList | null) => {
    setErrorForm(null);
    const file = files?.[0];
    if (!file) {
      setArchivosPorRequisito((prev) => {
        const copy = { ...prev };
        delete copy[idRequisito];
        return copy;
      });
      return;
    }
    try {
      const contenidoBase64 = await archivoPdfABase64(file);
      setArchivosPorRequisito((prev) => ({
        ...prev,
        [idRequisito]: { nombreArchivo: file.name, contenidoBase64, tamanoBytes: file.size },
      }));
    } catch (err) {
      setErrorForm(err instanceof Error ? err.message : "Archivo PDF inválido.");
    }
  };

  const handleAgregarArchivoGeneral = async (files: FileList | null) => {
    setErrorForm(null);
    if (!files || files.length === 0) return;
    try {
      const nuevos: Array<{ nombreArchivo: string; contenidoBase64: string; tamanoBytes: number }> = [];
      for (const file of Array.from(files)) {
        if (archivosGenerales.length + Object.keys(archivosPorRequisito).length + nuevos.length >= 5) {
          throw new Error("Puede adjuntar un máximo de 5 archivos PDF por subsanación.");
        }
        const contenidoBase64 = await archivoPdfABase64(file);
        nuevos.push({ nombreArchivo: file.name, contenidoBase64, tamanoBytes: file.size });
      }
      setArchivosGenerales((prev) => [...prev, ...nuevos]);
    } catch (err) {
      setErrorForm(err instanceof Error ? err.message : "Archivo PDF inválido.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detalle || !detalle.puedeSubsanar || enviando) return;
    setErrorForm(null);

    const textoLimpio = textoRespuesta.trim();
    if (textoLimpio.length < 3) {
      setErrorForm("Por favor describe la corrección o aclaración realizada (mínimo 3 caracteres).");
      return;
    }

    const faltaArchivoRequisito = reqsConArchivo.find((r) => r.obligatorio && !archivosPorRequisito[r.idRequisito]);
    if (faltaArchivoRequisito && archivosGenerales.length === 0) {
      setErrorForm(
        `Debes adjuntar un archivo PDF corregido para el requisito "${faltaArchivoRequisito.nombre}".`,
      );
      return;
    }

    const documentosAdjuntos: ArchivoSubsanacionPayload[] = [
      ...Object.entries(archivosPorRequisito).map(([idRequisito, archivo]) => ({
        nombreArchivo: archivo.nombreArchivo,
        contenidoBase64: archivo.contenidoBase64,
        idRequisito,
      })),
      ...archivosGenerales.map((archivo) => ({
        nombreArchivo: archivo.nombreArchivo,
        contenidoBase64: archivo.contenidoBase64,
      })),
    ];

    const subsanacionesRequisitos = reqsAfectados.map((r) => ({
      idRequisito: r.idRequisito,
      evidenciaPreviaId: r.evidenciaPreviaId,
      observacion: textoLimpio,
    }));

    setEnviando(true);
    try {
      const res = await subsanacionCiudadanaService.enviarSubsanacion(
        expedienteId,
        {
          textoRespuesta: textoLimpio,
          documentosAdjuntos,
          subsanacionesRequisitos,
        },
        tokenSubsanacion,
      );
      setResultadoEnvio(res);
      const actualizado = await subsanacionCiudadanaService
        .obtenerObservacionActual(expedienteId, tokenSubsanacion)
        .catch(() => null);
      if (actualizado) setDetalle(actualizado);
      onSubsanadoSuccess?.(res);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string; detail?: string } } })?.response?.data?.message ||
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        (err instanceof Error ? err.message : "No se pudo registrar la subsanación.");
      setErrorForm(msg);
    } finally {
      setEnviando(false);
    }
  };

  const handleDescargarConstancia = async (numeroConstancia: string) => {
    setDescargandoConstancia(true);
    try {
      await subsanacionCiudadanaService.descargarConstanciaPdf(
        expedienteId,
        numeroConstancia,
        tokenSubsanacion,
      );
    } finally {
      setDescargandoConstancia(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-modal-subsanacion"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden my-auto">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-900 px-6 py-4 text-white">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              Subsanación de Observaciones · SIGD
            </span>
            <h2 id="titulo-modal-subsanacion" className="text-lg font-bold mt-0.5">
              {detalle ? `Expediente ${detalle.cut}` : "Cargando observación..."}
            </h2>
            {detalle?.asunto && (
              <p className="text-xs text-slate-300 mt-0.5 line-clamp-1">{detalle.asunto}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white transition"
            aria-label="Cerrar ventana"
          >
            ✕
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto text-sm">
          {cargando && (
            <div className="py-10 text-center space-y-2">
              <div className="inline-block h-7 w-7 animate-spin rounded-full border-4 border-blue-700 border-r-transparent" />
              <p className="text-xs text-slate-500 font-medium">
                Consultando detalle oficial de la observación...
              </p>
            </div>
          )}

          {!cargando && errorCarga && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
              {errorCarga}
            </div>
          )}

          {!cargando && !errorCarga && detalle && (
            <>
              {/* Constancia inmediata post-envío */}
              {resultadoEnvio && (
                <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 space-y-3 text-xs text-emerald-950">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-white font-bold">
                        ✓
                      </span>
                      <div>
                        <p className="font-bold text-sm">Subsanación enviada correctamente</p>
                        <p className="text-emerald-800">
                          Estado actualizado a <strong>SUBSANADO</strong> (pendiente de revisión institucional).
                        </p>
                      </div>
                    </div>
                    <span className="rounded-lg bg-white border border-emerald-200 px-2.5 py-1 font-mono font-bold text-emerald-900">
                      {resultadoEnvio.numeroConstancia}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg bg-white/80 p-3 border border-emerald-200">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Fecha y hora</span>
                      <span className="font-semibold">{formatearFechaHoraLegible(resultadoEnvio.fechaSubsanacion)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Archivos presentados</span>
                      <span className="font-semibold">
                        {resultadoEnvio.documentosAdjuntos.length > 0
                          ? `${resultadoEnvio.documentosAdjuntos.length} documento(s) PDF`
                          : "Respuesta textual sin archivos"}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={descargandoConstancia}
                    onClick={() => void handleDescargarConstancia(resultadoEnvio.numeroConstancia)}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-4 py-2 font-bold text-white transition cursor-pointer disabled:opacity-60"
                  >
                    {descargandoConstancia ? "Generando PDF..." : "⬇ Descargar Constancia de Subsanación (.PDF)"}
                  </button>
                </div>
              )}

              {/* Detalle de la Observación Recibida */}
              {obs ? (
                <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold uppercase tracking-wider text-amber-900">
                      Observación #{obs.numeroObservacion} · {obs.areaObservacionNombre || "Unidad Evaluadora"}
                    </span>
                    <span className="text-slate-600">
                      Emitida: {formatearFechaHoraLegible(obs.creadoEn)}
                    </span>
                  </div>

                  <div className="rounded-lg bg-white border border-amber-200 p-3 text-slate-900">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                      Motivo de la observación
                    </span>
                    <p className="whitespace-pre-line font-medium leading-relaxed">{obs.motivo}</p>
                  </div>

                  {obs.fechaLimiteSubsanacion && (
                    <p className="text-[11px] font-semibold text-amber-900">
                      Plazo referencial de atención: {formatearFechaHoraLegible(obs.fechaLimiteSubsanacion)}
                    </p>
                  )}

                  {reqsAfectados.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-900 block">
                        Requisitos o datos observados ({reqsAfectados.length})
                      </span>
                      <ul className="space-y-1.5">
                        {reqsAfectados.map((req) => (
                          <li
                            key={req.idRequisito}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2"
                          >
                            <div>
                              <p className="font-bold text-slate-900">{req.nombre}</p>
                              {req.documentoPrevioNombre && (
                                <p className="text-[11px] text-slate-500">
                                  Documento previo: <span className="font-mono">{req.documentoPrevioNombre}</span>
                                </p>
                              )}
                            </div>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                                req.requiereArchivo
                                  ? "bg-rose-50 text-rose-800 border-rose-200"
                                  : "bg-sky-50 text-sky-800 border-sky-200"
                              }`}
                            >
                              {req.requiereArchivo ? "Requiere PDF corregido" : "Corrección textual / dato"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                  No se registran observaciones activas para este expediente.
                </div>
              )}

              {/* Formulario de Respuesta Ciudadana cuando está OBSERVADO */}
              {detalle.puedeSubsanar ? (
                <form onSubmit={handleSubmit} className="space-y-4 text-xs">
                  <div>
                    <label htmlFor="respuesta-subsanacion" className="block font-bold text-slate-800 mb-1">
                      Respuesta / aclaración ciudadana <span className="text-rose-600">*</span>
                    </label>
                    <textarea
                      id="respuesta-subsanacion"
                      rows={4}
                      value={textoRespuesta}
                      onChange={(e) => setTextoRespuesta(e.target.value)}
                      required
                      minLength={3}
                      maxLength={3000}
                      placeholder="Explica los datos corregidos, precisiones solicitadas o los documentos adjuntos..."
                      className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
                    />
                  </div>

                  {/* Carga por requisito afectado que sí requiere PDF */}
                  {reqsConArchivo.length > 0 && (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <p className="font-bold text-slate-900">
                        Documentos PDF observados a subsanar
                      </p>
                      {reqsConArchivo.map((req) => {
                        const seleccionado = archivosPorRequisito[req.idRequisito];
                        return (
                          <div key={req.idRequisito} className="rounded-lg border border-slate-200 bg-white p-3 space-y-1.5">
                            <label className="block font-semibold text-slate-800">
                              {req.nombre} {req.obligatorio && <span className="text-rose-600">*</span>}
                            </label>
                            <input
                              type="file"
                              accept="application/pdf,.pdf"
                              onChange={(e) => void handleSeleccionArchivoRequisito(req.idRequisito, e.target.files)}
                              className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-50 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-blue-700 hover:file:bg-blue-100"
                            />
                            {seleccionado && (
                              <p className="text-[11px] font-semibold text-emerald-700">
                                ✓ Listo: {seleccionado.nombreArchivo} ({Math.max(1, Math.round(seleccionado.tamanoBytes / 1024))} KB)
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Carga opcional de PDF general (permite 0 archivos si solo requiere texto) */}
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor="subsanacion-pdf-opcional" className="font-bold text-slate-800">
                        {reqsConArchivo.length > 0
                          ? "Documentos PDF adicionales (opcional)"
                          : "Adjuntar documento PDF de respaldo (opcional)"}
                      </label>
                      {detalle.permiteSoloTexto && reqsSinArchivo.length >= 0 && (
                        <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          Puede enviarse solo con respuesta textual (0 archivos)
                        </span>
                      )}
                    </div>
                    <input
                      id="subsanacion-pdf-opcional"
                      type="file"
                      accept="application/pdf,.pdf"
                      multiple
                      onChange={(e) => void handleAgregarArchivoGeneral(e.target.files)}
                      className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-200 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-800 hover:file:bg-slate-300"
                    />
                    {archivosGenerales.length > 0 && (
                      <ul className="space-y-1 pt-1">
                        {archivosGenerales.map((arch, idx) => (
                          <li key={`${arch.nombreArchivo}-${idx}`} className="flex items-center justify-between rounded bg-white border border-slate-200 px-2.5 py-1.5">
                            <span className="font-mono text-[11px] text-slate-800">
                              📄 {arch.nombreArchivo} ({Math.max(1, Math.round(arch.tamanoBytes / 1024))} KB)
                            </span>
                            <button
                              type="button"
                              onClick={() => setArchivosGenerales((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-rose-600 font-bold hover:underline"
                            >
                              Quitar
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {errorForm && (
                    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                      {errorForm}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 transition"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={enviando}
                      className="rounded-xl bg-blue-700 hover:bg-blue-800 px-5 py-2 font-bold text-white shadow-xs transition disabled:opacity-60 cursor-pointer"
                    >
                      {enviando ? "Enviando subsanación..." : "Enviar Subsanación Formal"}
                    </button>
                  </div>
                </form>
              ) : (
                /* Vista de subsanación ya enviada / estado no observable */
                obs?.estadoObservacion === "SUBSANADO" || obs?.estadoObservacion === "REVISADO" ? (
                  <section className="rounded-xl border border-teal-200 bg-teal-50/70 p-4 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-teal-950 uppercase tracking-wider">
                        Subsanación presentada por el administrado
                      </span>
                      {obs.numeroConstancia && (
                        <span className="font-mono font-bold text-teal-900 bg-white px-2 py-0.5 rounded border border-teal-200">
                          {obs.numeroConstancia}
                        </span>
                      )}
                    </div>
                    {obs.motivoSubsanacion && (
                      <p className="rounded-lg bg-white border border-teal-200 p-3 text-slate-800 whitespace-pre-line">
                        {obs.motivoSubsanacion}
                      </p>
                    )}
                    {obs.subsanadoEn && (
                      <p className="text-[11px] text-teal-900">
                        Registrada el {formatearFechaHoraLegible(obs.subsanadoEn)} · Canal: {obs.canalSubsanacion || "VIRTUAL"}
                      </p>
                    )}
                    {obs.documentosSubsanacion && obs.documentosSubsanacion.length > 0 && (
                      <ul className="space-y-1">
                        {obs.documentosSubsanacion.map((d) => (
                          <li key={d.documentoAdjuntoId} className="font-mono text-[11px] text-slate-700 bg-white px-2.5 py-1 rounded border border-teal-100">
                            📄 {d.nombreArchivo} ({Math.max(1, Math.round(d.tamanoBytes / 1024))} KB)
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                      <span className="text-[11px] text-teal-800 font-medium">
                        {detalle.motivoBloqueo}
                      </span>
                      {obs.numeroConstancia && (
                        <button
                          type="button"
                          disabled={descargandoConstancia}
                          onClick={() => void handleDescargarConstancia(obs.numeroConstancia!)}
                          className="rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-1.5 font-bold text-white transition cursor-pointer"
                        >
                          {descargandoConstancia ? "Generando..." : "⬇ Descargar Constancia (.PDF)"}
                        </button>
                      )}
                    </div>
                  </section>
                ) : (
                  detalle.motivoBloqueo && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                      {detalle.motivoBloqueo}
                    </div>
                  )
                )
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
