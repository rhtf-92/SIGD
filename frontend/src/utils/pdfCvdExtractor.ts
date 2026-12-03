import { extraerCvdDeTexto } from "./cvdValidator";

export interface ResultadoExtraccionPdf {
  cvd: string | null;
  sha256: string | null;
  fuente: "filename" | "metadata" | "stream" | "qr" | "none";
}

function decodificarHexPdf(hexLimpio: string): string {
  const pares = hexLimpio.replace(/\s+/g, "");
  if (pares.length < 4 || pares.length % 2 !== 0) return "";
  const bytes = new Uint8Array(pares.length / 2);
  for (let i = 0; i < pares.length; i += 2) {
    bytes[i / 2] = Number.parseInt(pares.slice(i, i + 2), 16);
  }
  // UTF-16BE BOM (común en metadatos PDF /Title, /Subject, /Keywords)
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return new TextDecoder("latin1").decode(bytes).replace(/\0/g, "");
}

function extraerCvdDeFragmentoPdf(texto: string): string | null {
  const directo = extraerCvdDeTexto(texto);
  if (directo) return directo;

  // Decodifica cadenas literales PDF (...) y arreglos TJ
  const literales: string[] = [];
  const regexLiteral = /\(((?:\\.|[^\\()])*)\)/g;
  let mLit: RegExpExecArray | null;
  while ((mLit = regexLiteral.exec(texto)) !== null) {
    const limpio = mLit[1]
      .replace(/\\([()\\])/g, "$1")
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t");
    literales.push(limpio);
    const hallado = extraerCvdDeTexto(limpio);
    if (hallado) return hallado;
  }
  if (literales.length > 0) {
    const halladoUnido = extraerCvdDeTexto(literales.join(""));
    if (halladoUnido) return halladoUnido;
  }

  // Decodifica cadenas hexadecimales PDF <...> (usadas por pdf-lib para Helvetica y metadatos)
  const hexDecodificados: string[] = [];
  const regexHex = /<([0-9A-Fa-f\s]{8,})>/g;
  let mHex: RegExpExecArray | null;
  while ((mHex = regexHex.exec(texto)) !== null) {
    const decodificado = decodificarHexPdf(mHex[1]);
    if (!decodificado) continue;
    hexDecodificados.push(decodificado);
    const hallado = extraerCvdDeTexto(decodificado);
    if (hallado) return hallado;
  }
  if (hexDecodificados.length > 0) {
    const halladoUnido = extraerCvdDeTexto(hexDecodificados.join(""));
    if (halladoUnido) return halladoUnido;
  }

  return null;
}

async function descomprimirFlujo(
  bytes: Uint8Array,
  formato: "deflate" | "deflate-raw",
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const ds = new DecompressionStream(formato);
    const lectura = new Response(ds.readable).arrayBuffer().catch(() => null);
    const writer = ds.writable.getWriter();
    await writer.write(bytes as unknown as BufferSource);
    await writer.close();
    const buf = await lectura;
    return buf ? new Uint8Array(buf) : null;
  } catch {
    return null;
  }
}

async function descomprimirStreamPdf(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (bytes.length < 2 || bytes.length > 10_000_000) return null;
  const esZlib = bytes[0] === 0x78;
  if (esZlib) {
    const dec = await descomprimirFlujo(bytes, "deflate");
    if (dec) return dec;
  }
  return await descomprimirFlujo(bytes, "deflate-raw");
}

function extraerFlujosPdf(rawText: string, bytes: Uint8Array): Array<{ dict: string; data: Uint8Array }> {
  const flujos: Array<{ dict: string; data: Uint8Array }> = [];
  const regexStream = /stream(\r\n|\n|\r)/g;
  let m: RegExpExecArray | null;

  while ((m = regexStream.exec(rawText)) !== null) {
    const inicioDatos = m.index + m[0].length;
    const finIdx = rawText.indexOf("endstream", inicioDatos);
    if (finIdx === -1) break;

    let finDatos = finIdx;
    if (finDatos > inicioDatos && rawText[finDatos - 1] === "\n") finDatos--;
    if (finDatos > inicioDatos && rawText[finDatos - 1] === "\r") finDatos--;

    const dictStart = Math.max(0, m.index - 400);
    const dict = rawText.slice(dictStart, m.index);
    flujos.push({
      dict,
      data: bytes.subarray(inicioDatos, finDatos),
    });

    regexStream.lastIndex = finIdx + "endstream".length;
  }

  return flujos;
}

async function detectarQrEnFlujoImagen(
  dict: string,
  datosImagen: Uint8Array,
): Promise<string | null> {
  type DetectorCtor = new (opts: { formats: string[] }) => {
    detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
  };
  const Detector = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (!Detector) return null;

  try {
    const detector = new Detector({ formats: ["qr_code"] });

    // Caso 1: JPEG (DCTDecode) o PNG incrustado
    if (/\/DCTDecode/.test(dict) && typeof createImageBitmap === "function") {
      const bmp = await createImageBitmap(new Blob([datosImagen as unknown as BlobPart], { type: "image/jpeg" }));
      try {
        const res = await detector.detect(bmp);
        for (const item of res) {
          const cvd = item.rawValue ? extraerCvdDeTexto(item.rawValue) : null;
          if (cvd) return cvd;
        }
      } finally {
        bmp.close?.();
      }
    }

    // Caso 2: XObject de imagen cruda (RGB o Grayscale descomprimido de FlateDecode)
    const anchoMatch = dict.match(/\/Width\s+(\d+)/);
    const altoMatch = dict.match(/\/Height\s+(\d+)/);
    if (anchoMatch && altoMatch && typeof document !== "undefined") {
      const width = Number(anchoMatch[1]);
      const height = Number(altoMatch[1]);
      if (width > 16 && height > 16 && width <= 2000 && height <= 2000) {
        const totalPx = width * height;
        const esRgb = datosImagen.length === totalPx * 3;
        const esGris = datosImagen.length === totalPx;
        if (esRgb || esGris) {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            const rgba = new Uint8ClampedArray(totalPx * 4);
            for (let i = 0; i < totalPx; i++) {
              if (esRgb) {
                rgba[i * 4] = datosImagen[i * 3];
                rgba[i * 4 + 1] = datosImagen[i * 3 + 1];
                rgba[i * 4 + 2] = datosImagen[i * 3 + 2];
              } else {
                const g = datosImagen[i];
                rgba[i * 4] = g;
                rgba[i * 4 + 1] = g;
                rgba[i * 4 + 2] = g;
              }
              rgba[i * 4 + 3] = 255;
            }
            ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
            const res = await detector.detect(canvas);
            for (const item of res) {
              const cvd = item.rawValue ? extraerCvdDeTexto(item.rawValue) : null;
              if (cvd) return cvd;
            }
          }
        }
      }
    }
  } catch {
    return null;
  }

  return null;
}

export async function calcularSha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle?.digest) return null;
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

export async function extraerCvdDeArchivoPdf(archivo: File): Promise<ResultadoExtraccionPdf> {
  // 1. Nombre de archivo
  const cvdNombre = extraerCvdDeTexto(archivo.name);
  if (cvdNombre) {
    return { cvd: cvdNombre, sha256: null, fuente: "filename" };
  }

  const buffer = await archivo.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const sha256 = await calcularSha256Hex(buffer);
  const rawText = new TextDecoder("latin1").decode(bytes);

  // 2. Metadatos y texto sin comprimir del PDF
  const cvdDirecto = extraerCvdDeFragmentoPdf(rawText);
  if (cvdDirecto) {
    return { cvd: cvdDirecto, sha256, fuente: "metadata" };
  }

  // 3. Flujos comprimidos FlateDecode y cadenas hexadecimales PAdES / pdf-lib
  const flujos = extraerFlujosPdf(rawText, bytes);
  const imagenesCandidatas: Array<{ dict: string; bytes: Uint8Array }> = [];

  const tieneBarcodeDetector =
    typeof window !== "undefined" &&
    "BarcodeDetector" in window;

  for (const flujo of flujos) {
    if (/\/DCTDecode/.test(flujo.dict)) {
      if (tieneBarcodeDetector) {
        imagenesCandidatas.push({ dict: flujo.dict, bytes: flujo.data });
      }
      continue;
    }

    const esImagen = /\/Subtype\s*\/Image/.test(flujo.dict);
    if (esImagen && !tieneBarcodeDetector) {
      continue;
    }

    const esFlate = /\/FlateDecode/.test(flujo.dict) || flujo.data[0] === 0x78;
    const dec = esFlate ? await descomprimirStreamPdf(flujo.data) : null;
    const contenido = dec ?? flujo.data;

    if (esImagen) {
      imagenesCandidatas.push({ dict: flujo.dict, bytes: contenido });
      continue;
    }

    const textoFlujo = new TextDecoder("latin1").decode(contenido);
    const cvdFlujo = extraerCvdDeFragmentoPdf(textoFlujo);
    if (cvdFlujo) {
      return { cvd: cvdFlujo, sha256, fuente: "stream" };
    }
  }

  // 4. Lectura de código QR incrustado en imágenes del PDF (si BarcodeDetector existe)
  for (const img of imagenesCandidatas) {
    const cvdQr = await detectarQrEnFlujoImagen(img.dict, img.bytes);
    if (cvdQr) {
      return { cvd: cvdQr, sha256, fuente: "qr" };
    }
  }

  return { cvd: null, sha256, fuente: "none" };
}
