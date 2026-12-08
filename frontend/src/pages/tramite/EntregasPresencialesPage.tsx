import React, { useEffect, useState } from 'react';
import { History, RefreshCw, Ban, Download, FileCheck2 } from 'lucide-react';
import { apiClient } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge } from '../../components/ui/Badge';
import { TicketRecojoComprobante } from '../../components/tramite/TicketRecojoComprobante';

interface TicketPresencialItem {
  ticket_id: string;
  expediente_id: string;
  cut: string;
  codigo_recojo: string;
  tipo_documento: string;
  unidad_responsable: string;
  fecha_disponibilidad: string;
  estado: 'DISPONIBLE_RECOJO' | 'ENTREGADO' | 'ANULADO';
  fecha_entrega: string | null;
  receptor_tipo: string | null;
  receptor_nombre: string | null;
  receptor_documento?: string | null;
  carta_poder_referencia?: string | null;
  evidencia_recepcion: string | null;
  motivo_estado?: string | null;
  funcionario_entrega_nombre?: string | null;
  solicitante_nombre?: string | null;
  solicitante_documento?: string | null;
}

interface EventoAuditoriaTicket {
  auditoriaId: string;
  ticketId: string;
  accion: string;
  codigoRecojo: string;
  motivo: string | null;
  actorNombre: string | null;
  registradoEn: string;
}

export default function EntregasPresencialesPage() {
  const [busqueda, setBusqueda] = useState('');
  const [filtroEstado, setFiltroEstado] = useState<'TODOS' | 'DISPONIBLE_RECOJO' | 'ENTREGADO' | 'ANULADO'>('TODOS');
  const [tickets, setTickets] = useState<TicketPresencialItem[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [seleccionado, setSeleccionado] = useState<TicketPresencialItem | null>(null);
  const [receptorTipo, setReceptorTipo] = useState<'TITULAR' | 'REPRESENTANTE_AUTORIZADO'>('TITULAR');
  const [receptorNombre, setReceptorNombre] = useState('');
  const [receptorDocumento, setReceptorDocumento] = useState('');
  const [cartaPoderReferencia, setCartaPoderReferencia] = useState('');
  const [observacion, setObservacion] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [mensajeOk, setMensajeOk] = useState<string | null>(null);
  const [errorModal, setErrorModal] = useState<string | null>(null);

  const [modalReemision, setModalReemision] = useState<{
    ticket: TicketPresencialItem;
    modo: 'REEMITIR' | 'ANULAR';
  } | null>(null);
  const [motivoReemision, setMotivoReemision] = useState('');

  const [modalAuditoria, setModalAuditoria] = useState<{
    ticket: TicketPresencialItem;
    eventos: EventoAuditoriaTicket[];
  } | null>(null);

  const [ticketVista, setTicketVista] = useState<TicketPresencialItem | null>(null);

  const cargarTickets = async (q = busqueda, est = filtroEstado) => {
    setCargando(true);
    setError(null);
    try {
      const res = await apiClient.get<TicketPresencialItem[]>('/api/v1/tramites/recojo-presencial/tickets', {
        params: {
          ...(q.trim() ? { q: q.trim() } : {}),
          ...(est !== 'TODOS' ? { estado: est } : {}),
        },
      });
      setTickets(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'No se pudieron consultar los tickets de recojo presencial.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    void cargarTickets('', 'TODOS');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleEntregar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seleccionado) return;
    setErrorModal(null);
    setMensajeOk(null);

    if (receptorNombre.trim().length < 3 || receptorDocumento.trim().length < 8) {
      setErrorModal('Ingrese el nombre completo y documento de identidad válido de quien recibe.');
      return;
    }
    if (receptorTipo === 'REPRESENTANTE_AUTORIZADO' && cartaPoderReferencia.trim().length < 4) {
      setErrorModal('Para representante autorizado debe ingresar la referencia o número de carta poder.');
      return;
    }

    setEnviando(true);
    try {
      const res = await apiClient.post(
        `/api/v1/tramites/expedientes/${seleccionado.expediente_id}/recojo-presencial/entregar`,
        {
          codigoRecojo: seleccionado.codigo_recojo,
          receptorTipo,
          receptorNombre: receptorNombre.trim(),
          receptorDocumento: receptorDocumento.trim(),
          ...(receptorTipo === 'REPRESENTANTE_AUTORIZADO' && cartaPoderReferencia.trim()
            ? { cartaPoderReferencia: cartaPoderReferencia.trim() }
            : {}),
          ...(observacion.trim() ? { observacion: observacion.trim() } : {}),
        },
      );
      setMensajeOk(
        `Entrega física registrada para ${seleccionado.cut} (Ticket ${seleccionado.codigo_recojo}). Evidencia: ${res.data?.evidenciaRecepcion || 'Acta registrada'}.`,
      );
      setSeleccionado(null);
      setReceptorNombre('');
      setReceptorDocumento('');
      setCartaPoderReferencia('');
      setObservacion('');
      void cargarTickets();
    } catch (err: any) {
      setErrorModal(
        err?.response?.data?.invalidParams?.[0]?.reason ||
          err?.response?.data?.message ||
          err?.response?.data?.detail ||
          'No se pudo registrar la entrega presencial.',
      );
    } finally {
      setEnviando(false);
    }
  };

  const handleReemitirOAnular = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalReemision) return;
    setErrorModal(null);
    if (motivoReemision.trim().length < 8) {
      setErrorModal('Debe indicar un motivo detallado de al menos 8 caracteres.');
      return;
    }

    setEnviando(true);
    try {
      const endpoint =
        modalReemision.modo === 'REEMITIR'
          ? `/api/v1/tramites/expedientes/${modalReemision.ticket.expediente_id}/ticket-recojo/reemitir`
          : `/api/v1/tramites/expedientes/${modalReemision.ticket.expediente_id}/ticket-recojo/anular`;
      const res = await apiClient.post(endpoint, { motivo: motivoReemision.trim() });
      setMensajeOk(
        modalReemision.modo === 'REEMITIR'
          ? `Ticket ${modalReemision.ticket.codigo_recojo} anulado y reemitido con nuevo código ${res.data?.codigoRecojo}.`
          : `Ticket ${modalReemision.ticket.codigo_recojo} anulado con trazabilidad.`,
      );
      setModalReemision(null);
      setMotivoReemision('');
      void cargarTickets();
    } catch (err: any) {
      setErrorModal(
        err?.response?.data?.message ||
          err?.response?.data?.detail ||
          'No se pudo procesar la operación sobre el ticket.',
      );
    } finally {
      setEnviando(false);
    }
  };

  const handleVerAuditoria = async (t: TicketPresencialItem) => {
    try {
      const res = await apiClient.get<{ eventos: EventoAuditoriaTicket[] }>(
        `/api/v1/tramites/expedientes/${t.expediente_id}/ticket-recojo/auditoria`,
      );
      setModalAuditoria({
        ticket: t,
        eventos: Array.isArray(res.data?.eventos) ? res.data.eventos : [],
      });
    } catch {
      setError('No se pudo cargar el historial auditado del ticket.');
    }
  };

  const handleDescargarTicketPdf = async (t: TicketPresencialItem) => {
    try {
      const resp = await apiClient.get(
        `/api/v1/tramites/expedientes/${t.expediente_id}/ticket-recojo/pdf`,
        { responseType: 'blob' },
      );
      const blob = new Blob([resp.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Ticket_Recojo_${t.cut}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('No se pudo generar el Ticket PDF.');
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 py-8 px-4 sm:px-6 lg:px-8 text-slate-900">
      <div className="max-w-6xl mx-auto space-y-6">
        <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-cyan-800">
              Mesa de Partes / Secretaría Académica
            </p>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">
              Entregas Presenciales por Ticket
            </h1>
            <p className="text-xs text-slate-600 mt-1">
              Validación de identidad, entrega física con acta, bloqueo anti-duplicados y reemisión auditada por pérdida.
            </p>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void cargarTickets(busqueda, filtroEstado);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar CUT, REC-... o DNI"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs w-52"
            />
            <select
              value={filtroEstado}
              onChange={(e) => {
                const est = e.target.value as any;
                setFiltroEstado(est);
                void cargarTickets(busqueda, est);
              }}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              <option value="TODOS">Todos los estados</option>
              <option value="DISPONIBLE_RECOJO">Disponibles para recojo</option>
              <option value="ENTREGADO">Entregados</option>
              <option value="ANULADO">Anulados / Reemitidos</option>
            </select>
            <Button type="submit" size="sm" variant="primary">
              Buscar
            </Button>
          </form>
        </header>

        {mensajeOk && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-semibold text-emerald-900">
            {mensajeOk}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
            {error}
          </div>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          {cargando ? (
            <div className="p-8 text-center text-sm text-slate-500">Cargando tickets presenciales...</div>
          ) : tickets.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No se encontraron tickets de recojo presencial con el criterio indicado.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
                  <tr>
                    <th className="px-4 py-3">Expediente (CUT)</th>
                    <th className="px-4 py-3">Código Ticket</th>
                    <th className="px-4 py-3">Documento / Titular</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-4 py-3">Recepción / Trazabilidad</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tickets.map((t) => (
                    <tr key={t.ticket_id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-bold text-blue-800">{t.cut}</td>
                      <td className="px-4 py-3 font-mono font-semibold">{t.codigo_recojo}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{t.tipo_documento}</div>
                        {t.solicitante_nombre && (
                          <div className="text-[11px] text-slate-500">
                            {t.solicitante_nombre} {t.solicitante_documento ? `(${t.solicitante_documento})` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {t.estado === 'ENTREGADO' ? (
                          <Badge variant="success">ENTREGADO</Badge>
                        ) : t.estado === 'DISPONIBLE_RECOJO' ? (
                          <Badge variant="info">DISPONIBLE PARA RECOJO</Badge>
                        ) : (
                          <Badge variant="neutral">ANULADO</Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[11px] text-slate-600">
                        {t.estado === 'ENTREGADO' ? (
                          <div>
                            <p className="font-semibold text-emerald-900">
                              {t.receptor_nombre} ({t.receptor_documento || t.receptor_tipo})
                            </p>
                            <p>
                              Acta: <span className="font-mono">{t.evidencia_recepcion}</span>
                              {t.funcionario_entrega_nombre ? ` · Por: ${t.funcionario_entrega_nombre}` : ''}
                            </p>
                          </div>
                        ) : t.estado === 'ANULADO' ? (
                          <span className="text-rose-700">{t.motivo_estado || 'Ticket anulado / reemplazado'}</span>
                        ) : (
                          <span>Disponible desde {new Date(t.fecha_disponibilidad).toLocaleString('es-PE')}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setTicketVista(t)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            title="Ver comprobante imprimible"
                          >
                            Ver Ticket
                          </button>
                          {t.estado !== 'ANULADO' && (
                            <button
                              type="button"
                              onClick={() => void handleDescargarTicketPdf(t)}
                              className="inline-flex items-center gap-1 rounded-lg border border-cyan-300 bg-cyan-50 px-2.5 py-1 text-[11px] font-semibold text-cyan-900 hover:bg-cyan-100"
                              title="Descargar Ticket PDF"
                            >
                              <Download className="w-3 h-3" />
                              PDF
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleVerAuditoria(t)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            title="Auditoría del ticket"
                          >
                            <History className="w-3 h-3" />
                          </button>
                          {t.estado === 'DISPONIBLE_RECOJO' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setModalReemision({ ticket: t, modo: 'REEMITIR' });
                                  setMotivoReemision('');
                                  setErrorModal(null);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                                title="Reemitir por pérdida"
                              >
                                <RefreshCw className="w-3 h-3" />
                                Reemitir
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setModalReemision({ ticket: t, modo: 'ANULAR' });
                                  setMotivoReemision('');
                                  setErrorModal(null);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                                title="Anular ticket"
                              >
                                <Ban className="w-3 h-3" />
                              </button>
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={() => {
                                  setSeleccionado(t);
                                  setErrorModal(null);
                                  setReceptorNombre(t.solicitante_nombre || '');
                                  setReceptorDocumento(t.solicitante_documento || '');
                                }}
                              >
                                <FileCheck2 className="w-3.5 h-3.5 mr-1 inline" />
                                Registrar Entrega
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Modal Registrar Entrega */}
        {seleccionado && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
              <h2 className="text-lg font-bold text-slate-900">
                Registrar Entrega Física — {seleccionado.cut}
              </h2>
              <p className="text-xs text-slate-600">
                Ticket: <strong className="font-mono">{seleccionado.codigo_recojo}</strong> · {seleccionado.tipo_documento}
              </p>

              <form onSubmit={handleEntregar} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Condición de quien recoge *
                  </label>
                  <select
                    value={receptorTipo}
                    onChange={(e) => setReceptorTipo(e.target.value as any)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  >
                    <option value="TITULAR">Titular del trámite (DNI/CE original)</option>
                    <option value="REPRESENTANTE_AUTORIZADO">Representante autorizado (Carta poder + DNI)</option>
                  </select>
                </div>

                <Input
                  id="rec-nombre"
                  label="Nombres y apellidos completos de quien recibe *"
                  value={receptorNombre}
                  onChange={(e) => setReceptorNombre(e.target.value)}
                  required
                />

                <Input
                  id="rec-doc"
                  label="Documento de identidad verificado *"
                  value={receptorDocumento}
                  onChange={(e) => setReceptorDocumento(e.target.value)}
                  required
                />

                {receptorTipo === 'REPRESENTANTE_AUTORIZADO' && (
                  <Input
                    id="rec-poder"
                    label="Referencia o código de Carta Poder *"
                    value={cartaPoderReferencia}
                    onChange={(e) => setCartaPoderReferencia(e.target.value)}
                    placeholder="Ej. CP-SIMPLE-2026-0045"
                    required
                  />
                )}

                <Input
                  id="rec-obs"
                  label="Observación / Nota de acta (opcional)"
                  value={observacion}
                  onChange={(e) => setObservacion(e.target.value)}
                />

                {errorModal && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {errorModal}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <Button type="button" variant="secondary" onClick={() => setSeleccionado(null)}>
                    Cancelar
                  </Button>
                  <Button type="submit" variant="primary" isLoading={enviando}>
                    Confirmar Entrega Física
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal Reemitir / Anular Ticket */}
        {modalReemision && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
              <h2 className="text-lg font-bold text-slate-900">
                {modalReemision.modo === 'REEMITIR'
                  ? `Reemitir Ticket por Pérdida — ${modalReemision.ticket.cut}`
                  : `Anular Ticket — ${modalReemision.ticket.cut}`}
              </h2>
              <p className="text-xs text-slate-600">
                El código actual <strong className="font-mono">{modalReemision.ticket.codigo_recojo}</strong> quedará anulado con auditoría permanente
                {modalReemision.modo === 'REEMITIR'
                  ? ' y se generará un nuevo código aleatorio para el recojo.'
                  : '.'}
              </p>

              <form onSubmit={handleReemitirOAnular} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Motivo formal y verificación de identidad *
                  </label>
                  <textarea
                    rows={3}
                    value={motivoReemision}
                    onChange={(e) => setMotivoReemision(e.target.value)}
                    placeholder="Ej. Titular acreditó DNI original y reportó extravío de comprobante previo."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    required
                  />
                </div>

                {errorModal && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {errorModal}
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setModalReemision(null)}>
                    Cancelar
                  </Button>
                  <Button type="submit" variant="primary" isLoading={enviando}>
                    {modalReemision.modo === 'REEMITIR' ? 'Anular y Reemitir' : 'Confirmar Anulación'}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal Auditoría de Ticket */}
        {modalAuditoria && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-slate-900">
                  Auditoría del Ticket — {modalAuditoria.ticket.cut}
                </h2>
                <button
                  type="button"
                  onClick={() => setModalAuditoria(null)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-900"
                >
                  Cerrar
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
                {modalAuditoria.eventos.length === 0 ? (
                  <p className="py-4 text-slate-500">Sin eventos adicionales registrados.</p>
                ) : (
                  modalAuditoria.eventos.map((ev) => (
                    <div key={ev.auditoriaId} className="py-2.5 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900">{ev.accion}</span>
                        <span className="font-mono text-[11px] text-cyan-800">{ev.codigoRecojo}</span>
                      </div>
                      <p className="text-slate-600">{ev.motivo || '—'}</p>
                      <p className="text-[11px] text-slate-400">
                        {new Date(ev.registradoEn).toLocaleString('es-PE')} · Actor: {ev.actorNombre || 'Sistema'}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Modal Comprobante Ticket Imprimible */}
        {ticketVista && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-2xl space-y-3">
              <TicketRecojoComprobante
                ticket={{
                  cut: ticketVista.cut,
                  codigoRecojo: ticketVista.codigo_recojo,
                  tipoDocumento: ticketVista.tipo_documento,
                  unidadResponsable: ticketVista.unidad_responsable,
                  fechaDisponibilidad: ticketVista.fecha_disponibilidad,
                  instrucciones:
                    'Presentar documento de identidad original (DNI/CE) y código de recojo al momento de retirar en ventanilla.',
                  estado: ticketVista.estado,
                  fechaEntrega: ticketVista.fecha_entrega,
                  receptorTipo: ticketVista.receptor_tipo,
                  evidenciaRecepcion: ticketVista.evidencia_recepcion,
                  motivoEstado: ticketVista.motivo_estado,
                  qrUrlConsulta: `${window.location.origin}/consulta/${encodeURIComponent(ticketVista.cut)}`,
                }}
                onDescargarPdf={() => handleDescargarTicketPdf(ticketVista)}
              />
              <div className="flex justify-end print:hidden">
                <Button variant="secondary" size="sm" onClick={() => setTicketVista(null)}>
                  Cerrar vista
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
