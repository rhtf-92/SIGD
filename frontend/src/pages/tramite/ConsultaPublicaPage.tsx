import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import InsigniaEstadoTramite from '../../components/tramite/InsigniaEstadoTramite';
import LineaTiempoExpediente from '../../components/tramite/LineaTiempoExpediente';
import { etiquetaEstadoPago } from '../../services/tesoreriaService';
import type { PagoPublicoDto } from '../../types/tesoreria';

export interface DtoDocumentoPublico {
  nombreArchivo: string;
  contentType: string;
  hashSha256: string;
}

export interface DtoProveidoPublico {
  numero: string;
  fechaEmision: string;
  resumen: string;
}

export interface DtoConsultaPublica {
  cut: string;
  anioFiscal: number;
  estadoTramite: string;
  tipoTramite: string | null;
  asunto: string;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  fueraDeHorario: boolean;
  canalRecepcion: string;
  totalFolios: number;
  administrado: {
    documentoEnmascarado: string | null;
    nombreEnmascarado: string | null;
  };
  documentos: DtoDocumentoPublico[];
  proveidos: DtoProveidoPublico[];
  pago?: PagoPublicoDto | null;
  mensajeLegal: string;
  unidadOrganica: string | null;
}

const FORMATO_LIMA: Intl.DateTimeFormatOptions = {
  timeZone: 'America/Lima',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
};

function formatoLima(fechaISO: string | null | undefined): string {
  if (!fechaISO) return 'No registrado';
  return new Intl.DateTimeFormat('es-PE', FORMATO_LIMA).format(new Date(fechaISO));
}

export default function ConsultaPublicaPage() {
  const { cut } = useParams<{ cut: string }>();
  const navigate = useNavigate();
  const [cutInput, setCutInput] = useState(cut ?? '');
  const [resultado, setResultado] = useState<DtoConsultaPublica | null>(null);
  const [cargando, setCargando] = useState(() => Boolean(cut));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = (cut || '').trim().toUpperCase();
    if (!trimmed) {
      return;
    }

    let activo = true;
    apiClient
      .get<DtoConsultaPublica>(`/api/v1/tramites/consulta-publica/${encodeURIComponent(trimmed)}`)
      .then((res) => {
        if (!activo) return;
        setResultado(res.data);
        setError(null);
      })
      .catch(() => {
        if (!activo) return;
        setResultado(null);
        setError(
          'No se encontró ningún expediente con el código CUT ingresado o ocurrió un error en la consulta.'
        );
      })
      .finally(() => {
        if (activo) {
          setCargando(false);
        }
      });

    return () => {
      activo = false;
    };
  }, [cut]);

  const handleBuscar = (e: React.FormEvent) => {
    e.preventDefault();
    if (cutInput.trim()) {
      navigate(`/consulta/${encodeURIComponent(cutInput.trim().toUpperCase())}`);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-8">
        {/* Cabecera Institucional */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-b border-slate-100 pb-6 mb-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                Consulta Pública de Trámites y Expedientes
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                IESTP "Suiza" — Sede Digital y Transparencia Documentaria (Ley N° 27444 / Ley N° 29733)
              </p>
            </div>
            <Link
              to="/"
              className="text-sm font-medium text-emerald-600 hover:text-emerald-700 bg-emerald-50 px-4 py-2 rounded-lg transition"
            >
              ← Volver al Portal
            </Link>
          </div>

          {/* Formulario de Búsqueda */}
          <form onSubmit={handleBuscar} className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <label htmlFor="cut-input" className="sr-only">
                Código Único de Trámite (CUT)
              </label>
              <input
                id="cut-input"
                type="text"
                placeholder="Ejemplo: EXP-2026-000104"
                value={cutInput}
                onChange={(e) => setCutInput(e.target.value)}
                className="w-full px-4 py-3 rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 text-slate-800 placeholder-slate-400 font-mono text-base uppercase"
              />
            </div>
            <button
              type="submit"
              disabled={cargando}
              className="px-6 py-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium shadow-sm transition disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {cargando ? 'Buscando...' : 'Consultar Estado'}
            </button>
          </form>

          {error && (
            <div className="mt-4 p-4 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              {error}
            </div>
          )}
        </div>

        {/* Detalle del Expediente */}
        {resultado && (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="bg-slate-900 px-6 py-5 text-white flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div>
                <span className="text-xs uppercase tracking-wider text-emerald-400 font-semibold">
                  Expediente Encontrado
                </span>
                <h2 className="text-2xl font-mono font-bold">{resultado.cut}</h2>
              </div>
              <InsigniaEstadoTramite estado={resultado.estadoTramite} />
            </div>

            <div className="p-6 sm:p-8 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                <div>
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Asunto / Petitorio
                  </h3>
                  <p className="mt-1 text-slate-800 font-medium">{resultado.asunto}</p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Tipo de Procedimiento
                  </h3>
                  <p className="mt-1 text-slate-800 font-medium">
                    {resultado.tipoTramite ?? 'Trámite General'}
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Solicitante (Protección de Datos - Ley 29733)
                  </h3>
                  <p className="mt-1 text-slate-700 font-mono">
                    {resultado.administrado.nombreEnmascarado ?? 'Ciudadano Administrado'} (
                    {resultado.administrado.documentoEnmascarado ?? 'Documento Reservado'})
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Total de Folios
                  </h3>
                  <p className="mt-1 text-slate-700 font-medium font-mono">
                    {resultado.totalFolios}
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Fecha de Envío
                  </h3>
                  <p className="mt-1 text-slate-700">
                    {resultado.fechaEnvioReal
                      ? formatoLima(resultado.fechaEnvioReal)
                      : 'No registrado'}
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Fecha de Radicación Legal
                  </h3>
                  <p className="mt-1 text-slate-700">
                    {resultado.fechaRadicacionLegal
                      ? formatoLima(resultado.fechaRadicacionLegal)
                      : 'En trámite'}
                  </p>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Canal de Recepción
                  </h3>
                  <p className="mt-1 text-slate-700 font-medium">
                    {resultado.canalRecepcion === 'MESA_VIRTUAL' ? 'Mesa de Partes Virtual' : resultado.canalRecepcion}
                  </p>
                </div>
                {resultado.unidadOrganica && (
                  <div>
                    <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Unidad responsable (según catálogo)
                    </h3>
                    <p className="mt-1 text-slate-700 font-medium">
                      {resultado.unidadOrganica}
                    </p>
                  </div>
                )}
                {resultado.fueraDeHorario && (
                  <div className="mt-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm">
                    Recibido después de las 16:30. La fecha de radicación legal pasa al siguiente día hábil.
                  </div>
                )}
              </div>

              {/* Estado de Pago en Tesorería */}
              {resultado.pago && (
                <div className="border-t border-slate-100 pt-6">
                  <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Estado de Pago en Tesorería
                        </h3>
                        <p className="text-xs font-mono text-slate-600">
                          Orden: {resultado.pago.codigoOrden}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="inline-block rounded-full bg-white px-3 py-1 text-xs font-bold text-slate-900 border border-blue-200">
                          {etiquetaEstadoPago(resultado.pago.estado)}
                        </span>
                        <p className="mt-1 font-mono text-base font-black text-blue-900">
                          S/ {resultado.pago.monto.toFixed(2)}
                        </p>
                      </div>
                    </div>

                    {resultado.pago.medioPagoNombre && (
                      <p className="text-xs text-slate-700">
                        Medio validado: <strong>{resultado.pago.medioPagoNombre}</strong>
                      </p>
                    )}

                    {resultado.pago.motivoObservacion && (
                      <p className="text-xs text-rose-700">
                        Observación de Tesorería: {resultado.pago.motivoObservacion}
                      </p>
                    )}

                    {resultado.pago.mediosPagoActivos.length > 0 ? (
                      <div className="space-y-2 pt-1">
                        <p className="text-xs font-semibold text-slate-800">
                          A quién y cómo pagar (medios habilitados):
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                          {resultado.pago.mediosPagoActivos.map((mp) => {
                            const destino = [mp.entidadFinanciera, mp.numeroCuentaODestino]
                              .map((v) => v?.trim())
                              .filter(Boolean)
                              .join(' · ');
                            const beneficiario = mp.beneficiario?.trim() ?? '';
                            const instrucciones = mp.instrucciones?.trim() ?? '';
                            const tieneDetalle = Boolean(beneficiario || destino || instrucciones);
                            return (
                              <div key={mp.codigo} className="rounded-lg border border-blue-200 bg-white p-3 space-y-1">
                                <p className="font-bold text-slate-900">
                                  {mp.nombre} ({mp.codigo})
                                </p>
                                {beneficiario && (
                                  <p className="text-slate-700">
                                    <span className="font-semibold">Beneficiario:</span> {beneficiario}
                                  </p>
                                )}
                                {destino && (
                                  <p className="text-slate-700">
                                    <span className="font-semibold">Cuenta / Destino:</span> {destino}
                                  </p>
                                )}
                                {instrucciones && <p className="text-slate-600">{instrucciones}</p>}
                                {!tieneDetalle && (
                                  <p className="text-slate-500">
                                    Consulte en Tesorería las indicaciones para este medio de pago.
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      resultado.pago.requierePago &&
                      (resultado.pago.estado === 'PENDIENTE_PAGO' ||
                        resultado.pago.estado === 'RECHAZADO') && (
                        <p className="rounded-lg border border-blue-200 bg-white p-3 text-xs text-slate-600">
                          Aún no hay medios de pago habilitados en línea. Consulte en Tesorería con su código CUT.
                        </p>
                      )
                    )}
                  </div>
                </div>
              )}

              {/* Línea de Tiempo del Expediente */}
              <div className="border-t border-slate-100 pt-6">
                <h3 className="text-sm font-semibold text-slate-900 mb-4">
                  Línea de Tiempo del Expediente
                </h3>
                <LineaTiempoExpediente
                  fechaEnvioReal={resultado.fechaEnvioReal}
                  fechaRadicacionLegal={resultado.fechaRadicacionLegal}
                  proveidos={resultado.proveidos}
                />
              </div>

              {/* Documentos */}
              {resultado.documentos.length > 0 && (
                <div className="border-t border-slate-100 pt-6">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">
                    Documentos Oficiales Adjuntos
                  </h3>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                    {resultado.documentos.map((doc, idx) => (
                      <div key={idx} className="p-4 flex items-center justify-between text-sm bg-slate-50/50">
                        <div>
                          <p className="font-medium text-slate-800">{doc.nombreArchivo}</p>
                          <p className="text-xs text-slate-400 font-mono">
                            SHA-256: {doc.hashSha256.slice(0, 16)}...
                          </p>
                        </div>
                        <span className="text-xs bg-slate-200 text-slate-700 px-2 py-1 rounded">
                          {doc.contentType}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Proveídos */}
              {resultado.proveidos.length > 0 && (
                <div className="border-t border-slate-100 pt-6">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">
                    Actuaciones y Proveídos Públicos
                  </h3>
                  <div className="space-y-3">
                    {resultado.proveidos.map((prov, idx) => (
                      <div key={idx} className="p-4 rounded-lg bg-emerald-50/50 border border-emerald-100">
                        <div className="flex justify-between items-center text-xs text-emerald-800 font-semibold mb-1">
                          <span>{prov.numero}</span>
                          <span>{new Date(prov.fechaEmision).toLocaleDateString('es-PE')}</span>
                        </div>
                        <p className="text-sm text-slate-700">{prov.resumen}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Mensaje Legal */}
              {resultado.mensajeLegal && (
                <div className="border-t border-slate-100 pt-4 text-xs text-slate-500 italic">
                  {resultado.mensajeLegal}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export { InsigniaEstadoTramite, LineaTiempoExpediente };

