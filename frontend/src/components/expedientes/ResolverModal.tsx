import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { ModalAccionProps, ResultadoResolver, SolicitudResolver } from "../../types/expedienteActions";
import { useFormularioExpediente } from "../../hooks/useFormularioExpediente";
import { apiClient } from "../../api/client";
import { useAuthStore } from "../../stores/authStore";
import { obtenerAdaptadorDnie } from "../../services/dnie/dnieAdapter.factory";
import type { EstadoDispositivoDnie } from "../../services/dnie/dnieAdapter.types";
import { rutaDoc } from "../../pages/expedientes/rutadoc/rutadoc.service";
import AccionModal from "./AccionModal";

export type ResolverModalProps = ModalAccionProps<SolicitudResolver, ResultadoResolver>;

export default function ResolverModal(props: ResolverModalProps) {
  return props.open ? <FormularioResolver key={props.expediente.id} {...props} /> : null;
}

interface PreparacionFirmaResponse {
  preparacionId: string;
  expedienteId: string;
  cut: string;
  documentoId: string;
  documentoNombre: string;
  hashSha256: string;
  algoritmoRecomendado: string;
}

interface RegistroFirmaResponse {
  ok: boolean;
  documentoId: string;
  cvd: string;
  estado: string;
  verificacion: {
    firmaValida: boolean;
    certificadoVigente: boolean;
    cadenaConfiable: boolean;
    revocacion: string;
    titular: { dni: string; nombre: string };
  };
}

function FormularioResolver({ expediente, accion, onClose }: ResolverModalProps) {
  const id = useId();
  const usuario = useAuthStore((s) => s.usuario);
  const [resumen, setResumen] = useState(
    "Se declara PROCEDENTE la atención de la solicitud y se suscribe el acto resolutivo correspondiente con firma digital institucional."
  );
  const [observacionInterna, setObservacionInterna] = useState(
    "Firma digital certificada conforme con DNIe. Expediente resuelto en sede directiva."
  );

  // Estados del dispositivo y hardware DNIe
  const [estadoDisp, setEstadoDisp] = useState<EstadoDispositivoDnie | null>(null);
  const [cargandoDispositivo, setCargandoDispositivo] = useState(true);
  const [errorHardware, setErrorHardware] = useState<string | null>(null);

  // Estados del flujo de firma (Preparación -> Modalidad Híbrida -> Registro)
  const [modalidadFirma, setModalidadFirma] = useState<"INSTITUCIONAL" | "DNIE">("INSTITUCIONAL");
  const [passwordFirma, setPasswordFirma] = useState("");
  const [pasoFirma, setPasoFirma] = useState<"DETECTANDO" | "PREPARANDO" | "LISTO_PARA_FIRMAR" | "FIRMANDO" | "FIRMADO" | "ERROR">("PREPARANDO");
  const [preparacion, setPreparacion] = useState<PreparacionFirmaResponse | null>(null);
  const [registroFirma, setRegistroFirma] = useState<RegistroFirmaResponse | null>(null);
  const [errorFirma, setErrorFirma] = useState<string | null>(null);
  const [abriendoPdf, setAbriendoPdf] = useState(false);
  const [errorPdf, setErrorPdf] = useState<string | null>(null);
  const [urlPdfFallback, setUrlPdfFallback] = useState<string | null>(null);
  const [entregablePdfB64, setEntregablePdfB64] = useState<string | null>(null);
  const [entregablePdfNombre, setEntregablePdfNombre] = useState<string | null>(null);
  const [subiendoEntregable, setSubiendoEntregable] = useState(false);
  const [errorEntregable, setErrorEntregable] = useState<string | null>(null);
  const [verFuenteConector, setVerFuenteConector] = useState(false);
  const [cargandoFuenteConector, setCargandoFuenteConector] = useState(false);
  const [infoFuenteConector, setInfoFuenteConector] = useState<{
    sha256Ejecutable: string | null;
    tamanoBytes: number;
    repositorioUrl: string;
    codigoFuente: string;
  } | null>(null);
  const [errorFuenteConector, setErrorFuenteConector] = useState<string | null>(null);
  const [descargandoPdfFirma, setDescargandoPdfFirma] = useState(false);
  const [subiendoPdfFirmado, setSubiendoPdfFirmado] = useState(false);
  const refirmaInputRef = useRef<HTMLInputElement>(null);

  async function descargarPdfParaRefirma() {
    if (descargandoPdfFirma) return;
    setErrorFirma(null);
    setDescargandoPdfFirma(true);
    try {
      const prep = preparacion ?? (await prepararDocumento());
      if (!prep) return;
      const resp = await apiClient.get<Blob>(
        `/api/v1/firma/dnie/preparaciones/${encodeURIComponent(prep.preparacionId)}/descargar-pdf`,
        { responseType: "blob" },
      );
      const blobUrl = URL.createObjectURL(resp.data);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = prep.documentoNombre || "Resolucion_por_firmar.pdf";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err: any) {
      const msj =
        err?.response?.data?.message ||
        err?.message ||
        "No se pudo descargar el PDF preparado para firmar.";
      setErrorFirma(msj);
    } finally {
      setDescargandoPdfFirma(false);
    }
  }

  async function registrarPdfFirmadoRefirma(archivo: File | null) {
    if (!archivo || subiendoPdfFirmado) return;
    if (!archivo.name.toLowerCase().endsWith(".pdf") && archivo.type !== "application/pdf") {
      setErrorFirma("Debe seleccionar un archivo PDF firmado digitalmente con ReFirma / Firma Perú.");
      return;
    }
    setErrorFirma(null);
    setSubiendoPdfFirmado(true);
    setPasoFirma("FIRMANDO");
    try {
      const prep = preparacion ?? (await prepararDocumento());
      if (!prep) {
        setPasoFirma("LISTO_PARA_FIRMAR");
        return;
      }
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const raw = String(reader.result || "");
          const idx = raw.indexOf("base64,");
          resolve(idx >= 0 ? raw.slice(idx + 7) : raw);
        };
        reader.onerror = () => reject(new Error("No se pudo leer el archivo PDF seleccionado."));
        reader.readAsDataURL(archivo);
      });

      const resp = await apiClient.post<RegistroFirmaResponse>(
        "/api/v1/firma/dnie/registrar-pdf-firmado",
        {
          preparacionId: prep.preparacionId,
          expedienteId: expediente.id,
          documentoId: prep.documentoId,
          pdfFirmadoB64: b64,
        },
      );
      setObservacionInterna("Documento firmado digitalmente con DNIe vía ReFirma PDF / Firma Perú.");
      setRegistroFirma(resp.data);
      setPasoFirma("FIRMADO");
    } catch (err: any) {
      const msj =
        err?.response?.data?.message ||
        err?.message ||
        "No se pudo verificar la firma digital PAdES del archivo PDF.";
      setErrorFirma(msj);
      setPasoFirma("ERROR");
    } finally {
      setSubiendoPdfFirmado(false);
      if (refirmaInputRef.current) refirmaInputRef.current.value = "";
    }
  }

  async function toggleCodigoFuenteConector() {
    if (verFuenteConector) {
      setVerFuenteConector(false);
      return;
    }
    setVerFuenteConector(true);
    if (infoFuenteConector) return;
    setCargandoFuenteConector(true);
    setErrorFuenteConector(null);
    try {
      const resp = await apiClient.get<{
        sha256Ejecutable: string | null;
        tamanoBytes: number;
        repositorioUrl: string;
        codigoFuente: string;
      }>("/api/v1/firma/dnie/conector-windows/codigo-fuente");
      setInfoFuenteConector(resp.data);
    } catch {
      setErrorFuenteConector("No se pudo cargar el código fuente en este momento.");
    } finally {
      setCargandoFuenteConector(false);
    }
  }

  const resumenRef = useRef<HTMLTextAreaElement>(null);
  const preparacionCreadaEnRef = useRef<number>(0);
  const formulario = useFormularioExpediente(accion);
  const resumenValido = resumen.trim().length >= 10;

  async function handleVerDocumentoPdf(documentoId?: string) {
    if (!documentoId || abriendoPdf) return;
    setAbriendoPdf(true);
    setErrorPdf(null);
    setUrlPdfFallback(null);
    try {
      const res = await rutaDoc.obtenerUrlArchivo(expediente.id, documentoId);
      const ventana = window.open(res.url, "_blank", "noopener,noreferrer");
      if (!ventana) {
        setUrlPdfFallback(res.url);
      }
    } catch (err: unknown) {
      const errorApi = err as { response?: { data?: { message?: string } }; message?: string };
      setErrorPdf(
        errorApi?.response?.data?.message ||
          errorApi?.message ||
          "No se pudo abrir el documento PDF en este momento."
      );
    } finally {
      setAbriendoPdf(false);
    }
  }

  async function prepararDocumento(cancelCheck?: () => boolean): Promise<PreparacionFirmaResponse | null> {
    setPasoFirma((prev) => (prev === "FIRMADO" ? prev : "PREPARANDO"));
    setErrorFirma(null);
    try {
      const resp = await apiClient.post<PreparacionFirmaResponse>(
        "/api/v1/firma/dnie/preparar",
        { expedienteId: expediente.id }
      );
      if (cancelCheck?.()) return null;
      preparacionCreadaEnRef.current = Date.now();
      setPreparacion(resp.data);
      setPasoFirma((prev) => (prev === "FIRMADO" ? prev : "LISTO_PARA_FIRMAR"));
      return resp.data;
    } catch (err: any) {
      if (cancelCheck?.()) return null;
      const msj = err?.response?.data?.message || err?.message || "No se pudo preparar el documento para firma.";
      setErrorFirma(msj);
      setPasoFirma("ERROR");
      return null;
    }
  }

  async function detectarHardware(cancelCheck?: () => boolean) {
    setCargandoDispositivo(true);
    setErrorHardware(null);
    try {
      const adaptador = obtenerAdaptadorDnie();
      const disp = await adaptador.detectarDispositivo();
      if (cancelCheck?.()) return;
      setEstadoDisp(disp);

      if (disp.estado === "CERTIFICADO_VALIDO" && disp.certificados.length > 0) {
        setModalidadFirma("DNIE");
      }
    } catch {
      if (cancelCheck?.()) return;
      setEstadoDisp({
        tarjetaDetectada: false,
        estado: "LECTOR_NO_PRESENTE",
        mensaje: "No se detectó lectora USB de DNIe en este equipo.",
        certificados: [],
      });
    } finally {
      if (!cancelCheck?.()) setCargandoDispositivo(false);
    }
  }

  // 1. Preparar documento inmediatamente (independiente del lector USB) y detectar DNIe en paralelo
  useEffect(() => {
    let cancelado = false;
    void prepararDocumento(() => cancelado);
    void detectarHardware(() => cancelado);
    return () => {
      cancelado = true;
    };
  }, [expediente.id]);

  // 2A. Ejecutar firma con Certificado Digital Institucional en el servidor (cualquier PC/celular)
  async function ejecutarFirmaInstitucional() {
    if (!preparacion || !passwordFirma.trim()) return;
    setPasoFirma("FIRMANDO");
    setErrorFirma(null);

    try {
      const respRegistro = await apiClient.post<RegistroFirmaResponse>(
        "/api/v1/firma/dnie/firmar-institucional",
        {
          preparacionId: preparacion.preparacionId,
          expedienteId: preparacion.expedienteId,
          documentoId: preparacion.documentoId,
          password: passwordFirma,
        }
      );

      setPasswordFirma("");
      setObservacionInterna("Documento firmado con Certificado Digital Institucional.");
      setRegistroFirma(respRegistro.data);
      setPasoFirma("FIRMADO");
    } catch (err: any) {
      const msj = err?.response?.data?.message || err?.message || "No se pudo completar la firma institucional.";
      setErrorFirma(msj);
      setPasoFirma("LISTO_PARA_FIRMAR");
    }
  }

  // 2B. Ejecutar firma criptográfica con el hardware / adapter DNIe físico
  async function ejecutarFirmaDnie() {
    if (!preparacion || !estadoDisp || estadoDisp.certificados.length === 0) return;
    setPasoFirma("FIRMANDO");
    setErrorFirma(null);

    try {
      let prepActiva = preparacion;
      if (Date.now() - preparacionCreadaEnRef.current > 15 * 60 * 1000) {
        const respPrep = await apiClient.post<PreparacionFirmaResponse>(
          "/api/v1/firma/dnie/preparar",
          { expedienteId: expediente.id }
        );
        preparacionCreadaEnRef.current = Date.now();
        prepActiva = respPrep.data;
        setPreparacion(prepActiva);
      }

      const adaptador = obtenerAdaptadorDnie();
      const cert = estadoDisp.certificados[0];

      const resFirma = await adaptador.firmarHash(
        prepActiva.hashSha256,
        cert.id
      );

      const respRegistro = await apiClient.post<RegistroFirmaResponse>(
        "/api/v1/firma/dnie/verificar-y-registrar",
        {
          preparacionId: prepActiva.preparacionId,
          expedienteId: prepActiva.expedienteId,
          documentoId: prepActiva.documentoId,
          hashSha256: prepActiva.hashSha256,
          firmaB64: resFirma.firmaB64,
          certificadoPem: resFirma.certificadoPem,
          algoritmo: resFirma.algoritmo,
          proveedor: resFirma.proveedor,
        }
      );

      setRegistroFirma(respRegistro.data);
      setPasoFirma("FIRMADO");
    } catch (err: any) {
      const rawMsj = String(err?.response?.data?.message || err?.message || "");
      const esTimeout = /timed\s*out|aborted|TimeoutError|AbortError/i.test(rawMsj);
      setErrorFirma(
        esTimeout
          ? "Se agotó el tiempo de espera para ingresar el PIN del DNIe. Intente nuevamente."
          : rawMsj || "Error durante la verificación de la firma digital."
      );
      setPasoFirma(esTimeout ? "LISTO_PARA_FIRMAR" : "ERROR");
    }
  }

  function cerrar() {
    if (!formulario.pending) {
      accion.restablecer();
      onClose();
    }
  }

  function handleSeleccionarEntregable(file: File | null) {
    setErrorEntregable(null);
    if (!file) {
      setEntregablePdfB64(null);
      setEntregablePdfNombre(null);
      return;
    }
    const esPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!esPdf) {
      setErrorEntregable("Solo se admiten archivos PDF para el documento oficial escaneado.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErrorEntregable("El archivo PDF escaneado supera el límite de 15 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setEntregablePdfB64(reader.result);
        setEntregablePdfNombre(file.name);
      }
    };
    reader.onerror = () => {
      setErrorEntregable("No se pudo leer el archivo PDF seleccionado.");
    };
    reader.readAsDataURL(file);
  }

  // 3. Resolución formal post-firma
  async function procesarEnvio() {
    if (formulario.pending || subiendoEntregable || !registroFirma) return;

    if (!resumenValido) {
      resumenRef.current?.focus();
      return;
    }

    setErrorEntregable(null);
    if (entregablePdfB64) {
      setSubiendoEntregable(true);
      try {
        await apiClient.post(`/api/v1/expedientes/${encodeURIComponent(expediente.id)}/entregable-escaneado`, {
          pdf_escaneado_b64: entregablePdfB64,
          nombre_archivo: entregablePdfNombre || undefined,
        });
      } catch (err: unknown) {
        const apiErr = err as { response?: { data?: { message?: string } }; message?: string };
        setErrorEntregable(
          apiErr?.response?.data?.message ||
            apiErr?.message ||
            "No se pudo subir el documento oficial escaneado."
        );
        setSubiendoEntregable(false);
        return;
      }
      setSubiendoEntregable(false);
    }

    const payload: SolicitudResolver = {
      expediente,
      resultado_resumen: resumen.trim(),
      observacion_interna: observacionInterna.trim() || undefined,
      documento_respuesta_id: registroFirma?.documentoId || preparacion?.documentoId,
    };

    void formulario.enviar(payload, () => {
      setResumen("");
      setObservacionInterna("");
      setRegistroFirma(null);
      setPreparacion(null);
      setEntregablePdfB64(null);
      setEntregablePdfNombre(null);
      onClose();
    });
  }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void procesarEnvio();
  }

  const certActivo = estadoDisp?.certificados?.[0];

  return (
    <AccionModal
      titulo="Resolver Expediente con Firma Digital"
      descripcion={`Expediente ${expediente.codigo}. Suscribe el documento resolutivo con Certificado Institucional o DNI electrónico.`}
      pending={formulario.pending}
      onClose={cerrar}
    >
      <div className="space-y-4">
        {/* SELECTOR DE MODALIDAD DE FIRMA */}
        {pasoFirma !== "FIRMADO" && (
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1 text-xs">
            <button
              type="button"
              onClick={() => setModalidadFirma("INSTITUCIONAL")}
              className={`rounded-md px-3 py-2 font-semibold transition ${
                modalidadFirma === "INSTITUCIONAL"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Certificado Institucional
            </button>
            <button
              type="button"
              onClick={() => setModalidadFirma("DNIE")}
              className={`rounded-md px-3 py-2 font-semibold transition flex items-center justify-center gap-1.5 ${
                modalidadFirma === "DNIE"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>DNIe Físico (USB)</span>
              {!cargandoDispositivo && estadoDisp?.estado === "CERTIFICADO_VALIDO" && (
                <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
              )}
            </button>
          </div>
        )}

        {/* PANEL DE ESTADO DEL DISPOSITIVO DNIe (EN MODO DNIE) */}
        {modalidadFirma === "DNIE" && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <span>💳</span> DNI Electrónico (DNIe)
              </span>
              {cargandoDispositivo ? (
                <span className="text-slate-500 font-medium animate-pulse">Detectando...</span>
              ) : estadoDisp?.estado === "CERTIFICADO_VALIDO" ? (
                <span className="rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 font-bold">
                  ✓ DNIe Conectado y Válido
                </span>
              ) : estadoDisp?.estado === "LECTOR_PRESENTE_SIN_TARJETA" ? (
                <span className="rounded bg-amber-100 text-amber-800 px-2 py-0.5 font-bold">
                  Inserte Tarjeta DNIe
                </span>
              ) : estadoDisp?.estado === "BRIDGE_NO_DISPONIBLE" ? (
                <span className="rounded bg-slate-200 text-slate-800 px-2 py-0.5 font-bold">
                  Bridge No Configurado
                </span>
              ) : (
                <span className="rounded bg-rose-100 text-rose-800 px-2 py-0.5 font-bold">
                  Lector No Detectado
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="text-slate-600 space-y-1">
                <p>
                  {cargandoDispositivo
                    ? "Consultando lector y certificados..."
                    : estadoDisp?.estado === "CERTIFICADO_VALIDO"
                      ? "DNI electrónico detectado y listo para firmar."
                      : estadoDisp?.mensaje === "Failed to fetch"
                        ? "No se detectó una lectora USB conectada en este equipo. Puedes usar Certificado Institucional sin hardware adicional."
                        : estadoDisp?.mensaje}
                </p>
              </div>
              {!cargandoDispositivo && (
                <button
                  type="button"
                  onClick={() => void detectarHardware()}
                  className="shrink-0 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 transition"
                >
                  Reintentar detección
                </button>
              )}
            </div>

            {/* FLUJO OFICIAL CON REFIRMA / FIRMA PERÚ Y CONECTOR USB OPCIONAL */}
            {!cargandoDispositivo &&
              estadoDisp?.estado !== "CERTIFICADO_VALIDO" &&
              estadoDisp?.estado !== "LECTOR_PRESENTE_SIN_TARJETA" && (
                <div className="mt-2 space-y-2.5 text-[11px] text-slate-700">
                  <div className="rounded border border-slate-300 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        Opción A — Firmar con DNIe mediante ReFirma PDF / Firma Perú (sin instalar programas propios)
                      </span>
                      <span className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                        Recomendado
                      </span>
                    </div>
                    <p className="text-slate-600 leading-snug">
                      Descargue el documento oficial, fírmelo en su PC con su DNIe usando el software oficial del Estado (<strong>ReFirma PDF</strong> o <strong>Firma Perú</strong>) y vuelva a subir el PDF firmado. El servidor valida criptográficamente la firma real RENIEC del chip.
                    </p>
                    <input
                      ref={refirmaInputRef}
                      type="file"
                      accept="application/pdf"
                      className="hidden"
                      onChange={(e) => void registrarPdfFirmadoRefirma(e.target.files?.[0] ?? null)}
                    />
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={descargandoPdfFirma || pasoFirma === "PREPARANDO" || !preparacion}
                        onClick={() => void descargarPdfParaRefirma()}
                        className="inline-flex items-center justify-center rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
                      >
                        {descargandoPdfFirma ? "Descargando..." : "1. Descargar PDF para firmar"}
                      </button>
                      <button
                        type="button"
                        disabled={subiendoPdfFirmado || pasoFirma === "PREPARANDO" || !preparacion}
                        onClick={() => refirmaInputRef.current?.click()}
                        className="inline-flex items-center justify-center rounded bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
                      >
                        {subiendoPdfFirmado ? "Validando firma PAdES..." : "2. Subir PDF firmado con DNIe"}
                      </button>
                    </div>
                  </div>

                  <div className="rounded border border-slate-200 bg-white p-2.5 text-slate-600 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <p className="leading-snug">
                        <strong>Opción B (opcional) — Firma directa en 1 clic por USB:</strong> si prefiere que el navegador detecte su lectora automáticamente, ejecute <code>Conector-DNIe-Suiza.exe</code> y presione <strong>Reintentar detección</strong>.
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void toggleCodigoFuenteConector()}
                          className="inline-flex items-center justify-center rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 transition cursor-pointer"
                        >
                          {verFuenteConector ? "Ocultar código (.cs)" : "Ver código fuente (.cs)"}
                        </button>
                        <a
                          href="/api/v1/firma/dnie/conector-windows"
                          download="Conector-DNIe-Suiza.exe"
                          className="inline-flex items-center justify-center rounded border border-slate-300 bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 transition"
                        >
                          Descargar Conector DNIe (Windows)
                        </a>
                      </div>
                    </div>
                    {verFuenteConector && (
                      <div className="rounded border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                        {cargandoFuenteConector ? (
                          <p className="text-[11px] text-slate-500">Cargando código fuente auditado...</p>
                        ) : errorFuenteConector ? (
                          <p className="text-[11px] text-rose-700">{errorFuenteConector}</p>
                        ) : infoFuenteConector ? (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-700">
                              <span className="font-mono break-all">
                                <strong className="text-slate-900">SHA-256 (.exe):</strong>{" "}
                                {infoFuenteConector.sha256Ejecutable ?? "N/D"} ({Math.round(infoFuenteConector.tamanoBytes / 1024)} KB)
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                <a
                                  href="/api/v1/firma/dnie/conector-windows/codigo-fuente?descargar=1"
                                  download="ConectorDnieSuiza.cs"
                                  className="rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold text-slate-800 hover:bg-slate-100"
                                >
                                  Descargar .cs
                                </a>
                                <a
                                  href={infoFuenteConector.repositorioUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold text-slate-800 hover:bg-slate-100"
                                >
                                  Ver en GitHub
                                </a>
                              </div>
                            </div>
                            <pre className="max-h-56 overflow-auto rounded border border-slate-300 bg-slate-950 p-2.5 font-mono text-[10px] leading-relaxed text-slate-100 whitespace-pre">
                              {infoFuenteConector.codigoFuente}
                            </pre>
                          </>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>
              )}

            {/* DETALLES DEL CERTIFICADO ENCONTRADO */}
            {certActivo && (
              <div className="rounded bg-white border border-slate-200 p-2.5 space-y-1.5 text-[11px] text-slate-700">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Titular DNIe:</span>
                  <span className="font-bold text-right">{certActivo.nombreCompleto}</span>
                </div>
                {usuario && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Sesión activa:</span>
                    <span className="text-slate-700 text-right">{usuario.nombreCompleto}</span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">DNI:</span>
                  <span className="font-bold font-mono">{certActivo.dni}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Vigencia:</span>
                  <span className={certActivo.esVigente ? "text-emerald-700 font-bold" : "text-rose-700 font-bold"}>
                    {certActivo.esVigente ? "Vigente" : "Expirado"} (hasta {certActivo.validTo.slice(0, 10)})
                  </span>
                </div>
                <details className="pt-1 border-t border-slate-100">
                  <summary className="cursor-pointer text-[11px] text-slate-500 hover:text-slate-700 select-none">
                    Detalles técnicos del certificado
                  </summary>
                  <div className="mt-1.5 space-y-1 font-mono text-[10px] text-slate-600">
                    {estadoDisp?.lectorNombre && (
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-sans">Lector:</span>
                        <span className="text-right">{estadoDisp.lectorNombre}</span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 font-sans">Emisor:</span>
                      <span className="text-right break-all">{certActivo.issuer}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 font-sans">Huella (SHA-256):</span>
                      <span>{certActivo.thumbprint.slice(0, 20)}...</span>
                    </div>
                  </div>
                </details>
              </div>
            )}

            {errorHardware && (
              <div className="mt-2 text-rose-700 bg-rose-50 border border-rose-200 rounded p-2 text-xs">
                {errorHardware}
              </div>
            )}
          </div>
        )}

        {/* PANEL DE PREPARACIÓN Y FIRMA */}
        {preparacion ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800 uppercase tracking-wider">
                Documento a firmar
              </span>
              <span className="text-slate-700 font-mono text-[11px] font-semibold">
                {preparacion.cut}
              </span>
            </div>

            <div className="bg-white rounded border border-slate-200 p-2.5 text-[11px] space-y-1.5 text-slate-700">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-slate-500 mr-1.5">Archivo:</span>
                  <span className="font-semibold font-mono break-all">{preparacion.documentoNombre}</span>
                </div>
                {pasoFirma !== "FIRMADO" && (
                  <button
                    type="button"
                    disabled={abriendoPdf}
                    onClick={() => void handleVerDocumentoPdf(preparacion.documentoId)}
                    className="shrink-0 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
                  >
                    {abriendoPdf ? "Abriendo..." : "Ver documento (PDF)"}
                  </button>
                )}
              </div>
              <details className="pt-1 border-t border-slate-100">
                <summary className="cursor-pointer text-[11px] text-slate-500 hover:text-slate-700 select-none">
                  Detalles técnicos del archivo
                </summary>
                <div className="mt-1 flex justify-between gap-2 font-mono text-[10px] text-slate-600">
                  <span className="text-slate-500 font-sans">Hash SHA-256:</span>
                  <span className="text-slate-700">{preparacion.hashSha256.slice(0, 32)}...</span>
                </div>
              </details>
            </div>

            {/* BOTÓN O ESTADO DE FIRMA */}
            {pasoFirma !== "FIRMADO" ? (
              modalidadFirma === "INSTITUCIONAL" ? (
                <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800">
                      Firma con Certificado Institucional IESTP Suiza
                    </span>
                    <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                      Disponible en línea
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Firma directamente desde el navegador sin descargar programas ni conectar lectoras USB. Confirma tu identidad ({usuario?.nombreCompleto || "Autoridad"}) con tu contraseña de sesión de SIGD.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="password"
                      value={passwordFirma}
                      onChange={(e) => setPasswordFirma(e.target.value)}
                      placeholder="Ingresa tu contraseña de SIGD"
                      autoComplete="current-password"
                      className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-700 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void ejecutarFirmaInstitucional()}
                      disabled={pasoFirma === "FIRMANDO" || !passwordFirma.trim()}
                      className="shrink-0 rounded-md bg-slate-900 px-3.5 py-1.5 font-bold text-white hover:bg-slate-800 disabled:opacity-50 transition text-xs"
                    >
                      {pasoFirma === "FIRMANDO" ? "Firmando..." : "Firmar con Certificado Institucional"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="pt-1 flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    {pasoFirma === "FIRMANDO"
                      ? "Ingresa tu PIN en la ventana de Windows para firmar..."
                      : "Firma el documento con tu DNIe físico para continuar."}
                  </span>
                  <button
                    type="button"
                    onClick={() => void ejecutarFirmaDnie()}
                    disabled={pasoFirma === "FIRMANDO" || !certActivo || !certActivo.esVigente}
                    className="shrink-0 rounded-md bg-indigo-700 px-3 py-1.5 font-bold text-white hover:bg-indigo-800 disabled:opacity-50 transition shadow-xs text-xs"
                  >
                    {pasoFirma === "FIRMANDO" ? "Firmando con DNIe..." : "Firmar Documento con DNIe"}
                  </button>
                </div>
              )
            ) : (
              <div className="rounded-lg bg-emerald-50 border border-emerald-300 p-3 text-xs text-emerald-900 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 font-bold text-emerald-800">
                      <span>✓</span> Documento firmado digitalmente
                    </div>
                    <p className="text-[11px] mt-0.5 text-emerald-800">
                      Código de verificación (CVD): <strong className="font-mono">{registroFirma?.cvd}</strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={abriendoPdf}
                    onClick={() =>
                      void handleVerDocumentoPdf(registroFirma?.documentoId || preparacion.documentoId)
                    }
                    className="shrink-0 rounded-md bg-emerald-700 px-3 py-1.5 font-bold text-white hover:bg-emerald-800 disabled:opacity-50 transition shadow-xs text-xs"
                  >
                    {abriendoPdf ? "Abriendo PDF..." : "Ver documento firmado (PDF)"}
                  </button>
                </div>
                {urlPdfFallback && (
                  <p className="text-[11px] text-emerald-900">
                    Tu navegador bloqueó la ventana emergente:{" "}
                    <a
                      href={urlPdfFallback}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold underline"
                    >
                      abrir documento firmado aquí
                    </a>
                    .
                  </p>
                )}
              </div>
            )}

            {errorPdf && (
              <div className="rounded bg-rose-50 border border-rose-200 p-2 text-rose-700 text-[11px] font-medium">
                {errorPdf}
              </div>
            )}
          </div>
        ) : !errorFirma ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
            Preparando documento resolutivo para firma...
          </div>
        ) : null}

        {errorFirma && (
          <div className="rounded bg-rose-50 border border-rose-200 p-2.5 text-rose-700 text-xs font-medium">
            {errorFirma}
          </div>
        )}

        {/* FORMULARIO DE RESOLUCIÓN FINAL (HABILITADO SOLO TRAS FIRMA VÁLIDA) */}
        <form noValidate onSubmit={enviar} className="space-y-4 pt-1">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs">
            <label htmlFor={`${id}-entregable`} className="block font-bold text-slate-800">
              Documento oficial escaneado para entregar (opcional — certificados con firma y sello físico)
            </label>
            <p className="text-[11px] text-slate-600">
              Si el trámite requiere entregar un certificado o constancia física escaneada con sellos y firmas manuscritas, adjúntelo aquí en formato PDF.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                id={`${id}-entregable`}
                type="file"
                accept="application/pdf"
                onChange={(e) => handleSeleccionarEntregable(e.target.files?.[0] ?? null)}
                className="block w-full text-[11px] text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-100"
              />
              {entregablePdfNombre && (
                <div className="flex items-center gap-2 text-[11px] text-slate-700">
                  <span>Seleccionado: <strong>{entregablePdfNombre}</strong></span>
                  <button
                    type="button"
                    onClick={() => handleSeleccionarEntregable(null)}
                    className="text-rose-700 underline hover:text-rose-900"
                  >
                    Quitar
                  </button>
                </div>
              )}
            </div>
            {errorEntregable && (
              <p className="text-[11px] font-medium text-rose-700">{errorEntregable}</p>
            )}
          </div>

          <div>
            <label htmlFor={`${id}-resumen`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Resumen de la resolución (obligatorio)
            </label>
            <textarea
              id={`${id}-resumen`}
              ref={resumenRef}
              rows={3}
              className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 shadow-inner"
              required
              value={resumen}
              onChange={(e) => setResumen(e.target.value)}
            />
            {!resumenValido && (
              <p className="mt-1 text-xs text-rose-600 font-medium">
                El resumen debe tener al menos 10 caracteres.
              </p>
            )}
          </div>

          <div>
            <label htmlFor={`${id}-obs`} className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Observación interna (opcional)
            </label>
            <textarea
              id={`${id}-obs`}
              rows={2}
              className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 shadow-inner"
              value={observacionInterna}
              onChange={(e) => setObservacionInterna(e.target.value)}
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={formulario.pending}
              onClick={cerrar}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={formulario.pending || !registroFirma || !resumenValido}
              className="rounded-lg bg-emerald-800 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-900 transition shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {formulario.pending ? "Resolviendo Expediente..." : "Emitir Resolución Formal"}
            </button>
          </div>
        </form>
      </div>
    </AccionModal>
  );
}
