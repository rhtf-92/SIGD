import zlib from "node:zlib";
import { describe, expect, it } from "vitest";

import { extraerCvdDeArchivoPdf } from "../../../src/utils/pdfCvdExtractor";

function crearFileDeBytes(bytes: Uint8Array, nombre: string): File {
  const copia = new Uint8Array(bytes);
  return {
    name: nombre,
    type: "application/pdf",
    size: copia.byteLength,
    arrayBuffer: async () => copia.buffer,
  } as unknown as File;
}

describe("pdfCvdExtractor", () => {
  it("extrae el código CVD desde el nombre del archivo", async () => {
    const archivo = crearFileDeBytes(
      new TextEncoder().encode("%PDF-1.7\n"),
      "resolucion-CVD-2026-4E5B621D7447F914.pdf",
    );
    const res = await extraerCvdDeArchivoPdf(archivo);
    expect(res.cvd).toBe("CVD-2026-4E5B621D7447F914");
    expect(res.fuente).toBe("filename");
  });

  it("extrae el código CVD desde metadatos UTF-16BE hex del PDF", async () => {
    const texto = "CVD-2026-4E5B621D7447F914";
    const hexUtf16 =
      "FEFF" +
      Array.from(texto)
        .map((c) => c.charCodeAt(0).toString(16).padStart(4, "0"))
        .join("");
    const pdf = `%PDF-1.7\n1 0 obj\n<< /Subject <${hexUtf16}> >>\nendobj\n%%EOF`;
    const archivo = crearFileDeBytes(
      new TextEncoder().encode(pdf),
      "documento-firmado.pdf",
    );

    const res = await extraerCvdDeArchivoPdf(archivo);
    expect(res.cvd).toBe("CVD-2026-4E5B621D7447F914");
    expect(res.fuente).toBe("metadata");
  });

  it("descomprime flujos FlateDecode con texto hexadecimal de firma PAdES y extrae el CVD", async () => {
    const leyenda = "DOCUMENTO FIRMADO DIGITALMENTE | CVD: CVD-2026-4E5B621D7447F914";
    const hexLeyenda = Array.from(leyenda)
      .map((c) => c.charCodeAt(0).toString(16).padStart(2, "0"))
      .join("");
    const contenidoStream = `q\nBT\n/Helvetica 6.5 Tf\n<${hexLeyenda}> Tj\nET\nQ\n`;
    const comprimido = zlib.deflateSync(Buffer.from(contenidoStream, "latin1"));

    const cabecera = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Filter /FlateDecode /Length " + comprimido.length + " >>\nstream\n", "latin1");
    const pie = Buffer.from("\nendstream\nendobj\n%%EOF", "latin1");
    const pdfBytes = Buffer.concat([cabecera, comprimido, pie]);

    const archivo = crearFileDeBytes(pdfBytes, "firma-1796251070798.pdf");
    const res = await extraerCvdDeArchivoPdf(archivo);

    expect(res.cvd).toBe("CVD-2026-4E5B621D7447F914");
    expect(res.fuente).toBe("stream");
    expect(res.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("retorna null sin lanzar error cuando el PDF no contiene CVD", async () => {
    const archivo = crearFileDeBytes(
      new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<< >>\nendobj\n%%EOF"),
      "sin-codigo.pdf",
    );
    const res = await extraerCvdDeArchivoPdf(archivo);
    expect(res.cvd).toBeNull();
    expect(res.fuente).toBe("none");
  });
});
