import { useState, useEffect } from 'react';
import type {
  CatalogoBorrador,
  CatalogoPublicacion,
} from '../../../services/catalogoInstitucionalService';
import { compararAvanzado } from '../../../services/catalogoInstitucionalService';

interface CatalogoModalComparadorProps {
  codigoCatalogo: 'TUPA' | 'SUIZA-BSP';
  publicaciones: CatalogoPublicacion[];
  borradores: CatalogoBorrador[];
  onCerrar: () => void;
}

export function CatalogoModalComparador({
  codigoCatalogo,
  publicaciones,
  borradores,
  onCerrar,
}: CatalogoModalComparadorProps) {
  const todasLasOpciones = [
    ...publicaciones.map(p => ({
      id: p.publicacion_id,
      nombre: `[Oficial] ${p.denominacion} (${p.anio}-V${p.numero_version}) ${p.resolucion ? `[${p.resolucion}]` : ''}`,
    })),
    ...borradores.map(b => ({
      id: b.borrador_id,
      nombre:
        b.estado === 'DESCARTADO'
          ? `[DESCARTADO] ${b.denominacion} (${b.anio}-V${b.numero_version})`
          : `[Borrador] ${b.denominacion} (${b.anio}-V${b.numero_version}) - ${b.estado}`,
    })),
  ];

  const [idA, setIdA] = useState<string>(todasLasOpciones[0]?.id || '');
  const [idB, setIdB] = useState<string>(todasLasOpciones[1]?.id || todasLasOpciones[0]?.id || '');
  const [cargando, setCargando] = useState<boolean>(false);
  const [resultado, setResultado] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [pestanaActiva, setPestanaActiva] = useState<'MODIFICADOS' | 'AGREGADOS' | 'RETIRADOS' | 'TARIFAS'>('MODIFICADOS');

  const ejecutarComparacion = async () => {
    if (!idA || !idB) return;
    if (idA === idB) {
      setError('Seleccione dos versiones o borradores distintos para comparar.');
      return;
    }
    setError(null);
    setCargando(true);
    try {
      const data = await compararAvanzado(idA, idB);
      setResultado(data);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Error al comparar versiones');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    if (idA && idB && idA !== idB) {
      ejecutarComparacion();
    }
  }, [idA, idB]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-100 text-purple-800 text-base font-bold">
              ⚖️
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Comparador Institucional de Versiones y Ediciones
              </h3>
              <p className="text-xs text-slate-500">Catálogo {codigoCatalogo}</p>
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

        <div className="p-4 border-b border-slate-200 bg-slate-50/50 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Versión Base (Antes / Anterior)
              </label>
              <select
                value={idA}
                onChange={(e) => setIdA(e.target.value)}
                className="w-full rounded-lg border border-slate-300 p-2 text-xs bg-white text-slate-800"
              >
                {todasLasOpciones.map(op => (
                  <option key={op.id} value={op.id}>{op.nombre}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Versión Comparada (Nuevo / Posterior)
              </label>
              <select
                value={idB}
                onChange={(e) => setIdB(e.target.value)}
                className="w-full rounded-lg border border-slate-300 p-2 text-xs bg-white text-slate-800"
              >
                {todasLasOpciones.map(op => (
                  <option key={op.id} value={op.id}>{op.nombre}</option>
                ))}
              </select>
            </div>
          </div>

          {error && (
            <div className="rounded-lg bg-red-50 p-2 text-xs text-red-700 border border-red-200">
              {error}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
          {cargando ? (
            <div className="text-center py-12 text-slate-500">
              <span className="text-2xl animate-spin inline-block">🔄</span>
              <p className="pt-2">Analizando y comparando snapshots...</p>
            </div>
          ) : resultado ? (
            <div className="space-y-4">
              {(resultado.versionA?.estado === 'DESCARTADO' || resultado.versionB?.estado === 'DESCARTADO') && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-900 space-y-1">
                  <div className="flex items-center gap-2 font-bold">
                    <span className="rounded-full bg-rose-200 px-2 py-0.5 text-[10px] font-extrabold text-rose-900">
                      VERSIÓN DESCARTADA EN COMPARACIÓN
                    </span>
                    <span>Solo referencia histórica y auditoría</span>
                  </div>
                  {[resultado.versionA, resultado.versionB]
                    .filter((v) => v?.estado === 'DESCARTADO')
                    .map((v: any) => (
                      <p key={v.id} className="text-[11px]">
                        <strong>{v.codigo_catalogo || codigoCatalogo} {v.anio}-V{v.numero_version}:</strong>{' '}
                        {v.motivo_descarte ? `Motivo: ${v.motivo_descarte}` : 'Borrador descartado administrativamente'}
                        {v.descartado_por_nombre ? ` · Por: ${v.descartado_por_nombre}` : ''}
                      </p>
                    ))}
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
                  <span className="text-xl font-bold text-blue-700 block">
                    {resultado.resumen?.totalModificados ?? 0}
                  </span>
                  <span className="text-[11px] text-blue-800 font-medium">Conceptos Modificados</span>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                  <span className="text-xl font-bold text-emerald-700 block">
                    {resultado.resumen?.totalAgregados ?? 0}
                  </span>
                  <span className="text-[11px] text-emerald-800 font-medium">Incorporados</span>
                </div>
                <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                  <span className="text-xl font-bold text-red-700 block">
                    {resultado.resumen?.totalEliminados ?? 0}
                  </span>
                  <span className="text-[11px] text-red-800 font-medium">Retirados</span>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <span className="text-xl font-bold text-amber-700 block">
                    {resultado.resumen?.totalVariacionesTarifarias ?? 0}
                  </span>
                  <span className="text-[11px] text-amber-800 font-medium">Variaciones de Tarifa</span>
                </div>
              </div>

              {/* TABS DE DETALLE */}
              <div className="flex border-b border-slate-200 gap-2">
                <button
                  type="button"
                  onClick={() => setPestanaActiva('MODIFICADOS')}
                  className={`pb-2 px-3 font-semibold text-xs border-b-2 transition ${
                    pestanaActiva === 'MODIFICADOS'
                      ? 'border-blue-600 text-blue-600'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Modificados ({resultado.modificados?.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setPestanaActiva('TARIFAS')}
                  className={`pb-2 px-3 font-semibold text-xs border-b-2 transition ${
                    pestanaActiva === 'TARIFAS'
                      ? 'border-amber-600 text-amber-600'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Tarifas ({resultado.variacionesTarifarias?.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setPestanaActiva('AGREGADOS')}
                  className={`pb-2 px-3 font-semibold text-xs border-b-2 transition ${
                    pestanaActiva === 'AGREGADOS'
                      ? 'border-emerald-600 text-emerald-600'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Incorporados ({resultado.agregados?.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setPestanaActiva('RETIRADOS')}
                  className={`pb-2 px-3 font-semibold text-xs border-b-2 transition ${
                    pestanaActiva === 'RETIRADOS'
                      ? 'border-red-600 text-red-600'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Retirados ({resultado.eliminados?.length ?? 0})
                </button>
              </div>

              {/* CONTENIDO DE PESTAÑAS */}
              {pestanaActiva === 'MODIFICADOS' && (
                <div className="space-y-3">
                  {resultado.modificados?.length === 0 ? (
                    <p className="text-slate-500 py-6 text-center">No se detectaron conceptos modificados entre ambas versiones.</p>
                  ) : (
                    resultado.modificados.map((m: any) => (
                      <div key={m.codigo} className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/50 space-y-2">
                        <div className="flex justify-between items-center">
                          <strong className="text-slate-900">{m.codigo} - {m.nombre}</strong>
                          <div className="flex gap-1.5 flex-wrap">
                            {m.cambioTarifa && <span className="rounded bg-amber-100 text-amber-800 text-[10px] px-1.5 py-0.5 font-bold">Tarifa</span>}
                            {m.cambioReq && <span className="rounded bg-indigo-100 text-indigo-800 text-[10px] px-1.5 py-0.5 font-bold">Requisitos</span>}
                            {m.cambioBaseLegal && <span className="rounded bg-emerald-100 text-emerald-800 text-[10px] px-1.5 py-0.5 font-bold">Base Legal</span>}
                            {m.cambioDependencia && <span className="rounded bg-sky-100 text-sky-800 text-[10px] px-1.5 py-0.5 font-bold">Dependencia</span>}
                            {m.cambioPlazo && <span className="rounded bg-purple-100 text-purple-800 text-[10px] px-1.5 py-0.5 font-bold">Plazo</span>}
                            {m.cambioRubro && <span className="rounded bg-teal-100 text-teal-800 text-[10px] px-1.5 py-0.5 font-bold">Rubro</span>}
                            {m.cambioDatos && !m.cambioBaseLegal && !m.cambioDependencia && !m.cambioPlazo && !m.cambioRubro && (
                              <span className="rounded bg-blue-100 text-blue-800 text-[10px] px-1.5 py-0.5 font-bold">Denominación</span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3 text-[11px] bg-white p-2.5 rounded-lg border border-slate-200">
                          <div>
                            <span className="text-slate-400 font-bold block mb-1">VERSIÓN BASE:</span>
                            <p className="text-slate-700"><strong>Monto:</strong> {m.anterior?.monto_texto || 'S/. 0.00'}</p>
                            <p className="text-slate-600 truncate"><strong>Dependencia:</strong> {m.anterior?.dependencia || 'N/A'}</p>
                            {m.anterior?.plazo && <p className="text-slate-500"><strong>Plazo:</strong> {m.anterior.plazo}</p>}
                            {m.anterior?.base_legal && <p className="text-slate-500 truncate"><strong>Base legal:</strong> {m.anterior.base_legal}</p>}
                          </div>
                          <div>
                            <span className="text-emerald-700 font-bold block mb-1">VERSIÓN COMPARADA:</span>
                            <p className="text-slate-900 font-semibold"><strong>Monto:</strong> {m.nuevo?.monto_texto || 'S/. 0.00'}</p>
                            <p className="text-slate-800 truncate"><strong>Dependencia:</strong> {m.nuevo?.dependencia || 'N/A'}</p>
                            {m.nuevo?.plazo && <p className="text-slate-700"><strong>Plazo:</strong> {m.nuevo.plazo}</p>}
                            {m.nuevo?.base_legal && <p className="text-slate-700 truncate"><strong>Base legal:</strong> {m.nuevo.base_legal}</p>}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {pestanaActiva === 'TARIFAS' && (
                <div className="space-y-2">
                  {resultado.variacionesTarifarias?.length === 0 ? (
                    <p className="text-slate-500 py-6 text-center">No hay variaciones tarifarias registradas.</p>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                          <tr>
                            <th className="p-2.5">Código</th>
                            <th className="p-2.5">Concepto</th>
                            <th className="p-2.5">Tarifa Anterior</th>
                            <th className="p-2.5">Nueva Tarifa</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {resultado.variacionesTarifarias.map((v: any) => (
                            <tr key={v.codigo} className="hover:bg-slate-50">
                              <td className="p-2.5 font-mono font-bold text-slate-900">{v.codigo}</td>
                              <td className="p-2.5 text-slate-800">{v.nombre}</td>
                              <td className="p-2.5 text-slate-500">{v.tarifaAnterior}</td>
                              <td className="p-2.5 font-bold text-emerald-700">{v.tarifaNueva}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {pestanaActiva === 'AGREGADOS' && (
                <div className="space-y-2">
                  {resultado.agregados?.length === 0 ? (
                    <p className="text-slate-500 py-6 text-center">No hay conceptos nuevos incorporados.</p>
                  ) : (
                    resultado.agregados.map((a: any) => (
                      <div key={a.codigo} className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                        <strong className="text-emerald-950 block">{a.codigo} - {a.nombre}</strong>
                        <span className="text-[11px] text-slate-600">{a.dependencia} • {a.monto_texto || 'S/. 0.00'}</span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {pestanaActiva === 'RETIRADOS' && (
                <div className="space-y-2">
                  {resultado.eliminados?.length === 0 ? (
                    <p className="text-slate-500 py-6 text-center">No hay conceptos retirados.</p>
                  ) : (
                    resultado.eliminados.map((r: any) => (
                      <div key={r.codigo} className="rounded-xl border border-red-200 bg-red-50/60 p-3 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <strong className="text-red-950 block text-xs">{r.codigo} - {r.nombre}</strong>
                          <span className="rounded-full bg-rose-200 text-rose-900 text-[10px] px-2.5 py-0.5 font-extrabold uppercase tracking-wide">
                            RETIRADO
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-600 block">{r.dependencia || 'Secretaría Académica'} • Tarifa: {r.monto_texto || 'Gratuito'}</span>
                        {(r.motivo_retiro || r.justificacion || r.observaciones) && (
                          <div className="mt-1 rounded-lg bg-white/90 p-2 border border-rose-200 text-[11px] text-rose-900">
                            <span className="font-bold text-rose-950">Justificación / Motivo de Retiro:</span> {r.motivo_retiro || r.justificacion || r.observaciones}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="text-center py-12 text-slate-400">
              Seleccione dos versiones para visualizar la auditoría comparativa de cambios.
            </div>
          )}
        </div>

        <div className="flex items-center justify-end border-t border-slate-200 px-6 py-3 bg-slate-50">
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-900 transition"
          >
            Cerrar Comparador
          </button>
        </div>
      </div>
    </div>
  );
}
