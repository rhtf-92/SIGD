import 'dotenv/config';
import pg from 'pg';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { S3Client, PutObjectCommand, CreateBucketCommand } from '@aws-sdk/client-s3';

const API = 'http://localhost:3000';
const SECRET = process.env.REFIRMA_WEBHOOK_SECRET ?? '';
const BUCKET = process.env.S3_BUCKET ?? 'sigd-expedientes';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const exp = await pool.query('SELECT expediente_id FROM sigd_doc.expediente LIMIT 1');
if (exp.rowCount === 0) {
  const cols = await pool.query("SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema='sigd_doc' AND table_name='expediente' ORDER BY ordinal_position");
  console.log('NO HAY EXPEDIENTES EN sigd_doc.expediente. Columnas:'); console.table(cols.rows);
  await pool.end(); process.exit(1);
}
const tipo = await pool.query('SELECT tipo_documental_id FROM sigd_doc.tipo_documento LIMIT 1');
const expedienteId = exp.rows[0].expediente_id;
const tipoId = tipo.rows[0].tipo_documental_id;

// 1) PDF de prueba
const pdf = await PDFDocument.create();
const page = pdf.addPage([595, 842]);
const font = await pdf.embedFont(StandardFonts.Helvetica);
page.drawText('IESTP SUIZA - RESOLUCION DIRECTORAL DE PRUEBA', { x: 50, y: 780, size: 14, font, color: rgb(0, 0, 0) });
page.drawText('Documento generado para la demo de firma digital.', { x: 50, y: 750, size: 11, font });
page.drawText('Fecha: ' + new Date().toISOString(), { x: 50, y: 730, size: 10, font });
const bytes = Buffer.from(await pdf.save());
const sha = createHash('sha256').update(bytes).digest('hex');
const key = `resoluciones/demo-${Date.now()}.pdf`;

// 2) Subida a MinIO
const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT, forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY ?? '', secretAccessKey: process.env.S3_SECRET_KEY ?? '' } });
try { await s3.send(new CreateBucketCommand({ Bucket: BUCKET })); } catch {}
try { await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: bytes, ContentType: 'application/pdf' })); console.log('PDF subido a MinIO:', BUCKET + '/' + key); }
catch (e) { console.log('AVISO MinIO:', (e as Error).message); }

// 3) Registro del documento
const docId = randomUUID();
await pool.query(
  `INSERT INTO sigd_doc.documento_adjunto (documento_adjunto_id, expediente_id, tipo_documental_id, nombre_archivo, s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'application/pdf','25504446')`,
  [docId, expedienteId, tipoId, 'resolucion-demo.pdf', BUCKET, key, sha, bytes.length]);
console.log('documento_adjunto creado:', docId);

// 4) Firmador local: callback con HMAC
const cuerpo = JSON.stringify({ documento_id: docId, sha256_firmado: sha, firmante: 'Director Demo',
  fecha_sello_tsa: new Date().toISOString(), s3_bucket: BUCKET, s3_key: key });
const firma = createHmac('sha256', SECRET).update(cuerpo).digest('hex');
const r = await fetch(`${API}/api/v1/firma/callback-refirma`, { method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-refirma-signature': 'sha256=' + firma }, body: cuerpo });
const txt = await r.text();
console.log('CALLBACK HTTP', r.status, txt);
if (!r.ok) { await pool.end(); process.exit(1); }
const cvd = JSON.parse(txt).cvd;

// 5) Verificacion publica
const v = await fetch(`${API}/api/v1/validador-cvd/verificar/${encodeURIComponent(cvd)}`);
console.log('VALIDADOR HTTP', v.status, await v.text());
console.log('\nCVD:', cvd);
await pool.end();
