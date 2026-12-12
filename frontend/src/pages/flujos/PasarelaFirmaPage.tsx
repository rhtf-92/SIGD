import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";

import BandejaDocumentalPanel from "../../components/docucore/BandejaDocumentalPanel";
import { apiClient } from "../../api/client";

export default function PasarelaFirmaPage() {
  const navigate = useNavigate();
  const [plantillasDocucore, setPlantillasDocucore] = useState<Array<{ codigo: string; nombre: string }>>([]);
  const [mostrarConfigSigner, setMostrarConfigSigner] = useState(false);

  useEffect(() => {
    void apiClient
      .get<{ plantillas: Array<{ codigo: string; nombre: string }> }>("/api/v1/docucore/plantillas")
      .then((res) => setPlantillasDocucore(res.data.plantillas ?? []))
      .catch(() => setPlantillasDocucore([]));
  }, []);

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-6 py-5">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Link
              to="/"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              ← Volver al inicio
            </Link>
            <Link
              to="/documentos"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              Documentos Institucionales
            </Link>
          </div>
          <p className="text-sm font-bold text-blue-700">
            MOD-04 · Firma Digital PAdES con DNIe (SIGD Signer)
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold">
                Firma Digital Institucional (SIGD Signer / DNIe)
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Bandeja centralizada de documentos institucionales DocuCore y resoluciones pendientes de firma mediante el protocolo oficial{" "}
                <code>sigd-signer://</code> y DNIe físico.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMostrarConfigSigner((v) => !v)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              {mostrarConfigSigner ? "Ocultar configuración SIGD Signer" : "Configuración de SIGD Signer"}
            </button>
          </div>

          {mostrarConfigSigner && (
            <div className="mt-4 space-y-2.5 rounded-lg border border-blue-200 bg-blue-50/70 p-4 text-xs text-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-blue-950">SIGD Signer para Windows · Agente de Firma Digital con DNIe</p>
                <span className="rounded-full border border-blue-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                  Se activa al pulsar Firmar con DNIe
                </span>
              </div>
              <p>
                El navegador activa el agente local únicamente cuando inicia una firma. No requiere extensiones ni servicios permanentes.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded border border-blue-200 bg-white p-2.5 space-y-1">
                  <p className="font-bold text-slate-900">Requisitos en el equipo del firmante</p>
                  <ul className="list-disc pl-4 text-slate-700 space-y-0.5">
                    <li>Windows 10 / 11 (64 bits)</li>
                    <li>Controladores oficiales del DNIe peruano</li>
                    <li>Lector USB compatible (ej. Bit4id miniLector EVO) y DNIe vigente</li>
                  </ul>
                </div>
                <div className="rounded border border-blue-200 bg-white p-2.5 space-y-1">
                  <p className="font-bold text-slate-900">Instalación y actualización</p>
                  <ol className="list-decimal pl-4 text-slate-700 space-y-0.5">
                    <li>Ejecute <code>sigd-signer\installer\Instalar-SigdSigner.cmd</code> (registra el protocolo local del usuario).</li>
                    <li>Para desinstalar: ejecute <code>sigd-signer\installer\Desinstalar-SigdSigner.cmd</code>.</li>
                  </ol>
                </div>
              </div>
              <p className="text-[11px] text-slate-600">
                El PIN se ingresa exclusivamente en Windows, nunca pasa por el navegador ni por el servidor, y la validación definitiva de confianza del certificado permanece pendiente.
              </p>
            </div>
          )}
        </div>
      </header>

      <section className="mx-auto max-w-7xl space-y-6 px-6 py-8">
        <BandejaDocumentalPanel
          plantillas={plantillasDocucore}
          categoriaInicial="PENDIENTES_FIRMA"
          modoSoloFirma
          onEditarDocumento={(doc) =>
            navigate(
              `/documentos/editor?documentoId=${encodeURIComponent(doc.documentoId)}&returnTo=${encodeURIComponent("/flujo-validez-legal/firma")}`,
              { state: { documentoParaEditar: doc } },
            )
          }
        />

        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-500">
          SIGD nunca solicita, intercepta ni almacena la clave privada o el PIN del firmante: la operación criptográfica ocurre localmente en el chip del DNIe mediante SIGD Signer. La emisión oficial permanece bloqueada hasta completar la validación definitiva (OCSP/CRL/TSA).
        </div>
      </section>
    </main>
  );
}
