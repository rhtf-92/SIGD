/**
 * PUENTE GRATUITO DE CORREO HTTPS (PUERTO 443) PARA SIGD — IESTP "SUIZA" DE PUCALLPA
 * ===================================================================================
 * Render.com bloquea los puertos SMTP (25, 465 y 587) en cuentas gratuitas.
 * Con este micro-script oficial en Google Apps Script (100% gratis con tu propio Gmail),
 * Render envía los correos y PDFs adjuntos por HTTPS (Puerto 443) en menos de 1 segundo
 * a CUALQUIER correo electrónico (Gmail, Hotmail, Outlook, institucional, etc.).
 *
 * PASOS (toma 1 minuto):
 * 1. Entra con tu Gmail a: https://script.google.com  -> clic en "+ Nuevo proyecto"
 * 2. Borra lo que aparece y pega TODO este código.
 * 3. Arriba a la derecha haz clic en "Implementar" -> "Nueva implementación".
 * 4. En "Selecciona el tipo" (icono de engranaje ⚙️) elige: "Aplicación web".
 * 5. En "Ejecutar como": "Yo"  |  En "Quién tiene acceso": "Cualquier usuario".
 * 6. Haz clic en "Implementar", autoriza tu cuenta Gmail (Avanzado -> Ir al proyecto) y
 *    copia la URL que termina en "/exec" (ej: https://script.google.com/macros/s/AKfycb.../exec).
 * 7. En Render -> sigd-iestp-suiza -> Environment -> Add Environment Variable:
 *      Key:   GOOGLE_SCRIPT_EMAIL_URL
 *      Value: (pega aquí tu URL /exec)
 *    Haz clic en "Save Changes" y ¡listo! Todos los correos llegarán al instante con sus PDFs.
 */

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    var blobs = [];

    if (data.attachments && data.attachments.length > 0) {
      for (var i = 0; i < data.attachments.length; i++) {
        var att = data.attachments[i];
        var bytes = Utilities.base64Decode(att.base64);
        blobs.push(Utilities.newBlob(bytes, att.mimeType || 'application/pdf', att.filename || 'Documento_SIGD.pdf'));
      }
    }

    GmailApp.sendEmail(data.to, data.subject, data.text || '', {
      htmlBody: data.html,
      name: data.senderName || 'SIGD - IESTP Suiza de Pucallpa',
      attachments: blobs
    });

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
