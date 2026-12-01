import 'dotenv/config';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { PDFDocument } from 'pdf-lib';
import crypto from 'node:crypto';
const pdf = await PDFDocument.create();
const pag = pdf.addPage();
pag.drawText('Solicitud de prueba Mesa de Partes ' + new Date().toISOString(), { x: 50, y: 700, size: 14 });
const bytes = Buffer.from(await pdf.save());
const key = 'solicitudes/prueba-' + Date.now() + '.pdf';
const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT, forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY ?? '', secretAccessKey: process.env.S3_SECRET_KEY ?? '' } });
await s3.send(new PutObjectCommand({ Bucket: 'sigd-expedientes', Key: key, Body: bytes, ContentType: 'application/pdf' }));
console.log(JSON.stringify({ key, size: bytes.length, sha: crypto.createHash('sha256').update(bytes).digest('hex') }));
