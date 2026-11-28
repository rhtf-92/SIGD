import { useState } from 'react';
import type {
  CatalogoBorrador,
  CatalogoPublicacion,
} from '../../../services/catalogoInstitucionalService';
import {
  descargarArchivoBlob,
  exportarCatalogoExcel,
  exportarCatalogoPdf,
} from '../../../services/catalogoInstitucionalService';

interface CatalogoModalHistorialProps {
  codigoCatalogo: 'TUPA' | 'SUIZA-BSP';
  publicaciones: CatalogoPublicacion[];
  borradores: CatalogoBorrador[];
  onCerrar: () => void;
  onSeleccionarPublicacion?: (pub: CatalogoPublicacion) => void;
  onSeleccionarBorrador?: (borrador: CatalogoBorrador) => void;
}

export function CatalogoModalHistorial({
  codigoCatalogo,
  publicaciones,
  borradores,
  onCerrar,
  onSeleccionarPublicacion,
  onSeleccionarBorrador,
}: CatalogoModalHistorialProps) {
  const [descargando, setDescargando] = useState<string | null>(null);
  const borradoresActivos = borradores.filter((b) => b.estado !== 'DESCARTADO' && b.estado !== 'PUBLICADO');
  const borradoresDescartados = borradores.filter((b) => b.estado === 'DESCARTADO');

  const handleExportPdf = async (pubId?: string) => {
    try {
      setDescargando(`pdf-${pubId || 'vigente'}`);
      const { blob, filename } = await exportarCatalogoPdf(codigoCatalogo, pubId);
      descargarArchivoBlob(blob, filename);
    } catch (e: any) {
      alert(e?.message || 'Error al exportar PDF histórico');
    } finally {
      setDescargando(null);
    }
  };

  const handleExportExcel = async (pubId?: string) => {
    try {
      setDescargando(`excel-${pubId || 'vigente'}`);
      const { blob, filename } = await exportarCatalogoExcel(codigoCatalogo, pubId);
      descargarArchivoBlob(blob, filename);
    } catch (e: any) {
      alert(e?.message || 'Error al exportar Excel histórico');
    } finally {
      setDescargando(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-200 text-slate-800 text-base font-bold">
              📚
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Historial Institucional de Ediciones y Revisiones
              </h3>
              <p className="text-xs text-slate-500">
                Catálogo {codigoCatalogo === 'SUIZA-BSP' ? 'de Bienes y Servicios Productivos' : 'TUPA'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
          {/* SECCIÓN 1: BORRADORES EN CURSO */}
          {borradoresActivos.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                <span className="font-bold text-amber-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <span>⏳</span> Revisiones y Borradores en Curso ({borradoresActivos.length})
                </span>
                <span className="text-[11px] text-amber-700">Modificables antes de publicación</span>
              </div>
              <div className="space-y-2">
                {borradoresActivos.map((b) => (
                  <div
                    key={b.borrador_id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 hover:bg-amber-50 transition"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">{b.denominacion}</span>
                        <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                          {b.estado}
                        </span>
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                          {b.tipo_edicion === 'NUEVA_EDICION_ANUAL' ? 'Edición Anual' : 'Revisión'}
                        </span>
                      </div>
                      <p className="text-slate-600 text-xs">{b.motivo}</p>
                      <div className="text-[10px] text-slate-500 flex gap-4 pt-0.5">
                        <span>Conceptos activos: {b.conceptos_activos ?? b.total_conceptos ?? 0}</span>
                        <span>Creado: {new Date(b.creado_en).toLocaleDateString()}</span>
                        <span>Por: {b.usuario_nombre || 'Administrador'}</span>
                      </div>
                    </div>

                    {onSeleccionarBorrador && (
                      <button
                        type="button"
                        onClick={() => {
                          onSeleccionarBorrador(b);
                          onCerrar();
                        }}
                        className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 transition shrink-0"
                      >
                        Abrir Borrador
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SECCIÓN 1B: BORRADORES DESCARTADOS (AUDITORÍA E INHABILITACIÓN) */}
          {borradoresDescartados.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-rose-200 pb-2">
                <span className="font-bold text-rose-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <span>🚫</span> Borradores Descartados ({borradoresDescartados.length})
                </span>
                <span className="text-[11px] text-rose-700">Inactivos · Conservados solo para auditoría</span>
              </div>
              <div className="space-y-2">
                {borradoresDescartados.map((b) => (
                  <div
                    key={b.borrador_id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/40 p-3.5"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-800 text-sm line-through decoration-rose-400">
                          {b.denominacion}
                        </span>
                        <span className="rounded-full bg-rose-100 border border-rose-300 px-2 py-0.5 text-[10px] font-extrabold text-rose-800">
                          DESCARTADO
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          {b.anio}-V{b.numero_version}
                        </span>
                      </div>
                      <p className="text-rose-900 text-xs">
                        <strong>Motivo del descarte:</strong> {b.motivo_descarte || b.motivo}
                      </p>
                      <div className="text-[10px] text-slate-600 flex flex-wrap gap-4 pt-0.5">
                        <span>Descartado por: {b.descartado_por_nombre || b.usuario_nombre || 'Administrador'}</span>
                        <span>
                          Fecha/Hora: {new Date(b.descartado_en || b.actualizado_en).toLocaleString()}
                        </span>
                        <span>Conceptos preservados: {b.total_conceptos ?? 0}</span>
                      </div>
                    </div>

                    <span className="rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600 shrink-0">
                      Solo Auditoría
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SECCIÓN 2: PUBLICACIONES OFICIALES Y SNAPSHOTS HISTÓRICOS */}
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <span>🏛️</span> Publicaciones Oficiales y Snapshots Históricos ({publicaciones.length})
              </span>
              <span className="text-[11px] text-slate-500">Inmutabilidad estricta (WORM)</span>
            </div>

            {publicaciones.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-slate-500">
                <p className="text-sm font-semibold">No se registran publicaciones oficiales previas para {codigoCatalogo}.</p>
                <p className="text-xs pt-1">
                  {codigoCatalogo === 'SUIZA-BSP'
                    ? 'Los 33 conceptos productivos se encuentran en catálogo activo de trabajo a la espera de la Resolución Directoral institucional.'
                    : 'Aún no se ha realizado ninguna publicación oficial.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {publicaciones.map((p) => {
                  const esVigente = p.vigente;
                  return (
                    <div
                      key={p.publicacion_id}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border p-4 transition ${
                        esVigente
                          ? 'border-emerald-300 bg-emerald-50/40 shadow-xs'
                          : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 text-sm">
                            {p.denominacion}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                              esVigente
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {esVigente ? 'PUBLICACIÓN OFICIAL VIGENTE' : 'HISTÓRICO'}
                          </span>
                          {p.resolucion && (
                            <span className="rounded-md bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800 font-mono">
                              {p.resolucion}
                            </span>
                          )}
                        </div>

                        {p.autoridad_emisora && (
                          <p className="text-[11px] text-slate-600">
                            Autoridad emisora: <strong>{p.autoridad_emisora}</strong>
                            {p.fecha_resolucion && ` • Fecha: ${p.fecha_resolucion}`}
                          </p>
                        )}

                        <div className="flex flex-wrap gap-4 text-[10px] text-slate-500 font-mono">
                          <span>Total conceptos: {p.total_conceptos}</span>
                          <span>Publicado: {new Date(p.fecha_publicacion || p.creado_en).toLocaleString()}</span>
                          {p.hash_integridad && (
                            <span className="truncate max-w-xs" title={p.hash_integridad}>
                              Hash: {p.hash_integridad.substring(0, 16)}...
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleExportPdf(p.publicacion_id)}
                          disabled={descargando === `pdf-${p.publicacion_id}`}
                          className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 transition disabled:opacity-50"
                        >
                          {descargando === `pdf-${p.publicacion_id}` ? '...' : 'PDF'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportExcel(p.publicacion_id)}
                          disabled={descargando === `excel-${p.publicacion_id}`}
                          className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 transition disabled:opacity-50"
                        >
                          {descargando === `excel-${p.publicacion_id}` ? '...' : 'Excel'}
                        </button>
                        {onSeleccionarPublicacion && (
                          <button
                            type="button"
                            onClick={() => {
                              onSeleccionarPublicacion(p);
                              onCerrar();
                            }}
                            className="rounded-lg bg-slate-800 px-3 py-1 text-[11px] font-semibold text-white hover:bg-slate-900 transition"
                          >
                            Ver Detalle
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end border-t border-slate-200 px-6 py-3 bg-slate-50">
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-900 transition"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
