import 'dotenv/config';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import fs from 'node:fs';
const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT, forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY ?? '', secretAccessKey: process.env.S3_SECRET_KEY ?? '' } });
const r = await s3.send(new GetObjectCommand({ Bucket: 'sigd-expedientes', Key: 'resoluciones/firma-1796096737273.pdf' }));
const b = Buffer.from(await r.Body!.transformToByteArray());
fs.writeFileSync('/app/firma-demo.pdf', b);
console.log('PDF leido:', b.length, 'bytes');
console.log('Contiene el CVD estampado:', b.toString('latin1').includes('C896E2332DD925E9') ? 'SI' : 'NO (revisar pagina visualmente)');
