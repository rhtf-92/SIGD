import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import * as QRCode from 'qrcode';

/**
 * Debe ejecutarse ANTES de enviar el PDF a Refirma.
 * Modificar un PDF después de firmarlo puede invalidar PAdES-BES.
 */
export class CvdStampService {
  constructor(private readonly portalPublico: string) {}

  async estampar(pdfOriginal: Buffer, cvd: string): Promise<Buffer> {
    if (!/^CVD-[A-Z0-9-]{6,36}$/i.test(cvd)) {
      throw new Error('CVD inválido.');
    }

    const pdf = await PDFDocument.load(pdfOriginal, {
      ignoreEncryption: false,
    });

    const fuente = await pdf.embedFont(StandardFonts.Helvetica);

    const urlPortal = this.portalPublico.replace(/\/$/, '');
    const urlValidacion =
      `${urlPortal}/validador-cvd?cvd=${encodeURIComponent(cvd)}`;

    const qrDataUrl = await QRCode.toDataURL(urlValidacion, {
      errorCorrectionLevel: 'H',
      width: 600,
      margin: 1,
    });

    const qrBase64 = qrDataUrl.split(',')[1];

    if (!qrBase64) {
      throw new Error('No se pudo generar el código QR.');
    }

    const qr = await pdf.embedPng(Buffer.from(qrBase64, 'base64'));

    for (const pagina of pdf.getPages()) {
      const { width, height } = pagina.getSize();
      const margenDerecho = 76;

      pagina.drawRectangle({
        x: width - margenDerecho,
        y: 12,
        width: margenDerecho - 6,
        height: height - 24,
        color: rgb(1, 1, 1),
        opacity: 0.94,
      });

      pagina.drawLine({
        start: { x: width - margenDerecho, y: 18 },
        end: { x: width - margenDerecho, y: height - 18 },
        thickness: 0.5,
        color: rgb(0.84, 0.87, 0.92),
      });

      pagina.drawText(`DOCUMENTO FIRMADO DIGITALMENTE | CVD: ${cvd}`, {
        x: width - 22,
        y: 20,
        size: 6.5,
        font: fuente,
        color: rgb(0.15, 0.2, 0.28),
        rotate: degrees(90),
      });

      pagina.drawImage(qr, {
        x: width - margenDerecho + 6,
        y: height - 70,
        width: 58,
        height: 58,
      });

      pagina.drawText('VALIDAR CVD', {
        x: width - margenDerecho + 15,
        y: height - 79,
        size: 5.5,
        font: fuente,
        color: rgb(0.08, 0.22, 0.45),
      });
    }

    // Metadatos no comprimidos para extraccion automatica confiable del CVD.
    pdf.setSubject(`CVD:${cvd}`);
    pdf.setKeywords([cvd]);

    return Buffer.from(await pdf.save());
  }
}
