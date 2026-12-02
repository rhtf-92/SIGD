import { useState, useEffect } from "react";
import { Link } from "react-router-dom";

import { env } from "../../config/env";
import FirmaBatchDrawer from "../../components/firma/FirmaBatchDrawer";
import RefirmaConnectorModal from "../../components/firma/RefirmaConnectorModal";
import type {
  DocumentoOficial,
  RefirmaRespuestaDTO,
} from "../../types/firmaDigital";
import { apiClient } from "../../api/client";

const DOCUMENTOS_INICIALES: DocumentoOficial[] = [
  {
    idDocumento: 1,
    idTramite: 412,
    tipoActo: "RD",
    numeroCorrelativo: "RD N.° 0412-2026-DG-IESTP-SUIZA",
    anio: 2026,
    asunto:
      "Confiere Título Profesional Técnico en Desarrollo de Sistemas de Información al administrado Carlos Mendoza Ríos.",
    urlPdfOriginal: "/pdfs/rd-0412-2026.pdf",
    hashSha256:
      "a3f2c1e9b8d74f6a0c5e8b2d91f7a4c3e6b0d5f2a8c1e7b4d9f6a3c0e5b8d2f7",
    estadoFirma: "PENDIENTE",
    fechaGeneracion: "2026-09-05T11:42:15-05:00",
  },
  {
    idDocumento: 2,
    idTramite: 413,
    tipoActo: "ACTA",
    numeroCorrelativo: "ACT-DSI-2026-2-007",
    anio: 2026,
    asunto: "Acta consolidada de evaluación semestral 2026-2 de la Unidad Didáctica Taller de Programación Web.",
    urlPdfOriginal: "/pdfs/act-dsi-2026-2-007.pdf",
    hashSha256:
      "7d1b4c9e2a8f6d3b5c0e7a4f9b2d1c8e6f3a5d7b0c2e9f4a1b8d6c3e5f0a7b9d",
    estadoFirma: "PENDIENTE",
    fechaGeneracion: "2026-09-05T12:10:00-05:00",
  },
  {
    idDocumento: 3,
    idTramite: 414,
    tipoActo: "ACTA",
    numeroCorrelativo: "ACT-DSI-2026-2-008",
    anio: 2026,
    asunto: "Acta consolidada de evaluación semestral 2026-2 de la Unidad Didáctica Base de Datos.",
    urlPdfOriginal: "/pdfs/act-dsi-2026-2-008.pdf",
    hashSha256:
      "9f0e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8",
    estadoFirma: "PENDIENTE",
    fechaGeneracion: "2026-09-05T12:11:00-05:00",
  },
  {
    idDocumento: 4,
    idTramite: 415,
    tipoActo: "CERTIFICADO",
    numeroCorrelativo: "CER-2026-000318",
    anio: 2026,
    asunto: "Certificado oficial de estudios modulares del egresado Luis Alberto Sánchez Tello.",
    urlPdfOriginal: "/pdfs/cer-2026-000318.pdf",
    hashSha256:
      "2b6a8c4e0f3d7b1a9c5e8d6f4a2b0c1e7f9d3a5b8c0e2f4a6b8d0c2e4f6a8b0d",
    estadoFirma: "PENDIENTE",
    fechaGeneracion: "2026-09-05T13:05:00-05:00",
  },
];

const INSIGNIA_ESTADO: Record<DocumentoOficial["estadoFirma"], string> = {
  PENDIENTE: "border-amber-200 bg-amber-50 text-amber-700",
  FIRMADO: "border-emerald-200 bg-emerald-50 text-emerald-700",
  OBSERVADO: "border-red-200 bg-red-50 text-red-700",
};

const ETIQUETA_ESTADO: Record<DocumentoOficial["estadoFirma"], string> = {
  PENDIENTE: "Pendiente de firma",
  FIRMADO: "Firmado digitalmente",
  OBSERVADO: "Observado",
};

export default function PasarelaFirmaPage() {
  const [documentos, setDocumentos] = useState<DocumentoOficial[]>(
    env.enableCvdDemo ? DOCUMENTOS_INICIALES : [],
  );
  const [modalAbierto, setModalAbierto] = useState(false);
  const [documentoActivo, setDocumentoActivo] = useState<DocumentoOficial | null>(
    null,
  );
  const [drawerAbierto, setDrawerAbierto] = useState(false);

  useEffect(() => {
    let activo = true;
    apiClient
      .get<{ documentos: Array<Record<string, unknown>> }>("/api/v1/firmas/cola-firmantes")
      .then((res) => {
        if (!activo) return;
        const docs = res.data?.documentos;
        if (Array.isArray(docs) && docs.length > 0) {
          const mapeados: DocumentoOficial[] = docs.map((d, i) => ({
            idDocumento: i + 1,
            idTramite: 400 + i,
            tipoActo: (String(d.tipoResolucion ?? "").includes("TITULACION") ? "RD" : "ACTA") as "RD" | "ACTA",
            numeroCorrelativo: String(d.numeroBorrador ?? `RD N.° 0${400 + i}-2026-DG`),
            anio: 2026,
            asunto: String(d.asunto ?? "Documento en cola de firma"),
            urlPdfOriginal: String(d.s3PreviewUrl ?? `/pdfs/doc-${i + 1}.pdf`),
            hashSha256: String(d.resolucionId ?? "").replace(/-/g, "").padEnd(64, "0"),
            estadoFirma: "PENDIENTE" as const,
            fechaGeneracion: String(d.fechaProyeccion ?? new Date().toISOString()),
          }));
          setDocumentos(mapeados);
        }
      })
      .catch(() => {
        // Preserva datos iniciales si la cola no tiene registros activos
      });
    return () => {
      activo = false;
    };
  }, []);

  const abrirFirmaUnica = (documento: DocumentoOficial) => {
    setDocumentoActivo(documento);
    setModalAbierto(true);
  };

  const manejarFirmado = (resultado: RefirmaRespuestaDTO) => {
    setDocumentos((actuales) =>
      actuales.map((documento) =>
        documento.idDocumento === documentoActivo?.idDocumento
          ? {
              ...documento,
              estadoFirma: "FIRMADO",
              cvd: resultado.cvd,
              urlPdfFirmado: resultado.urlFirmado,
              esDemo: resultado.esDemo === true,
            }
          : documento,
      ),
    );
  };

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-6 py-5">
          <Link
            to="/"
            className="mb-4 mr-3 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            ← Volver al inicio
          </Link>
          <Link
            to="/flujo-validez-legal"
            className="mb-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            ← Volver al módulo
          </Link>
          <p className="text-sm font-bold text-blue-700">
            ENT-M04-03 · Adriano David Espinoza Ramírez (R/A) · Mayra (R)
          </p>
          <h1 className="text-2xl font-bold">
            Pasarela Frontend de Despacho de Firma Digital (Refirma RENIEC)
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {env.enableCvdDemo
              ? "Simulación de desarrollo con registro persistido en el backend. No es una firma digital real."
              : <>Invocación del agente local mediante el protocolo{" "}
                  <code>refirma://sign?token=&hash=&callback=</code> · Firma PAdES-BES
                  con sellado de tiempo TSA (RFC 3161).</>}
          </p>
          {env.enableCvdDemo && (
            <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
              MODO DEMO · Los CVD se guardan para pruebas, pero no representan firmas reales ni tienen validez legal.
            </p>
          )}
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-6 py-8">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <div className="mr-auto">
            <h2 className="text-lg font-bold">Documentos pendientes de suscripción</h2>
            <p className="text-sm text-slate-500">
              Bandeja criptográfica de la Dirección General y Secretaría Académica.
            </p>
          </div>

          {env.enableCvdDemo && (
            <p className="w-full rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
              MODO DEMO · La firma se simula y se registra para pruebas; no tiene validez legal.
            </p>
          )}

          <button
            type="button"
            onClick={() => setDrawerAbierto(true)}
            className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none"
          >
            Firmar en lote (Secretaría)
          </button>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3" scope="col">
                    Documento
                  </th>
                  <th className="px-4 py-3" scope="col">
                    Asunto
                  </th>
                  <th className="px-4 py-3" scope="col">
                    Estado
                  </th>
                  <th className="px-4 py-3 text-right" scope="col">
                    Acción
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {documentos.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-sm text-slate-500">
                      No hay documentos disponibles para firmar.
                    </td>
                  </tr>
                )}
                {documentos.map((documento) => (
                  <tr key={documento.idDocumento}>
                    <td className="px-5 py-4">
                      <p className="text-sm font-bold text-slate-800">
                        {documento.tipoActo} · {documento.numeroCorrelativo}
                      </p>
                      <p className="text-xs text-slate-500">
                        HASH: {documento.hashSha256.slice(0, 12)}…
                      </p>
                    </td>
                    <td className="max-w-xs px-4 py-4 text-sm text-slate-600">
                      {documento.asunto}
                      {documento.cvd && (
                        <p className="mt-1 text-xs font-semibold text-amber-800">
                          CVD demo: {documento.cvd}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-4">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-1 text-[0.65rem] font-bold ${
                          documento.esDemo
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : INSIGNIA_ESTADO[documento.estadoFirma]
                        }`}
                      >
                        {documento.esDemo
                          ? "Demo guardado (sin validez legal)"
                          : ETIQUETA_ESTADO[documento.estadoFirma]}
                      </span>
                    </td>
                    <td className="px-4 py-4 text-right">
                      {documento.estadoFirma === "PENDIENTE" && (
                        <button
                          type="button"
                          onClick={() => abrirFirmaUnica(documento)}
                          disabled={!env.enableCvdDemo}
                          className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {env.enableCvdDemo ? "Simular firma" : "Firma no disponible"}
                        </button>
                      )}
                      {documento.estadoFirma === "FIRMADO" && (
                        <span className="text-xs font-bold text-amber-800">
                          ✓ Demo guardado
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-500">
          {env.enableCvdDemo
            ? "La simulación no accede al DNIe, no aplica PAdES y no emite una constancia legal. Los CVD demo se distinguen en el verificador."
            : "La interfaz de simulación está deshabilitada. La firma real debe completar el callback autenticado de Refirma y registrarse desde el backend."}
        </div>
      </section>

      <RefirmaConnectorModal
        abierto={modalAbierto}
        documento={documentoActivo}
        firmanteDni="40601034"
        onCerrar={() => setModalAbierto(false)}
        onFirmado={manejarFirmado}
      />

      <FirmaBatchDrawer
        abierto={drawerAbierto}
        documentos={documentos.filter(
          (documento) => documento.estadoFirma === "PENDIENTE",
        )}
        onCerrar={() => setDrawerAbierto(false)}
      />
    </main>
  );
}