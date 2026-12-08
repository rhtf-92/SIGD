import {
  A4InstitutionalDocBuilder,
  INSTITUCION_SIGLA,
  type FilaClaveValor,
} from '../docucore/institucionalPdf.helper.js';
import type { TicketRecojoDto } from './entregaExterna.service.js';

function formatearFechaHora(iso: string | null | undefined): string {
  if (!iso) return '—';
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return iso;
  return fecha.toLocaleString('es-PE', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Lima',
  });
}

function descripcionEstadoTicket(estado: TicketRecojoDto['estado']): string {
  switch (estado) {
    case 'DISPONIBLE_RECOJO':
      return 'DISPONIBLE PARA RECOJO PRESENCIAL';
    case 'ENTREGADO':
      return 'ENTREGADO PRESENCIALMENTE';
    case 'ANULADO':
      return 'ANULADO / INVÁLIDO';
    default:
      return estado;
  }
}

/**
 * Genera el comprobante institucional en formato PDF A4 para recojo presencial.
 * Incluye escudo oficial, código de recojo aleatorio, estado, unidad de atención,
 * instrucciones y código QR de consulta pública sin datos personales sensibles.
 * Nunca incrusta ni da acceso al PDF resolutivo privado.
 */
export async function generarTicketRecojoPdf(ticket: TicketRecojoDto): Promise<Buffer> {
  const builder = await A4InstitutionalDocBuilder.create({
    tituloDocumento: 'TICKET DE RECOJO PRESENCIAL DE RESULTADO',
    subtituloDocumento: `Comprobante de Atención Presencial — ${INSTITUCION_SIGLA}`,
    unidadEmisora: ticket.unidadResponsable || 'Mesa de Partes / Secretaría Académica',
    codigoReferencia: ticket.codigoRecojo,
    fechaEmisionTexto: `Emitido: ${formatearFechaHora(ticket.fechaDisponibilidad)}`,
    metadataTitle: `Ticket Recojo ${ticket.cut} - ${ticket.codigoRecojo}`,
  });

  builder.drawSectionTitle('1. Identificación del Ticket y Documento Disponible');

  const filas: FilaClaveValor[] = [
    { label: 'Número de Expediente (CUT)', value: ticket.cut, mono: true, highlight: true },
    { label: 'Código Aleatorio de Recojo', value: ticket.codigoRecojo, mono: true, highlight: true },
    { label: 'Tipo de Documento', value: ticket.tipoDocumento },
    { label: 'Estado de Disponibilidad', value: descripcionEstadoTicket(ticket.estado), highlight: true },
    { label: 'Unidad de Atención', value: ticket.unidadResponsable },
    { label: 'Fecha de Emisión / Disponibilidad', value: formatearFechaHora(ticket.fechaDisponibilidad) },
  ];

  if (ticket.estado === 'ENTREGADO') {
    filas.push(
      { label: 'Fecha de Entrega Física', value: formatearFechaHora(ticket.fechaEntrega) },
      {
        label: 'Receptor Acreditado',
        value:
          ticket.receptorTipo === 'REPRESENTANTE_AUTORIZADO'
            ? 'Representante Autorizado (Carta Poder)'
            : 'Titular del Trámite',
      },
      { label: 'Constancia / Evidencia', value: ticket.evidenciaRecepcion ?? 'ACTA REGISTRADA', mono: true },
    );
  }

  if (ticket.estado === 'ANULADO' && ticket.motivoEstado) {
    filas.push({ label: 'Motivo de Anulación', value: ticket.motivoEstado });
  }

  builder.drawKeyValueTable(filas, 178);

  builder.drawSectionTitle('2. Instrucciones para el Recojo Presencial');
  builder.drawNoticeBox(
    'REQUISITOS DE ENTREGA EN VENTANILLA',
    [
      ticket.instrucciones,
      '• Si extravió este ticket, solicite su reemisión verificando su identidad original en ventanilla; el código previo quedará anulado.',
      '• Por protección de datos (Ley N° 29733), este comprobante y su QR no otorgan acceso al archivo PDF resolutivo privado.',
    ],
    ticket.estado === 'ANULADO' ? 'warn' : 'info',
  );

  builder.drawSectionTitle('3. Verificación Pública de Disponibilidad (Sin PII)');
  await builder.drawVerificationCard({
    qrContent: ticket.qrUrlConsulta,
    qrCaption: 'CONSULTA PÚBLICA SIGD',
    titulo: 'VERIFICAR ESTADO EN PORTAL SIGD',
    filas: [
      { label: 'Expediente', value: ticket.cut, mono: true },
      { label: 'Código de Recojo', value: ticket.codigoRecojo, mono: true },
      { label: 'Enlace de Consulta Pública', value: ticket.qrUrlConsulta, mono: true },
    ],
  });

  builder.drawSignatureBlock(
    'Mesa de Partes / Secretaría Académica',
    'Control de Entrega Presencial — IESTP «Suiza»',
    'Presentar documento de identidad original (DNI/CE) al momento del retiro',
  );

  return builder.finalize(
    `SIGD IESTP «Suiza» · Comprobante de Recojo ${ticket.codigoRecojo} · No reemplaza al documento oficial`,
  );
}
