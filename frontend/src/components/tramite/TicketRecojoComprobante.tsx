import { QRCodeSVG } from 'qrcode.react';
import { Download, Printer, ShieldCheck } from 'lucide-react';
import logoSuiza from '../../assets/sigd/logo-suiza.webp';
import { Badge } from '../ui/Badge';

export interface TicketRecojoComprobanteData {
  cut: string;
  codigoRecojo: string;
  tipoDocumento: string;
  unidadResponsable: string;
  fechaDisponibilidad: string;
  fechaEmision?: string;
  instrucciones: string;
  estado: 'DISPONIBLE_RECOJO' | 'ENTREGADO' | 'ANULADO';
  fechaEntrega?: string | null;
  receptorTipo?: string | null;
  evidenciaRecepcion?: string | null;
  motivoEstado?: string | null;
  qrUrlConsulta: string;
}

interface TicketRecojoComprobanteProps {
  ticket: TicketRecojoComprobanteData;
  onDescargarPdf?: () => void | Promise<void>;
  descargandoPdf?: boolean;
  compacto?: boolean;
}

export function TicketRecojoComprobante({
  ticket,
  onDescargarPdf,
  descargandoPdf = false,
  compacto = false,
}: TicketRecojoComprobanteProps) {
  const fechaEmisionMostrar = ticket.fechaEmision || ticket.fechaDisponibilidad;

  const badgeVariant =
    ticket.estado === 'ENTREGADO'
      ? 'success'
      : ticket.estado === 'ANULADO'
        ? 'neutral'
        : 'info';

  const estadoTexto =
    ticket.estado === 'ENTREGADO'
      ? 'ENTREGADO PRESENCIALMENTE'
      : ticket.estado === 'ANULADO'
        ? 'ANULADO / INVÁLIDO'
        : 'DISPONIBLE PARA RECOJO';

  return (
    <article
      aria-label={`Ticket de recojo ${ticket.codigoRecojo}`}
      className="rounded-2xl border border-slate-300 bg-white shadow-sm overflow-hidden print:border-slate-800 print:shadow-none"
    >
      {/* Cabecera Institucional con Escudo */}
      <header className="bg-slate-900 text-white px-4 py-3 sm:px-5 flex items-center justify-between gap-3 print:bg-white print:text-slate-900 print:border-b-2 print:border-slate-900">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={logoSuiza}
            alt="Escudo IESTP Suiza"
            className="h-10 w-10 rounded-lg bg-white p-0.5 object-contain shrink-0"
          />
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-cyan-200 print:text-slate-600 truncate">
              IESTP «Suiza» — Pucallpa · SIGD
            </p>
            <h4 className="text-xs sm:text-sm font-bold leading-tight truncate">
              Ticket de Recojo Presencial
            </h4>
          </div>
        </div>
        <div className="shrink-0">
          <Badge variant={badgeVariant}>{estadoTexto}</Badge>
        </div>
      </header>

      {/* Cuerpo Adaptable Móvil / Escritorio */}
      <div className={`p-4 sm:p-5 ${compacto ? 'space-y-3' : 'space-y-4'}`}>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-start justify-between gap-4">
          <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-cyan-50/70 border border-cyan-200 p-3">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-cyan-900">
                Código de Recojo
              </span>
              <strong className="font-mono text-base sm:text-lg text-cyan-950 tracking-wide">
                {ticket.codigoRecojo}
              </strong>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Expediente (CUT)
              </span>
              <strong className="font-mono text-sm text-slate-900">{ticket.cut}</strong>
            </div>

            <div>
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Tipo de Documento
              </span>
              <p className="font-semibold text-slate-900 mt-0.5">{ticket.tipoDocumento}</p>
            </div>

            <div>
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Unidad de Atención
              </span>
              <p className="font-medium text-slate-800 mt-0.5">{ticket.unidadResponsable}</p>
            </div>

            <div>
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Fecha de Emisión / Disponibilidad
              </span>
              <p className="text-slate-700 mt-0.5">
                {new Date(fechaEmisionMostrar).toLocaleString('es-PE')}
              </p>
            </div>

            {ticket.fechaEntrega && (
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  Entrega Física Confirmada
                </span>
                <p className="text-emerald-900 font-semibold mt-0.5">
                  {new Date(ticket.fechaEntrega).toLocaleString('es-PE')}
                  {ticket.evidenciaRecepcion ? ` · ${ticket.evidenciaRecepcion}` : ''}
                </p>
              </div>
            )}
          </div>

          <div className="shrink-0 flex flex-row sm:flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 p-3 bg-white self-center sm:self-start">
            <QRCodeSVG value={ticket.qrUrlConsulta} size={92} />
            <div className="text-center">
              <span className="block text-[10px] font-mono font-semibold text-slate-700">
                {ticket.cut}
              </span>
              <span className="block text-[9px] text-slate-500">Consulta pública sin PII</span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-700 space-y-1">
          <p className="font-bold text-slate-900 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-cyan-800" />
            Instrucciones de recojo y protección de datos
          </p>
          <p>{ticket.instrucciones}</p>
          <p className="text-slate-500">
            Este comprobante acredita únicamente la disponibilidad presencial; no otorga acceso al archivo PDF privado.
          </p>
          {ticket.estado === 'ANULADO' && ticket.motivoEstado && (
            <p className="text-rose-700 font-semibold">Motivo de anulación: {ticket.motivoEstado}</p>
          )}
        </div>

        {/* Acciones ocultas en impresión */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimir Ticket
          </button>
          {onDescargarPdf && ticket.estado !== 'ANULADO' && (
            <button
              type="button"
              disabled={descargandoPdf}
              onClick={() => void onDescargarPdf()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-900 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {descargandoPdf ? 'Generando PDF...' : 'Descargar Ticket PDF'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export default TicketRecojoComprobante;
