import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import axios from "axios";

import { apiClient } from "../../api/client";
import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import {
  TIPOS_DOCUMENTO_CVD,
  listarRegistrosCvd,
  type RegistroCvdItem,
  type TipoDocumentoCvd,
} from "../../services/cvdService";
import {
  completarFirmaDnie,
  consultarEstadoYCertificadosDnie,
  firmarCmsConDnie,
  prepararFirmaDnie,
  type CompletarFirmaDnieRespuesta,
  type DnieAgentStatus,
  type DnieCertificateInfo,
} from "../../services/dnieAgentService";
import type { ApiProblemDetails } from "../../types/api";
import type { ExpedienteSGD } from "../../types/expediente";

function inferirTipoDocumento(asuntoTexto: string, tipoParam?: string | null): TipoDocumentoCvd {
  const paramUpper = (tipoParam ?? "").trim().toUpperCase() as TipoDocumentoCvd;
  if ((TIPOS_DOCUMENTO_CVD as readonly string[]).includes(paramUpper)) {
    return paramUpper;
  }
  const lower = asuntoTexto.toLowerCase();
  if (lower.includes("constancia")) return "CONST";
  if (lower.includes("certificado")) return "CERT";
  if (lower.includes("oficio")) return "OFICIO";
  if (lower.includes("informe")) return "INF";
  return "RD";
}

function sugerirNumeroDocumento(tipo: TipoDocumentoCvd, cut: string): string {
  const sufijo = cut.replace(/^EXP-?/i, "").trim() || `${new Date().getFullYear()}-000001`;
  return `${tipo} N° ${sufijo}-IESTP-SUIZA`;
}

function limpiarNombreCertificado(commonName: string): string {
  const limpio = commonName
    .replace(/\s+(?:FIR|AUT|CIF)(?:\s+\d{8})?(?:\s+(?:hard|soft))?\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return limpio || commonName.trim();
}

function detectarUsoCertificado(commonName: string, subject: string): string {
  const texto = `${commonName} ${subject}`;
  if (/\bFIR\b/i.test(texto)) return "Firma Digital (FIR)";
  if (/\bAUT\b/i.test(texto)) return "Autenticación (AUT)";
  if (/\bCIF\b/i.test(texto)) return "Cifrado (CIF)";
  return "Certificado X.509";
}

type PasoFirma =
  | "INACTIVO"
  | "PREPARANDO"
  | "ESPERANDO_PIN"
  | "COMPLETANDO"
  | "COMPLETADO";

function leerArchivoABase64(archivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => {
      const resultado = String(lector.result ?? "");
      const base64 = resultado.includes(",")
        ? (resultado.split(",")[1] ?? "")
        : resultado;
      resolve(base64);
    };
    lector.onerror = () => reject(new Error("No se pudo leer el archivo PDF."));
    lector.readAsDataURL(archivo);
  });
}

function extraerMensajeError(err: unknown): string {
  if (axios.isAxiosError<ApiProblemDetails & { error?: string }>(err)) {
    return (
      err.response?.data?.error ??
      err.response?.data?.detail ??
      err.response?.data?.title ??
      err.message
    );
  }
  if (err instanceof Error) return err.message;
  return "Ocurrió un error al procesar la firma con DNIe.";
}

export default function FirmaDniePage() {
  const [searchParams] = useSearchParams();

  const cutParam = (searchParams.get("cut") ?? "").trim().toUpperCase();
  const asuntoParam = (searchParams.get("asunto") ?? "").trim();
  const tipoInicial = inferirTipoDocumento(asuntoParam, searchParams.get("tipo"));

  const [cargandoAgente, setCargandoAgente] = useState(true);
  const [agenteConectado, setAgenteConectado] = useState(false);
  const [autoDeteccion, setAutoDeteccion] = useState(true);
  const [estadoAgente, setEstadoAgente] = useState<DnieAgentStatus | null>(null);
  const [certificados, setCertificados] = useState<DnieCertificateInfo[]>([]);
  const [thumbprintSeleccionado, setThumbprintSeleccionado] = useState("");

  const [tipoDocumento, setTipoDocumento] = useState<TipoDocumentoCvd>(tipoInicial);
  const [numeroDocumento, setNumeroDocumento] = useState(() =>
    cutParam ? sugerirNumeroDocumento(tipoInicial, cutParam) : "",
  );
  const [asunto, setAsunto] = useState(asuntoParam);
  const [codigoExpediente, setCodigoExpediente] = useState(cutParam);
  const [firmanteNombre, setFirmanteNombre] = useState("");
  const [firmanteCargo, setFirmanteCargo] = useState("Director General");
  const [motivoFirma, setMotivoFirma] = useState("Aprobación y suscripción digital con DNIe");
  const [archivoPdf, setArchivoPdf] = useState<File | null>(null);
  const [expedientesDisponibles, setExpedientesDisponibles] = useState<ExpedienteSGD[]>([]);

  const [pasoFirma, setPasoFirma] = useState<PasoFirma>("INACTIVO");
  const [errorFirma, setErrorFirma] = useState<string | null>(null);
  const [resultadoFirma, setResultadoFirma] = useState<CompletarFirmaDnieRespuesta | null>(null);

  const [registros, setRegistros] = useState<RegistroCvdItem[]>([]);
  const [cargandoHistorial, setCargandoHistorial] = useState(true);

  const consultarAgenteYCertificados = useCallback(async (silencioso = false) => {
    if (!silencioso) {
      setCargandoAgente(true);
    }
    try {
      const { status, certificates: certs } = await consultarEstadoYCertificadosDnie();
      setEstadoAgente(status);
      setCertificados(certs);
      setAgenteConectado(true);
      if (certs.length > 0) {
        const preferido =
          certs.find((c) => c.isReniecDnie && !c.isExpired && /\bFIR\b/i.test(c.commonName)) ??
          certs.find((c) => c.isReniecDnie && !c.isExpired) ??
          certs.find((c) => !c.isExpired) ??
          certs[0]!;
        setThumbprintSeleccionado((prev) =>
          prev && certs.some((c) => c.thumbprint === prev) ? prev : preferido.thumbprint,
        );
      } else {
        setThumbprintSeleccionado("");
      }
    } catch {
      setAgenteConectado(false);
      setEstadoAgente(null);
      setCertificados([]);
      setThumbprintSeleccionado("");
    } finally {
      if (!silencioso) {
        setCargandoAgente(false);
      }
    }
  }, []);

  const cargarHistorial = useCallback(async () => {
    setCargandoHistorial(true);
    try {
      const resp = await listarRegistrosCvd({ pagina: 1, porPagina: 15 });
      setRegistros(resp.registros);
    } catch {
      setRegistros([]);
    } finally {
      setCargandoHistorial(false);
    }
  }, []);

  useEffect(() => {
    void consultarAgenteYCertificados();
    void cargarHistorial();
    apiClient
      .get<ExpedienteSGD[]>("/api/v1/expedientes")
      .then((res) => {
        if (Array.isArray(res.data)) {
          const pesoEstado = (estado: string) => {
            if (estado === "EN_FIRMA") return 0;
            if (estado === "EN_PROCESO") return 1;
            return 2;
          };
          const ordenados = [...res.data].sort(
            (a, b) => pesoEstado(a.estadoFlujo) - pesoEstado(b.estadoFlujo),
          );
          setExpedientesDisponibles(ordenados);
        }
      })
      .catch(() => setExpedientesDisponibles([]));
  }, [consultarAgenteYCertificados, cargarHistorial]);

  function aplicarExpedienteSeleccionado(cutElegido: string) {
    setCodigoExpediente(cutElegido);
    const exp = expedientesDisponibles.find((e) => e.codigoExpediente === cutElegido);
    if (!exp) return;
    const tipoInf = inferirTipoDocumento(exp.asunto);
    setTipoDocumento(tipoInf);
    setAsunto(exp.asunto);
    setNumeroDocumento(sugerirNumeroDocumento(tipoInf, exp.codigoExpediente));
  }

  const certificadoActivo =
    certificados.find((c) => c.thumbprint === thumbprintSeleccionado) ?? null;

  const esCertificadoDnieValido = Boolean(
    certificadoActivo &&
      !certificadoActivo.isExpired &&
      (certificadoActivo.isReniecDnie || certificadoActivo.isSmartCard) &&
      certificadoActivo.dni &&
      /^\d{8}$/.test(certificadoActivo.dni) &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(certificadoActivo.commonName),
  );

  useEffect(() => {
    if (certificadoActivo && (certificadoActivo.isReniecDnie || certificadoActivo.isSmartCard)) {
      setFirmanteNombre(limpiarNombreCertificado(certificadoActivo.commonName));
    } else {
      setFirmanteNombre("");
    }
  }, [certificadoActivo]);

  const handleFirmarConDnie = async (e: FormEvent) => {
    e.preventDefault();
    setErrorFirma(null);
    setResultadoFirma(null);

    if (!agenteConectado) {
      setErrorFirma("El Agente Local DNIe no está ejecutándose en esta PC.");
      return;
    }
    if (!certificadoActivo || !esCertificadoDnieValido) {
      setErrorFirma(
        "Inserta tu DNI electrónico (DNIe) físico en el lector USB y selecciona un certificado RENIEC vigente con DNI de 8 dígitos.",
      );
      return;
    }
    if (archivoPdf && archivoPdf.size > 8 * 1024 * 1024) {
      setErrorFirma("El archivo PDF adjunto supera el límite de 8 MB.");
      return;
    }

    try {
      setPasoFirma("PREPARANDO");
      let pdfBase64: string | undefined;
      if (archivoPdf) {
        pdfBase64 = await leerArchivoABase64(archivoPdf);
      }

      const titularDesdeChip = limpiarNombreCertificado(certificadoActivo.commonName);
      const preparado = await prepararFirmaDnie({
        tipoDocumento,
        numeroDocumento: numeroDocumento.trim(),
        asunto: asunto.trim(),
        codigoExpediente: codigoExpediente.trim() || undefined,
        firmanteNombre: titularDesdeChip,
        firmanteCargo: firmanteCargo.trim(),
        firmanteDni: certificadoActivo.dni,
        certificatePem: certificadoActivo.certificatePem,
        certificadoThumbprint: certificadoActivo.thumbprint,
        certificadoProveedor: certificadoActivo.providerName,
        motivoFirma: motivoFirma.trim() || undefined,
        pdfBase64,
        nombreArchivo: archivoPdf?.name,
      });

      setPasoFirma("ESPERANDO_PIN");
      const firmaCms = await firmarCmsConDnie(
        certificadoActivo.thumbprint,
        preparado.bytesToSignBase64,
      );

      setPasoFirma("COMPLETANDO");
      const completado = await completarFirmaDnie({
        sessionId: preparado.sessionId,
        signatureHex: firmaCms.signatureHex,
        certificatePem: firmaCms.certificatePem,
        thumbprint: firmaCms.thumbprint,
        signerDni: firmaCms.signerDni ?? certificadoActivo.dni,
      });

      setPasoFirma("COMPLETADO");
      setResultadoFirma(completado);
      setNumeroDocumento("");
      setAsunto("");
      setCodigoExpediente("");
      setArchivoPdf(null);
      await cargarHistorial();
    } catch (err) {
      setPasoFirma("INACTIVO");
      setErrorFirma(extraerMensajeError(err));
    }
  };

  const firmando =
    pasoFirma === "PREPARANDO" ||
    pasoFirma === "ESPERANDO_PIN" ||
    pasoFirma === "COMPLETANDO";

  useEffect(() => {
    if (!autoDeteccion || firmando) return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void consultarAgenteYCertificados(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [autoDeteccion, firmando, consultarAgenteYCertificados]);

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Firma Digital con Lector USB de DNIe"
        description="Suscribe documentos oficiales PAdES-BES usando tu DNI electrónico peruano (RENIEC), estampa código QR + CVD y notifica automáticamente a Casilla."
      />

      <section className="mx-auto max-w-7xl space-y-6 px-6 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">
            Normativa: <strong>Ley N° 27269</strong> (Firmas y Certificados Digitales) · Estándar{" "}
            <strong>PAdES-BES (adbe.pkcs7.detached)</strong>. La clave privada nunca sale del chip del DNIe.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/administracion/cvd"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Gestión CVD
            </Link>
            <Link
              to="/validador-cvd"
              className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-100"
            >
              Validador Público CVD ↗
            </Link>
          </div>
        </div>

        {/* Estado del Agente Local y Lector USB */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span
                className={`inline-flex h-3.5 w-3.5 rounded-full ${
                  agenteConectado
                    ? estadoAgente?.dnieDetected
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                    : "bg-red-500"
                }`}
              />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Estado del Lector USB de DNIe y Agente Local Windows
                </h2>
                <p className="text-xs text-slate-500">
                  {cargandoAgente
                    ? "Verificando conexión con http://127.0.0.1:47890..."
                    : agenteConectado
                      ? estadoAgente?.serviceMessage || "Agente Local DNIe conectado correctamente."
                      : "No se detectó el Agente Local DNIe ejecutándose en http://127.0.0.1:47890."}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAutoDeteccion((prev) => !prev)}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  autoDeteccion
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                }`}
              >
                {autoDeteccion ? "● Detección automática activa" : "Detección automática pausada"}
              </button>
              <button
                type="button"
                onClick={() => void consultarAgenteYCertificados(false)}
                disabled={cargandoAgente}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                {cargandoAgente ? "Actualizando..." : "Actualizar lector y certificados"}
              </button>
            </div>
          </div>

          {!cargandoAgente && !agenteConectado && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-2">
              <p className="font-bold">¿Cómo activar tu lector físico de DNIe en Windows?</p>
              <ol className="list-decimal list-inside space-y-1 text-amber-900">
                <li>Conecta el lector USB e inserta tu DNI electrónico (asegúrate de tener el Middleware DNIe RENIEC instalado).</li>
                <li>
                  Ejecuta con doble clic el archivo{" "}
                  <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono font-semibold">
                    dnie-agent\iniciar-agente-dnie.bat
                  </code>{" "}
                  en este equipo.
                </li>
                <li>Pulsa <strong>Actualizar lector y certificados</strong> para detectar el chip y tus certificados X.509.</li>
              </ol>
            </div>
          )}

          {agenteConectado && estadoAgente && (
            <div className="mt-4 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <p className="font-bold uppercase text-slate-500">Servicios Smart Card (Windows)</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {estadoAgente.smartCardServiceActive
                      ? "PC/SC activo"
                      : "SCardSvr detenido (conecta lector USB)"}
                    {estadoAgente.certPropServiceActive === false ? " · CertPropSvc detenido" : ""}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <p className="font-bold uppercase text-slate-500">Lectores USB detectados</p>
                  {estadoAgente.readers.length === 0 ? (
                    <p className="mt-1 text-slate-600">Ningún lector USB conectado aún.</p>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {estadoAgente.readers.map((reader) => (
                        <li key={reader.name} className="font-medium text-slate-800">
                          <span
                            className={`mr-1.5 inline-block h-2 w-2 rounded-full ${
                              reader.isMute
                                ? "bg-red-500"
                                : reader.cardPresent
                                  ? "bg-emerald-500"
                                  : "bg-slate-400"
                            }`}
                          />
                          {reader.name} — <span className="text-slate-600">{reader.stateLabel}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <p className="font-bold uppercase text-slate-500">Certificados DNIe activos</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {certificados.length} certificado(s) del chip actual
                  </p>
                </div>
              </div>

              {estadoAgente.diagnosticHint && estadoAgente.diagnosticCode && estadoAgente.diagnosticCode !== "READY" && (
                <div
                  className={`rounded-xl border p-3.5 text-xs ${
                    estadoAgente.diagnosticCode === "WAITING_PROPAGATION"
                      ? "border-blue-200 bg-blue-50 text-blue-950"
                      : estadoAgente.diagnosticCode === "CARD_MUTE" ||
                          estadoAgente.diagnosticCode === "CERT_PROP_STOPPED" ||
                          estadoAgente.diagnosticCode === "SCARD_SERVICE_STOPPED"
                        ? "border-red-200 bg-red-50 text-red-950"
                        : "border-amber-200 bg-amber-50 text-amber-950"
                  }`}
                >
                  <p className="font-bold">
                    Diagnóstico del lector ({estadoAgente.diagnosticCode}):
                  </p>
                  <p className="mt-0.5">{estadoAgente.diagnosticHint}</p>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Formulario de firma con DNIe */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-bold text-slate-900">Suscribir y emitir documento con DNIe</h2>
          <p className="mt-1 text-xs text-slate-500">
            Al confirmar, Windows abrirá la ventana oficial de seguridad para ingresar el PIN de tu DNI electrónico.
          </p>

          <form onSubmit={handleFirmarConDnie} className="mt-5 grid gap-4 md:grid-cols-2">
            {expedientesDisponibles.length > 0 && (
              <div className="md:col-span-2 rounded-lg border border-blue-200 bg-blue-50/70 p-3.5">
                <label htmlFor="vincularExpedienteDnie" className="block text-xs font-bold uppercase text-blue-950">
                  Vincular con expediente del sistema (precarga CUT, tipo y asunto)
                </label>
                <select
                  id="vincularExpedienteDnie"
                  value={codigoExpediente}
                  onChange={(e) => aplicarExpedienteSeleccionado(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                >
                  <option value="">-- Emisión libre o selecciona un expediente --</option>
                  {expedientesDisponibles.map((exp) => (
                    <option key={exp.id} value={exp.codigoExpediente}>
                      {exp.codigoExpediente} · {exp.asunto} ({exp.estadoFlujo.replace(/_/g, " ")})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="md:col-span-2">
              <label htmlFor="certificadoSelect" className="block text-xs font-bold uppercase text-slate-600">
                Certificado digital del firmante (DNIe / Smart Card)
              </label>
              <select
                id="certificadoSelect"
                value={thumbprintSeleccionado}
                onChange={(e) => {
                  const tp = e.target.value;
                  setThumbprintSeleccionado(tp);
                  const elegido = certificados.find((c) => c.thumbprint === tp);
                  if (elegido && (elegido.isReniecDnie || elegido.isSmartCard)) {
                    setFirmanteNombre(limpiarNombreCertificado(elegido.commonName));
                  }
                }}
                disabled={!agenteConectado || certificados.length === 0}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
              >
                {certificados.length === 0 ? (
                  <option value="">No hay certificados disponibles (conecta lector DNIe e inicia agente)</option>
                ) : (
                  certificados.map((cert) => (
                    <option key={cert.thumbprint} value={cert.thumbprint}>
                      {cert.isReniecDnie ? "[DNIe / SmartCard] " : "[Certificado] "}
                      {cert.commonName}
                      {cert.dni ? ` (DNI ${cert.dni})` : ""} — Emisor: {cert.issuerCn}
                      {cert.isExpired ? " [EXPIRADO]" : ""}
                    </option>
                  ))
                )}
              </select>

              {!certificadoActivo && agenteConectado && (
                <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                  <p className="font-bold text-amber-900">
                    No se detectó ningún DNI electrónico (DNIe) físico válido en el lector
                  </p>
                  <p className="mt-1 text-amber-900">
                    Inserta tu DNIe en el lector USB, espera 3 segundos a que Windows cargue los certificados
                    RENIEC y pulsa <strong>Actualizar lector y certificados</strong>. No se permiten certificados
                    locales sin DNI decimal de 8 dígitos.
                  </p>
                </div>
              )}

              {certificadoActivo && (
                esCertificadoDnieValido ? (
                  <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-950">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-emerald-900">
                        Datos del DNIe detectados — Identidad tomada directamente del chip (no de la sesión del usuario)
                      </p>
                      <span className="rounded-full border border-emerald-300 bg-white px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                        {detectarUsoCertificado(certificadoActivo.commonName, certificadoActivo.subject)}
                      </span>
                    </div>
                    <div className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
                      <p>
                        <strong>Titular DNIe:</strong> {limpiarNombreCertificado(certificadoActivo.commonName)}
                      </p>
                      <p>
                        <strong>N° de DNI (decimal):</strong> {certificadoActivo.dni}
                      </p>
                      <p>
                        <strong>Emisor:</strong> {certificadoActivo.issuerCn}
                      </p>
                      <p>
                        <strong>Vigencia:</strong>{" "}
                        {new Date(certificadoActivo.notBeforeIso).toLocaleDateString("es-PE")} al{" "}
                        {new Date(certificadoActivo.notAfterIso).toLocaleDateString("es-PE")}
                      </p>
                      <p className="sm:col-span-2 text-emerald-800">
                        <strong>Proveedor Smart Card:</strong> {certificadoActivo.providerName}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                    <p className="font-bold text-amber-900">
                      Advertencia: el certificado seleccionado no corresponde a un DNIe físico de RENIEC válido
                    </p>
                    <p className="mt-1 text-amber-900">
                      Este certificado proviene de <strong>{certificadoActivo.providerName}</strong> y no contiene
                      un DNI decimal de 8 dígitos válido. Inserta el DNIe en el lector USB, verifica que cargue en
                      Windows y pulsa <strong>Actualizar lector y certificados</strong> antes de firmar.
                    </p>
                  </div>
                )
              )}
            </div>

            <div>
              <label htmlFor="tipoDocumentoDnie" className="block text-xs font-bold uppercase text-slate-600">
                Tipo de documento
              </label>
              <select
                id="tipoDocumentoDnie"
                value={tipoDocumento}
                onChange={(e) => setTipoDocumento(e.target.value as TipoDocumentoCvd)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                {TIPOS_DOCUMENTO_CVD.map((tipo) => (
                  <option key={tipo} value={tipo}>
                    {tipo}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="numeroDocumentoDnie" className="block text-xs font-bold uppercase text-slate-600">
                Número de documento
              </label>
              <input
                id="numeroDocumentoDnie"
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={numeroDocumento}
                onChange={(e) => setNumeroDocumento(e.target.value)}
                placeholder="Ej. RD N° 018-2026-DG-IESTP-SUIZA"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="firmanteNombreDnie" className="block text-xs font-bold uppercase text-slate-600">
                Titular del DNIe (extraído del chip — no editable)
              </label>
              <input
                id="firmanteNombreDnie"
                type="text"
                readOnly
                value={
                  esCertificadoDnieValido && certificadoActivo
                    ? `${firmanteNombre} (DNI ${certificadoActivo.dni})`
                    : "Esperando detección de DNIe físico..."
                }
                className="mt-1 w-full rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-sm font-semibold text-slate-800 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Identidad tomada directamente del DNI electrónico (no de la sesión del usuario).
              </p>
            </div>

            <div>
              <label htmlFor="firmanteCargoDnie" className="block text-xs font-bold uppercase text-slate-600">
                Rol / Cargo ejercido en la suscripción
              </label>
              <input
                id="firmanteCargoDnie"
                type="text"
                required
                minLength={2}
                maxLength={160}
                value={firmanteCargo}
                onChange={(e) => setFirmanteCargo(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="codigoExpedienteDnie" className="block text-xs font-bold uppercase text-slate-600">
                Código de expediente (CUT) — Opcional (notifica Casilla)
              </label>
              <input
                id="codigoExpedienteDnie"
                type="text"
                maxLength={30}
                value={codigoExpediente}
                onChange={(e) => setCodigoExpediente(e.target.value)}
                placeholder="Ej. EXP-2026-000007"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="motivoFirmaDnie" className="block text-xs font-bold uppercase text-slate-600">
                Motivo de la firma digital
              </label>
              <input
                id="motivoFirmaDnie"
                type="text"
                maxLength={250}
                value={motivoFirma}
                onChange={(e) => setMotivoFirma(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="asuntoDnie" className="block text-xs font-bold uppercase text-slate-600">
                Asunto / Descripción oficial
              </label>
              <textarea
                id="asuntoDnie"
                required
                minLength={5}
                maxLength={1000}
                rows={2}
                value={asunto}
                onChange={(e) => setAsunto(e.target.value)}
                placeholder="Describe el objeto del acto administrativo o documento a firmar con DNIe..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="archivoPdfDnie" className="block text-xs font-bold uppercase text-slate-600">
                Documento PDF base (opcional, máx. 8 MB — si se omite se genera PDF oficial A4)
              </label>
              <input
                id="archivoPdfDnie"
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => setArchivoPdf(e.target.files?.[0] ?? null)}
                className="mt-1 block w-full text-sm text-slate-600 file:mr-4 file:rounded-lg file:border-0 file:bg-blue-50 file:px-4 file:py-2 file:text-xs file:font-bold file:text-blue-700 hover:file:bg-blue-100"
              />
            </div>

            {firmando && (
              <div className="md:col-span-2 rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs text-blue-900">
                {pasoFirma === "PREPARANDO" && "1/3 Preparando PDF PAdES-BES y estampando código CVD + QR en servidor..."}
                {pasoFirma === "ESPERANDO_PIN" &&
                  "2/3 Esperando ingreso de PIN en la ventana de seguridad del DNIe en Windows..."}
                {pasoFirma === "COMPLETANDO" &&
                  "3/3 Verificando certificado X.509, incrustando firma CMS en el PDF y notificando Casilla..."}
              </div>
            )}

            {errorFirma && (
              <div role="alert" className="md:col-span-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-800">
                {errorFirma}
              </div>
            )}

            <div className="md:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={firmando || !agenteConectado || !esCertificadoDnieValido}
                className="rounded-xl bg-blue-700 px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {firmando ? "Firmando con DNIe..." : "Firmar digitalmente con DNIe y emitir CVD"}
              </button>
            </div>
          </form>

          {resultadoFirma && (
            <div className="mt-6 rounded-xl border-2 border-emerald-300 bg-emerald-50/70 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-emerald-950">
                  Documento firmado digitalmente PAdES-BES y registrado con éxito
                </h3>
                <span className="rounded-full bg-emerald-100 border border-emerald-300 px-3 py-0.5 text-xs font-bold text-emerald-800">
                  {resultadoFirma.registro.cvd}
                </span>
              </div>
              <div className="grid gap-2 text-xs text-emerald-900 sm:grid-cols-2">
                <p>
                  <strong>Titular DNIe:</strong> {resultadoFirma.firmaDnie.certificadoCommonName}
                </p>
                <p>
                  <strong>DNI certificado (decimal):</strong>{" "}
                  {resultadoFirma.firmaDnie.dniCertificado ?? "No especificado"}
                </p>
                <p>
                  <strong>Emisor RENIEC:</strong> {resultadoFirma.firmaDnie.certificadoEmisor}
                </p>
                <p className="font-mono">
                  <strong>Código Firma Digital:</strong>{" "}
                  {resultadoFirma.firmaDnie.codigoFirmaDigital ?? "Generado PAdES-BES"}
                </p>
                <p className="truncate font-mono sm:col-span-2">
                  <strong>Hash SHA-256 Identidad DNIe:</strong>{" "}
                  {resultadoFirma.firmaDnie.hashIdentidadDnieSha256 ?? resultadoFirma.registro.sha256Documento}
                </p>
                {resultadoFirma.firmaDnie.datosDnieEncriptadosAes256 && (
                  <p className="truncate font-mono sm:col-span-2 text-emerald-800">
                    <strong>Bloque Cifrado (AES-256-GCM):</strong>{" "}
                    {resultadoFirma.firmaDnie.datosDnieEncriptadosAes256}
                  </p>
                )}
                <p className="truncate font-mono sm:col-span-2">
                  <strong>SHA-256 PDF:</strong> {resultadoFirma.registro.sha256Documento}
                </p>
              </div>
              <div className="flex flex-wrap gap-3 pt-1">
                <a
                  href={resultadoFirma.urlDescargaPdf}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-800"
                >
                  Descargar PDF firmado (PAdES-BES)
                </a>
                <Link
                  to={resultadoFirma.urlVerificacion}
                  className="rounded-lg border border-emerald-400 bg-white px-4 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-50"
                >
                  Verificar en Validador CVD
                </Link>
              </div>
            </div>
          )}
        </section>

        {/* Últimos documentos emitidos/firmados */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-bold text-slate-900">Últimos documentos registrados con CVD</h2>
          {cargandoHistorial ? (
            <p className="mt-3 text-xs text-slate-500">Cargando registros...</p>
          ) : registros.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">Aún no hay documentos registrados.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-xs">
                <thead className="bg-slate-50 uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">CVD</th>
                    <th className="px-3 py-2.5">Documento</th>
                    <th className="px-3 py-2.5">Firmante / Certificadora</th>
                    <th className="px-3 py-2.5">Expediente</th>
                    <th className="px-3 py-2.5 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {registros.map((reg) => (
                    <tr key={reg.cvdId}>
                      <td className="px-3 py-2.5 font-mono font-bold text-blue-800">{reg.cvd}</td>
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-slate-800">
                          {reg.tipoDocumento} · {reg.numeroDocumento}
                        </p>
                        <p className="text-slate-500 line-clamp-1">{reg.asunto}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-slate-800">{reg.firmanteNombre}</p>
                        <p className="text-slate-500">{reg.entidadCertificadora}</p>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700">
                        {reg.codigoExpediente ?? "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {reg.urlDescargaPdf ? (
                          <a
                            href={reg.urlDescargaPdf}
                            target="_blank"
                            rel="noreferrer"
                            className="font-bold text-blue-700 hover:underline"
                          >
                            Descargar PDF
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>
    </main>
  );
}
