import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { TicketRecojoComprobante } from '../../components/tramite/TicketRecojoComprobante';
import {
  FileText,
  Image as ImageIcon,
  File,
  Search,
  ShieldCheck,
  ArrowLeft,
  type LucideIcon,
} from 'lucide-react';
import { apiClient } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge } from '../../components/ui/Badge';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { ProcessStepper, type ProcessStep } from '../../components/ui/ProcessStepper';
import { RecorridoTramiteStepper } from '../../components/expedientes/RecorridoTramiteStepper';
import type { RecorridoInstitucionalDto } from '../expedientes/rutadoc/rutadoc.service';
import { ConsultaCutIllustration } from '../../components/tramite/ConsultaCutIllustration';
import SubsanacionCiudadanaModal from '../../components/tramite/SubsanacionCiudadanaModal';
import { subsanacionCiudadanaService } from '../../services/subsanacionCiudadana.service';
import { EmptyState } from '../../components/ui/EmptyState';
import { TechnicalDetails } from '../../components/ui/TechnicalDetails';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { ContextualHelp } from '../../components/ui/ContextualHelp';
import consultaCutImg from '../../assets/sigd/consulta-cut.webp';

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

export type EstadoNotificacionPublica =
  | 'NO_EMITIDA'
  | 'PUESTA_A_DISPOSICION'
  | 'ENVIADO_SMTP_SIN_CONFIRMAR_LECTURA'
  | 'LEIDA'
  | 'DESCARGADA'
  | 'ACUSE_CONFIRMADO'
  | 'ERROR_ENVIO';

export interface DtoTicketRecojoPublico {
  codigoRecojo: string;
  tipoDocumento: string;
  unidadResponsable: string;
  fechaDisponibilidad: string;
  instrucciones: string;
  estado: 'DISPONIBLE_RECOJO' | 'ENTREGADO' | 'ANULADO';
  fechaEntrega: string | null;
  receptorTipo: string | null;
  qrUrlConsulta: string;
}

export interface DtoResultadoPublico {
  resolucionEmitida: boolean;
  estadoResolucion: string | null;
  numeroResolucion: string | null;
  archivoDisponible: boolean;
  cvd: string | null;
  notificacionEmitida: boolean;
  estadoNotificacion: EstadoNotificacionPublica;
  entregaEfectivaAcreditada: boolean;
  requiereIdentificacionAdicionalParaDescarga: boolean;
  canalEntregaDisponible:
    | 'CASILLA_VINCULADA'
    | 'DIGITAL_EMAIL_VERIFICADO'
    | 'RECOJO_PRESENCIAL_TICKET'
    | 'VINCULACION_O_VENTANILLA';
  canalCorreoVerificable: boolean;
  modalidadEntrega?: 'CASILLA_CUENTA' | 'DIGITAL_EMAIL' | 'RECOJO_PRESENCIAL' | 'NO_DEFINIDA';
  correoVerificado?: boolean;
  estadoEnvioSmtp?: 'NO_APLICA' | 'PENDIENTE' | 'ACEPTADO_SMTP' | 'FALLIDO' | 'NO_CONFIGURADO';
  smtpAceptadoEn?: string | null;
  ticketRecojo?: DtoTicketRecojoPublico | null;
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
  areaActual?: string;
  pasoSiguiente: string;
  estadoPago: string;
  resultadoPublico?: DtoResultadoPublico | null;
  administrado?: {
    documentoEnmascarado?: string | null;
    nombreEnmascarado?: string | null;
  };
  documentos: DtoDocumentoPublico[];
  proveidos: DtoProveidoPublico[];
  recorridoPublico?: RecorridoInstitucionalDto | null;
  mensajeLegal: string;
}

function obtenerTipoDocumentalVisual(contentType: string, nombreArchivo: string): { label: string; icon: LucideIcon } {
  const ct = (contentType || '').toLowerCase();
  const name = (nombreArchivo || '').toLowerCase();
  if (ct.includes('pdf') || name.endsWith('.pdf')) {
    return { label: 'PDF', icon: FileText };
  }
  if (ct.includes('image') || name.match(/\.(jpg|jpeg|png|webp|gif)$/)) {
    return { label: 'Imagen', icon: ImageIcon };
  }
  return { label: 'Documento', icon: File };
}

export default function ConsultaPublicaPage() {
  const { cut } = useParams<{ cut: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [cutInput, setCutInput] = useState(cut ?? '');
  const [documentoInput, setDocumentoInput] = useState(searchParams.get('documento') ?? '');
  const [resultado, setResultado] = useState<DtoConsultaPublica | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [descargandoTicketPdf, setDescargandoTicketPdf] = useState(false);

  // Flujo de verificación OTP para subsanación pública sin cuenta
  const [correoOtp, setCorreoOtp] = useState('');
  const [verificacionOtpId, setVerificacionOtpId] = useState<string | null>(null);
  const [codigoOtp, setCodigoOtp] = useState('');
  const [cargandoOtp, setCargandoOtp] = useState(false);
  const [errorOtp, setErrorOtp] = useState<string | null>(null);
  const [mensajeOtp, setMensajeOtp] = useState<string | null>(null);
  const [accesoSubsanacion, setAccesoSubsanacion] = useState<{
    cut: string;
    expedienteId: string;
    tokenSubsanacion: string;
    abierto: boolean;
  } | null>(null);

  const handleDescargarTicketPdf = async () => {
    if (!resultado?.cut || !documentoInput.trim()) return;
    setDescargandoTicketPdf(true);
    try {
      const resp = await apiClient.post(
        '/api/v1/tramites/consulta-publica/ticket-pdf',
        { cut: resultado.cut, documento: documentoInput.trim().replace(/[-\s]/g, '') },
        { responseType: 'blob' },
      );
      const blob = new Blob([resp.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Ticket_Recojo_${resultado.cut}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('No se pudo descargar el comprobante PDF del ticket en este momento.');
    } finally {
      setDescargandoTicketPdf(false);
    }
  };

  useEffect(() => {
    if (cut) {
      setCutInput(cut);
      const docParam = searchParams.get('documento');
      if (docParam) {
        setDocumentoInput(docParam);
        // Limpiar documento de la barra de direcciones/historial (Protección Ley 29733)
        navigate(`/consulta/${encodeURIComponent(cut)}`, { replace: true });
        void consultar(cut, docParam);
      }
    }
  }, [cut, searchParams, navigate]);

  const consultar = async (codigoCut: string, documento: string) => {
    const trimmedCut = codigoCut.trim().toUpperCase();
    const trimmedDoc = documento.trim().replace(/[-\s]/g, '');

    if (!trimmedCut) {
      setError('Por favor, ingrese un código CUT válido (ejemplo: EXP-2026-000001).');
      return;
    }

    if (!trimmedDoc) {
      setError('Por protección de datos (Ley N° 29733), debe ingresar el documento de identidad del solicitante (DNI, CE o RUC).');
      return;
    }

    setCargando(true);
    setError(null);

    try {
      const res = await apiClient.post<DtoConsultaPublica>('/api/v1/tramites/consulta-publica', {
        cut: trimmedCut,
        documento: trimmedDoc,
      });
      setResultado(res.data);
      setAccesoSubsanacion((prev) => (prev && prev.cut === res.data.cut ? prev : null));
      setVerificacionOtpId(null);
      setCodigoOtp('');
      setErrorOtp(null);
      setMensajeOtp(null);
    } catch {
      setResultado(null);
      setError(
        'No se encontró ningún expediente con los datos provistos o los datos de identidad no coinciden.'
      );
    } finally {
      setCargando(false);
    }
  };

  const handleBuscar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cutInput.trim()) {
      setError('Por favor, ingrese el código CUT del expediente.');
      return;
    }
    if (!documentoInput.trim()) {
      setError('Por favor, ingrese el número de documento de identidad del solicitante.');
      return;
    }

    const trimmedCut = cutInput.trim().toUpperCase();
    const trimmedDoc = documentoInput.trim().replace(/[-\s]/g, '');

    navigate(`/consulta/${encodeURIComponent(trimmedCut)}`);
    void consultar(trimmedCut, trimmedDoc);
  };

  const formatearEstadoPago = (estado: string) => {
    switch ((estado || '').toUpperCase()) {
      case 'PAGADO':
      case 'CONFIRMADO':
        return { label: 'Pago Confirmado', variant: 'success' as const };
      case 'PENDIENTE':
      case 'PENDIENTE_PAGO':
      case 'PENDIENTE_ORDEN':
        return { label: 'Pago Pendiente', variant: 'warning' as const };
      case 'RECHAZADO':
      case 'ANULADO':
      case 'VENCIDO':
        return { label: 'Pago No Confirmado', variant: 'warning' as const };
      case 'GRATUITO':
        return { label: 'Procedimiento Gratuito', variant: 'neutral' as const };
      case 'EXONERADO':
        return { label: 'Exonerado', variant: 'neutral' as const };
      case 'NO_APLICA':
      case 'NO_VERIFICADO':
      default:
        return { label: 'Estado de pago por verificar', variant: 'neutral' as const };
    }
  };

  const describirNotificacionPublica = (rp?: DtoResultadoPublico | null): string => {
    if (!rp || !rp.resolucionEmitida) {
      return 'Pendiente de emisión de resolución';
    }
    if (!rp.archivoDisponible) {
      return 'Resolución registrada; documento PDF pendiente de disponibilidad en repositorio';
    }
    switch (rp.estadoNotificacion) {
      case 'ACUSE_CONFIRMADO':
        return rp.ticketRecojo?.estado === 'ENTREGADO'
          ? 'Documento entregado físicamente al receptor autorizado'
          : 'Notificación y acuse digital confirmados';
      case 'DESCARGADA':
        return 'Documento descargado por el titular';
      case 'LEIDA':
        return 'Leída en Casilla Electrónica (descarga/acuse pendientes)';
      case 'ENVIADO_SMTP_SIN_CONFIRMAR_LECTURA':
        return 'Aviso enviado por correo SMTP (lectura y descarga aún no confirmadas)';
      case 'PUESTA_A_DISPOSICION':
        return 'Puesta a disposición en sede digital (entrega al titular pendiente)';
      case 'ERROR_ENVIO':
        return 'Puesta a disposición con incidencia de canal externo';
      case 'NO_EMITIDA':
      default:
        return rp.ticketRecojo?.estado === 'DISPONIBLE_RECOJO'
          ? 'Disponible para recojo presencial mediante ticket (no entregado aún)'
          : 'Resolución emitida; notificación digital pendiente';
    }
  };

  // Construir etapas de progreso real sin inferencias optimistas
  const calcularEtapas = (r: DtoConsultaPublica): ProcessStep[] => {
    const estado = (r.estadoTramite || '').toUpperCase();
    const pago = (r.estadoPago || '').toUpperCase();
    const pagoCompletado =
      pago === 'CONFIRMADO' || pago === 'PAGADO' || pago === 'GRATUITO' || pago === 'EXONERADO';
    const rp = r.resultadoPublico;
    const resolucionLista = rp
      ? rp.resolucionEmitida && rp.archivoDisponible
      : estado === 'RESUELTO' || estado === 'ATENDIDO';

    return [
      {
        id: '1',
        title: 'Trámite registrado',
        description: 'Ingreso oficial a Mesa de Partes',
        status: 'completed',
      },
      {
        id: '2',
        title: 'Pago institucional',
        description: pagoCompletado
          ? pago === 'GRATUITO'
            ? 'Procedimiento gratuito'
            : 'Arancel confirmado en Tesorería'
          : pago === 'PENDIENTE' || pago === 'PENDIENTE_PAGO' || pago === 'PENDIENTE_ORDEN'
            ? 'Pendiente de pago o confirmación'
            : 'Por verificar en Tesorería',
        status: pagoCompletado ? 'completed' : 'current',
      },
      {
        id: '3',
        title: 'En evaluación',
        description: 'Revisión técnica de requisitos',
        status:
          estado === 'RESUELTO' || estado === 'ARCHIVADO' || estado === 'ATENDIDO'
            ? 'completed'
            : estado === 'OBSERVADO'
            ? 'error'
            : estado === 'EN_TRAMITE' || estado === 'ASIGNADO' || estado === 'EN_REVISION' || estado === 'EN PROCESO'
            ? 'current'
            : 'pending',
      },
      {
        id: '4',
        title: 'Acto resolutivo',
        description: rp
          ? rp.resolucionEmitida
            ? rp.numeroResolucion
              ? `Emitido (${rp.numeroResolucion})`
              : 'Acto resolutivo suscrito'
            : 'En elaboración o firma'
          : estado === 'RESUELTO' || estado === 'ARCHIVADO'
            ? 'Acto resolutivo registrado'
            : 'Pendiente de resolución',
        status: rp
          ? rp.resolucionEmitida
            ? 'completed'
            : estado === 'POR_FIRMAR' || estado === 'EN_FIRMA'
              ? 'current'
              : 'pending'
          : estado === 'RESUELTO' || estado === 'ARCHIVADO'
            ? 'completed'
            : estado === 'POR_FIRMAR'
              ? 'current'
              : 'pending',
      },
      {
        id: '5',
        title: 'Resultado disponible',
        description: describirNotificacionPublica(rp),
        status: resolucionLista
          ? 'completed'
          : estado === 'RECHAZADO'
          ? 'error'
          : 'pending',
      },
    ];
  };

  return (
    <main className="min-h-screen bg-surface-page py-8 px-4 sm:px-6 lg:px-8 text-slate-900">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Cabecera Institucional */}
        <header className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 mb-2">
                <ShieldCheck className="h-3.5 w-3.5 text-suiza-primary" />
                Consulta Pública de Trámites y Expedientes
              </div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                Consulta tu trámite
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                IESTP &quot;Suiza&quot; — Sede Digital y Transparencia Documentaria (Ley N° 27444 / Ley N° 29733)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link to="/mesa-partes">
                <Button variant="secondary" size="sm">
                  Mesa de Partes
                </Button>
              </Link>
              <Link to="/">
                <Button variant="ghost" size="sm">
                  <ArrowLeft className="h-3.5 w-3.5 mr-1" />
                  Inicio
                </Button>
              </Link>
            </div>
          </div>

          {/* Formulario de Búsqueda Seguro (CUT + Documento) con Ilustración Secundaria */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <form onSubmit={handleBuscar} className="space-y-4 lg:col-span-8">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  id="cut-input"
                  label="Código Único de Trámite (CUT)"
                  labelSuffix={
                    <ContextualHelp
                      title="¿Qué es el código CUT?"
                      content="Es el identificador oficial (ej. EXP-2026-000001) asignado a su expediente al momento de ingresar por la Mesa de Partes Digital. Lo encuentra en su cargo de recepción."
                    />
                  }
                  required
                  placeholder="Ejemplo: EXP-2026-000001"
                  value={cutInput}
                  onChange={(e) => setCutInput(e.target.value)}
                  helperText="Identificador oficial entregado en su cargo digital"
                />

                <Input
                  id="doc-input"
                  label="Documento del Solicitante"
                  labelSuffix={
                    <ContextualHelp
                      title="Validación de titularidad"
                      content="Por protección de datos personales (Ley N° 29733), solo el titular de la solicitud o su representante legal pueden consultar el detalle del expediente con su DNI, CE o RUC."
                    />
                  }
                  required
                  placeholder="Ejemplo: 45678901"
                  maxLength={15}
                  value={documentoInput}
                  onChange={(e) => setDocumentoInput(e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())}
                  helperText="Ingresa el DNI (8 dígitos), RUC (11 dígitos) o CE del solicitante"
                />
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2">
                <p className="text-xs text-slate-500">
                  🔒 Por seguridad y confidencialidad (Ley N° 29733), se valida que el número de documento corresponda al titular del expediente.
                </p>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  isLoading={cargando}
                  loadingText="Consultando..."
                  className="w-full sm:w-auto shrink-0"
                >
                  <Search className="h-4 w-4 mr-1.5" />
                  Consultar Estado
                </Button>
              </div>
            </form>

            <div className="hidden lg:flex lg:col-span-4 justify-center items-center p-2">
              <ConsultaCutIllustration className="h-44 w-auto drop-shadow-xs" />
            </div>
          </div>

          {error && (
            <div className="mt-4">
              <EmptyState
                imageSrc={consultaCutImg}
                title="No encontramos un trámite con esos datos"
                description={error}
              />
            </div>
          )}
        </header>

        {/* Loading skeleton */}
        {cargando && !resultado && (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
            <SkeletonCard />
          </div>
        )}

        {/* Detalle del Expediente */}
        {resultado && (
          <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs space-y-0">
            {/* 1. Header con Información Principal */}
            <div className="bg-slate-900 px-6 py-5 text-white flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <span className="text-[11px] uppercase tracking-wider text-slate-400 font-bold block">
                  Expediente Encontrado
                </span>
                <h2 className="text-2xl font-mono font-extrabold text-white tracking-wide mt-0.5">
                  {resultado.cut}
                </h2>
                <p className="text-sm text-slate-300 font-medium mt-1">
                  {resultado.tipoTramite ?? resultado.asunto}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={resultado.estadoTramite} />
                {resultado.estadoPago && (
                  <Badge variant={formatearEstadoPago(resultado.estadoPago).variant}>
                    {formatearEstadoPago(resultado.estadoPago).label}
                  </Badge>
                )}
              </div>
            </div>

            {/* 2. Resumen Inmediato y Orientación */}
            <div className="bg-slate-50/80 px-6 py-4 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <span className="font-bold uppercase tracking-wider text-slate-400 block text-[10px]">
                  {resultado.areaActual ? 'Área Responsable' : 'Canal de Ingreso / Atención'}
                </span>
                <p className="font-bold text-slate-900 mt-0.5 text-sm">
                  {resultado.areaActual
                    ? resultado.areaActual
                    : resultado.canalRecepcion === 'VENTANILLA_PRESENCIAL'
                      ? 'Ventanilla Presencial (IESTP Suiza)'
                      : 'Mesa de Partes Digital (área interna en reserva)'}
                </p>
              </div>

              <div>
                <span className="font-bold uppercase tracking-wider text-slate-400 block text-[10px]">
                  Foliación Oficial
                </span>
                <p className="font-semibold text-slate-800 mt-0.5 text-sm">
                  {resultado.totalFolios} {resultado.totalFolios === 1 ? 'folio certificado' : 'folios certificados'}
                </p>
              </div>

              <div>
                <span className="font-bold uppercase tracking-wider text-slate-400 block text-[10px]">
                  Fecha Radicación Legal
                </span>
                <p className="font-medium text-slate-800 mt-0.5 text-sm">
                  {resultado.fechaRadicacionLegal
                    ? new Date(resultado.fechaRadicacionLegal).toLocaleDateString('es-PE')
                    : 'En trámite'}
                </p>
              </div>
            </div>

            {/* 3. Progreso por Etapas Reales (Recorrido Institucional o ProcessStepper) */}
            <div className="p-6 border-b border-slate-200 space-y-5">
              {resultado.recorridoPublico ? (
                <RecorridoTramiteStepper
                  recorrido={resultado.recorridoPublico}
                  modoPublico
                />
              ) : (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-4">
                    Progreso del Procedimiento
                  </h3>
                  <ProcessStepper steps={calcularEtapas(resultado)} />
                </div>
              )}

              {resultado.resultadoPublico && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Entrega Segura de Resultado Oficial
                      </p>
                      <p className="text-sm font-bold text-slate-900 mt-0.5">
                        {describirNotificacionPublica(resultado.resultadoPublico)}
                      </p>
                    </div>
                    {resultado.resultadoPublico.numeroResolucion && (
                      <Badge variant="info" className="font-mono">
                        {resultado.resultadoPublico.numeroResolucion}
                      </Badge>
                    )}
                  </div>

                  {/* Desglose explícito y separado (Fase 5) */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-white p-3">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Resultado emitido</span>
                      <span className="font-semibold text-slate-900">
                        {resultado.resultadoPublico.resolucionEmitida
                          ? resultado.resultadoPublico.numeroResolucion || 'Emitido y firmado'
                          : 'Pendiente de emisión'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Modalidad de entrega</span>
                      <span className="font-semibold text-slate-900">
                        {resultado.resultadoPublico.modalidadEntrega === 'DIGITAL_EMAIL'
                          ? resultado.resultadoPublico.correoVerificado
                            ? 'Correo verificado (Sin cuenta)'
                            : 'Correo declarado sin verificar'
                          : resultado.resultadoPublico.modalidadEntrega === 'RECOJO_PRESENCIAL'
                            ? 'Recojo presencial con ticket'
                            : resultado.resultadoPublico.modalidadEntrega === 'CASILLA_CUENTA'
                              ? 'Casilla Electrónica SIGD'
                              : 'No definida'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Disponibilidad</span>
                      <span className="font-semibold text-slate-900">
                        {!resultado.resultadoPublico.resolucionEmitida
                          ? 'No emitido'
                          : !resultado.resultadoPublico.archivoDisponible
                            ? 'Archivo PDF pendiente en repositorio'
                            : resultado.resultadoPublico.ticketRecojo?.estado === 'ENTREGADO'
                              ? 'Entregado físicamente'
                              : resultado.resultadoPublico.ticketRecojo?.estado === 'DISPONIBLE_RECOJO'
                                ? 'Disponible para recojo'
                                : resultado.resultadoPublico.entregaEfectivaAcreditada
                                  ? 'Accedido / Descargado por titular'
                                  : 'Disponible (entrega al titular pendiente)'}
                      </span>
                    </div>
                  </div>

                  {resultado.resultadoPublico.estadoEnvioSmtp &&
                    resultado.resultadoPublico.estadoEnvioSmtp !== 'NO_APLICA' && (
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700">
                        <strong>Estado envío de correo SMTP:</strong>{' '}
                        {resultado.resultadoPublico.estadoEnvioSmtp === 'ACEPTADO_SMTP'
                          ? `Aceptado por servidor SMTP${resultado.resultadoPublico.smtpAceptadoEn ? ` el ${new Date(resultado.resultadoPublico.smtpAceptadoEn).toLocaleString('es-PE')}` : ''}. No acredita lectura ni descarga hasta verificación del titular.`
                          : resultado.resultadoPublico.estadoEnvioSmtp === 'NO_CONFIGURADO'
                            ? 'Servidor SMTP no configurado en este entorno.'
                            : resultado.resultadoPublico.estadoEnvioSmtp === 'FALLIDO'
                              ? 'Error en el envío SMTP (en reintento o requiere canal alternativo).'
                              : 'Pendiente de despacho.'}
                      </div>
                    )}

                  {resultado.resultadoPublico.resolucionEmitida &&
                  !resultado.resultadoPublico.archivoDisponible ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                      La resolución figura registrada, pero el archivo PDF firmado todavía no se encuentra disponible en el repositorio documental institucional.
                    </div>
                  ) : resultado.resultadoPublico.resolucionEmitida ? (
                    <p className="text-slate-700 leading-relaxed">
                      {resultado.resultadoPublico.entregaEfectivaAcreditada
                        ? 'El titular acreditado ya registró acceso o recepción formal del documento oficial.'
                        : 'El acto resolutivo está emitido y firmado digitalmente, pendiente de entrega o acceso del titular.'}
                    </p>
                  ) : (
                    <p className="text-slate-700 leading-relaxed">
                      El documento resolutivo aún no se encuentra emitido ni disponible para descarga.
                    </p>
                  )}

                  {resultado.resultadoPublico.ticketRecojo && (
                    <TicketRecojoComprobante
                      ticket={{
                        cut: resultado.cut,
                        ...resultado.resultadoPublico.ticketRecojo,
                      }}
                      onDescargarPdf={handleDescargarTicketPdf}
                      descargandoPdf={descargandoTicketPdf}
                    />
                  )}

                  {resultado.resultadoPublico.canalEntregaDisponible === 'DIGITAL_EMAIL_VERIFICADO' && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-slate-800">
                      El envío digital se realiza al correo verificado con enlace temporal seguro. Revise su bandeja de entrada o spam e ingrese su documento de identidad en el enlace recibido para descargar el documento.
                    </div>
                  )}

                  {resultado.resultadoPublico.canalEntregaDisponible === 'VINCULACION_O_VENTANILLA' &&
                    resultado.resultadoPublico.resolucionEmitida && (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 space-y-1.5 text-slate-800">
                        <p className="font-semibold text-blue-950">
                          Este trámite fue presentado sin cuenta ciudadana ni correo verificado (protección de documentos personales — Ley N° 29733):
                        </p>
                        <ul className="list-disc pl-4 space-y-1 text-slate-700">
                          <li>
                            <strong>Opción 1 (Digital):</strong> Ingrese o regístrese en su cuenta SIGD, vaya a{' '}
                            <Link to="/mis-expedientes" className="font-semibold text-blue-700 hover:underline">
                              Mis Expedientes
                            </Link>{' '}
                            y solicite la vinculación formal del código <span className="font-mono font-semibold">{resultado.cut}</span> para acceder al PDF desde{' '}
                            <Link to="/casilla" className="font-semibold text-blue-700 hover:underline">
                              Casilla Electrónica
                            </Link>.
                          </li>
                          <li>
                            <strong>Opción 2 (Presencial):</strong> Acuda a Secretaría Académica o Mesa de Partes del IESTP «Suiza» presentando su documento de identidad original y el código CUT.
                          </li>
                        </ul>
                      </div>
                    )}

                  {resultado.resultadoPublico.canalEntregaDisponible === 'CASILLA_VINCULADA' && (
                    <div className="flex flex-wrap gap-2">
                      <Link
                        to="/casilla"
                        className="inline-flex items-center rounded-lg bg-suiza-primary px-3 py-1.5 font-semibold text-white hover:bg-suiza-hover transition"
                      >
                        Ir a Casilla Electrónica
                      </Link>
                      <Link
                        to="/mis-expedientes"
                        className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 transition"
                      >
                        Ver en Mis Expedientes
                      </Link>
                    </div>
                  )}

                  {resultado.resultadoPublico.cvd && (
                    <div className="pt-1 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-600">
                        CVD registrado:{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {resultado.resultadoPublico.cvd}
                        </span>
                      </span>
                      <Link
                        to={`/validador-cvd?cvd=${encodeURIComponent(resultado.resultadoPublico.cvd)}`}
                        className="font-semibold text-blue-700 hover:underline"
                      >
                        Verificar autenticidad del documento →
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 4. Próximo Paso y Datos del Solicitante */}
            <div className="p-6 border-b border-slate-200 space-y-4">
              <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4">
                <span className="text-[11px] font-bold uppercase tracking-wider text-suiza-primary block">
                  Próximo Paso / Orientación al Administrado
                </span>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {resultado.pasoSiguiente}
                </p>
              </div>

              {(resultado.estadoTramite === 'OBSERVADO' || resultado.estadoTramite === 'SUBSANADO') && (
                <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-amber-900 block">
                        {resultado.estadoTramite === 'OBSERVADO'
                          ? '⚠ Trámite Observado — Subsanación en Línea'
                          : '✓ Subsanación Registrada — Ver Constancia'}
                      </span>
                      <p className="text-slate-700 mt-0.5">
                        {resultado.estadoTramite === 'OBSERVADO'
                          ? 'Valida tu identidad mediante código OTP enviado a tu correo registrado para consultar el detalle exacto de la observación y enviar tu subsanación.'
                          : 'Valida tu identidad con código OTP para consultar el detalle de la subsanación enviada y descargar tu constancia PDF.'}
                      </p>
                    </div>
                  </div>

                  {accesoSubsanacion && accesoSubsanacion.cut === resultado.cut ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setAccesoSubsanacion((prev) => (prev ? { ...prev, abierto: true } : prev))
                        }
                        className="rounded-xl bg-amber-600 hover:bg-amber-700 px-4 py-2 font-bold text-white shadow-xs transition cursor-pointer"
                      >
                        {resultado.estadoTramite === 'OBSERVADO'
                          ? 'Abrir Formulario de Subsanación →'
                          : 'Ver Subsanación y Descargar Constancia →'}
                      </button>
                    </div>
                  ) : !verificacionOtpId ? (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="email"
                        value={correoOtp}
                        onChange={(e) => setCorreoOtp(e.target.value)}
                        placeholder="Ingresa el correo electrónico registrado en tu trámite"
                        aria-label="Correo registrado para verificación OTP"
                        className="flex-1 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={cargandoOtp}
                        onClick={async () => {
                          setErrorOtp(null);
                          setMensajeOtp(null);
                          if (!correoOtp.trim()) {
                            setErrorOtp('Ingresa el correo electrónico registrado en el trámite.');
                            return;
                          }
                          setCargandoOtp(true);
                          try {
                            const r = await subsanacionCiudadanaService.solicitarAccesoPublico(
                              resultado.cut,
                              {
                                numeroDocumento: documentoInput.trim().replace(/[-\s]/g, ''),
                                correo: correoOtp.trim(),
                              },
                            );
                            setVerificacionOtpId(r.verificacionId);
                            setMensajeOtp(
                              r.smtpAceptado
                                ? `Se envió un código de 6 dígitos a ${r.correo}. Revisa tu correo e ingrésalo para continuar.`
                                : r.mensaje,
                            );
                          } catch (err: unknown) {
                            const msg =
                              (err as { response?: { data?: { message?: string; detail?: string } } })?.response?.data?.message ||
                              (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
                              'No se pudo enviar el código de verificación.';
                            setErrorOtp(msg);
                          } finally {
                            setCargandoOtp(false);
                          }
                        }}
                        className="rounded-lg bg-amber-600 hover:bg-amber-700 px-4 py-2 font-bold text-white transition disabled:opacity-60 cursor-pointer shrink-0"
                      >
                        {cargandoOtp ? 'Enviando código...' : 'Solicitar código OTP'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2 pt-1">
                      {mensajeOtp && (
                        <p className="text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                          {mensajeOtp}
                        </p>
                      )}
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={codigoOtp}
                          onChange={(e) => setCodigoOtp(e.target.value)}
                          maxLength={6}
                          placeholder="Código OTP de 6 dígitos"
                          aria-label="Código OTP de 6 dígitos"
                          className="flex-1 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-amber-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={cargandoOtp}
                          onClick={async () => {
                            setErrorOtp(null);
                            if (!/^[0-9]{6}$/.test(codigoOtp.trim())) {
                              setErrorOtp('El código OTP debe tener exactamente 6 dígitos numéricos.');
                              return;
                            }
                            setCargandoOtp(true);
                            try {
                              const conf = await subsanacionCiudadanaService.confirmarAccesoPublico(
                                resultado.cut,
                                {
                                  numeroDocumento: documentoInput.trim().replace(/[-\s]/g, ''),
                                  correo: correoOtp.trim(),
                                  verificacionId: verificacionOtpId,
                                  codigo: codigoOtp.trim(),
                                },
                              );
                              setAccesoSubsanacion({
                                cut: conf.cut,
                                expedienteId: conf.expedienteId,
                                tokenSubsanacion: conf.tokenSubsanacion,
                                abierto: true,
                              });
                            } catch (err: unknown) {
                              const msg =
                                (err as { response?: { data?: { message?: string; detail?: string } } })?.response?.data?.message ||
                                (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
                                'Código OTP incorrecto o expirado.';
                              setErrorOtp(msg);
                            } finally {
                              setCargandoOtp(false);
                            }
                          }}
                          className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 font-bold text-white transition disabled:opacity-60 cursor-pointer shrink-0"
                        >
                          {cargandoOtp ? 'Verificando...' : 'Confirmar y Abrir Observación'}
                        </button>
                      </div>
                    </div>
                  )}

                  {errorOtp && (
                    <p role="alert" className="text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                      {errorOtp}
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="font-bold text-slate-400 uppercase tracking-wider block text-[10px]">
                    Asunto / Petitorio
                  </span>
                  <p className="font-medium text-slate-800 mt-0.5">{resultado.asunto}</p>
                </div>

                {resultado.administrado && (resultado.administrado.nombreEnmascarado || resultado.administrado.documentoEnmascarado) && (
                  <div>
                    <span className="font-bold text-slate-400 uppercase tracking-wider block text-[10px]">
                      Solicitante Titular (Ley 29733)
                    </span>
                    <p className="font-medium text-slate-800 mt-0.5">
                      {resultado.administrado.nombreEnmascarado ?? 'Ciudadano Administrado'}
                    </p>
                    <p className="text-slate-500 font-mono text-[11px]">
                      Doc: {resultado.administrado.documentoEnmascarado ?? 'Protegido'}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* 5. Documentos Oficiales Registrados (Sin MIME types técnicos) */}
            {resultado.documentos.length > 0 && (
              <div className="p-6 border-b border-slate-200 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
                  <span>Documentos Oficiales Registrados</span>
                  <span className="font-normal text-slate-400">{resultado.documentos.length} archivo(s)</span>
                </h3>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                  {resultado.documentos.map((doc, idx) => {
                    const tipoVisual = obtenerTipoDocumentalVisual(doc.contentType, doc.nombreArchivo);
                    const TipoIcono = tipoVisual.icon;

                    return (
                      <div key={idx} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm hover:bg-slate-50/80 transition">
                        <div className="flex items-center gap-3">
                          <div className="h-9 w-9 rounded-lg bg-slate-100 text-suiza-primary flex items-center justify-center shrink-0">
                            <TipoIcono className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{doc.nombreArchivo}</p>
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 mt-0.5">
                              {tipoVisual.label}
                            </span>
                          </div>
                        </div>

                        {/* Huella Criptográfica en TechnicalDetails */}
                        <div className="sm:max-w-xs w-full">
                          <TechnicalDetails
                            title="Huella Digital (SHA-256)"
                            items={[
                              {
                                label: 'SHA-256',
                                value: doc.hashSha256,
                                copyable: true,
                              },
                            ]}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 6. Proveídos y Actuaciones Oficiales */}
            {resultado.proveidos.length > 0 && (
              <div className="p-6 border-b border-slate-200 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Actuaciones y Proveídos Institucionales
                </h3>
                <div className="space-y-2">
                  {resultado.proveidos.map((prov, idx) => (
                    <div key={idx} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <div className="flex justify-between items-center font-bold text-slate-800">
                        <span>{prov.numero}</span>
                        <span className="text-slate-500 font-normal">{new Date(prov.fechaEmision).toLocaleDateString('es-PE')}</span>
                      </div>
                      <p className="text-slate-700 leading-relaxed">{prov.resumen}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 7. Mensaje Legal al pie */}
            {resultado.mensajeLegal && (
              <div className="p-4 bg-slate-50 text-[11px] text-slate-500 italic text-center">
                {resultado.mensajeLegal}
              </div>
            )}
          </section>
        )}

        {accesoSubsanacion && accesoSubsanacion.abierto && (
          <SubsanacionCiudadanaModal
            isOpen={accesoSubsanacion.abierto}
            expedienteId={accesoSubsanacion.expedienteId}
            tokenSubsanacion={accesoSubsanacion.tokenSubsanacion}
            onClose={() =>
              setAccesoSubsanacion((prev) => (prev ? { ...prev, abierto: false } : prev))
            }
            onSubsanadoSuccess={() => {
              if (resultado?.cut && documentoInput.trim()) {
                void consultar(resultado.cut, documentoInput);
              }
            }}
          />
        )}
      </div>
    </main>
  );
}
