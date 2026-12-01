import React, { useState } from 'react';
import { apiClient } from '../../api/client';
import {
  AREA_ID_ADM,
  AREA_ID_ABAST,
  AREA_ID_PROD,
  AREA_ID_VIG,
  AREA_ID_PE_AGRO,
  AREA_ID_DIR,
  obtenerInfoArea,
} from '../../utils/areaPresentacion';

interface PanelFlujoOperativoSuizaProps {
  expedienteId: string;
  cut: string;
  asunto?: string | null;
  codigoTupa?: string | null;
  estadoActual?: string | null;
  areaActualId?: string | null;
  pagoConfirmado: boolean;
  tieneOrdenPago: boolean;
  esContextoInstitucional: boolean;
  usuarioAreaId?: string | null;
  usuarioRol?: string | null;
  onRefrescar: () => Promise<void> | void;
}

const CODIGOS_BIEN_PRODUCTIVO = new Set([
  'p2-fila-09',
  'p2-fila-10',
  'p3-fila-01',
  'p3-fila-02',
  'p3-fila-03',
  'p3-fila-04',
  'p3-fila-05',
  'p3-fila-06',
  'p3-fila-07',
]);

export const PanelFlujoOperativoSuiza: React.FC<PanelFlujoOperativoSuizaProps> = ({
  expedienteId,
  cut,
  asunto,
  codigoTupa,
  estadoActual,
  areaActualId,
  pagoConfirmado,
  tieneOrdenPago,
  esContextoInstitucional,
  usuarioAreaId,
  usuarioRol,
  onRefrescar,
}) => {
  const [procesando, setProcesando] = useState(false);
  const [observacion, setObservacion] = useState('');
  const [feedback, setFeedback] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);

  const asuntoTxt = (asunto || '').toUpperCase();
  const codLower = (codigoTupa || '').toLowerCase().trim();

  const esBienProductivo =
    CODIGOS_BIEN_PRODUCTIVO.has(codLower) ||
    asuntoTxt.includes('[BIEN PRODUCTIVO') ||
    /VENTA DE MANGOS|VENTA DE PATOS|VENTA DE PATI|VENTA DE PORCINOS|VENTA DE VACUNOS/i.test(asunto || '');

  const esAbastecimientoInterno =
    asuntoTxt.includes('[ABASTECIMIENTO INTERNO') ||
    /BIDONES DE AGUA|REQUERIMIENTO INTERNO DE ABASTECIMIENTO|PECOSA/i.test(asunto || '');

  const esInterareaGeneral =
    !esAbastecimientoInterno && asuntoTxt.includes('[TRÁMITE INTERÁREA');

  if (!esBienProductivo && !esAbastecimientoInterno && !esInterareaGeneral) {
    return null;
  }

  const concluido = estadoActual === 'RESUELTO' || estadoActual === 'ARCHIVADO';
  const infoAreaActual = obtenerInfoArea(areaActualId);
  const tieneCustodiaOGlobal = Boolean(
    esContextoInstitucional &&
      (usuarioAreaId === areaActualId ||
        usuarioRol === 'DIRECTOR' ||
        usuarioRol === 'ADMINISTRADOR'),
  );

  const derivarDirectoA = async (areaDestinoId: string, proveido: string) => {
    setProcesando(true);
    setFeedback(null);
    try {
      if (estadoActual === 'DERIVADO' && usuarioAreaId === areaActualId) {
        await apiClient.post(`/api/v1/expedientes/${expedienteId}/recepcionar`, {});
      }
      await apiClient.post(`/api/v1/expedientes/${expedienteId}/derivar`, {
        destinos: [{ area_destino_id: areaDestinoId, es_copia: false }],
        proveido,
        justificacion_desviacion: proveido,
      });
      setFeedback({
        tipo: 'ok',
        texto: `Expediente derivado exitosamente hacia ${obtenerInfoArea(areaDestinoId).nombre}.`,
      });
      await onRefrescar();
    } catch (err: any) {
      setFeedback({
        tipo: 'error',
        texto:
          err?.problemDetails?.detail ||
          err?.response?.data?.detail ||
          err?.response?.data?.message ||
          err?.message ||
          'No se pudo derivar el expediente.',
      });
    } finally {
      setProcesando(false);
    }
  };

  const ejecutarEndpointOperativo = async (rutaAccion: string, payload: Record<string, unknown>) => {
    setProcesando(true);
    setFeedback(null);
    try {
      const res = await apiClient.post<{ mensaje?: string }>(
        `/api/v1/expedientes/${expedienteId}/${rutaAccion}`,
        payload,
      );
      setFeedback({
        tipo: 'ok',
        texto: res.data?.mensaje || 'Actuación operativa registrada exitosamente.',
      });
      setObservacion('');
      await onRefrescar();
    } catch (err: any) {
      setFeedback({
        tipo: 'error',
        texto:
          err?.problemDetails?.detail ||
          err?.response?.data?.detail ||
          err?.response?.data?.message ||
          err?.message ||
          'Error al ejecutar la actuación operativa.',
      });
    } finally {
      setProcesando(false);
    }
  };

  if (esBienProductivo) {
    const pagoListo = !tieneOrdenPago || pagoConfirmado;
    return (
      <section className="rounded-2xl border-2 border-amber-300 bg-gradient-to-br from-amber-50/90 to-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-3">
          <div>
            <span className="inline-flex items-center rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-950">
              📦 Flujo Especial TUPA 2026 (Págs. 2-3) · Bienes Productivos IESTP «Suiza»
            </span>
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 mt-1">
              Circuito Oficial de Venta, Papeleta de Autorización de Salida y Control de Vigilancia
            </h2>
          </div>
          <span className="rounded-lg bg-white border border-amber-300 px-3 py-1 text-xs font-bold text-amber-950">
            Custodia actual: {infoAreaActual.nombre} ({infoAreaActual.codigo})
          </span>
        </div>

        {/* Pasos del TUPA (Pág. 2-3) */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
          <div className={`rounded-xl border p-2.5 ${pagoListo ? 'border-emerald-300 bg-emerald-50/80' : 'border-amber-300 bg-white'}`}>
            <p className="font-extrabold text-slate-900">1. Tesorería y Caja</p>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {pagoListo ? '✓ Boleta de Venta cancelada' : '⏳ Pendiente de pago en Tesorería'}
            </p>
          </div>
          <div className={`rounded-xl border p-2.5 ${[AREA_ID_PROD, AREA_ID_PE_AGRO, AREA_ID_ABAST, AREA_ID_VIG].includes(areaActualId || '') || concluido ? 'border-emerald-300 bg-emerald-50/80' : 'border-slate-200 bg-white'}`}>
            <p className="font-extrabold text-slate-900">2. Proyectos / Agropecuaria</p>
            <p className="text-[11px] text-slate-600 mt-0.5">Verificación del bien en campo (PROD / PE_AGRO)</p>
          </div>
          <div className={`rounded-xl border p-2.5 ${areaActualId === AREA_ID_VIG || concluido ? 'border-emerald-300 bg-emerald-50/80' : 'border-slate-200 bg-white'}`}>
            <p className="font-extrabold text-slate-900">3. Abastecimiento (Papeleta)</p>
            <p className="text-[11px] text-slate-600 mt-0.5">Papeleta de Salida PDF con las 3 firmas del TUPA</p>
          </div>
          <div className={`rounded-xl border p-2.5 ${concluido ? 'border-emerald-400 bg-emerald-100/80' : 'border-slate-200 bg-white'}`}>
            <p className="font-extrabold text-slate-900">4. Vigilancia (Salida)</p>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {concluido ? '✓ Bien entregado y supervisado' : 'Supervisión de salida en garita (VIG)'}
            </p>
          </div>
        </div>

        {esContextoInstitucional && !concluido && pagoListo && tieneCustodiaOGlobal && (
          <div className="rounded-xl border border-amber-200 bg-white p-3.5 space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Observación técnica / control patrimonial (opcional)
              </label>
              <input
                type="text"
                value={observacion}
                onChange={(e) => setObservacion(e.target.value)}
                placeholder={`Ej. Entrega verificada para expediente ${cut}...`}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              {(areaActualId === AREA_ID_ADM || areaActualId === AREA_ID_DIR) && (
                <>
                  <button
                    type="button"
                    disabled={procesando}
                    onClick={() =>
                      void derivarDirectoA(
                        AREA_ID_PROD,
                        'Pago verificado en Tesorería. Pase al Área de Proyectos Productivos para preparación del bien y coordinación de Papeleta de Salida.',
                      )
                    }
                    className="rounded-xl bg-blue-800 hover:bg-blue-900 px-3.5 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                  >
                    → Derivar a Proyectos Productivos (PROD)
                  </button>
                  <button
                    type="button"
                    disabled={procesando}
                    onClick={() =>
                      void derivarDirectoA(
                        AREA_ID_PE_AGRO,
                        'Pase a la Coordinación del Programa de Estudios de Producción Agropecuaria para verificación técnica del bien productivo.',
                      )
                    }
                    className="rounded-xl border border-lime-700 bg-lime-50 hover:bg-lime-100 px-3.5 py-2 text-xs font-bold text-lime-950 cursor-pointer disabled:opacity-50"
                  >
                    🌱 Derivar a Carrera Producción Agropecuaria (PE_AGRO)
                  </button>
                </>
              )}

              {(areaActualId === AREA_ID_PROD || areaActualId === AREA_ID_PE_AGRO) && (
                <button
                  type="button"
                  disabled={procesando}
                  onClick={() =>
                    void derivarDirectoA(
                      AREA_ID_ABAST,
                      'Disponibilidad del bien productivo confirmada en módulo productivo. Pase a Unidad de Abastecimiento y Patrimonio para emisión de Papeleta de Autorización de Salida.',
                    )
                  }
                  className="rounded-xl bg-amber-700 hover:bg-amber-800 px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                >
                  → Confirmar Bien y Derivar a Abastecimiento (ABAST)
                </button>
              )}

              {(areaActualId === AREA_ID_ABAST || areaActualId === AREA_ID_ADM || usuarioRol === 'DIRECTOR') && (
                <button
                  type="button"
                  disabled={procesando}
                  onClick={() =>
                    void ejecutarEndpointOperativo('emitir-papeleta-salida', {
                      observaciones: observacion.trim() || undefined,
                    })
                  }
                  className="rounded-xl bg-[#052c65] hover:bg-slate-900 px-4 py-2 text-xs font-extrabold text-white cursor-pointer disabled:opacity-50"
                >
                  📄 Emitir Papeleta de Autorización de Salida (PDF 3 Firmas TUPA) y Derivar a Vigilancia
                </button>
              )}

              {(areaActualId === AREA_ID_VIG || areaActualId === AREA_ID_ABAST || usuarioRol === 'DIRECTOR') && (
                <button
                  type="button"
                  disabled={procesando}
                  onClick={() =>
                    void ejecutarEndpointOperativo('confirmar-salida-vigilancia', {
                      observaciones: observacion.trim() || undefined,
                    })
                  }
                  className="rounded-xl bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-xs font-extrabold text-white cursor-pointer disabled:opacity-50"
                >
                  ✅ Registrar Supervisión de Salida en Vigilancia y Concluir Entrega
                </button>
              )}
            </div>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
              feedback.tipo === 'ok'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                : 'border-red-300 bg-red-50 text-red-950'
            }`}
          >
            {feedback.texto}
          </div>
        )}
      </section>
    );
  }

  if (esAbastecimientoInterno) {
    return (
      <section className="rounded-2xl border-2 border-cyan-300 bg-gradient-to-br from-cyan-50/80 to-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-200 pb-3">
          <div>
            <span className="inline-flex items-center rounded-full bg-cyan-100 border border-cyan-300 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-cyan-950">
              💧 Flujo Interno de Abastecimiento y Almacén (PECOSA) · IESTP «Suiza»
            </span>
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 mt-1">
              Atención de Requerimiento de Bienes / Insumos para Unidades Orgánicas y Carreras
            </h2>
          </div>
          <span className="rounded-lg bg-white border border-cyan-300 px-3 py-1 text-xs font-bold text-cyan-950">
            Custodia actual: {infoAreaActual.nombre} ({infoAreaActual.codigo})
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 p-2.5">
            <p className="font-extrabold text-slate-900">1. Área / Carrera Solicitante</p>
            <p className="text-[11px] text-slate-600 mt-0.5">✓ Pedido interno radicado con CUT (Gratuito)</p>
          </div>
          <div className={`rounded-xl border p-2.5 ${areaActualId === AREA_ID_ABAST || concluido ? 'border-emerald-300 bg-emerald-50/80' : 'border-cyan-300 bg-white'}`}>
            <p className="font-extrabold text-slate-900">2. Área de Administración (ADM)</p>
            <p className="text-[11px] text-slate-600 mt-0.5">Autorización administrativa y pase a Almacén</p>
          </div>
          <div className={`rounded-xl border p-2.5 ${concluido ? 'border-emerald-400 bg-emerald-100/80' : 'border-slate-200 bg-white'}`}>
            <p className="font-extrabold text-slate-900">3. Abastecimiento y Patrimonio (ABAST)</p>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {concluido ? '✓ Orden de Salida PECOSA firmada y despachada' : 'Emisión de Orden de Salida PECOSA en PDF'}
            </p>
          </div>
        </div>

        {esContextoInstitucional && !concluido && tieneCustodiaOGlobal && (
          <div className="rounded-xl border border-cyan-200 bg-white p-3.5 space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Detalle de autorización o despacho de almacén (PECOSA)
              </label>
              <input
                type="text"
                value={observacion}
                onChange={(e) => setObservacion(e.target.value)}
                placeholder="Ej. Se autoriza y despacha del Almacén Central la totalidad de bienes solicitados..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              {areaActualId === AREA_ID_ADM && (
                <button
                  type="button"
                  disabled={procesando}
                  onClick={() =>
                    void derivarDirectoA(
                      AREA_ID_ABAST,
                      observacion.trim() ||
                        'Autorizado por el Área de Administración. Pase a la Unidad de Abastecimiento y Patrimonio para verificación de stock, emisión de PECOSA y entrega inmediata al área solicitante.',
                    )
                  }
                  className="rounded-xl bg-blue-800 hover:bg-blue-900 px-4 py-2 text-xs font-extrabold text-white cursor-pointer disabled:opacity-50"
                >
                  → Autorizar y Derivar a Unidad de Abastecimiento (ABAST)
                </button>
              )}

              {(areaActualId === AREA_ID_ABAST || areaActualId === AREA_ID_ADM || usuarioRol === 'DIRECTOR') && (
                <button
                  type="button"
                  disabled={procesando}
                  onClick={() =>
                    void ejecutarEndpointOperativo('atender-abastecimiento', {
                      observaciones: observacion.trim() || undefined,
                    })
                  }
                  className="rounded-xl bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-xs font-extrabold text-white cursor-pointer disabled:opacity-50"
                >
                  📦 Emitir Orden de Salida de Almacén — PECOSA (PDF Firmado) y Concluir Abastecimiento
                </button>
              )}
            </div>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
              feedback.tipo === 'ok'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                : 'border-red-300 bg-red-50 text-red-950'
            }`}
          >
            {feedback.texto}
          </div>
        )}
      </section>
    );
  }

  // Flujo general interárea entre carreras y unidades orgánicas
  return (
    <section className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/50 p-5 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="inline-flex items-center rounded-full bg-indigo-100 border border-indigo-300 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-950">
            🏢 Trámite Interno entre Áreas y Programas de Estudios · IESTP «Suiza»
          </span>
          <h2 className="text-sm font-extrabold text-slate-900 mt-1">
            Coordinación Directa Interárea (Puede derivar a otra unidad o concluir con Proveído Firmado)
          </h2>
        </div>
      </div>

      {esContextoInstitucional && !concluido && tieneCustodiaOGlobal && (
        <div className="rounded-xl border border-indigo-200 bg-white p-3.5 space-y-2.5">
          <input
            type="text"
            value={observacion}
            onChange={(e) => setObservacion(e.target.value)}
            placeholder="Escriba el proveído o respuesta oficial de su área/carrera para cerrar el trámite..."
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
          />
          <button
            type="button"
            disabled={procesando}
            onClick={() =>
              void ejecutarEndpointOperativo('cerrar-interarea', {
                resumen:
                  observacion.trim() ||
                  `Requerimiento interno atendido conforme por ${infoAreaActual.nombre} (${infoAreaActual.codigo}).`,
              })
            }
            className="rounded-xl bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-xs font-extrabold text-white cursor-pointer disabled:opacity-50"
          >
            ✅ Emitir Proveído de Atención Interna (PDF Firmado) y Concluir Trámite
          </button>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
            feedback.tipo === 'ok'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
              : 'border-red-300 bg-red-50 text-red-950'
          }`}
        >
          {feedback.texto}
        </div>
      )}
    </section>
  );
};

export default PanelFlujoOperativoSuiza;
