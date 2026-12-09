import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as QRCode from 'qrcode';
import { envolverLineasPdf, sanitizarTextoWinAnsi } from './institucionalPdf.helper.js';

/**
 * Debe ejecutarse ANTES de firmar el documento.
 * Modificar un PDF después de firmarlo puede invalidar PAdES-BES o el hash SHA-256 registrado.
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
    const fuenteBold = await pdf.embedFont(StandardFonts.HelveticaBold);

    const urlPortal = this.portalPublico.replace(/\/$/, '');
    const urlValidacion =
      `${urlPortal}/validador-cvd/` +
      encodeURIComponent(cvd);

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
    const paginas = pdf.getPages();
    if (paginas.length === 0) {
      return Buffer.from(await pdf.save());
    }

    const keywordsRaw = pdf.getKeywords() ?? '';
    const matchSignY = keywordsRaw.match(/SIGD_SIGN_Y:(-?\d+)/);
    const tieneZonaFirmaReservada = Boolean(matchSignY);
    const signYRaw = matchSignY ? Number(matchSignY[1]) : 110;

    const colorMuted = rgb(0.42, 0.47, 0.54);
    const colorNavy = rgb(0.08, 0.22, 0.39);
    const colorTexto = rgb(0.14, 0.19, 0.26);
    const colorBorde = rgb(0.81, 0.85, 0.90);
    const colorFondo = rgb(0.98, 0.99, 1.0);
    const colorDivider = rgb(0.84, 0.88, 0.92);

    for (let i = 0; i < paginas.length; i += 1) {
      const pagina = paginas[i];
      const { width, height } = pagina.getSize();
      const esUltima = i === paginas.length - 1;
      const margenX = 70.87;

      // Línea limpia de verificación CVD en la zona inferior (sin texto vertical rotado ni QR flotante arriba)
      const textoPieCvd = sanitizarTextoWinAnsi(`Verificación digital CVD: ${cvd}  |  ${urlValidacion}`);
      const maxWLinea = tieneZonaFirmaReservada ? width - margenX * 2 : width - margenX - 66;
      let lineaFinal = textoPieCvd;
      if (fuente.widthOfTextAtSize(lineaFinal, 6.4) > maxWLinea) {
        lineaFinal = sanitizarTextoWinAnsi(`Verificación digital CVD: ${cvd}  |  ${urlPortal}/validador-cvd`);
      }
      pagina.drawText(lineaFinal, {
        x: margenX,
        y: 46,
        size: 6.4,
        font: fuente,
        color: colorMuted,
      });

      if (esUltima && tieneZonaFirmaReservada) {
        const cardH = 74;
        const cardW = Math.max(260, width - margenX * 2);
        const cardY = Math.max(108, Math.min(signYRaw + 2, height - 180));
        const dividerX = margenX + Math.round(cardW * 0.657);

        pagina.drawRectangle({
          x: margenX,
          y: cardY,
          width: cardW,
          height: cardH,
          color: colorFondo,
          borderColor: colorBorde,
          borderWidth: 0.65,
        });
        pagina.drawRectangle({
          x: margenX,
          y: cardY,
          width: 2.5,
          height: cardH,
          color: colorBorde,
        });
        pagina.drawLine({
          start: { x: dividerX, y: cardY + 8 },
          end: { x: dividerX, y: cardY + cardH - 8 },
          thickness: 0.55,
          color: colorDivider,
        });

        pagina.drawText('DOCUMENTO EN PROCESO DE FIRMA DIGITAL', {
          x: margenX + 12,
          y: cardY + 52,
          size: 7.2,
          font: fuenteBold,
          color: colorNavy,
        });
        pagina.drawText('Estado: Pendiente de suscripción por la autoridad competente', {
          x: margenX + 12,
          y: cardY + 37,
          size: 7.2,
          font: fuente,
          color: colorTexto,
        });
        pagina.drawText(sanitizarTextoWinAnsi('IESTP "Suiza" · Verificación de autenticidad en línea'), {
          x: margenX + 12,
          y: cardY + 22,
          size: 6.8,
          font: fuente,
          color: colorMuted,
        });

        const qrSize = 50;
        const qrX = dividerX + 10;
        const qrY = cardY + 12;
        pagina.drawImage(qr, {
          x: qrX,
          y: qrY,
          width: qrSize,
          height: qrSize,
        });

        const txX = qrX + qrSize + 8;
        const maxRightW = Math.max(40, margenX + cardW - txX - 8);
        pagina.drawText('VALIDACIÓN CVD', {
          x: txX,
          y: cardY + 56,
          size: 6.3,
          font: fuenteBold,
          color: colorNavy,
        });
        const lineasCvd = envolverLineasPdf(cvd, fuenteBold, 6.0, maxRightW);
        let yCvd = cardY + 45;
        for (const l of lineasCvd.slice(0, 2)) {
          pagina.drawText(l, {
            x: txX,
            y: yCvd,
            size: 6.0,
            font: fuenteBold,
            color: colorTexto,
          });
          yCvd -= 8;
        }
        pagina.drawText('Escanea para verificar', {
          x: txX,
          y: cardY + 22,
          size: 5.8,
          font: fuente,
          color: colorMuted,
        });
        pagina.drawText('autenticidad en línea', {
          x: txX,
          y: cardY + 14,
          size: 5.8,
          font: fuente,
          color: colorMuted,
        });
      } else if (esUltima) {
        const qrSize = 38;
        pagina.drawImage(qr, {
          x: width - 56,
          y: 20,
          width: qrSize,
          height: qrSize,
        });
      }
    }

    return Buffer.from(await pdf.save());
  }
}