import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';

interface RelacionExpedienteDocUI {
  relacionId: string;
  tipoRelacion: string;
  tipoRelacionEtiqueta: string;
  direccion: 'PADRE' | 'RESPUESTA';
  documentoRelacionadoId: string;
  tipoCodigo: string;
  tipoNombre: string;
  numeroOficial: string | null;
  asunto: string;
  areaEmisoraCodigo: string;
  comunicacionId: string | null;
  observacion: string | null;
}

interface DestinatarioExpedienteDocUI {
  entregaId: string;
  areaDestinoId: string;
  areaDestinoCodigo: string;
  areaDestinoNombre: string;
  usuarioDestinoId: string | null;
  usuarioDestinoNombre: string | null;
  rolDestinatario: 'PRINCIPAL' | 'COPIA';
  finalidad: string;
  finalidadEtiqueta: string;
  estadoDestinatario: string;
  estadoDestinatarioEtiqueta: string;
  recibidoEn: string | null;
  recibidoPorNombre: string | null;
}

interface DocumentoExpedienteTrazabilidadUI {
  documentoId: string;
  comunicacionId: string | null;
  tipoCodigo: string;
  tipoNombre: string;
  numeroOficial: string | null;
  cutReferencia: string | null;
  areaEmisoraCodigo: string;
  areaEmisoraNombre: string;
  emisorNombre: string;
  emisorCargo: string | null;
  asunto: string;
  referencia: string | null;
  fechaDocumento: string;
  creadoEn: string;
  enviadoEn: string | null;
  estadoDocumento: string;
  estadoComunicacion: string | null;
  estadoComunicacionEtiqueta: string | null;
  version: number;
  sha256: string | null;
  folioInicio: number | null;
  folioFin: number | null;
  cantidadAdjuntos: number;
  tipoRespaldoEmision: string | null;
  firmadoDigitalmente: boolean;
  esBorrador: boolean;
  destinatarios: DestinatarioExpedienteDocUI[];
  relaciones: RelacionExpedienteDocUI[];
  accionesPermitidas: {
    descargarPdf: boolean;
    editarBorrador: boolean;
    confirmarRecepcion: boolean;
    responderDocumento: boolean;
    entregaPropiaId: string | null;
    entregaPropiaVersionConcurrencia: number | null;
  };
}

interface EventoLineaTiempoDocumentalUI {
  id: string;
  fecha: string;
  origen: 'DOCUMENTO' | 'COMUNICACION';
  tipoEvento: string;
  etiqueta: string;
  detalle: string;
  actorNombre: string;
  actorCargo: string | null;
  areaCodigo: string | null;
  documentoId: string | null;
  numeroOficial: string | null;
  tipoDocumentoNombre: string | null;
  puedeDescargarPdf: boolean;
}

interface TrazabilidadDocumentalExpedienteUI {
  expediente: {
    expedienteId: string;
    cut: string;
    asunto: string | null;
    estadoActual: string;
    areaActualId: string | null;
    areaActualCodigo: string | null;
    areaActualNombre: string | null;
    tipoTramiteCodigo?: string | null;
  };
  resultadoFinalTupa?: {
    codigoInterno: string;
    familiaOperativa: string;
    tipoDocumentoResultado: string;
    nombreResultadoFinal: string;
    requiereFirmaDigital: boolean;
    requiereIntervencionDG?: boolean;
    firmantesEsperados?: string;
    responsableCierre?: string;
    requiereArchivoCentral?: boolean;
    etapasMinimas: string[];
  } | null;
  resumen: {
    totalDocumentos: number;
    emitidosOEnviados: number;
    borradoresPropios: number;
    pendientesRecepcionArea: number;
    pendientesRespuestaArea: number;
  };
  documentos: DocumentoExpedienteTrazabilidadUI[];
  lineaTiempo: EventoLineaTiempoDocumentalUI[];
}

interface DocumentoDigitalizadoUI {
  documentoAdjuntoId: string;
  expedienteId: string;
  nombreArchivo: string;
  tipoDocumentalCodigo: string | null;
  tipoDocumentalNombre: string | null;
  modalidadOrigen: 'FISICO_DIGITALIZADO' | 'COPIA_DIGITALIZADA' | 'ELECTRONICO_SIGD';
  categoriaFisica: string;
  procedencia: string;
  paginas: number;
  folioInicio: number | null;
  folioFin: number | null;
  sha256: string;
  tamanoBytes: number;
  incorporadoPorNombre: string;
  fechaIncorporacion: string;
  contieneFirmaManuscritaFisica: boolean;
  esFirmaDigitalCriptografica: false;
  esSustentoObligatorio: boolean;
  estadoRevision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
  revisadoPorNombre: string | null;
  revisadoEn: string | null;
  observacionRevision: string | null;
  documentoSubsanacionDeId: string | null;
  avisoIntegridad: string;
}

interface DocumentosActuacionesExpedientePanelProps {
  expedienteId: string;
  cut: string;
  habilitarEmision?: boolean;
}

const ACCESOS_DOCUMENTO = [
  { codigo: 'MEMORANDUM', etiqueta: 'Memorando' },
  { codigo: 'INFORME', etiqueta: 'Informe técnico' },
  { codigo: 'PROVEIDO_DERIVACION', etiqueta: 'Proveído' },
  { codigo: 'DICTAMEN', etiqueta: 'Dictamen' },
  { codigo: 'RESOLUCION_DIRECTORAL', etiqueta: 'Resolución' },
  { codigo: 'CONSTANCIA', etiqueta: 'Constancia' },
  { codigo: 'CERTIFICADO', etiqueta: 'Certificado' },
  { codigo: 'ACTA', etiqueta: 'Acta' },
  { codigo: 'OFICIO', etiqueta: 'Oficio' },
  { codigo: 'AUTORIZACION_ALQUILER', etiqueta: 'Autorización' },
  { codigo: 'CONTRATO_ALQUILER', etiqueta: 'Contrato' },
  { codigo: 'PAPELETA_ENTREGA', etiqueta: 'Papeleta entrega' },
  { codigo: 'OBSERVACION_DOCUMENTAL', etiqueta: 'Observación' },
  { codigo: 'ACTA_CIERRE_ARCHIVO', etiqueta: 'Acta de cierre' },
] as const;

function formatearFechaHora(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-PE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DocumentosActuacionesExpedientePanel({
  expedienteId,
  cut,
  habilitarEmision = true,
}: DocumentosActuacionesExpedientePanelProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [mostrarLineaTiempo, setMostrarLineaTiempo] = useState(false);
  const [ocupadoId, setOcupadoId] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<{ tipo: 'exito' | 'error'; texto: string } | null>(null);
  const [observandoEntregaId, setObservandoEntregaId] = useState<string | null>(null);
  const [motivoObsEntrega, setMotivoObsEntrega] = useState('');
  const [observandoDigId, setObservandoDigId] = useState<string | null>(null);
  const [motivoObsDig, setMotivoObsDig] = useState('');

  const { data, isLoading, isError } = useQuery<TrazabilidadDocumentalExpedienteUI>({
    queryKey: ['docucore-expediente-trazabilidad', expedienteId],
    queryFn: async () => {
      const res = await apiClient.get<TrazabilidadDocumentalExpedienteUI>(
        `/api/v1/docucore/expedientes/${encodeURIComponent(expedienteId)}/trazabilidad-documental`,
      );
      return res.data;
    },
    enabled: Boolean(expedienteId),
    retry: false,
  });

  const { data: digitalizados = [] } = useQuery<DocumentoDigitalizadoUI[]>({
    queryKey: ['docucore-expediente-digitalizados', expedienteId],
    queryFn: async () => {
      const res = await apiClient.get<{ documentos: DocumentoDigitalizadoUI[] }>(
        `/api/v1/docucore/expedientes/${encodeURIComponent(expedienteId)}/documentos-digitalizados`,
      );
      return res.data.documentos ?? [];
    },
    enabled: Boolean(expedienteId),
    retry: false,
  });

  const observarYDevolver = async (doc: DocumentoExpedienteTrazabilidadUI) => {
    const entregaId = doc.accionesPermitidas.entregaPropiaId;
    if (!entregaId || ocupadoId) return;
    if (motivoObsEntrega.trim().length < 10) {
      setMensaje({ tipo: 'error', texto: 'Indique el motivo de observación y devolución (mínimo 10 caracteres).' });
      return;
    }
    setOcupadoId(doc.documentoId);
    setMensaje(null);
    try {
      await apiClient.post(
        `/api/v1/docucore/comunicaciones/entregas/${encodeURIComponent(entregaId)}/observar-devolver`,
        {
          motivo: motivoObsEntrega.trim(),
          ...(doc.accionesPermitidas.entregaPropiaVersionConcurrencia
            ? { versionConcurrencia: doc.accionesPermitidas.entregaPropiaVersionConcurrencia }
            : {}),
        },
      );
      setObservandoEntregaId(null);
      setMotivoObsEntrega('');
      setMensaje({
        tipo: 'exito',
        texto: `Documento ${doc.numeroOficial || doc.tipoNombre} observado y devuelto al emisor para subsanación (el original permanece conservado).`,
      });
      await queryClient.invalidateQueries({ queryKey: ['docucore-expediente-trazabilidad', expedienteId] });
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setMensaje({ tipo: 'error', texto: resp?.detail || resp?.message || 'No se pudo observar y devolver el documento.' });
    } finally {
      setOcupadoId(null);
    }
  };

  const revisarDigitalizado = async (docId: string, resultado: 'CONFORME' | 'OBSERVADO', observacion?: string) => {
    if (ocupadoId) return;
    if (resultado === 'OBSERVADO' && (!observacion || observacion.trim().length < 10)) {
      setMensaje({ tipo: 'error', texto: 'Para observar un documento digitalizado indique un motivo de al menos 10 caracteres.' });
      return;
    }
    setOcupadoId(docId);
    setMensaje(null);
    try {
      await apiClient.post(`/api/v1/docucore/documentos-digitalizados/${encodeURIComponent(docId)}/revisar`, {
        resultado,
        ...(observacion?.trim() ? { observacion: observacion.trim() } : {}),
      });
      setObservandoDigId(null);
      setMotivoObsDig('');
      setMensaje({
        tipo: 'exito',
        texto:
          resultado === 'CONFORME'
            ? 'Conformidad registrada sobre el documento físico digitalizado.'
            : 'Documento físico digitalizado observado; se requiere incorporación de subsanación.',
      });
      await queryClient.invalidateQueries({ queryKey: ['docucore-expediente-digitalizados', expedienteId] });
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setMensaje({ tipo: 'error', texto: resp?.detail || resp?.message || 'No se pudo registrar la revisión.' });
    } finally {
      setOcupadoId(null);
    }
  };

  if (isError) {
    return null;
  }

  const returnTo = `/expedientes/${encodeURIComponent(expedienteId)}`;

  const abrirNuevoDocumento = (tipoCodigo?: string) => {
    const qs = new URLSearchParams({
      contexto: 'VINCULADO_TRAMITE',
      expedienteId,
      cut,
      returnTo,
    });
    if (tipoCodigo) qs.set('tipoCodigo', tipoCodigo);
    navigate(`/documentos/editor?${qs.toString()}`);
  };

  const abrirResponderDocumento = (doc: DocumentoExpedienteTrazabilidadUI) => {
    if (!doc.comunicacionId) return;
    const qs = new URLSearchParams({
      contexto: 'VINCULADO_TRAMITE',
      expedienteId,
      cut,
      origenComunicacionId: doc.comunicacionId,
      tipoRelacion: 'RESPUESTA',
      returnTo,
    });
    if (doc.accionesPermitidas.entregaPropiaId) {
      qs.set('entregaOrigenId', doc.accionesPermitidas.entregaPropiaId);
    }
    navigate(`/documentos/editor?${qs.toString()}`);
  };

  const confirmarRecepcion = async (doc: DocumentoExpedienteTrazabilidadUI) => {
    const entregaId = doc.accionesPermitidas.entregaPropiaId;
    if (!entregaId || ocupadoId) return;
    setOcupadoId(doc.documentoId);
    setMensaje(null);
    try {
      const idemKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `rec-exp-${entregaId.slice(0, 8)}-${crypto.randomUUID()}`
          : `rec-exp-${entregaId.slice(0, 8)}-${Date.now()}`;
      await apiClient.post(
        `/api/v1/docucore/comunicaciones/entregas/${encodeURIComponent(entregaId)}/confirmar-recepcion`,
        {
          idempotencyKey: idemKey,
          ...(doc.accionesPermitidas.entregaPropiaVersionConcurrencia
            ? { versionConcurrencia: doc.accionesPermitidas.entregaPropiaVersionConcurrencia }
            : {}),
          observacion: `Recepción confirmada desde expediente ${cut}.`,
        },
      );
      setMensaje({
        tipo: 'exito',
        texto: `Recepción confirmada para ${doc.numeroOficial || doc.tipoNombre}. Ahora puede emitir su documento de respuesta.`,
      });
      await queryClient.invalidateQueries({ queryKey: ['docucore-expediente-trazabilidad', expedienteId] });
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setMensaje({
        tipo: 'error',
        texto: resp?.detail || resp?.message || 'No se pudo confirmar la recepción del documento.',
      });
    } finally {
      setOcupadoId(null);
    }
  };

  const descargarPdf = async (documentoId: string, nombreArchivo: string) => {
    setOcupadoId(documentoId);
    setMensaje(null);
    try {
      const res = await apiClient.get<Blob>(`/api/v1/docucore/documentos/${encodeURIComponent(documentoId)}/pdf`, {
        responseType: 'blob',
      });
      const blobUrl = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = nombreArchivo.endsWith('.pdf') ? nombreArchivo : `${nombreArchivo}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    } catch (err: unknown) {
      const resp = (err as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
      setMensaje({
        tipo: 'error',
        texto: resp?.detail || resp?.message || 'No fue posible descargar el PDF del documento.',
      });
    } finally {
      setOcupadoId(null);
    }
  };

  const resumen = data?.resumen;
  const documentos = data?.documentos ?? [];
  const lineaTiempo = data?.lineaTiempo ?? [];

  return (
    <section
      aria-labelledby="titulo-documentos-entre-areas"
      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="titulo-documentos-entre-areas" className="text-base font-bold text-slate-900">
              Documentos y Comunicaciones entre Áreas del Expediente
            </h2>
            {resumen && (
              <span className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
                {resumen.totalDocumentos} documento{resumen.totalDocumentos === 1 ? '' : 's'}
              </span>
            )}
            {resumen && resumen.pendientesRecepcionArea > 0 && (
              <span className="rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                {resumen.pendientesRecepcionArea} pendiente(s) de recepción
              </span>
            )}
            {resumen && resumen.pendientesRespuestaArea > 0 && (
              <span className="rounded-full bg-indigo-100 border border-indigo-300 px-2.5 py-0.5 text-xs font-bold text-indigo-900">
                {resumen.pendientesRespuestaArea} pendiente(s) de respuesta
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Respaldo documental de actuaciones sustantivas vinculadas al CUT <span className="font-mono font-semibold">{cut}</span>: memorandos, informes técnicos, proveídos, dictámenes, observaciones, subsanaciones y actas con cadena padre-hijo y foliación.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/documentos')}
          className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          Ir a Bandeja Documental →
        </button>
      </div>

      {data?.resultadoFinalTupa && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold uppercase tracking-wider text-slate-900">
                Resultado Final TUPA ({data.resultadoFinalTupa.codigoInterno})
              </span>
              <span className="rounded-full bg-white border border-slate-300 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                {data.resultadoFinalTupa.tipoDocumentoResultado}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${data.resultadoFinalTupa.requiereFirmaDigital ? 'bg-amber-100 text-amber-900' : 'bg-slate-200 text-slate-800'}`}>
                {data.resultadoFinalTupa.requiereFirmaDigital ? 'Requiere firma digital (DNIe)' : 'Sin firma DNIe obligatoria'}
              </span>
              {typeof data.resultadoFinalTupa.requiereIntervencionDG === 'boolean' && (
                <span className="rounded-full bg-slate-200/80 text-slate-800 px-2 py-0.5 text-[10px] font-semibold">
                  {data.resultadoFinalTupa.requiereIntervencionDG ? 'Intervención DG: Sí' : 'Intervención DG: No (cierre en área)'}
                </span>
              )}
            </div>
            <p className="font-semibold text-slate-900">{data.resultadoFinalTupa.nombreResultadoFinal}</p>
            {data.resultadoFinalTupa.firmantesEsperados && (
              <p className="text-[11px] text-slate-700">
                <strong>Firmantes:</strong> {data.resultadoFinalTupa.firmantesEsperados}
                {data.resultadoFinalTupa.responsableCierre ? ` · Responsable de cierre: ${data.resultadoFinalTupa.responsableCierre}` : ''}
              </p>
            )}
            <p className="text-[11px] text-slate-600">
              Etapas: {data.resultadoFinalTupa.etapasMinimas.join(' → ')}
            </p>
          </div>
          {habilitarEmision && data.resultadoFinalTupa.tipoDocumentoResultado !== 'COMPROBANTE_PAGO' && (
            <button
              type="button"
              onClick={() => abrirNuevoDocumento(data.resultadoFinalTupa!.tipoDocumentoResultado)}
              className="rounded-lg bg-[#004D9E] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#003B7A] cursor-pointer transition"
            >
              Proyectar / Emitir Resultado Final
            </button>
          )}
        </div>
      )}

      {habilitarEmision && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3">
          <span className="text-xs font-bold text-slate-800 mr-1">Emitir documento de respaldo:</span>
          {ACCESOS_DOCUMENTO.map((acc) => (
            <button
              key={acc.codigo}
              type="button"
              onClick={() => abrirNuevoDocumento(acc.codigo)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer transition"
            >
              + {acc.etiqueta}
            </button>
          ))}
          <button
            type="button"
            onClick={() => abrirNuevoDocumento()}
            className="rounded-lg bg-[#006EC7] px-3 py-1 text-xs font-bold text-white hover:bg-[#005294] cursor-pointer transition"
          >
            + Otro documento
          </button>
        </div>
      )}

      {mensaje && (
        <div
          role="alert"
          className={`rounded-xl border p-3 text-xs font-semibold ${
            mensaje.tipo === 'exito'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {mensaje.texto}
        </div>
      )}

      {isLoading ? (
        <p className="text-xs text-slate-500">Cargando documentos y comunicaciones del expediente…</p>
      ) : documentos.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-xs text-slate-600">
          Aún no se han emitido documentos internos entre áreas vinculados a este expediente. Utilice los accesos superiores para generar un memorando, informe técnico, proveído u otro documento de respaldo.
        </div>
      ) : (
        <div className="space-y-3">
          {documentos.map((doc) => {
            const padres = doc.relaciones.filter((r) => r.direccion === 'PADRE');
            const respuestas = doc.relaciones.filter((r) => r.direccion === 'RESPUESTA');
            return (
              <article
                key={doc.documentoId}
                className="rounded-xl border border-slate-200 bg-slate-50/40 p-4 text-xs space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-900">{doc.tipoNombre}</span>
                      <span className="rounded bg-white border border-slate-300 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-900">
                        {doc.numeroOficial ?? 'BORRADOR (sin correlativo)'}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          doc.esBorrador
                            ? 'bg-amber-100 text-amber-900'
                            : doc.firmadoDigitalmente
                            ? 'bg-slate-100 text-slate-800 border border-slate-300'
                            : 'bg-slate-100 text-slate-800 border border-slate-200'
                        }`}
                      >
                        {doc.estadoComunicacionEtiqueta ||
                          ({
                            BORRADOR: 'Borrador',
                            BORRADOR_PENDIENTE_FIRMA: 'Borrador pendiente de firma',
                            EN_REVISION: 'En revisión',
                            OBSERVADO: 'Observado',
                            CORREGIDO: 'Corregido',
                            APROBADO: 'Aprobado',
                            RESERVADO_PARA_FIRMA: 'Reservado para firma',
                            ENVIAR_A_FIRMA: 'Enviado a firma',
                            EN_FIRMA: 'En firma digital',
                            FALLO_FIRMA: 'Incidencia en firma',
                            FIRMADO: 'Firmado',
                            ENVIADO: 'Enviado',
                            RECIBIDO: 'Recibido',
                            ANULADO: 'Anulado',
                          }[doc.estadoDocumento] ??
                            doc.estadoDocumento)}
                      </span>
                      {doc.folioInicio !== null && doc.folioFin !== null && (
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                          {doc.folioInicio === doc.folioFin ? `Folio ${doc.folioInicio}` : `Folios ${doc.folioInicio}-${doc.folioFin}`}
                        </span>
                      )}
                      {doc.firmadoDigitalmente && (
                        <span className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                          Firma Digital
                        </span>
                      )}
                    </div>
                    <p className="font-semibold text-slate-800">{doc.asunto}</p>
                    <p className="text-[11px] text-slate-600">
                      <strong>Emisor:</strong> {doc.areaEmisoraNombre} ({doc.areaEmisoraCodigo}) · {doc.emisorNombre}
                      {doc.emisorCargo ? ` (${doc.emisorCargo})` : ''} · <strong>Fecha:</strong>{' '}
                      {formatearFechaHora(doc.enviadoEn || doc.creadoEn)}
                    </p>
                    {doc.destinatarios.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[11px] font-semibold text-slate-600">Destinatarios:</span>
                        {doc.destinatarios.map((d) => (
                          <span
                            key={d.entregaId}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700"
                          >
                            <strong>{d.areaDestinoCodigo}</strong>
                            <span>({d.finalidadEtiqueta})</span>
                            <span className="text-slate-400">·</span>
                            <span className="font-semibold text-blue-800">{d.estadoDestinatarioEtiqueta}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    {padres.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {padres.map((p) => (
                          <span
                            key={p.relacionId}
                            className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-900"
                          >
                            ↳ {p.tipoRelacionEtiqueta}: {p.tipoNombre} {p.numeroOficial || '(sin correlativo)'} ({p.areaEmisoraCodigo})
                          </span>
                        ))}
                      </div>
                    )}
                    {respuestas.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {respuestas.map((r) => (
                          <span
                            key={r.relacionId}
                            className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900"
                          >
                            ✓ Respondido con: {r.tipoNombre} {r.numeroOficial || '(en trámite)'} ({r.areaEmisoraCodigo})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {doc.accionesPermitidas.confirmarRecepcion && (
                      <button
                        type="button"
                        disabled={ocupadoId === doc.documentoId}
                        onClick={() => void confirmarRecepcion(doc)}
                        className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer transition"
                      >
                        {ocupadoId === doc.documentoId ? 'Confirmando…' : 'Confirmar recepción'}
                      </button>
                    )}
                    {doc.accionesPermitidas.responderDocumento && (
                      <>
                        <button
                          type="button"
                          onClick={() => abrirResponderDocumento(doc)}
                          className="rounded-lg bg-[#006EC7] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#005294] cursor-pointer transition"
                        >
                          Responder documento →
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const entId = doc.accionesPermitidas.entregaPropiaId;
                            setObservandoEntregaId(observandoEntregaId === entId ? null : entId);
                            setMotivoObsEntrega('');
                          }}
                          className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer transition"
                        >
                          Observar y devolver
                        </button>
                      </>
                    )}
                    {doc.accionesPermitidas.editarBorrador && (
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/documentos/editor?documentoId=${encodeURIComponent(doc.documentoId)}&expedienteId=${encodeURIComponent(expedienteId)}&cut=${encodeURIComponent(cut)}&returnTo=${encodeURIComponent(returnTo)}`,
                          )
                        }
                        className="rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50 cursor-pointer"
                      >
                        Editar borrador
                      </button>
                    )}
                    {doc.accionesPermitidas.descargarPdf && (
                      <button
                        type="button"
                        disabled={ocupadoId === doc.documentoId}
                        onClick={() => void descargarPdf(doc.documentoId, doc.numeroOficial || `${doc.tipoCodigo}_${cut}`)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                      >
                        Descargar PDF
                      </button>
                    )}
                  </div>
                </div>

                {observandoEntregaId && observandoEntregaId === doc.accionesPermitidas.entregaPropiaId && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50/80 p-3 space-y-2">
                    <p className="font-bold text-amber-950">
                      Observar y devolver al emisor (el documento original no será modificado ni sobrescrito):
                    </p>
                    <textarea
                      value={motivoObsEntrega}
                      onChange={(e) => setMotivoObsEntrega(e.target.value)}
                      rows={2}
                      placeholder="Indique el detalle de la observación y corrección solicitada (mín. 10 caracteres)..."
                      className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={ocupadoId === doc.documentoId}
                        onClick={() => void observarYDevolver(doc)}
                        className="rounded-lg bg-amber-700 px-3 py-1 text-xs font-bold text-white hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
                      >
                        Confirmar observación y devolución
                      </button>
                      <button
                        type="button"
                        onClick={() => setObservandoEntregaId(null)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}

                {doc.sha256 && (
                  <p className="font-mono text-[10px] text-slate-400">
                    SHA-256: {doc.sha256}
                    {doc.cantidadAdjuntos > 0 ? ` · ${doc.cantidadAdjuntos} adjunto(s)` : ''}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}

      {digitalizados.length > 0 && (
        <div className="border-t border-slate-200 pt-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              Documentos Físicos Digitalizados ({digitalizados.length})
            </h3>
            <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-0.5 font-semibold">
              Escaneados — NO constituyen firma digital criptográfica
            </span>
          </div>
          <div className="space-y-2">
            {digitalizados.map((dig) => (
              <div key={dig.documentoAdjuntoId} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-900">{dig.nombreArchivo}</span>
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-800">
                        {dig.categoriaFisica}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          dig.estadoRevision === 'CONFORME'
                            ? 'bg-emerald-100 text-emerald-800'
                            : dig.estadoRevision === 'OBSERVADO'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {dig.estadoRevision}
                      </span>
                      {dig.folioInicio !== null && dig.folioFin !== null && (
                        <span className="font-mono text-[10px] text-slate-600">
                          F. {dig.folioInicio}-{dig.folioFin} ({dig.paginas} pág.)
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600">
                      <strong>Procedencia:</strong> {dig.procedencia} · <strong>Incorporado por:</strong> {dig.incorporadoPorNombre} ·{' '}
                      {formatearFechaHora(dig.fechaIncorporacion)}
                      {dig.contieneFirmaManuscritaFisica ? ' · Con firma manuscrita/sello físico' : ''}
                    </p>
                    {dig.observacionRevision && (
                      <p className="text-[11px] font-semibold text-rose-800">
                        Observación ({dig.revisadoPorNombre || 'Receptor'}): {dig.observacionRevision}
                      </p>
                    )}
                    <p className="font-mono text-[10px] text-slate-400">SHA-256: {dig.sha256}</p>
                  </div>
                  {habilitarEmision && dig.estadoRevision !== 'CONFORME' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={ocupadoId === dig.documentoAdjuntoId}
                        onClick={() => void revisarDigitalizado(dig.documentoAdjuntoId, 'CONFORME')}
                        className="rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                      >
                        Dar conformidad
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setObservandoDigId(observandoDigId === dig.documentoAdjuntoId ? null : dig.documentoAdjuntoId);
                          setMotivoObsDig('');
                        }}
                        className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
                      >
                        Observar
                      </button>
                    </div>
                  )}
                </div>
                {observandoDigId === dig.documentoAdjuntoId && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 space-y-2">
                    <textarea
                      value={motivoObsDig}
                      onChange={(e) => setMotivoObsDig(e.target.value)}
                      rows={2}
                      placeholder="Indique la inconsistencia detectada en el documento físico escaneado (mín. 10 caracteres)..."
                      className="w-full rounded border border-rose-300 bg-white px-2 py-1 text-xs"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={ocupadoId === dig.documentoAdjuntoId}
                        onClick={() => void revisarDigitalizado(dig.documentoAdjuntoId, 'OBSERVADO', motivoObsDig)}
                        className="rounded bg-rose-700 px-3 py-1 text-xs font-bold text-white hover:bg-rose-800 cursor-pointer"
                      >
                        Confirmar observación
                      </button>
                      <button
                        type="button"
                        onClick={() => setObservandoDigId(null)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {lineaTiempo.length > 0 && (
        <div className="border-t border-slate-200 pt-3">
          <button
            type="button"
            onClick={() => setMostrarLineaTiempo((v) => !v)}
            className="text-xs font-semibold text-[#006EC7] hover:underline cursor-pointer"
          >
            {mostrarLineaTiempo
              ? '▲ Ocultar trazabilidad cronológica documental'
              : `▼ Ver trazabilidad cronológica de actuaciones documentales (${lineaTiempo.length} evento${lineaTiempo.length === 1 ? '' : 's'})`}
          </button>

          {mostrarLineaTiempo && (
            <ol className="mt-3 space-y-2 border-l-2 border-blue-200 pl-4">
              {lineaTiempo.map((ev) => (
                <li key={ev.id} className="text-xs space-y-0.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">
                      {ev.etiqueta}
                      {ev.numeroOficial ? ` · ${ev.numeroOficial}` : ''}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">{formatearFechaHora(ev.fecha)}</span>
                  </div>
                  <p className="text-slate-700">{ev.detalle}</p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span>
                      {ev.actorNombre}
                      {ev.actorCargo ? ` (${ev.actorCargo})` : ''}
                      {ev.areaCodigo ? ` · ${ev.areaCodigo}` : ''}
                    </span>
                    {ev.puedeDescargarPdf && ev.documentoId && (
                      <button
                        type="button"
                        onClick={() =>
                          void descargarPdf(ev.documentoId!, ev.numeroOficial || `documento_${ev.documentoId!.slice(0, 8)}`)
                        }
                        className="font-semibold text-[#006EC7] hover:underline cursor-pointer"
                      >
                        Descargar PDF
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
