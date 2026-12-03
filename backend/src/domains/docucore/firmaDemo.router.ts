import { Router } from 'express';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { S3Client, PutObjectCommand, CreateBucketCommand } from '@aws-sdk/client-s3';
import { registrarCallbackRefirma } from './callbackRefirma.service.js';

const sin = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '?');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export function crearRouterFirmaDemo(pool: Pool): Router {
  const router = Router();
  router.post('/firmar-demo', async (req: Request, res: Response) => {
    if (process.env.NODE_ENV === 'production') { res.status(404).json({ message: 'No disponible' }); return; }
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const f = (b['firmante'] ?? {}) as Record<string, unknown>;
      const numero = sin(String(b['numero'] ?? 'RD DEMO'));
      const asunto = sin(String(b['asunto'] ?? 'Documento demo'));
      const tipo = sin(String(b['tipoActo'] ?? 'RD'));
      const firmante = String(f['nombre'] ?? 'Director General');
      const BUCKET = process.env.S3_BUCKET ?? 'sigd-expedientes';

      const pdf = await PDFDocument.create();
      const page = pdf.addPage([595, 842]);
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      page.drawText('IESTP SUIZA', { x: 50, y: 790, size: 16, font });
      page.drawText(`${tipo} - ${numero}`, { x: 50, y: 760, size: 13, font });
      let y = 730;
      for (const linea of (asunto.match(/.{1,85}(\s|$)/g) ?? [asunto])) { page.drawText(linea.trim(), { x: 50, y, size: 11, font, color: rgb(0, 0, 0) }); y -= 16; }
      page.drawText(`Firmado por: ${sin(firmante)}`, { x: 50, y: y - 20, size: 10, font });
      page.drawText(`Fecha: ${new Date().toISOString()}`, { x: 50, y: y - 36, size: 10, font });
      let bytes: Buffer<ArrayBufferLike> = Buffer.from(await pdf.save());
      let firmaCripto = false;
      const key = `resoluciones/firma-${Date.now()}.pdf`;

      const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT, forcePathStyle: true,
        credentials: { accessKeyId: process.env.S3_ACCESS_KEY ?? '', secretAccessKey: process.env.S3_SECRET_KEY ?? '' } });
      try { await s3.send(new CreateBucketCommand({ Bucket: BUCKET })); } catch { /* ya existe */ }

      let exp = await pool.query('SELECT expediente_id FROM sigd_doc.expediente ORDER BY fecha_registro DESC LIMIT 1');
      if (!exp.rowCount) {
        const tt = await pool.query('SELECT tipo_tramite_id FROM sigd_doc.tipo_tramite_tupa LIMIT 1');
        const pe = await pool.query('SELECT id_persona FROM sigd_auth.persona LIMIT 1');
        const cod = `EXP-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;
        exp = await pool.query(`INSERT INTO sigd_doc.expediente (tipo_tramite_id, codigo_expediente, asunto, solicitante_id) VALUES ($1,$2,'Expediente demo firma',$3) RETURNING expediente_id`,
          [tt.rows[0].tipo_tramite_id, cod, pe.rows[0].id_persona]);
      }
      const td = await pool.query('SELECT tipo_documental_id FROM sigd_doc.tipo_documento LIMIT 1');
      const docId = randomUUID();
      const sha0 = sha(bytes);
      await pool.query(
        `INSERT INTO sigd_doc.documento_adjunto (documento_adjunto_id, expediente_id, tipo_documental_id, nombre_archivo, s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'application/pdf','25504446')`,
        [docId, exp.rows[0].expediente_id, td.rows[0].tipo_documental_id, `${numero}.pdf`.slice(0, 250), BUCKET, key, sha0, bytes.length]);

      const cli = await pool.connect();
      let cvd: string;
      try {
        await cli.query('BEGIN');
        cvd = await registrarCallbackRefirma(cli, { documento_id: docId, sha256_firmado: sha0, firmante, fecha_sello_tsa: new Date().toISOString(), s3_bucket: BUCKET, s3_key: key });
        await cli.query('COMMIT');
      } catch (e) { await cli.query('ROLLBACK'); throw e; } finally { cli.release(); }

      try {
        const { CvdStampService } = await import('./cvdStamp.service.js');
        bytes = await new CvdStampService(process.env.HOST_PUBLICO ?? 'http://localhost:3000').estampar(bytes, cvd);
        try {
          const modSign: any = await import('@signpdf/signpdf');
          const signpdf: any = modSign.default?.sign ? modSign.default : (modSign.default?.default ?? modSign);
          const { P12Signer } = await import('@signpdf/signer-p12');
          const { pdflibAddPlaceholder } = await import('@signpdf/placeholder-pdf-lib');
          const fs = await import('node:fs');
          const doc = await PDFDocument.load(bytes);
          pdflibAddPlaceholder({ pdfDoc: doc, reason: 'Firma digital de documento oficial', contactInfo: 'sigd@iestp-suiza.edu.pe', name: 'Director General IESTP Suiza', location: 'Pucallpa, Ucayali' });
          const conPlaceholder = Buffer.from(await doc.save({ useObjectStreams: false }));
          const signer = new P12Signer(fs.readFileSync(process.env.FIRMA_P12_PATH ?? '/app/certs/firmante-demo.p12'), { passphrase: process.env.FIRMA_P12_PASS ?? 'demo-p12-2026' });
          bytes = Buffer.from(await signpdf.sign(conPlaceholder, signer));
          firmaCripto = true;
        } catch (e) { console.error('[firmar-demo] No se pudo aplicar la firma criptografica:', (e as Error).message); }
        const sha1 = sha(bytes);
        await pool.query('UPDATE sigd_doc.firma_digital_documento SET sha256_firmado=$1 WHERE documento_id=$2', [sha1, docId]);
        await pool.query('UPDATE sigd_doc.documento_adjunto SET sha256=$1, tamano_bytes=$2 WHERE documento_adjunto_id=$3', [sha1, bytes.length, docId]);
      } catch (e) { console.error('[firmar-demo] No se pudo estampar el QR/CVD:', (e as Error).message); }

      await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: bytes, ContentType: 'application/pdf' }));
      res.status(200).json({ cvd, firmaCriptografica: firmaCripto, urlFirmado: `/api/v1/storage/download/${encodeURIComponent(BUCKET)}/${encodeURIComponent(key)}`, timestamp: new Date().toISOString() });
    } catch (e) {
      console.error('[firmar-demo]', e);
      res.status(500).json({ message: (e as Error).message });
    }
  });
  return router;
}