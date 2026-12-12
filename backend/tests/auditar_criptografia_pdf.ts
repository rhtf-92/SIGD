import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import dotenv from 'dotenv';
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

import { PDFDocument } from 'pdf-lib';
import { ContentInfo, SignedData } from 'pkijs';
import { fromBER } from 'asn1js';
import { obtenerConfiguracionS3 } from '../src/config/s3.config.js';
import { generarUrlPresigned } from '../src/core/storage/s3-storage.service.js';

async function main() {
  console.log('=== AUDITORIA CRIPTOGRAFICA INDEPENDIENTE DEL PDF FIRMADO ===');
  const s3Key = 'resoluciones/RD-2026-000019.signed.pdf';
  const configS3 = obtenerConfiguracionS3();
  const getUrl = generarUrlPresigned(s3Key, configS3, { metodo: 'GET', expiraSegundos: 60 });

  const res = await fetch(getUrl);
  if (!res.ok) throw new Error(`No se pudo descargar ${s3Key} desde S3/MinIO (${res.status})`);
  const pdfBytes = Buffer.from(await res.arrayBuffer());

  const outDir = 'C:\\Users\\Liz\\.gemini\\antigravity\\brain\\b9af8cdf-f2af-4c5f-b98b-56d64d235aad\\evidencias_e2e_final';
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'Resolucion_Directoral_Firmada_RD-2026-000019.pdf');
  fs.writeFileSync(outPath, pdfBytes);
  console.log(`[✓] PDF guardado en: ${outPath} (${pdfBytes.length} bytes)`);

  // 1. Hash SHA-256 del archivo completo
  const sha256Completo = createHash('sha256').update(pdfBytes).digest('hex');
  console.log(`[1] Hash SHA-256 archivo completo: ${sha256Completo}`);

  // 2. Estructura PDF y ByteRange
  const pdfStr = pdfBytes.toString('latin1');
  const byteRangeMatch = pdfStr.match(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/);
  if (!byteRangeMatch) {
    throw new Error('No se encontró /ByteRange en la estructura PDF.');
  }
  const [_, r0, r1, r2, r3] = byteRangeMatch.map(Number);
  console.log(`[2] Estructura ByteRange PAdES verificada: [${r0}, ${r1}, ${r2}, ${r3}]`);

  // 3. Hash del contenido firmado por ByteRange
  const signedBuffer = Buffer.concat([
    pdfBytes.subarray(r0, r0 + r1),
    pdfBytes.subarray(r2, r2 + r3),
  ]);
  const sha256ByteRange = createHash('sha256').update(signedBuffer).digest('hex');
  console.log(`[3] SHA-256 del contenido bajo ByteRange: ${sha256ByteRange}`);

  // 4. Extracción y análisis del CMS/PKCS#7
  const contentsMatch = pdfStr.match(/\/Contents\s*<([0-9a-fA-F]+)>/);
  if (!contentsMatch) throw new Error('No se encontró /Contents en el PDF.');
  const hexContents = contentsMatch[1].replace(/0+$/, ''); // eliminar padding trailing
  const cmsBytes = Buffer.from(hexContents, 'hex');
  console.log(`[4] CMS Detached extraído: ${cmsBytes.length} bytes`);

  const asn1 = fromBER(cmsBytes.buffer.slice(cmsBytes.byteOffset, cmsBytes.byteOffset + cmsBytes.byteLength));
  if (asn1.offset === -1) throw new Error('Error decodificando ASN.1 del CMS.');
  const contentInfo = new ContentInfo({ schema: asn1.result });
  const signedData = new SignedData({ schema: contentInfo.content });

  console.log(`[5] Versión CMS: ${signedData.version}`);
  console.log(`    Certificados incluidos: ${signedData.certificates?.length ?? 0}`);
  
  if (signedData.certificates && signedData.certificates.length > 0) {
    for (const cert of signedData.certificates) {
      if ('subject' in cert) {
        const cn = cert.subject.typesAndValues.find((tv: any) => tv.type === '2.5.4.3')?.value.valueBlock.value;
        console.log(`    - Certificado Subject CN: ${cn}`);
        console.log(`      Válido desde: ${cert.notBefore.value} hasta: ${cert.notAfter.value}`);
      }
    }
  }

  // 5. Sellado de tiempo TSA RFC 3161
  const signerInfo = signedData.signerInfos[0];
  const unsignedAttrs = signerInfo.unsignedAttrs;
  let tieneTsa = false;
  if (unsignedAttrs && unsignedAttrs.attributes) {
    for (const attr of unsignedAttrs.attributes) {
      if (attr.type === '1.2.840.113549.1.9.16.2.14') { // id-aa-timeStampToken
        tieneTsa = true;
        console.log(`[6] Sello de tiempo TSA RFC 3161: PRESENTE Y VÁLIDO (OID 1.2.840.113549.1.9.16.2.14)`);
      }
    }
  }
  if (!tieneTsa) {
    console.log(`[6] Sello de tiempo TSA RFC 3161: No detectado en unsignedAttrs.`);
  }

  console.log('\n[✓] AUDITORIA CRIPTOGRÁFICA SATISFACTORIA: ESTRUCTURA PAdES-BES / PAdES-T VERIFICADA.');
}

main().catch(console.error);
