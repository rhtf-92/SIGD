export interface DatosTicket {
  cut: string;
  timestamp: Date;
  folios: number;
  hashSha256: string;
  qrUrlSeguimiento: string;
  remitente?: string;
  documentoIdentidad?: string;
  /** Solo si la recepción se proyectó al día hábil siguiente (Art. 138 LPAG). */
  fechaEfectoLegal?: Date;
  operador?: string;
}

const ANCHO_TICKET = 40;

function formatearFechaLima(fecha: Date): string {
  return fecha.toLocaleString('es-PE', { timeZone: 'America/Lima' });
}

function recortar(texto: string, ancho = ANCHO_TICKET): string {
  return texto.length > ancho ? `${texto.slice(0, ancho - 1)}…` : texto;
}

export class TicketTermicoUtil {
  public static generarTicketVentanilla(datos: DatosTicket): string {
    const separador = '-'.repeat(ANCHO_TICKET);

    const lineas = [
      '      SISTEMA DE GESTION DOCUMENTARIA     ',
      '           MESA DE PARTES FISICA          ',
      separador,
      `CUT: ${datos.cut}`,
      `FECHA/HORA: ${formatearFechaLima(datos.timestamp)}`,
      `NRO. FOLIOS: ${datos.folios}`,
    ];

    if (datos.remitente) lineas.push(recortar(`REMITENTE: ${datos.remitente}`));
    if (datos.documentoIdentidad) lineas.push(`DOC.: ${datos.documentoIdentidad}`);
    if (datos.fechaEfectoLegal) {
      lineas.push(
        separador,
        'RECIBIDO FUERA DE HORARIO (ART. 138 LPAG)',
        `EFECTOS DESDE: ${formatearFechaLima(datos.fechaEfectoLegal)}`,
      );
    }

    lineas.push(
      separador,
      'HASH DE SEGURIDAD (SHA-256):',
      datos.hashSha256,
      separador,
      '',
      '        _______________________       ',
      '            FIRMA RECEPCION           ',
    );
    if (datos.operador) lineas.push(recortar(`   ${datos.operador}`));
    lineas.push(
      '',
      separador,
      '   Escanee el codigo QR para seguimiento: ',
      `   [QR_DATA: ${datos.qrUrlSeguimiento} ]  `,
      separador,
    );

    return lineas.join('\n');
  }
}
