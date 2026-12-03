import 'dotenv/config';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import fs from 'node:fs';
const key = process.argv[2];
const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT, forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY ?? '', secretAccessKey: process.env.S3_SECRET_KEY ?? '' } });
const r = await s3.send(new GetObjectCommand({ Bucket: 'sigd-expedientes', Key: key }));
const b = Buffer.from(await r.Body!.transformToByteArray());
fs.writeFileSync('/app/firma-real.pdf', b);
const txt = b.toString('latin1');
console.log('Bytes:', b.length);
console.log('ByteRange presente   :', txt.includes('/ByteRange') ? 'SI' : 'NO');
console.log('Filtro pkcs7 detached:', txt.includes('adbe.pkcs7.detached') ? 'SI' : 'NO');
const m = txt.match(/\/Contents\s*<([0-9a-fA-F]+)>/);
console.log('Firma PKCS#7 embebida:', m && m[1].replace(/0+$/, '').length > 200 ? 'SI (' + m[1].replace(/0+$/, '').length / 2 + ' bytes)' : 'NO');
