import crypto from 'node:crypto';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import { parsearAsn1Der } from './padesVerifier.service.js';
import {
  construirObjetosEstampaPades,
  construirScratchPdfEstampaFirma,
  detectarRectEstampaFirmaPdf,
  serializarObjetoPdf,
  type OpcionesEstampaVisualFirma,
} from './padesEstampaVisual.util.js';

export function codificarLongitudDer(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  const octetos: number[] = [];
  let temp = len;
  while (temp > 0) {
    octetos.unshift(temp & 0xff);
    temp >>>= 8;
  }
  return Buffer.from([0x80 | octetos.length, ...octetos]);
}

export function derTlv(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), codificarLongitudDer(value.length), value]);
}

export function derSequence(...elementos: Buffer[]): Buffer {
  return derTlv(0x30, Buffer.concat(elementos));
}

export function derSet(...elementos: Buffer[]): Buffer {
  const ordenados = [...elementos].sort((a, b) => Buffer.compare(a, b));
  return derTlv(0x31, Buffer.concat(ordenados));
}

export function derInteger(n: number | Buffer): Buffer {
  if (typeof n === 'number') {
    if (n === 0) return derTlv(0x02, Buffer.from([0x00]));
    const bytes: number[] = [];
    let val = n;
    while (val > 0) {
      bytes.unshift(val & 0xff);
      val >>>= 8;
    }
    if ((bytes[0] & 0x80) !== 0) bytes.unshift(0x00);
    return derTlv(0x02, Buffer.from(bytes));
  }
  const buf = (n[0] & 0x80) !== 0 ? Buffer.concat([Buffer.from([0x00]), n]) : n;
  return derTlv(0x02, buf);
}

export function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number);
  const encoded: number[] = [40 * parts[0] + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let val = parts[i];
    if (val === 0) {
      encoded.push(0);
      continue;
    }
    const sub: number[] = [];
    while (val > 0) {
      sub.unshift(val & 0x7f);
      val >>>= 7;
    }
    for (let j = 0; j < sub.length - 1; j += 1) {
      sub[j] |= 0x80;
    }
    encoded.push(...sub);
  }
  return derTlv(0x06, Buffer.from(encoded));
}

export function derNull(): Buffer {
  return Buffer.from([0x05, 0x00]);
}

export function derOctetString(buf: Buffer): Buffer {
  return derTlv(0x04, buf);
}

const OID_DATA = '1.2.840.113549.1.7.1';
const OID_SIGNED_DATA = '1.2.840.113549.1.7.2';
const OID_CONTENT_TYPE = '1.2.840.113549.1.9.3';
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';
const OID_SHA256 = '2.16.840.1.101.3.4.2.1';
const OID_RSA_SHA256 = '1.2.840.113549.1.1.11';

export interface RevisionIncrementalPdfPades {
  plantillaBuf: Buffer;
  byteRange: [number, number, number, number];
  contentsHexLen: number;
  b: number;
  digestSha256: Buffer;
  signedAttrsValueBytes: Buffer;
  payloadParaFirmar: Buffer;
}

/**
 * Anexa una revisión incremental estándar PAdES (`/Type /Sig`, `/ByteRange`, `/Contents`)
 * preservando byte a byte el prefijo del PDF preparado por DocuCore.
 */
export function prepararRevisionIncrementalPdfPades(
  pdfPreparado: Buffer,
  tamanoReservadoBytes = 16384,
): RevisionIncrementalPdfPades {
  const textoBase = pdfPreparado.toString('latin1');
  const matchStartXref = /startxref\s+(\d+)\s+%%EOF\s*$/m.exec(textoBase);
  const prevXref = matchStartXref ? Number(matchStartXref[1]) : 0;

  let maxObjId = 0;
  const regexObj = /(\d+)\s+0\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = regexObj.exec(textoBase)) !== null) {
    maxObjId = Math.max(maxObjId, Number(m[1]));
  }
  const sigObjId = maxObjId + 1;

  const contentsHexLen = tamanoReservadoBytes * 2;
  const placeholderHex = '0'.repeat(contentsHexLen);
  const byteRangePlaceholder = '[0 0000000000 0000000000 0000000000]';

  const objLine =
    `${sigObjId} 0 obj\n` +
    `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached ` +
    `/ByteRange ${byteRangePlaceholder} /Contents <${placeholderHex}> >>\n` +
    `endobj\n`;
  const offsetSigObj = pdfPreparado.length + 1;
  const offsetXref = offsetSigObj + objLine.length;

  const bloqueSig =
    `\n${objLine}` +
    `xref\n` +
    `0 1\n` +
    `0000000000 65535 f \n` +
    `${sigObjId} 1\n` +
    `${String(offsetSigObj).padStart(10, '0')} 00000 n \n` +
    `trailer\n` +
    `<< /Size ${sigObjId + 1} /Prev ${prevXref} >>\n` +
    `startxref\n` +
    `${offsetXref}\n` +
    `%%EOF\n`;

  const plantillaBuf = Buffer.concat([pdfPreparado, Buffer.from(bloqueSig, 'latin1')]);
  const plantillaTxt = plantillaBuf.toString('latin1');

  const idxContentsStart = plantillaTxt.lastIndexOf(`<${placeholderHex}>`);
  const b = idxContentsStart;
  const c = idxContentsStart + 1 + contentsHexLen + 1;
  const d = plantillaBuf.length - c;

  const byteRangeReal = `[0 ${b} ${c} ${d}]`.padEnd(byteRangePlaceholder.length, ' ');
  const idxBr = plantillaTxt.lastIndexOf(byteRangePlaceholder);
  Buffer.from(byteRangeReal, 'latin1').copy(plantillaBuf, idxBr);

  const bytesCubiertos = Buffer.concat([
    plantillaBuf.subarray(0, b),
    plantillaBuf.subarray(c, c + d),
  ]);
  const digestSha256 = crypto.createHash('sha256').update(bytesCubiertos).digest();

  const attrContentType = derSequence(derOid(OID_CONTENT_TYPE), derSet(derOid(OID_DATA)));
  const attrMsgDigest = derSequence(derOid(OID_MESSAGE_DIGEST), derSet(derOctetString(digestSha256)));
  const signedAttrsSet = derSet(attrContentType, attrMsgDigest);
  const nodoAttrsSet = parsearAsn1Der(signedAttrsSet);

  const payloadParaFirmar = Buffer.concat([
    Buffer.from([0x31]),
    codificarLongitudDer(nodoAttrsSet.valueBytes.length),
    nodoAttrsSet.valueBytes,
  ]);

  return {
    plantillaBuf,
    byteRange: [0, b, c, d],
    contentsHexLen,
    b,
    digestSha256,
    signedAttrsValueBytes: nodoAttrsSet.valueBytes,
    payloadParaFirmar,
  };
}

function sanitizarCadenaPdfLiteral(valor: string): string {
  return (valor || '')
    .normalize('NFC')
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, '')
    .replace(/([\\()])/g, '\\$1')
    .trim();
}

function construirFechaPdfLima(fecha: Date = new Date()): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(fecha);
  const val = (t: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === t)?.value ?? '00';
  return `D:${val('year')}${val('month')}${val('day')}${val('hour')}${val('minute')}${val('second')}-05'00'`;
}

function agruparSubseccionesXref(idsOrdenados: number[]): Array<[number, number]> {
  const subsecciones: Array<[number, number]> = [];
  for (const id of idsOrdenados) {
    const ultima = subsecciones[subsecciones.length - 1];
    if (ultima && ultima[0] + ultima[1] === id) {
      ultima[1] += 1;
    } else {
      subsecciones.push([id, 1]);
    }
  }
  return subsecciones;
}

/**
 * Construye una revisión incremental estándar PAdES con diccionario `/Type /Sig`,
 * anotación `/Widget /FT /Sig` e imagen visual `/AP /N` usando el logo oficial del IESTP "Suiza".
 * Preserva íntegro byte a byte `pdfPreparado` al inicio y soporta tanto `xref` clásico como `/Type /XRef`.
 */
export async function prepararRevisionIncrementalPdfPadesConEstampa(
  pdfPreparado: Buffer,
  estampa: OpcionesEstampaVisualFirma,
  tamanoReservadoBytes = 16384,
): Promise<RevisionIncrementalPdfPades> {
  const doc = await PDFDocument.load(pdfPreparado, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const paginas = doc.getPages();
  if (paginas.length === 0) {
    return prepararRevisionIncrementalPdfPades(pdfPreparado, tamanoReservadoBytes);
  }

  const textoBase = pdfPreparado.toString('latin1');
  const matchStartXref = /startxref\s+(\d+)\s+%%EOF\s*$/m.exec(textoBase);
  const prevXref = matchStartXref ? Number(matchStartXref[1]) : 0;
  const colaPrev = textoBase.slice(Math.max(0, prevXref - 64));
  const usaXrefStream = /\/Type\s*\/XRef\b/.test(colaPrev);

  let maxObjId = 0;
  const regexObj = /(\d+)\s+\d+\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = regexObj.exec(textoBase)) !== null) {
    maxObjId = Math.max(maxObjId, Number(m[1]));
  }
  for (const [ref] of doc.context.enumerateIndirectObjects()) {
    maxObjId = Math.max(maxObjId, ref.objectNumber);
  }

  const catalogRefRaw = doc.context.trailerInfo.Root;
  const catalogRef =
    catalogRefRaw instanceof PDFRef
      ? catalogRefRaw
      : (() => {
          const mr = /\/Root\s+(\d+)\s+(\d+)\s+R/.exec(textoBase);
          return mr ? PDFRef.of(Number(mr[1]), Number(mr[2])) : undefined;
        })();

  if (!catalogRef) {
    return prepararRevisionIncrementalPdfPades(pdfPreparado, tamanoReservadoBytes);
  }

  const lastPage = paginas[paginas.length - 1];
  const pageRef = lastPage.ref;
  const rect = detectarRectEstampaFirmaPdf(doc, lastPage);
  const scratchPdfBytes = await construirScratchPdfEstampaFirma(estampa);
  const estampaObjs = await construirObjetosEstampaPades({
    scratchPdfBytes,
    startObjId: maxObjId + 1,
    targetCtx: doc.context,
    rect,
  });

  let nextId = estampaObjs.nextObjId;
  const widgetId = nextId++;
  const widgetRef = PDFRef.of(widgetId, 0);
  const sigId = nextId++;
  const sigRef = PDFRef.of(sigId, 0);

  // Widget visual en la última página apuntando al Form XObject (/AP /N) y al /Sig (/V)
  const widgetDict = PDFDict.withContext(doc.context);
  widgetDict.set(PDFName.of('Type'), PDFName.of('Annot'));
  widgetDict.set(PDFName.of('Subtype'), PDFName.of('Widget'));
  widgetDict.set(PDFName.of('FT'), PDFName.of('Sig'));
  widgetDict.set(PDFName.of('T'), PDFString.of(`SigSuiza_${Date.now()}`));
  widgetDict.set(PDFName.of('F'), PDFNumber.of(4));
  widgetDict.set(PDFName.of('P'), pageRef);
  const rectArr = PDFArray.withContext(doc.context);
  rect.forEach((n) => rectArr.push(PDFNumber.of(n)));
  widgetDict.set(PDFName.of('Rect'), rectArr);
  widgetDict.set(PDFName.of('V'), sigRef);
  const apDict = PDFDict.withContext(doc.context);
  apDict.set(PDFName.of('N'), estampaObjs.formRef);
  widgetDict.set(PDFName.of('AP'), apDict);

  // Actualizar /Annots de la última página conservando anotaciones previas
  const pageDictClonado = lastPage.node.clone(doc.context);
  const annotsPrevRaw = lastPage.node.get(PDFName.of('Annots'));
  const annotsPrev = annotsPrevRaw ? doc.context.lookup(annotsPrevRaw) : undefined;
  const annotsNuevo = PDFArray.withContext(doc.context);
  if (annotsPrev instanceof PDFArray) {
    for (const item of annotsPrev.asArray()) {
      annotsNuevo.push(item);
    }
  }
  annotsNuevo.push(widgetRef);
  pageDictClonado.set(PDFName.of('Annots'), annotsNuevo);

  // Actualizar /AcroForm del /Catalog conservando entradas existentes
  const catalogLookup = doc.context.lookup(catalogRef);
  if (!(catalogLookup instanceof PDFDict)) {
    return prepararRevisionIncrementalPdfPades(pdfPreparado, tamanoReservadoBytes);
  }
  const catalogClonado = catalogLookup.clone(doc.context);
  const acroPrevRaw = catalogLookup.get(PDFName.of('AcroForm'));
  const acroPrev = acroPrevRaw ? doc.context.lookup(acroPrevRaw) : undefined;
  const acroNuevo = acroPrev instanceof PDFDict ? acroPrev.clone(doc.context) : PDFDict.withContext(doc.context);
  const fieldsPrevRaw = acroPrev instanceof PDFDict ? acroPrev.get(PDFName.of('Fields')) : undefined;
  const fieldsPrev = fieldsPrevRaw ? doc.context.lookup(fieldsPrevRaw) : undefined;
  const fieldsNuevo = PDFArray.withContext(doc.context);
  if (fieldsPrev instanceof PDFArray) {
    for (const f of fieldsPrev.asArray()) {
      fieldsNuevo.push(f);
    }
  }
  fieldsNuevo.push(widgetRef);
  acroNuevo.set(PDFName.of('Fields'), fieldsNuevo);
  acroNuevo.set(PDFName.of('SigFlags'), PDFNumber.of(3));
  catalogClonado.set(PDFName.of('AcroForm'), acroNuevo);

  const partes: Array<{ id: number; bytes: Buffer }> = [
    ...estampaObjs.objetos,
    { id: widgetId, bytes: serializarObjetoPdf(widgetId, widgetDict) },
    { id: pageRef.objectNumber, bytes: serializarObjetoPdf(pageRef.objectNumber, pageDictClonado) },
    { id: catalogRef.objectNumber, bytes: serializarObjetoPdf(catalogRef.objectNumber, catalogClonado) },
  ];

  const contentsHexLen = tamanoReservadoBytes * 2;
  const placeholderHex = '0'.repeat(contentsHexLen);
  const byteRangePlaceholder = '[0 0000000000 0000000000 0000000000]';
  const nombrePdf = sanitizarCadenaPdfLiteral(estampa.firmanteNombre || 'TITULAR DNIE');
  const motivoPdf = sanitizarCadenaPdfLiteral(estampa.motivo || 'Soy el autor del documento');
  const fechaPdf = construirFechaPdfLima(estampa.fecha ?? new Date());

  const sigObjBuf = Buffer.from(
    `${sigId} 0 obj\n` +
      `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached ` +
      `/Name (${nombrePdf}) /Reason (${motivoPdf}) /Location (Pucallpa, Peru) /M (${fechaPdf}) ` +
      `/ByteRange ${byteRangePlaceholder} /Contents <${placeholderHex}> >>\n` +
      `endobj\n`,
    'latin1',
  );
  partes.push({ id: sigId, bytes: sigObjBuf });

  const chunks: Buffer[] = [pdfPreparado, Buffer.from('\n', 'latin1')];
  let cursor = pdfPreparado.length + 1;
  const offsets = new Map<number, number>();
  for (const parte of partes) {
    offsets.set(parte.id, cursor);
    chunks.push(parte.bytes);
    cursor += parte.bytes.length;
  }

  const offsetXref = cursor;
  const infoRef = doc.context.trailerInfo.Info;
  const infoEntry = infoRef instanceof PDFRef ? ` /Info ${infoRef.objectNumber} ${infoRef.generationNumber} R` : '';

  if (usaXrefStream) {
    const xrefId = nextId++;
    offsets.set(xrefId, offsetXref);
    const idsOrdenados = Array.from(offsets.keys()).sort((a, b) => a - b);
    const subsecciones = agruparSubseccionesXref(idsOrdenados);
    const indexStr = subsecciones.map(([s, c]) => `${s} ${c}`).join(' ');

    const binXref = Buffer.alloc(idsOrdenados.length * 7);
    idsOrdenados.forEach((id, idx) => {
      const off = offsets.get(id)!;
      const base = idx * 7;
      binXref[base] = 1;
      binXref.writeUInt32BE(off, base + 1);
      binXref.writeUInt16BE(0, base + 5);
    });

    const headerXref = Buffer.from(
      `${xrefId} 0 obj\n` +
        `<< /Type /XRef /Size ${xrefId + 1} /Prev ${prevXref} /Root ${catalogRef.objectNumber} ${catalogRef.generationNumber} R${infoEntry} ` +
        `/W [ 1 4 2 ] /Index [ ${indexStr} ] /Length ${binXref.length} >>\nstream\n`,
      'latin1',
    );
    const footerXref = Buffer.from(
      `\nendstream\nendobj\nstartxref\n${offsetXref}\n%%EOF\n`,
      'latin1',
    );
    chunks.push(headerXref, binXref, footerXref);
  } else {
    const idsOrdenados = Array.from(offsets.keys()).sort((a, b) => a - b);
    const subsecciones = agruparSubseccionesXref(idsOrdenados);
    let xrefTxt = `xref\n0 1\n0000000000 65535 f \n`;
    for (const [inicio, cuenta] of subsecciones) {
      xrefTxt += `${inicio} ${cuenta}\n`;
      for (let k = 0; k < cuenta; k += 1) {
        const off = offsets.get(inicio + k)!;
        xrefTxt += `${String(off).padStart(10, '0')} 00000 n \n`;
      }
    }
    xrefTxt +=
      `trailer\n<< /Size ${nextId} /Prev ${prevXref} /Root ${catalogRef.objectNumber} ${catalogRef.generationNumber} R${infoEntry} >>\n` +
      `startxref\n${offsetXref}\n%%EOF\n`;
    chunks.push(Buffer.from(xrefTxt, 'latin1'));
  }

  const plantillaBuf = Buffer.concat(chunks);
  const plantillaTxt = plantillaBuf.toString('latin1');

  const idxContentsStart = plantillaTxt.lastIndexOf(`<${placeholderHex}>`);
  const b = idxContentsStart;
  const c = idxContentsStart + 1 + contentsHexLen + 1;
  const d = plantillaBuf.length - c;

  const byteRangeReal = `[0 ${b} ${c} ${d}]`.padEnd(byteRangePlaceholder.length, ' ');
  const idxBr = plantillaTxt.lastIndexOf(byteRangePlaceholder);
  Buffer.from(byteRangeReal, 'latin1').copy(plantillaBuf, idxBr);

  const bytesCubiertos = Buffer.concat([
    plantillaBuf.subarray(0, b),
    plantillaBuf.subarray(c, c + d),
  ]);
  const digestSha256 = crypto.createHash('sha256').update(bytesCubiertos).digest();

  const attrContentType = derSequence(derOid(OID_CONTENT_TYPE), derSet(derOid(OID_DATA)));
  const attrMsgDigest = derSequence(derOid(OID_MESSAGE_DIGEST), derSet(derOctetString(digestSha256)));
  const signedAttrsSet = derSet(attrContentType, attrMsgDigest);
  const nodoAttrsSet = parsearAsn1Der(signedAttrsSet);

  const payloadParaFirmar = Buffer.concat([
    Buffer.from([0x31]),
    codificarLongitudDer(nodoAttrsSet.valueBytes.length),
    nodoAttrsSet.valueBytes,
  ]);

  return {
    plantillaBuf,
    byteRange: [0, b, c, d],
    contentsHexLen,
    b,
    digestSha256,
    signedAttrsValueBytes: nodoAttrsSet.valueBytes,
    payloadParaFirmar,
  };
}

/**
 * Ensambla un contenedor DER CMS/PKCS#7 `SignedData` con firma RSA-SHA256
 * obtenida externamente desde token físico o Windows Smart Card KSP.
 */
export function ensamblarCmsSignedDataConFirmaExterna(params: {
  certificadoPem: string;
  signedAttrsValueBytes: Buffer;
  firmaBytes: Buffer;
  certificadosCadenaPem?: string[];
}): Buffer {
  const x509Signer = new crypto.X509Certificate(params.certificadoPem);
  const x509Asn1 = parsearAsn1Der(x509Signer.raw);
  const tbsSigner = x509Asn1.children[0];
  const serialDer = tbsSigner.children[1].rawBytes;
  const issuerDer = tbsSigner.children[3].rawBytes;

  const issuerAndSerial = derSequence(issuerDer, serialDer);
  const digestAlgId = derSequence(derOid(OID_SHA256), derNull());
  const sigAlgId = derSequence(derOid(OID_RSA_SHA256), derNull());

  const signerInfo = derSequence(
    derInteger(1),
    issuerAndSerial,
    digestAlgId,
    derTlv(0xa0, params.signedAttrsValueBytes),
    sigAlgId,
    derOctetString(params.firmaBytes),
  );

  const certsRaw: Buffer[] = [x509Signer.raw];
  const vistos = new Set<string>([x509Signer.fingerprint256]);
  for (const extraPem of params.certificadosCadenaPem ?? []) {
    try {
      const extra = new crypto.X509Certificate(extraPem);
      if (!vistos.has(extra.fingerprint256)) {
        vistos.add(extra.fingerprint256);
        certsRaw.push(extra.raw);
      }
    } catch {
      // Ignorar certificados auxiliares inválidos
    }
  }

  const signedData = derSequence(
    derInteger(1),
    derSet(digestAlgId),
    derSequence(derOid(OID_DATA)),
    derTlv(0xa0, Buffer.concat(certsRaw)),
    derSet(signerInfo),
  );

  return derSequence(derOid(OID_SIGNED_DATA), derTlv(0xa0, signedData));
}

/**
 * Inyecta el bloque CMS PKCS#7 DER dentro de `/Contents <...>` con relleno cero estándar PAdES.
 */
export function inyectarCmsEnPdfIncremental(
  plantillaBuf: Buffer,
  indiceMenorQue: number,
  contentsHexLen: number,
  cmsDer: Buffer,
): Buffer {
  const cmsHex = cmsDer.toString('hex').toUpperCase();
  if (cmsHex.length > contentsHexLen) {
    throw new Error(`El contenedor CMS (${cmsHex.length}) excedió el espacio reservado /Contents (${contentsHexLen}).`);
  }
  const resultado = Buffer.from(plantillaBuf);
  const hexPadded = cmsHex.padEnd(contentsHexLen, '0');
  Buffer.from(hexPadded, 'ascii').copy(resultado, indiceMenorQue + 1);
  return resultado;
}
