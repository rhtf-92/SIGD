import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { publicTrackingHeaders } from '../../services/radicacionPublicaService';
import { useAuthStore } from '../../stores/authStore';
import PasarelaPagoModal from '../../components/tesoreria/PasarelaPagoModal';
import {
  descargarCargoRecepcionSeguro,
  descargarComprobantePagoSeguro,
  descargarFutSeguro,
  descargarOrdenPagoSegura,
} from '../../services/descargaDocumentoService';
import { formatearFechaHoraPeru, formatearFechaPeru } from '../../utils/fechaPeru';

export interface DtoDocumentoPublico {
  documentoId?: string;
  nombreArchivo: string;
  contentType: string;
  hashSha256: string;
  categoria?: 'RESULTADO_TRAMITE' | 'COMPLEMENTARIO';
  tipoDocumental?: string;
  estadoFirmaRegistrado?: 'FIRMADO_REGISTRADO' | 'PENDIENTE_FIRMA' | 'NO_REQUIERE_FIRMA';
  descargable?: boolean;
}

export interface DtoProveidoPublico {
  numero: string;
  fechaEmision: string;
  resumen: string;
}

export interface DtoMovimientoPublico {
  secuencia: number;
  fechaHora: string;
  etapa: string;
  descripcion: string;
  unidadOrganica: string;
  areaOrigen?: string;
  areaDestino?: string;
  responsable?: string;
  estadoAnterior?: string;
  estado: string;
  categoriaMovimiento?: 'MOVIMIENTO_ECONOMICO' | 'TRANSFERENCIA_CUSTODIA' | 'ACTUACION_DOCUMENTAL';
  trasladaCustodia?: boolean;
  estadoRecepcion?: 'DERIVADO_PENDIENTE_RECEPCION' | 'RECEPCIONADO' | 'NO_APLICA';
  fechaRecepcion?: string | null;
  documentoSustento?: string;
  observaciones?: string;
  detallesPublicos?: {
    codigoVerificacion?: string;
    custodiaFisica?: boolean;
    observado?: boolean;
    subsanado?: boolean;
  };
}

export interface DtoConsultaPublica {
  cut: string;
  expedienteId?: string;
  anioFiscal: number;
  estadoTramite: string;
  areaActualConfirmada?: string;
  derivadoPendienteRecepcion?: boolean;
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
    documentoCompleto?: string | null;
    nombreCompleto?: string | null;
  };
  documentos: DtoDocumentoPublico[];
  proveidos: DtoProveidoPublico[];
  movimientos?: DtoMovimientoPublico[];
  mensajeLegal: string;
  condicionEconomica?: 'PENDIENTE DE PAGO' | 'PAGO VERIFICADO' | 'GRATUITO' | null;
  ordenPago?: {
    ordenId?: string;
    codigo: string;
    importe: string;
    moneda: string;
    fechaEmision: string;
    indicaciones: string;
    estado: string;
  } | null;
  ofertaParcialPendiente?: {
    expedienteId: string;
    ofertaId: string;
    cantidadSolicitada: number;
    cantidadOfrecida: number;
    varianteOfrecida: string | null;
    precioUnitarioOfrecido: string;
    importeTotalOfrecido: string;
    unidadCobro: string;
    condiciones: string;
    estado: string;
  } | null;
  futResumen?: {
    futId: string;
    nombreArchivo: string;
    sha256Pdf: string;
    paginas: number;
    folioInicio: number | null;
    folioFin: number | null;
    veracidadVersion: string;
    veracidadAceptadaEn: string;
    plantillaVersion?: string | null;
    descargable: boolean;
  } | null;
  cargoRecepcion?: {
    cargoId: string;
    numeroCargo: string;
    nombreArchivo: string;
    fechaRecepcion: string;
    operadorNombreCompleto: string;
    operadorCargo: string;
    areaAtencionNombre: string;
    estadoRecepcion: string;
    sha256Pdf: string;
    paginas: number;
    folioInicio: number | null;
    folioFin: number | null;
    descargable: boolean;
  } | null;
}

interface DtoExpedientePropio {
  cut: string;
  fecha_radicacion: string;
  estado: string;
  codigo_procedimiento: string | null;
  procedimiento: string | null;
  asunto: string;
}

export default function ConsultaPublicaPage() {
  const cuenta = useAuthStore(state => state.isAuthenticated ? state.usuario?.id ?? 'sin-identidad' : 'publico');
  return <ConsultaPublicaContenido key={cuenta} />;
}

function ConsultaPublicaContenido() {
  const { cut } = useParams<{ cut: string }>();
  const navigate = useNavigate();
  const { isAuthenticated, usuario } = useAuthStore();
  const esCiudadano = Boolean(usuario && (usuario.rol === 'CIUDADANO' || usuario.roles?.includes('CIUDADANO')));

  const [cutInput, setCutInput] = useState(cut ? cut.toUpperCase() : '');
  const [resultado, setResultado] = useState<DtoConsultaPublica | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ultimoFalloRef = useRef<string | null>(null);
  const [misExpedientes, setMisExpedientes] = useState<DtoExpedientePropio[]>([]);
  const [misExpedientesOwner, setMisExpedientesOwner] = useState<string | null>(null);
  const [cargandoMisExpedientes, setCargandoMisExpedientes] = useState(isAuthenticated && esCiudadano);
  const [errorMisExpedientes, setErrorMisExpedientes] = useState(false);
  const [paginaHistorial, setPaginaHistorial] = useState(1);
  const [hayMasHistorial, setHayMasHistorial] = useState(false);
  const [pasarelaAbierta, setPasarelaAbierta] = useState(false);
  const [descargandoDoc, setDescargandoDoc] = useState(false);
  const [respondiendoOferta, setRespondiendoOferta] = useState(false);
  const [mensajeOferta, setMensajeOferta] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);
  const [errorDescarga, setErrorDescarga] = useState<{
    titulo: string;
    mensaje: string;
    tipo: 'auth' | 'notfound' | 'error';
  } | null>(null);

  // Extracción inmediata del secreto desde el hash (#token=... o #constancia=...)
  // y limpieza de la barra de direcciones para proteger el secreto de referrers y logs
  const [tokenSeguimiento] = useState<string | null>(() => {
    try {
      if (typeof window !== 'undefined') {
        if (window.location.hash) {
          const hashStr = window.location.hash.slice(1);
          const params = new URLSearchParams(hashStr);
          const extraido = params.get('token') ?? params.get('constancia');
          if (extraido && /^[0-9a-f]{64}$/i.test(extraido)) {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
            return extraido;
          }
        }
        if (window.location.search) {
          const searchParams = new URLSearchParams(window.location.search);
          const extraido = searchParams.get('token') ?? searchParams.get('constancia');
          if (extraido && /^[0-9a-f]{64}$/i.test(extraido)) {
            return extraido;
          }
        }
      }
    } catch {
      // Ignorar fallos de parsing en navegadores restringidos
    }
    return null;
  });

  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const desmontadoRef = useRef(false);

  useEffect(() => {
    desmontadoRef.current = false;
    return () => {
      desmontadoRef.current = true;
      if (scrollTimerRef.current !== null) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
    };
  }, []);

  const scrollAlSeguimiento = useCallback(() => {
    if (desmontadoRef.current) return;
    if (scrollTimerRef.current !== null) {
      clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      if (desmontadoRef.current || typeof document === 'undefined') return;
      const elem = document.getElementById('seccion-seguimiento') || document.getElementById('seccion-detalle-expediente');
      if (elem && typeof elem.scrollIntoView === 'function') {
        elem.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 120);
  }, []);

  const handleDescargarOrden = async () => {
    if (!resultado) return;
    setDescargandoDoc(true);
    setErrorDescarga(null);
    try {
      const target = resultado.expedienteId || resultado.cut;
      const res = await descargarOrdenPagoSegura(target, {
        tokenSeguimiento: tokenSeguimiento || undefined,
        abrirEnPestaña: true,
      });
      if (!res.ok) {
        setErrorDescarga({
          titulo: res.mensaje,
          mensaje: res.detalle,
          tipo: res.status === 401 || res.status === 403 ? 'auth' : res.status === 404 ? 'notfound' : 'error',
        });
      }
    } catch (err: any) {
      setErrorDescarga({
        titulo: 'Error al descargar orden de pago',
        mensaje: err?.message || 'Ocurrió un error inesperado al procesar la solicitud.',
        tipo: 'error',
      });
    } finally {
      setDescargandoDoc(false);
    }
  };

  const handleDescargarDocumentoAutorizado = async (doc: DtoDocumentoPublico) => {
    if (!doc.documentoId || !doc.descargable) return;
    setDescargandoDoc(true);
    setErrorDescarga(null);
    try {
      const { data } = await apiClient.get<{ downloadUrl?: string }>(
        `/api/v1/storage/documentos/${encodeURIComponent(doc.documentoId)}/download`,
      );
      if (!data?.downloadUrl) {
        setErrorDescarga({
          titulo: 'Documento no disponible',
          mensaje: 'No se pudo obtener un enlace seguro para descargar el documento solicitado.',
          tipo: 'notfound',
        });
        return;
      }
      window.open(data.downloadUrl, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      setErrorDescarga({
        titulo: status === 401 || status === 403 ? 'Descarga no autorizada' : 'No se pudo descargar el documento',
        mensaje:
          err?.response?.data?.problemDetails?.detail ||
          err?.response?.data?.message ||
          err?.message ||
          'El documento no se encuentra autorizado o disponible para descarga.',
        tipo: status === 401 || status === 403 ? 'auth' : status === 404 ? 'notfound' : 'error',
      });
    } finally {
      setDescargandoDoc(false);
    }
  };

  const handleDescargarFut = async (abrirEnPestana = false) => {
    if (!resultado) return;
    setDescargandoDoc(true);
    setErrorDescarga(null);
    try {
      const target = resultado.expedienteId || resultado.cut;
      const res = await descargarFutSeguro(target, resultado.cut, {
        tokenSeguimiento: tokenSeguimiento || undefined,
        publico: !isAuthenticated,
        abrirEnPestaña: abrirEnPestana,
      });
      if (!res.ok) {
        setErrorDescarga({
          titulo: res.mensaje,
          mensaje: res.detalle,
          tipo: res.status === 401 || res.status === 403 ? 'auth' : res.status === 404 ? 'notfound' : 'error',
        });
      }
    } catch (err: any) {
      setErrorDescarga({
        titulo: 'Error al descargar FUT (PDF)',
        mensaje: err?.message || 'Ocurrió un error inesperado al descargar el FUT.',
        tipo: 'error',
      });
    } finally {
      setDescargandoDoc(false);
    }
  };

  const handleDescargarCargoRecepcion = async () => {
    if (!resultado) return;
    setDescargandoDoc(true);
    setErrorDescarga(null);
    try {
      const target = resultado.expedienteId || resultado.cut;
      const res = await descargarCargoRecepcionSeguro(target, resultado.cut, {
        tokenSeguimiento: tokenSeguimiento || undefined,
        publico: !isAuthenticated,
        abrirEnPestaña: true,
      });
      if (!res.ok) {
        setErrorDescarga({
          titulo: res.mensaje,
          mensaje: res.detalle,
          tipo: res.status === 401 || res.status === 403 ? 'auth' : res.status === 404 ? 'notfound' : 'error',
        });
      }
    } catch (err: any) {
      setErrorDescarga({
        titulo: 'Error al descargar Cargo de Recepción (PDF)',
        mensaje: err?.message || 'Ocurrió un error inesperado al descargar el Cargo de Recepción.',
        tipo: 'error',
      });
    } finally {
      setDescargandoDoc(false);
    }
  };

  const handleDescargarComprobante = async () => {
    if (!resultado) return;
    setDescargandoDoc(true);
    setErrorDescarga(null);
    try {
      const res = await descargarComprobantePagoSeguro(resultado.cut, {
        tokenSeguimiento: tokenSeguimiento || undefined,
        abrirEnPestaña: true,
      });
      if (!res.ok) {
        setErrorDescarga({
          titulo: res.mensaje,
          mensaje: res.detalle,
          tipo: res.status === 401 || res.status === 403 ? 'auth' : res.status === 404 ? 'notfound' : 'error',
        });
      }
    } catch (err: any) {
      setErrorDescarga({
        titulo: 'Error al descargar comprobante',
        mensaje: err?.message || 'Ocurrió un error inesperado al procesar la solicitud.',
        tipo: 'error',
      });
    } finally {
      setDescargandoDoc(false);
    }
  };

  const ejecutarConsulta = useCallback(async (codigoRaw: string, scrollAutomatico = false) => {
    const codigo = codigoRaw.trim().toUpperCase();
    if (!codigo) return;

    if (resultado?.cut === codigo) {
      scrollAlSeguimiento();
      return;
    }

    ultimoFalloRef.current = null;
    setCutInput(codigo);
    setCargando(true);
    setError(null);

    const headers: Record<string, string> = {};
    if (tokenSeguimiento) {
      headers['X-SIGD-Public-Tracking-Token'] = tokenSeguimiento;
      headers['X-SIGD-Tracking-Token'] = tokenSeguimiento;
    } else {
      Object.assign(headers, publicTrackingHeaders(codigo));
    }

    try {
      const { data } = await apiClient.get<DtoConsultaPublica>(
        '/api/v1/tramites/consulta-publica/' + encodeURIComponent(codigo),
        { headers }
      );
      setResultado(data);
      setError(null);

      // Sincronizar ruta en barra de direcciones si difiere
      if (cut !== codigo) {
        navigate(`/consulta/${encodeURIComponent(codigo)}${scrollAutomatico || (typeof window !== 'undefined' && window.location.hash.includes('seguimiento')) ? '#seguimiento' : ''}`, { replace: true });
      }

      if (scrollAutomatico || (typeof window !== 'undefined' && (window.location.hash.includes('seguimiento') || window.location.href.includes('#seguimiento')))) {
        scrollAlSeguimiento();
      }
    } catch (err: any) {
      setResultado(null);
      ultimoFalloRef.current = codigo;
      if (cut !== codigo) {
        navigate(`/consulta/${encodeURIComponent(codigo)}`, { replace: true });
      }
      setCutInput(codigo);
      const status = err.response?.status ?? err.status;
      const detail = err.response?.data?.problemDetails?.detail || err.response?.data?.detail || err.problemDetails?.detail || err.detail;
      const code = err.code || err.response?.data?.code;

      if (code === 'ECONNABORTED' || err.message?.toLowerCase().includes('timeout')) {
        setError('El tiempo de espera para consultar el expediente ha expirado. Por favor, intente nuevamente.');
      } else if (status === 404) {
        setError('No se encontró ningún expediente con el código CUT ingresado. Verifique el código e intente nuevamente.');
      } else if (status === 401 || status === 403) {
        setError('Acceso restringido: No cuenta con autorización para consultar este expediente.');
      } else if (status >= 500) {
        setError('Ocurrió un error en el servidor institucional al procesar la consulta. Por favor, intente nuevamente en unos instantes.');
      } else {
        setError(detail || 'No fue posible completar la consulta del expediente. Verifique el código CUT e intente nuevamente.');
      }
    } finally {
      setCargando(false);
    }
  }, [cut, navigate, tokenSeguimiento, resultado?.cut, scrollAlSeguimiento]);

  // Carga inicial si viene un CUT en la URL
  useEffect(() => {
    if (cut && cut !== resultado?.cut && cut !== ultimoFalloRef.current) {
      ejecutarConsulta(cut, true);
    }
  }, [cut, resultado?.cut, ejecutarConsulta]);

  // Scroll automático si el resultado ya está cargado y la URL tiene #seguimiento
  useEffect(() => {
    if (resultado && typeof window !== 'undefined' && window.location.hash.includes('seguimiento')) {
      scrollAlSeguimiento();
    }
  }, [resultado, scrollAlSeguimiento]);

  // Carga de historial de expedientes del ciudadano autenticado
  useEffect(() => {
    if (!isAuthenticated || !esCiudadano) return;
    let active = true;
    apiClient.get<{ items: DtoExpedientePropio[]; hayMas?: boolean }>(
      '/api/v1/tramites/mis-expedientes' + (paginaHistorial > 1 ? '?pagina=' + paginaHistorial : ''),
    ).then(({ data }) => {
      if (active) {
        setMisExpedientes(prev => paginaHistorial === 1 ? (Array.isArray(data.items) ? data.items : []) : [...prev, ...(Array.isArray(data.items) ? data.items : [])]);
        setMisExpedientesOwner(usuario?.id ?? null);
        setHayMasHistorial(data.hayMas === true);
      }
    }).catch(() => { if (active) setErrorMisExpedientes(true); })
      .finally(() => { if (active) setCargandoMisExpedientes(false); });
    return () => { active = false; };
  }, [isAuthenticated, esCiudadano, usuario?.id, paginaHistorial]);

  const handleBuscar = (e: React.FormEvent) => {
    e.preventDefault();
    if (cutInput.trim()) {
      ejecutarConsulta(cutInput.trim(), true);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4 sm:px-6 lg:px-8 overflow-x-hidden">
      <div className="max-w-4xl mx-auto space-y-8 w-full">
        {/* Cabecera Institucional */}
        <div className="bg-white rounded-xl shadow-xs border border-slate-200 p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-b border-slate-100 pb-6 mb-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                Consulta Pública de Trámites y Expedientes
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                IESTP «Suiza» — Sede Digital y Transparencia Documentaria (Ley N° 27444 / Ley N° 29733)
              </p>
            </div>
            <Link
              to="/"
              className="text-sm font-medium text-slate-700 hover:text-slate-900 border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 rounded-lg transition"
            >
              ← Volver al Portal
            </Link>
          </div>

          {/* Formulario de Búsqueda */}
          <form onSubmit={handleBuscar} className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                placeholder="Ingrese código CUT (ej. EXP-2026-000104)"
                value={cutInput}
                onChange={(e) => setCutInput(e.target.value.toUpperCase())}
                disabled={cargando}
                className="flex-1 rounded-lg border border-slate-300 px-4 py-2.5 text-slate-900 focus:ring-2 focus:ring-[#004D9E] focus:border-[#004D9E] font-mono text-sm uppercase"
                required
              />
              <button
                type="submit"
                disabled={cargando}
                aria-label="Consultar Estado y Trámite"
                className="bg-[#004D9E] hover:bg-[#003B7A] disabled:bg-slate-300 text-white font-medium px-6 py-2.5 rounded-lg transition text-sm shadow-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                {cargando ? (
                  <>
                    <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                    <span>Consultando…</span>
                  </>
                ) : (
                  <span>Consultar Trámite / Estado</span>
                )}
              </button>
            </div>
          </form>

          {cargando && (
            <div className="mt-4 text-center py-4 text-slate-500 text-sm animate-pulse flex items-center justify-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#004D9E] animate-ping"></span>
              <span>Consultando estado procesal del expediente en la Sede Digital...</span>
            </div>
          )}

          {error && (
            <div role="alert" className="mt-4 p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm space-y-1">
              <div className="font-semibold flex items-center gap-2">
                <span>⚠️</span>
                <span>Atención</span>
              </div>
              <p>{error}</p>
            </div>
          )}
        </div>

        {/* Historial de trámites del ciudadano autenticado */}
        {isAuthenticated && esCiudadano && (
          <section className="bg-white rounded-xl shadow-xs border border-slate-200 p-6 sm:p-8 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900" aria-label="Mis expedientes">
                  Mis Expedientes Radicados
                </h2>
                <p className="text-xs text-slate-500">
                  Haga clic en cualquier fila o código CUT para consultar en tiempo real su detalle, orden de pago y seguimiento oficial.
                </p>
              </div>
              <span className="text-xs font-semibold px-2.5 py-1 rounded bg-slate-100 text-slate-600">
                {misExpedientes.length} expediente(s)
              </span>
            </div>

            {cargandoMisExpedientes && (
              <p className="text-sm text-slate-500 italic py-2">Consultando sus expedientes registrados...</p>
            )}
            {errorMisExpedientes && (
              <p className="text-sm text-red-600">No se pudieron cargar sus expedientes vinculados.</p>
            )}
            {!cargandoMisExpedientes && misExpedientesOwner === usuario?.id && misExpedientes.length === 0 && (
              <p className="text-xs text-slate-400 italic py-4">No registra expedientes en su historial ciudadano.</p>
            )}
            {misExpedientesOwner === usuario?.id && misExpedientes.length > 0 && (
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {misExpedientes.map((exp) => {
                  const esActivo = (resultado?.cut === exp.cut) || (cutInput.trim().toUpperCase() === exp.cut);
                  return (
                    <li
                      key={exp.cut}
                      role="button"
                      tabIndex={0}
                      onClick={() => ejecutarConsulta(exp.cut, true)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          ejecutarConsulta(exp.cut, true);
                        }
                      }}
                      className={`p-4 transition cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        esActivo
                          ? 'bg-slate-50 border-l-4 border-l-[#004D9E]'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/consulta/${encodeURIComponent(exp.cut)}`}
                            onClick={(e) => {
                              e.preventDefault();
                              ejecutarConsulta(exp.cut);
                            }}
                            className={`font-mono text-sm font-bold ${esActivo ? 'text-[#004D9E]' : 'text-slate-900 hover:text-[#004D9E]'} hover:underline`}
                          >
                            {exp.cut}
                          </Link>
                          {esActivo && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                scrollAlSeguimiento();
                              }}
                              className="text-[10px] uppercase font-bold bg-slate-200 text-slate-800 px-2 py-0.5 rounded-full hover:bg-slate-300 transition cursor-pointer"
                              title="Haga clic para ver el seguimiento del trámite"
                            >
                              Mostrando detalle ↓
                            </button>
                          )}
                        </div>
                        <p className="text-sm font-medium text-slate-800">{exp.asunto}</p>
                        <p className="text-xs text-slate-500">
                          <span className="font-semibold text-slate-700">{exp.procedimiento ?? 'Trámite General'}</span> • Radicado el {new Date(exp.fecha_radicacion).toLocaleDateString('es-PE')}
                        </p>
                      </div>

                      <div className="flex items-center gap-3 self-end sm:self-center">
                        <span
                          className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                            exp.estado === 'OBSERVADO'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-800 border border-slate-200'
                          }`}
                        >
                          {exp.estado}
                        </span>
                        <Link
                          to={`/consulta/${encodeURIComponent(exp.cut)}`}
                          aria-label="Ver seguimiento"
                          onClick={(e) => {
                            e.preventDefault();
                            ejecutarConsulta(exp.cut);
                          }}
                          className="text-xs font-bold text-[#004D9E] flex items-center gap-1 hover:underline"
                        >
                          <span>Ver seguimiento</span>
                          <span>→</span>
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {misExpedientesOwner === usuario?.id && hayMasHistorial && (
              <button
                type="button"
                disabled={cargandoMisExpedientes}
                onClick={() => {
                  setCargandoMisExpedientes(true);
                  setErrorMisExpedientes(false);
                  setPaginaHistorial((p) => p + 1);
                }}
                className="mt-3 text-xs font-semibold text-[#004D9E] hover:underline disabled:opacity-50 cursor-pointer"
              >
                Cargar más expedientes...
              </button>
            )}
          </section>
        )}

        {/* Detalle del Expediente */}
        {resultado && (
          <div id="seccion-detalle-expediente" className="bg-white rounded-xl shadow-xs border border-slate-200 overflow-hidden scroll-mt-6">
            <div className="bg-slate-900 px-6 py-5 text-white flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div>
                <span className="text-xs uppercase tracking-wider text-slate-300 font-semibold">
                  Expediente Encontrado
                </span>
                <h2 className="text-2xl font-mono font-bold tracking-tight">{resultado.cut}</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-slate-800 text-white border border-slate-600">
                  Estado documentario: {resultado.estadoTramite}
                </span>
                <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700">
                  Área actual: {resultado.areaActualConfirmada ?? 'No registrado'}
                  {resultado.derivadoPendienteRecepcion ? ' (Derivado · pendiente de recepción)' : ''}
                </span>
              </div>
            </div>

            <div className="p-6 sm:p-8 space-y-6">
              {/* Información General */}
              <div>
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-2 mb-4">
                  1. Información General del Trámite
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Asunto / Petitorio
                    </h4>
                    <p className="mt-1 text-slate-800 font-medium text-sm">{resultado.asunto}</p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Tipo de Procedimiento
                    </h4>
                    <p className="mt-1 text-slate-800 font-semibold text-sm">
                      {resultado.tipoTramite ?? 'Trámite General'}
                    </p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Solicitante (Protección de Datos — Ley N° 29733)
                    </h4>
                    <p className="mt-1 text-slate-700 font-mono text-sm">
                      {resultado.administrado.nombreEnmascarado ?? 'Ciudadano Administrado'} (
                      {resultado.administrado.documentoEnmascarado ?? 'Documento Reservado'})
                    </p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Fecha Efectiva de Presentación
                    </h4>
                    <p className="mt-1 text-slate-700 text-sm">
                      {resultado.fechaEnvioReal
                        ? formatearFechaHoraPeru(resultado.fechaEnvioReal)
                        : (resultado.fechaRadicacionLegal ? formatearFechaHoraPeru(resultado.fechaRadicacionLegal) : 'En trámite')}
                    </p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Fecha Legal de Radicación (Cómputo LPAG)
                    </h4>
                    <p className="mt-1 text-slate-700 text-sm">
                      {resultado.fechaRadicacionLegal
                        ? formatearFechaHoraPeru(resultado.fechaRadicacionLegal)
                        : 'En trámite'}
                      {resultado.fueraDeHorario && (
                        <span className="block text-[11px] text-amber-700 font-sans mt-0.5">
                          (Diferido al siguiente día hábil conforme al Art. 138 de la LPAG)
                        </span>
                      )}
                    </p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Canal de Recepción
                    </h4>
                    <p className="mt-1 text-slate-700 text-xs font-semibold">
                      {resultado.canalRecepcion === 'MESA_VIRTUAL' ? 'Mesa de Partes Virtual (24x7)' : resultado.canalRecepcion}
                    </p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Folios Totales Registrados
                    </h4>
                    <p className="mt-1 text-slate-700 text-xs font-mono font-semibold">
                      {resultado.totalFolios} folio(s)
                    </p>
                  </div>
                </div>
              </div>

              {/* Información Económica y Orden de Pago */}
              <div className="border-t border-slate-100 pt-6">
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-2 mb-4">
                  2. Información Financiera y Orden de Pago
                </h3>
                <p className="text-[11px] text-slate-500 -mt-2 mb-3">
                  Los comprobantes de pago y órdenes corresponden exclusivamente a la situación económica del trámite y no constituyen el resultado final del procedimiento.
                </p>

                {errorDescarga && (
                  <div
                    role="alert"
                    className={`mb-4 rounded-xl border p-4 text-xs space-y-2 shadow-xs transition-all ${
                      errorDescarga.tipo === 'auth'
                        ? 'border-amber-300 bg-amber-50 text-amber-950'
                        : errorDescarga.tipo === 'notfound'
                        ? 'border-blue-300 bg-blue-50 text-blue-950'
                        : 'border-red-300 bg-red-50 text-red-950'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <span className="text-base select-none">
                          {errorDescarga.tipo === 'auth' ? '🔒' : errorDescarga.tipo === 'notfound' ? 'ℹ️' : '⚠️'}
                        </span>
                        <div>
                          <p className="font-bold text-slate-900 text-xs sm:text-sm">{errorDescarga.titulo}</p>
                          <p className="text-slate-700 leading-relaxed mt-0.5">{errorDescarga.mensaje}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setErrorDescarga(null)}
                        className="text-slate-400 hover:text-slate-700 font-bold px-1.5 py-0.5 rounded cursor-pointer"
                        title="Cerrar aviso"
                        aria-label="Cerrar aviso"
                      >
                        ✕
                      </button>
                    </div>
                    {errorDescarga.tipo === 'auth' && !isAuthenticated && (
                      <div className="pt-2 border-t border-amber-200 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-amber-800">
                          Si es el titular del trámite, acceda con su cuenta para descargar sus comprobantes:
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate('/login')}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-800 transition cursor-pointer"
                        >
                          🔐 Iniciar Sesión Institucional
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {resultado.ofertaParcialPendiente && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950 space-y-3 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-2.5">
                      <span className="font-bold uppercase tracking-wider text-amber-900 text-sm">
                        Propuesta de Disponibilidad Parcial — Requiere su Confirmación
                      </span>
                      <span className="font-mono text-xs font-bold bg-amber-200 text-amber-950 px-2.5 py-1 rounded-md">
                        Total ofrecido: S/ {resultado.ofertaParcialPendiente.importeTotalOfrecido}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-amber-900">
                      Se confirmó disponibilidad parcial de <strong>{resultado.ofertaParcialPendiente.cantidadOfrecida} ({resultado.ofertaParcialPendiente.unidadCobro})</strong>{' '}
                      a <strong>S/ {resultado.ofertaParcialPendiente.precioUnitarioOfrecido}</strong>. {resultado.ofertaParcialPendiente.condiciones}
                    </p>
                    <p className="text-[11px] text-amber-800">
                      Su FUT original permanece intacto. Solo si acepta expresamente esta propuesta se reservarán las existencias y se habilitará la orden de pago.
                    </p>
                    {mensajeOferta && (
                      <div className={`rounded-lg border px-3 py-2 text-xs font-medium ${mensajeOferta.tipo === 'ok' ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-rose-300 bg-rose-50 text-rose-900'}`}>
                        {mensajeOferta.texto}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={respondiendoOferta}
                        onClick={async () => {
                          if (!resultado.ofertaParcialPendiente) return;
                          setRespondiendoOferta(true);
                          setMensajeOferta(null);
                          try {
                            const resp = await apiClient.post(
                              `/api/v1/tramites/expedientes/${encodeURIComponent(resultado.ofertaParcialPendiente.expedienteId)}/disponibilidad/respuesta-parcial`,
                              {
                                decision: 'ACEPTAR',
                                tokenSeguimiento: tokenSeguimiento ?? undefined,
                              }
                            );
                            const msg = (resp.data as { mensaje?: string })?.mensaje || 'Oferta parcial aceptada correctamente.';
                            setMensajeOferta({ tipo: 'ok', texto: msg });
                            setResultado((prev) => (prev ? { ...prev, ofertaParcialPendiente: null } : prev));
                          } catch (err: unknown) {
                            const msg = (err as { response?: { data?: { detail?: string } }; message?: string })?.response?.data?.detail || 'No se pudo procesar su aceptación.';
                            setMensajeOferta({ tipo: 'err', texto: msg });
                          } finally {
                            setRespondiendoOferta(false);
                          }
                        }}
                        className="rounded-lg bg-[#004D9E] px-4 py-2 text-xs font-bold text-white hover:bg-[#003B7A] disabled:opacity-50 cursor-pointer"
                      >
                        Aceptar oferta parcial y habilitar pago
                      </button>
                      <button
                        type="button"
                        disabled={respondiendoOferta}
                        onClick={async () => {
                          if (!resultado.ofertaParcialPendiente) return;
                          setRespondiendoOferta(true);
                          setMensajeOferta(null);
                          try {
                            const resp = await apiClient.post(
                              `/api/v1/tramites/expedientes/${encodeURIComponent(resultado.ofertaParcialPendiente.expedienteId)}/disponibilidad/respuesta-parcial`,
                              {
                                decision: 'RECHAZAR',
                                tokenSeguimiento: tokenSeguimiento ?? undefined,
                              }
                            );
                            const msg = (resp.data as { mensaje?: string })?.mensaje || 'Oferta parcial rechazada.';
                            setMensajeOferta({ tipo: 'ok', texto: msg });
                            setResultado((prev) => (prev ? { ...prev, ofertaParcialPendiente: null } : prev));
                          } catch (err: unknown) {
                            const msg = (err as { response?: { data?: { detail?: string } }; message?: string })?.response?.data?.detail || 'No se pudo registrar el rechazo.';
                            setMensajeOferta({ tipo: 'err', texto: msg });
                          } finally {
                            setRespondiendoOferta(false);
                          }
                        }}
                        className="rounded-lg border border-red-300 bg-white px-4 py-2 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                      >
                        Rechazar oferta
                      </button>
                    </div>
                  </div>
                )}

                {resultado.condicionEconomica === 'PENDIENTE DE PAGO' && !resultado.ordenPago?.codigo && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-slate-800 space-y-2 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                      <span className="font-bold uppercase tracking-wider text-slate-800 flex items-center gap-2 text-sm">
                        <span className="inline-block w-2.5 h-2.5 rounded-full bg-blue-600"></span>
                        Pago todavía no habilitado
                      </span>
                      <span className="text-xs font-semibold text-slate-600">
                        Sin orden de pago emitida
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-700">
                      Este procedimiento no genera pago anticipado. El área competente verificará previamente la disponibilidad o stock y, de corresponder, se habilitará el pago posteriormente.
                    </p>
                  </div>
                )}

                {resultado.condicionEconomica === 'PENDIENTE DE PAGO' && Boolean(resultado.ordenPago?.codigo) && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50/80 p-5 text-amber-950 space-y-4 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-3">
                      <span className="font-bold uppercase tracking-wider text-amber-900 flex items-center gap-2 text-sm">
                        <span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse"></span>
                        Estado Económico: Pendiente de Pago en Tesorería
                      </span>
                      {resultado.ordenPago?.codigo && (
                        <span className="font-mono text-xs font-bold bg-amber-200 text-amber-950 px-2.5 py-1 rounded-md border border-amber-300">
                          {resultado.ordenPago.codigo}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                      <div className="bg-white/90 p-3 rounded-lg border border-amber-200">
                        <span className="text-amber-800 font-semibold block uppercase text-[10px]">Número de Orden</span>
                        <span className="font-mono font-bold text-slate-900 text-sm mt-0.5 block">
                          {resultado.ordenPago?.codigo ?? 'Pendiente de emisión'}
                        </span>
                      </div>
                      <div className="bg-white/90 p-3 rounded-lg border border-amber-200">
                        <span className="text-amber-800 font-semibold block uppercase text-[10px]">Importe Oficial TUPA</span>
                        <span className="font-mono font-extrabold text-amber-950 text-base mt-0.5 block">
                          S/ {resultado.ordenPago?.importe ?? '0.00'} {resultado.ordenPago?.moneda ?? 'PEN'}
                        </span>
                      </div>
                      <div className="bg-white/90 p-3 rounded-lg border border-amber-200">
                        <span className="text-amber-800 font-semibold block uppercase text-[10px]">Estado de la Orden / Pago</span>
                        <span className="font-bold text-amber-800 text-xs mt-0.5 block">
                          {resultado.ordenPago?.estado ?? 'PENDIENTE'} (Pendiente de Abono en Caja)
                        </span>
                      </div>
                    </div>

                    {resultado.ordenPago?.fechaEmision && (
                      <p className="text-xs text-amber-900">
                        <strong>Fecha de generación de la orden:</strong>{' '}
                        {new Date(resultado.ordenPago.fechaEmision).toLocaleString('es-PE')}
                      </p>
                    )}

                    <div className="rounded-lg border border-amber-200 bg-white p-4 text-xs text-slate-800 space-y-1.5 shadow-2xs">
                      <p className="font-bold text-amber-950 flex items-center gap-1.5">
                        <span>ℹ️</span>
                        <span>Instrucciones para efectuar el pago en Caja de Tesorería:</span>
                      </p>
                      <p className="leading-relaxed text-slate-700">
                        {resultado.ordenPago?.indicaciones ??
                          'Acérquese a la caja de Tesorería del IESTP «Suiza» (Lunes a Viernes de 08:00 a 16:30) y abone el importe en efectivo indicando su código CUT o número de orden.'}
                      </p>
                      <p className="text-[11px] text-slate-500 pt-1">
                        * Conforme a la LPAG (Art. 143), dispone de un plazo de 15 días hábiles para abonar la tasa. Una vez confirmado el pago por el Tesorero, su expediente se habilitará de inmediato para calificación en Mesa de Partes.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2.5 pt-1">
                      <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-100 px-3.5 py-2 text-xs font-bold text-amber-900 border border-amber-300">
                        🏛️ Pago presencial en Ventanilla de Tesorería
                      </span>
                      <button
                        type="button"
                        onClick={handleDescargarOrden}
                        disabled={descargandoDoc}
                        className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-xs font-bold text-amber-900 shadow-2xs hover:bg-amber-100 transition cursor-pointer disabled:opacity-50"
                      >
                        {descargandoDoc ? '⏳ Descargando...' : '📄 Descargar Orden de Pago (PDF)'}
                      </button>
                    </div>
                  </div>
                )}

                {resultado.condicionEconomica === 'PAGO VERIFICADO' && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-slate-900 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                      <span className="font-bold uppercase tracking-wider text-slate-900 flex items-center gap-2 text-sm">
                        <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#004D9E]"></span>
                        Estado Económico: Pago Verificado en Caja
                      </span>
                      {resultado.ordenPago?.codigo && (
                        <span className="font-mono text-xs font-semibold bg-white text-slate-800 px-2.5 py-1 rounded-md border border-slate-300">
                          {resultado.ordenPago.codigo}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                      <div className="bg-white p-3 rounded-lg border border-slate-200">
                        <span className="text-slate-600 font-semibold block uppercase text-[10px]">Número de Orden</span>
                        <span className="font-mono font-bold text-slate-900 text-sm mt-0.5 block">{resultado.ordenPago?.codigo}</span>
                      </div>
                      <div className="bg-white p-3 rounded-lg border border-slate-200">
                        <span className="text-slate-600 font-semibold block uppercase text-[10px]">Importe Abonado</span>
                        <span className="font-mono font-extrabold text-slate-900 text-base mt-0.5 block">
                          S/ {resultado.ordenPago?.importe ?? '0.00'} {resultado.ordenPago?.moneda ?? 'PEN'}
                        </span>
                      </div>
                      <div className="bg-white p-3 rounded-lg border border-slate-200">
                        <span className="text-slate-600 font-semibold block uppercase text-[10px]">Situación Económica / Procesal</span>
                        <span className="font-bold text-slate-800 text-xs mt-0.5 block">
                          {['REGISTRADO', 'RECEPCIONADO'].includes(resultado.estadoTramite)
                            ? 'Pago Verificado · Habilitado para Calificación'
                            : `Pago Verificado (Estado documentario: ${resultado.estadoTramite})`}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">
                      El pago fue recibido y certificado formalmente por la Unidad de Tesorería (movimiento económico que habilita el trámite; la custodia documental permanece en el área correspondiente del expediente).
                    </p>
                    <div className="pt-1 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={handleDescargarComprobante}
                        disabled={descargandoDoc}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50 transition cursor-pointer disabled:opacity-50"
                      >
                        {descargandoDoc ? '⏳ Descargando...' : '🧾 Ver / Descargar Comprobante térmico 80 mm (PDF)'}
                      </button>
                    </div>
                  </div>
                )}

                {!resultado.condicionEconomica && !resultado.ordenPago && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-slate-700 text-xs space-y-1">
                    <p className="font-bold text-slate-900 text-sm">Información económica reservada</p>
                    <p>El detalle de órdenes de pago, comprobantes, adjuntos y proveídos se muestra únicamente al titular autenticado o mediante el enlace con token seguro de seguimiento.</p>
                  </div>
                )}

                {resultado.condicionEconomica === 'GRATUITO' && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-blue-950 text-xs space-y-1">
                    <p className="font-bold text-blue-900 text-sm">Trámite Gratuito (Sin Tasa)</p>
                    <p>Este procedimiento administrativo no requiere pago de derechos de tramitación conforme al TUPA vigente.</p>
                  </div>
                )}
              </div>

              {/* Documentos de Solicitud (FUT) y Recepción Formal (Cargo de Mesa de Partes) */}
              {(resultado.futResumen || resultado.cargoRecepcion) && (
                <div className="border-t border-slate-100 pt-6 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                      Solicitud Formal (FUT) y Cargo de Recepción de Mesa de Partes
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Documentos institucionales independientes registrados en el expediente con huella SHA-256 y foliación.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {resultado.futResumen && (
                      <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#003B8B] uppercase">Formulario Único de Trámite (FUT)</span>
                          <span className="font-mono text-[10px] text-blue-900 bg-white px-2 py-0.5 rounded border border-blue-200">
                            {resultado.futResumen.folioInicio
                              ? `Folio ${resultado.futResumen.folioInicio}${resultado.futResumen.folioFin && resultado.futResumen.folioFin !== resultado.futResumen.folioInicio ? `-${resultado.futResumen.folioFin}` : ''}`
                              : `${resultado.futResumen.paginas} pág.`}
                          </span>
                        </div>
                        <p className="text-slate-700 font-medium">{resultado.futResumen.nombreArchivo}</p>
                        <p className="text-[10px] font-mono text-slate-500 break-all">
                          SHA-256: {resultado.futResumen.sha256Pdf.slice(0, 24)}…
                        </p>
                        {resultado.futResumen.descargable && (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => void handleDescargarFut(true)}
                              disabled={descargandoDoc}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#003B8B] bg-white px-3.5 py-2 text-xs font-bold text-[#003B8B] hover:bg-blue-50 transition cursor-pointer disabled:opacity-50"
                            >
                              {descargandoDoc ? 'Abriendo…' : 'Ver FUT'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDescargarFut(false)}
                              disabled={descargandoDoc}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#003B8B] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#002d6b] transition cursor-pointer disabled:opacity-50"
                            >
                              {descargandoDoc ? 'Descargando…' : 'Descargar FUT'}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {resultado.cargoRecepcion && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900 uppercase">Cargo de Recepción — Mesa de Partes</span>
                          <span className="font-mono text-[10px] text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-300">
                            {resultado.cargoRecepcion.numeroCargo}
                          </span>
                        </div>
                        <p className="text-slate-800">
                          <strong>Atendido por:</strong> {resultado.cargoRecepcion.operadorNombreCompleto}
                        </p>
                        <p className="text-slate-700">
                          <strong>Cargo y Área:</strong> {resultado.cargoRecepcion.operadorCargo} · {resultado.cargoRecepcion.areaAtencionNombre}
                        </p>
                        <p className="text-slate-600">
                          <strong>Fecha de recepción:</strong> {formatearFechaHoraPeru(resultado.cargoRecepcion.fechaRecepcion)}
                          {resultado.cargoRecepcion.folioInicio ? ` · Folio ${resultado.cargoRecepcion.folioInicio}` : ''}
                        </p>
                        {resultado.cargoRecepcion.descargable && (
                          <button
                            type="button"
                            onClick={handleDescargarCargoRecepcion}
                            disabled={descargandoDoc}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition cursor-pointer disabled:opacity-50"
                          >
                            {descargandoDoc ? 'Descargando…' : '📋 Descargar Cargo de Recepción (PDF)'}
                          </button>
                        )}
                      </div>
                    )}

                    {!resultado.cargoRecepcion && resultado.futResumen && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5 text-xs">
                        <span className="font-bold text-slate-800 uppercase block">
                          Cargo de Recepción — Pendiente de emisión
                        </span>
                        <p className="text-slate-600 leading-relaxed">
                          {isAuthenticated
                            ? 'Cuando tu solicitud sea recepcionada formalmente, recibirás el Cargo de Recepción en tu casilla institucional.'
                            : 'Cuando un funcionario recepcione formalmente tu solicitud, recibirás el Cargo de Recepción en tu correo electrónico.'}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Línea de Tiempo Institucional de Movimientos y Seguimiento */}
              <div id="seccion-seguimiento" className="border-t border-slate-100 pt-6 scroll-mt-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                      3. Seguimiento Procesal y Línea de Tiempo (RutaDoc)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Trazabilidad cronológica de movimientos oficiales (TUO Ley N° 27444 Art. 66)
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-500">
                    {(resultado.movimientos?.length ?? 1)} movimiento(s)
                  </span>
                </div>

                <div className="relative pl-6 space-y-6 before:absolute before:left-2.5 before:top-3 before:bottom-3 before:w-0.5 before:bg-slate-200">
                  {(resultado.movimientos && resultado.movimientos.length > 0
                    ? resultado.movimientos
                    : [
                        {
                          secuencia: 1,
                          fechaHora: resultado.fechaRadicacionLegal,
                          etapa: 'RADICACION',
                          descripcion: 'Trámite presentado formalmente en Sede Digital — Mesa de Partes Virtual',
                          unidadOrganica: 'Mesa de Partes Virtual',
                          areaOrigen: 'Sede Digital (Ciudadano Administrado)',
                          areaDestino: 'Mesa de Partes Virtual',
                          responsable: 'Mesa de Partes',
                          estado: resultado.estadoTramite,
                        },
                      ]
                  ).map((mov, idx) => (
                    <div key={idx} className="relative group">
                      {/* Círculo indicador */}
                      <div className="absolute -left-6 top-1 w-3.5 h-3.5 rounded-full border-2 border-white bg-emerald-500 shadow-xs"></div>

                      <div className="bg-slate-50 rounded-xl p-4 sm:p-5 border border-slate-200 shadow-2xs space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-slate-200/60 pb-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-emerald-900 bg-emerald-100 px-2 py-0.5 rounded">
                              Paso #{mov.secuencia}
                            </span>
                            <span className="text-xs font-semibold text-slate-700">
                              {mov.unidadOrganica}
                            </span>
                          </div>
                          <span className="text-xs text-slate-500 font-mono">
                            {new Date(mov.fechaHora).toLocaleString('es-PE')}
                          </span>
                        </div>

                        <p className="text-sm font-semibold text-slate-900">
                          {mov.descripcion}
                        </p>

                        {/* Metadatos del Movimiento: Origen, Destino y Responsable */}
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs text-slate-600 bg-white p-3 rounded-lg border border-slate-200/70">
                          <div>
                            <span className="text-slate-400 block text-[10px] uppercase font-bold">Área de Origen</span>
                            <span className="font-medium text-slate-800">{mov.areaOrigen ?? 'No registrado'}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px] uppercase font-bold">Área de Destino</span>
                            <span className="font-medium text-slate-800">{mov.areaDestino ?? mov.unidadOrganica ?? 'No registrado'}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px] uppercase font-bold">Responsable</span>
                            <span className="font-medium text-slate-800">{mov.responsable ?? 'No registrado'}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px] uppercase font-bold">Naturaleza / Sustento</span>
                            <span className="font-medium text-slate-800">
                              {mov.categoriaMovimiento === 'MOVIMIENTO_ECONOMICO'
                                ? 'Económico (sin custodia)'
                                : mov.trasladaCustodia
                                ? 'Traslado de custodia'
                                : 'Actuación'}
                              {mov.documentoSustento ? ` · ${mov.documentoSustento}` : ''}
                            </span>
                          </div>
                        </div>

                        {mov.estadoRecepcion === 'DERIVADO_PENDIENTE_RECEPCION' && (
                          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs font-semibold text-amber-800">
                            Derivado — pendiente de recepción formal en destino.
                          </div>
                        )}
                        {mov.estadoRecepcion === 'RECEPCIONADO' && mov.fechaRecepcion && (
                          <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                            Recepcionado el {formatearFechaHoraPeru(mov.fechaRecepcion)}.
                          </div>
                        )}

                        {/* Observaciones o subsanaciones si existen */}
                        {mov.observaciones && (
                          <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
                            <strong>Observación / Detalle:</strong> {mov.observaciones}
                          </div>
                        )}

                        {/* Badges de evidencias y estado */}
                        <div className="flex flex-wrap items-center gap-2 text-xs pt-1">
                          <span className="px-2.5 py-0.5 rounded bg-slate-200 text-slate-800 font-mono font-bold">
                            Estado: {mov.estado}
                          </span>

                          {mov.detallesPublicos?.codigoVerificacion && (
                            <span className="px-2.5 py-0.5 rounded bg-blue-100 text-blue-900 font-mono font-semibold border border-blue-200 flex items-center gap-1">
                              <span>✓ Firma PAdES CVD:</span>
                              <span>{mov.detallesPublicos.codigoVerificacion}</span>
                            </span>
                          )}

                          {mov.detallesPublicos?.custodiaFisica && (
                            <span className="px-2.5 py-0.5 rounded bg-purple-100 text-purple-900 font-semibold border border-purple-200">
                              Custodia Física en Archivo Central
                            </span>
                          )}

                          {mov.detallesPublicos?.observado && (
                            <span className="px-2.5 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold border border-amber-200">
                              Observación Formal Notificada
                            </span>
                          )}

                          {mov.detallesPublicos?.subsanado && (
                            <span className="px-2.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold border border-emerald-200">
                              Subsanación Presentada
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 4. Resultado del Trámite (separado de comprobantes de pago y anexos complementarios) */}
              {(() => {
                const documentosResultado = resultado.documentos.filter((d) => d.categoria === 'RESULTADO_TRAMITE');
                const documentosComplementarios = resultado.documentos.filter((d) => d.categoria !== 'RESULTADO_TRAMITE');
                const estadoUpper = (resultado.estadoTramite || '').trim().toUpperCase();
                const esDesfavorable = ['RECHAZADO', 'DENEGADO', 'IMPROCEDENTE', 'INADMISIBLE', 'DESAPROBADO', 'ANULADO', 'ABANDONO', 'DESISTIDO', 'CANCELADO'].includes(estadoUpper);
                return (
                  <>
                    <div className="border-t border-slate-100 pt-6">
                      <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-3">
                        4. Resultado del Trámite
                      </h3>
                      {esDesfavorable && (
                        <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                          <strong>Resultado desfavorable ({resultado.estadoTramite}):</strong> el trámite concluyó con pronunciamiento negativo o archivo por causal no favorable.
                        </div>
                      )}
                      {documentosResultado.length > 0 ? (
                        <div className="divide-y divide-slate-100 border border-emerald-200 rounded-lg overflow-hidden bg-emerald-50/30">
                          {documentosResultado.map((doc, idx) => (
                            <div key={doc.documentoId ?? idx} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-900">
                                    {doc.tipoDocumental || 'Documento oficial de resultado'}
                                  </span>
                                  {doc.estadoFirmaRegistrado === 'FIRMADO_REGISTRADO' && (
                                    <span className="rounded bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-900">
                                      Estado registrado: Firmado
                                    </span>
                                  )}
                                </div>
                                <p className="font-bold text-slate-900 text-sm truncate">{doc.nombreArchivo}</p>
                                <p className="text-[11px] text-slate-500 font-mono break-all">
                                  SHA-256: {doc.hashSha256}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[11px] font-mono bg-slate-200 text-slate-700 px-2 py-1 rounded">
                                  {doc.contentType}
                                </span>
                                {doc.descargable && doc.documentoId && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDescargarDocumentoAutorizado(doc)}
                                    disabled={descargandoDoc}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#004D9E] px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-[#003a78] transition cursor-pointer disabled:opacity-50"
                                  >
                                    {descargandoDoc ? 'Descargando…' : 'Descargar resultado (PDF)'}
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                          <p className="font-semibold text-slate-800">
                            No existe un documento final disponible para descarga.
                          </p>
                          <p className="mt-1 text-slate-500">
                            Cuando la autoridad competente emita y autorice un documento final entregable (resolución, certificado, constancia o comunicación oficial), aparecerá en esta sección.
                          </p>
                        </div>
                      )}
                    </div>

                    {/* 5. Documentos Complementarios Autorizados */}
                    {documentosComplementarios.length > 0 && (
                      <div className="border-t border-slate-100 pt-6">
                        <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-3">
                          5. Documentos Complementarios Autorizados
                        </h3>
                        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                          {documentosComplementarios.map((doc, idx) => (
                            <div key={doc.documentoId ?? idx} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-slate-50/50">
                              <div className="space-y-0.5 min-w-0">
                                <p className="font-bold text-slate-900 text-sm truncate">{doc.nombreArchivo}</p>
                                <p className="text-[11px] text-slate-400 font-mono break-all">
                                  SHA-256: {doc.hashSha256}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[11px] font-mono bg-slate-200 text-slate-700 px-2 py-1 rounded">
                                  {doc.contentType}
                                </span>
                                {doc.descargable && doc.documentoId && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDescargarDocumentoAutorizado(doc)}
                                    disabled={descargandoDoc}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
                                  >
                                    Descargar PDF
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}

              {/* Actuaciones y Proveídos */}
              {resultado.proveidos.length > 0 && (
                <div className="border-t border-slate-100 pt-6">
                  <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-3">
                    6. Actuaciones y Proveídos Institucionales
                  </h3>
                  <div className="space-y-3">
                    {resultado.proveidos.map((prov, idx) => (
                      <div key={idx} className="p-4 rounded-lg bg-emerald-50/50 border border-emerald-100 text-xs">
                        <div className="flex justify-between items-center text-emerald-900 font-bold mb-1">
                          <span>{prov.numero}</span>
                          <span>{formatearFechaPeru(prov.fechaEmision)}</span>
                        </div>
                        <p className="text-slate-700">{prov.resumen}</p>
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

      {pasarelaAbierta && resultado?.ordenPago && (
        <PasarelaPagoModal
          isOpen={pasarelaAbierta}
          onClose={() => setPasarelaAbierta(false)}
          ordenId={resultado.ordenPago.ordenId || resultado.expedienteId || ''}
          codigoOrden={resultado.ordenPago.codigo || ''}
          cut={resultado.cut}
          concepto={resultado.asunto || 'Derecho de tramitación TUPA'}
          importe={resultado.ordenPago.importe || '0.00'}
          moneda={resultado.ordenPago.moneda || 'PEN'}
          procedimiento={resultado.tipoTramite ?? 'Trámite TUPA'}
          titularInicial={resultado.administrado.nombreCompleto || resultado.administrado.nombreEnmascarado || ''}
          tokenSeguimiento={tokenSeguimiento || undefined}
          esPublico={true}
          onPagoExitoso={() => {
            void ejecutarConsulta(resultado.cut, true);
          }}
        />
      )}
    </div>
  );
}
