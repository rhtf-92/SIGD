import React, { useState } from 'react';
import type { CatalogoPublicacion, CatalogoBorrador } from '../../../services/catalogoInstitucionalService';

interface CatalogoModalEdicionProps {
  tipo: 'EDICION' | 'REVISION';
  codigoCatalogo: 'TUPA' | 'SUIZA-BSP';
  anioActual: number;
  publicacionesPrevias: CatalogoPublicacion[];
  borradoresPrevios?: CatalogoBorrador[];
  onCerrar: () => void;
  onCrear: (data: {
    anio: number;
    origen_publicacion_id?: string | null;
    copiar_conceptos?: boolean;
    motivo: string;
    observaciones?: string;
  }) => Promise<void>;
}

export function CatalogoModalEdicion({
  tipo,
  codigoCatalogo,
  anioActual,
  publicacionesPrevias,
  borradoresPrevios,
  onCerrar,
  onCrear,
}: CatalogoModalEdicionProps) {
  const aniosExistentes = React.useMemo(() => {
    const setAnios = new Set<number>();
    publicacionesPrevias.forEach((p) => setAnios.add(p.anio));
    (borradoresPrevios || []).forEach((b) => setAnios.add(b.anio));
    if (setAnios.size === 0) setAnios.add(anioActual);
    return Array.from(setAnios).sort((a, b) => b - a);
  }, [publicacionesPrevias, borradoresPrevios, anioActual]);

  const maxAnioExistente = aniosExistentes[0] ?? anioActual;
  const [anio, setAnio] = useState<number>(tipo === 'EDICION' ? maxAnioExistente + 1 : anioActual);
  const [valorUit, setValorUit] = useState<number>(5500);
  const [origenPubId, setOrigenPubId] = useState<string>('');
  const [copiarConceptos, setCopiarConceptos] = useState<boolean>(true);
  const [motivo, setMotivo] = useState<string>('');
  const [observaciones, setObservaciones] = useState<string>('');
  const [enviando, setEnviando] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const titulo = tipo === 'EDICION' ? 'Nueva Edición Anual' : 'Nueva Revisión Continua';
  const descripcion =
    tipo === 'EDICION'
      ? `Apertura de la edición para un nuevo periodo anual en ${codigoCatalogo === 'SUIZA-BSP' ? 'Bienes y Servicios Productivos' : 'TUPA'}. Inicia en Revisión V1.`
      : `Creación de una nueva revisión borrador para el año ${anio} que permitirá modificar conceptos, tarifas o requisitos en lote. Se calculará la siguiente versión correlativa sin sobreescribir el histórico.`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!motivo.trim()) {
      setError('El motivo o justificación institucional es obligatorio.');
      return;
    }
    if (tipo === 'EDICION' && aniosExistentes.includes(anio)) {
      setError(`El año fiscal ${anio} ya cuenta con una edición registrada. Para registrar revisiones adicionales al año ${anio}, utilice la opción 'Nueva Revisión'.`);
      return;
    }
    setError(null);
    setEnviando(true);
    try {
      await onCrear({
        anio,
        origen_publicacion_id: origenPubId || null,
        copiar_conceptos: copiarConceptos,
        motivo: motivo.trim(),
        observaciones: observaciones.trim() || undefined,
      });
      onCerrar();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Error al crear la edición/revisión');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-100 text-blue-800 text-base font-bold">
              {tipo === 'EDICION' ? '📅' : '🔄'}
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">{titulo}</h3>
              <p className="text-xs text-slate-500">{codigoCatalogo}</p>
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

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed bg-blue-50/70 p-3 rounded-lg border border-blue-100">
            {descripcion}
          </p>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Año de la {tipo === 'EDICION' ? 'Edición' : 'Revisión'}
              </label>
              {tipo === 'REVISION' ? (
                <select
                  value={anio}
                  onChange={(e) => setAnio(parseInt(e.target.value) || anioActual)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                >
                  {aniosExistentes.map((y) => (
                    <option key={y} value={y}>
                      Año Fiscal {y}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="number"
                  min={2020}
                  max={2100}
                  value={anio}
                  onChange={(e) => setAnio(parseInt(e.target.value) || anioActual)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  required
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Versión Inicial
              </label>
              <input
                type="text"
                value={tipo === 'EDICION' ? 'V1 (Inicial)' : 'Siguiente V (Automática)'}
                disabled
                className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-500"
              />
            </div>
          </div>

          {publicacionesPrevias.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Basar conceptos en publicación previa (opcional)
              </label>
              <select
                value={origenPubId}
                onChange={(e) => setOrigenPubId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              >
                <option value="">-- Usar conceptos activos vigentes actuales --</option>
                {publicacionesPrevias.map((p) => (
                  <option key={p.publicacion_id} value={p.publicacion_id}>
                    {p.denominacion} ({p.anio}-V{p.numero_version}) {p.resolucion ? `[${p.resolucion}]` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {tipo === 'EDICION' && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="copiarConceptos"
                checked={copiarConceptos}
                onChange={(e) => setCopiarConceptos(e.target.checked)}
                className="rounded text-blue-600 focus:ring-blue-500 h-4 w-4"
              />
              <label htmlFor="copiarConceptos" className="text-xs text-slate-700 cursor-pointer">
                Copiar conceptos vigentes al nuevo borrador anual
              </label>
            </div>
          )}

          {tipo === 'EDICION' && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-blue-900">
                  Valor UIT del Ejercicio Fiscal {anio} (S/.)
                </label>
                <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-blue-100 text-blue-800">
                  Referencia Oficial
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-600">S/.</span>
                <input
                  type="number"
                  step="0.01"
                  min="1000"
                  max="15000"
                  value={valorUit}
                  onChange={(e) => setValorUit(parseFloat(e.target.value) || 5500)}
                  placeholder="5500.00"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 font-extrabold focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <p className="text-[11px] text-blue-800 leading-snug">
                El valor de la UIT se utiliza para la referencia y cálculo de tasas fijadas en porcentajes (ej. 0.64% UIT = S/. {(valorUit * 0.0064).toFixed(2)}). Las tarifas aprobadas en soles se mantienen inalteradas, garantizando seguridad presupuestaria.
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Motivo o Justificación Institucional <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={3}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej.: Apertura de tarifario para el año lectivo 2027 conforme al plan de trabajo institucional..."
              className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Observaciones Adicionales (opcional)
            </label>
            <input
              type="text"
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              placeholder="Notas internas para el equipo técnico..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onCerrar}
              disabled={enviando}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={enviando}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition disabled:opacity-50"
            >
              {enviando ? 'Creando...' : tipo === 'EDICION' ? 'Crear Edición Anual' : 'Crear Revisión'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
