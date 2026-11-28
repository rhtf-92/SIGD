import React, { useState } from 'react';
import type {
  PreparacionBorradorResponse,
  PublicarConResolucionFrontendInput,
} from '../../../services/catalogoInstitucionalService';

interface CatalogoModalPublicarResolucionProps {
  codigoCatalogo: 'TUPA' | 'SUIZA-BSP';
  anio: number;
  numeroVersion: number;
  preparacion?: PreparacionBorradorResponse | null;
  onCerrar: () => void;
  onPublicar: (data: PublicarConResolucionFrontendInput) => Promise<void>;
}

export function CatalogoModalPublicarResolucion({
  codigoCatalogo,
  anio,
  numeroVersion,
  preparacion,
  onCerrar,
  onPublicar,
}: CatalogoModalPublicarResolucionProps) {
  const denominacionSugerida =
    codigoCatalogo === 'SUIZA-BSP'
      ? `Catálogo Institucional de Bienes y Servicios Productivos ${anio} - Edición V${numeroVersion}`
      : `Catálogo Institucional TUPA ${anio} - Edición V${numeroVersion}`;

  const [resolucion, setResolucion] = useState<string>('');
  const [fechaResolucion, setFechaResolucion] = useState<string>(
    new Date().toISOString().split('T')[0],
  );
  const [autoridadEmisora, setAutoridadEmisora] = useState<string>(
    'Dirección General - IESTP Suiza',
  );
  const [verificadoPor, setVerificadoPor] = useState<string>('Administrador General');
  const [denominacion, setDenominacion] = useState<string>(denominacionSugerida);
  const [motivo, setMotivo] = useState<string>(
    `Publicación oficial institucional del catálogo ${codigoCatalogo} ${anio}-V${numeroVersion} aprobada formalmente mediante Resolución Directoral.`,
  );
  const [enviando, setEnviando] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolucion.trim()) {
      setError('El número de Resolución Directoral aprobatoria es estrictamente obligatorio.');
      return;
    }
    setError(null);
    setEnviando(true);
    try {
      await onPublicar({
        codigo_catalogo: codigoCatalogo,
        anio,
        numero_version: numeroVersion,
        denominacion: denominacion.trim(),
        resolucion: resolucion.trim(),
        fecha_resolucion: fechaResolucion,
        autoridad_emisora: autoridadEmisora.trim(),
        verificado_por: verificadoPor.trim(),
        motivo: motivo.trim(),
        preparacion_id: preparacion?.preparacion_id || null,
        hash_integridad: preparacion?.hash_integridad || null,
      });
      onCerrar();
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Error al realizar la publicación oficial con resolución.',
      );
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800 text-base font-bold">
              📜
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Aprobación y Publicación Oficial
              </h3>
              <p className="text-xs text-slate-500">
                {codigoCatalogo} {anio}-V{numeroVersion}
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

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {error}
            </div>
          )}

          {preparacion && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-950">
                  Control de Integridad Criptográfica Activo
                </span>
                <span className="font-mono text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded">
                  {preparacion.total_conceptos} conceptos
                </span>
              </div>
              <p className="text-slate-600 font-mono text-[10px] truncate">
                SHA-256: {preparacion.hash_integridad}
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Número de Resolución Directoral <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={resolucion}
                onChange={(e) => setResolucion(e.target.value)}
                placeholder="Ej.: R.D. N.° 050-2026-IESTP-SUIZA"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 font-medium"
                required
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Fecha de la Resolución
              </label>
              <input
                type="date"
                value={fechaResolucion}
                onChange={(e) => setFechaResolucion(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Autoridad Emisora
              </label>
              <input
                type="text"
                value={autoridadEmisora}
                onChange={(e) => setAutoridadEmisora(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Funcionario / Responsable de Verificación
              </label>
              <input
                type="text"
                value={verificadoPor}
                onChange={(e) => setVerificadoPor(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Denominación Oficial de la Publicación
            </label>
            <input
              type="text"
              value={denominacion}
              onChange={(e) => setDenominacion(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 font-medium"
              required
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Motivo o Justificación del Acto Resolutivo <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={2}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
              required
            />
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 text-[11px] space-y-1">
            <strong>⚠️ Nota Institucional Importante:</strong>
            <p>
              Al confirmar esta acción, se creará un snapshot histórico inmutable WORM de los conceptos. Las publicaciones anteriores quedarán archivadas en estado <strong>HISTÓRICO</strong> y la nueva versión pasará a ser la única <strong>VIGENTE</strong>.
            </p>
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
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition disabled:opacity-50 flex items-center gap-1.5 shadow-xs"
            >
              <span>{enviando ? 'Publicando...' : 'Confirmar y Publicar Oficialmente'}</span>
              <span>✓</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
