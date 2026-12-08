import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import {
  AREAS_INSTITUCIONALES,
  AREA_ID_ADM,
  AREA_ID_ABAST,
  AREA_ID_SDA,
  obtenerInfoArea,
} from '../../utils/areaPresentacion';

interface NuevoTramiteInterareaModalProps {
  abierto: boolean;
  onCerrar: () => void;
  onCreado?: (expedienteId: string, cut: string) => void;
  modoInicial?: 'ABASTECIMIENTO_INTERNO' | 'INTERAREA_GENERAL';
}

const PLANTILLAS_ABASTECIMIENTO = [
  {
    etiqueta: '💧 Bidones de agua (20 L)',
    bien: 'Bidones de agua de mesa purificada (20 Litros)',
    cantidad: 5,
    unidad: 'BIDONES',
    asunto: 'Dotación urgente de bidones de agua de mesa para atención de personal y estudiantes',
    detalle:
      'Se solicita la atención y reposición urgente de bidones de agua de mesa de 20 litros debido al agotamiento del stock disponible en la unidad/carrera, conforme a las necesidades operativas diarias del IESTP "Suiza".',
  },
  {
    etiqueta: '📄 Papel Bond A4',
    bien: 'Papel Bond A4 75g blanco institucional',
    cantidad: 3,
    unidad: 'MILLARES',
    asunto: 'Requerimiento de papel Bond A4 para gestión académica y administrativa',
    detalle:
      'Se solicita dotación de papel Bond A4 desde Almacén Central para impresión de actas, formatos oficiales y documentación académica del área.',
  },
  {
    etiqueta: '🖨️ Tóner / Tinta',
    bien: 'Cartucho de Tóner / Tinta para impresora láser del área',
    cantidad: 2,
    unidad: 'UNIDADES',
    asunto: 'Abastecimiento de tóner/tinta para equipo de impresión de la unidad',
    detalle:
      'El equipo multifuncional del área se quedó sin suministro de tóner, requiriéndose reposición por Abastecimiento y Patrimonio para no detener la atención de trámites.',
  },
  {
    etiqueta: '🧴 Limpieza / Bioseguridad',
    bien: 'Insumos de limpieza, jabón líquido y papel toalla para laboratorios/aulas',
    cantidad: 2,
    unidad: 'KITS',
    asunto: 'Requerimiento de insumos de aseo y bioseguridad para ambientes académicos',
    detalle:
      'Se requiere abastecimiento de materiales de higiene y limpieza para mantener las Condiciones Básicas de Calidad (CBC) en aulas y talleres.',
  },
];

export const NuevoTramiteInterareaModal: React.FC<NuevoTramiteInterareaModalProps> = ({
  abierto,
  onCerrar,
  onCreado,
  modoInicial = 'ABASTECIMIENTO_INTERNO',
}) => {
  const navigate = useNavigate();
  const usuario = useAuthStore((s) => s.usuario);
  const infoAreaActual = obtenerInfoArea(usuario?.areaId, null, usuario?.rol);

  const [tipoFlujo, setTipoFlujo] = useState<'ABASTECIMIENTO_INTERNO' | 'INTERAREA_GENERAL'>(modoInicial);
  const [areaOrigenId, setAreaOrigenId] = useState<string>(usuario?.areaId || AREA_ID_SDA);
  const [areaDestinoId, setAreaDestinoId] = useState<string>(AREA_ID_ADM);
  const [bienSolicitado, setBienSolicitado] = useState<string>('Bidones de agua de mesa purificada (20 Litros)');
  const [cantidad, setCantidad] = useState<number>(5);
  const [unidadMedida, setUnidadMedida] = useState<string>('BIDONES');
  const [prioridad, setPrioridad] = useState<'NORMAL' | 'URGENTE' | 'MUY_URGENTE'>('URGENTE');
  const [asunto, setAsunto] = useState<string>(
    'Dotación urgente de bidones de agua de mesa para atención de personal y estudiantes',
  );
  const [detalleRequerimiento, setDetalleRequerimiento] = useState<string>(
    'Se solicita la atención y reposición urgente de bidones de agua de mesa de 20 litros debido al agotamiento del stock disponible en la unidad/carrera, conforme a las necesidades operativas diarias del IESTP "Suiza".',
  );

  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{
    expedienteId: string;
    cut: string;
    mensaje: string;
  } | null>(null);

  if (!abierto) return null;

  const aplicarPlantilla = (p: (typeof PLANTILLAS_ABASTECIMIENTO)[number]) => {
    setTipoFlujo('ABASTECIMIENTO_INTERNO');
    setBienSolicitado(p.bien);
    setCantidad(p.cantidad);
    setUnidadMedida(p.unidad);
    setAsunto(p.asunto);
    setDetalleRequerimiento(p.detalle);
  };

  const handleCambiarModo = (nuevoModo: 'ABASTECIMIENTO_INTERNO' | 'INTERAREA_GENERAL') => {
    setTipoFlujo(nuevoModo);
    setError(null);
    if (nuevoModo === 'INTERAREA_GENERAL') {
      setAsunto('Coordinación técnico-administrativa entre unidades orgánicas');
      setDetalleRequerimiento(
        'Por medio del presente documento interno se remite el requerimiento para su conocimiento, evaluación y atención correspondiente por su unidad orgánica.',
      );
      if (areaDestinoId === areaOrigenId) {
        setAreaDestinoId(areaOrigenId === AREA_ID_ADM ? AREA_ID_SDA : AREA_ID_ADM);
      }
    } else {
      aplicarPlantilla(PLANTILLAS_ABASTECIMIENTO[0]);
    }
  };

  const handleEnviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const res = await apiClient.post<{
        ok: boolean;
        expedienteId: string;
        cut: string;
        mensaje: string;
      }>('/api/v1/tramites/interarea', {
        tipoFlujo,
        areaOrigenId,
        areaDestinoId: tipoFlujo === 'ABASTECIMIENTO_INTERNO' ? AREA_ID_ADM : areaDestinoId,
        asunto: asunto.trim(),
        detalleRequerimiento: detalleRequerimiento.trim(),
        bienSolicitado: tipoFlujo === 'ABASTECIMIENTO_INTERNO' ? bienSolicitado.trim() : undefined,
        cantidad: tipoFlujo === 'ABASTECIMIENTO_INTERNO' ? Number(cantidad) : undefined,
        unidadMedida: tipoFlujo === 'ABASTECIMIENTO_INTERNO' ? unidadMedida.trim() : undefined,
        prioridad,
      });

      setResultado({
        expedienteId: res.data.expedienteId,
        cut: res.data.cut,
        mensaje: res.data.mensaje,
      });
      if (onCreado) {
        onCreado(res.data.expedienteId, res.data.cut);
      }
    } catch (err: any) {
      const msg =
        err?.problemDetails?.detail ||
        err?.response?.data?.detail ||
        err?.response?.data?.message ||
        err?.message ||
        'No se pudo registrar el trámite interno.';
      setError(msg);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-modal-interarea"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-slate-900">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#052c65] via-[#d60d70] to-[#eab308]" />

        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <span className="inline-flex items-center rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-900">
                Gestión Interna IESTP «Suiza» · Carreras y Unidades Orgánicas
              </span>
              <h2 id="titulo-modal-interarea" className="text-lg font-extrabold text-slate-900 mt-1">
                Nuevo Trámite entre Áreas / Requerimiento de Abastecimiento
              </h2>
              <p className="text-xs text-slate-500">
                Sesión activa: <strong>{infoAreaActual.nombre} ({infoAreaActual.codigo})</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={onCerrar}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              ✕
            </button>
          </div>

          {resultado ? (
            <div className="space-y-4 py-2">
              <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50/80 p-4 space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-900">
                  ✓ Expediente Interno Generado con Éxito
                </p>
                <p className="text-2xl font-black font-mono text-[#052c65]">{resultado.cut}</p>
                <p className="text-xs text-emerald-950 leading-relaxed">{resultado.mensaje}</p>
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onCerrar}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const destId = resultado.expedienteId;
                    onCerrar();
                    navigate(`/expedientes/${encodeURIComponent(destId)}`);
                  }}
                  className="rounded-xl bg-[#052c65] px-4 py-2 text-xs font-bold text-white hover:bg-slate-900 cursor-pointer"
                >
                  Abrir Expediente {resultado.cut} →
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleEnviar} className="space-y-4">
              {/* Selector de Tipo de Flujo Interno */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleCambiarModo('ABASTECIMIENTO_INTERNO')}
                  className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                    tipoFlujo === 'ABASTECIMIENTO_INTERNO'
                      ? 'border-blue-800 bg-blue-50/80 ring-1 ring-blue-800'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-extrabold text-[#052c65]">
                    💧 Requerimiento de Abastecimiento (PECOSA)
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Bidones de agua, papel, tóner o insumos. Flujo: Área/Carrera → Administración → Abastecimiento.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => handleCambiarModo('INTERAREA_GENERAL')}
                  className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                    tipoFlujo === 'INTERAREA_GENERAL'
                      ? 'border-blue-800 bg-blue-50/80 ring-1 ring-blue-800'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-extrabold text-[#052c65]">
                    🏢 Memorándum / Trámite entre Áreas y Carreras
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Derivación directa entre cualquiera de las 11 carreras profesionales y unidades del IESTP Suiza.
                  </p>
                </button>
              </div>

              {tipoFlujo === 'ABASTECIMIENTO_INTERNO' && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
                  <p className="text-[11px] font-bold text-amber-950">
                    Ejemplos rápidos de pedido de almacén (clic para autocompletar):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {PLANTILLAS_ABASTECIMIENTO.map((pl) => (
                      <button
                        key={pl.etiqueta}
                        type="button"
                        onClick={() => aplicarPlantilla(pl)}
                        className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100 transition cursor-pointer"
                      >
                        {pl.etiqueta}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Área o Carrera Solicitante (Origen)
                  </label>
                  <select
                    value={areaOrigenId}
                    onChange={(e) => setAreaOrigenId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
                  >
                    {AREAS_INSTITUCIONALES.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.nombre} ({a.codigo})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Unidad Orgánica Receptora (Destino)
                  </label>
                  {tipoFlujo === 'ABASTECIMIENTO_INTERNO' ? (
                    <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 px-3 py-2 text-xs font-bold text-emerald-950">
                      Área de Administración (ADM) → Unidad de Abastecimiento ({obtenerInfoArea(AREA_ID_ABAST).codigo})
                    </div>
                  ) : (
                    <select
                      value={areaDestinoId}
                      onChange={(e) => setAreaDestinoId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
                    >
                      {AREAS_INSTITUCIONALES.filter((a) => a.id !== areaOrigenId).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.nombre} ({a.codigo})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              {tipoFlujo === 'ABASTECIMIENTO_INTERNO' && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-6">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Bien o Insumo Requerido
                    </label>
                    <input
                      type="text"
                      required
                      value={bienSolicitado}
                      onChange={(e) => setBienSolicitado(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                      placeholder="Ej. Bidones de agua de mesa 20L"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">Cantidad</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      required
                      value={cantidad}
                      onChange={(e) => setCantidad(Math.max(1, Number(e.target.value || 1)))}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">Unidad</label>
                    <input
                      type="text"
                      required
                      value={unidadMedida}
                      onChange={(e) => setUnidadMedida(e.target.value.toUpperCase())}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">Prioridad</label>
                    <select
                      value={prioridad}
                      onChange={(e) => setPrioridad(e.target.value as any)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-2 py-2 text-xs font-bold text-slate-900"
                    >
                      <option value="NORMAL">Normal</option>
                      <option value="URGENTE">Urgente</option>
                      <option value="MUY_URGENTE">Muy urgente</option>
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Asunto Oficial</label>
                <input
                  type="text"
                  required
                  minLength={5}
                  value={asunto}
                  onChange={(e) => setAsunto(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Sustento / Detalle del Requerimiento (se genera automáticamente en PDF foliado con firma del área)
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  value={detalleRequerimiento}
                  onChange={(e) => setDetalleRequerimiento(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>

              {error && (
                <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={onCerrar}
                  disabled={enviando}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={enviando}
                  className="rounded-xl bg-[#052c65] px-5 py-2 text-xs font-bold text-white hover:bg-slate-900 transition cursor-pointer disabled:opacity-50"
                >
                  {enviando
                    ? 'Generando CUT y PDF...'
                    : tipoFlujo === 'ABASTECIMIENTO_INTERNO'
                      ? 'Radicar Pedido de Abastecimiento (Gratuito)'
                      : 'Enviar Trámite Interno con CUT'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default NuevoTramiteInterareaModal;
