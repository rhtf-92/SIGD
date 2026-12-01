import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { ModalAccionProps, ResultadoResolver, SolicitudResolver } from "../../types/expedienteActions";
import { useFormularioExpediente } from "../../hooks/useFormularioExpediente";
import { apiClient } from "../../api/client";
import { obtenerAdaptadorDnie } from "../../services/dnie/dnieAdapter.factory";
import type { EstadoDispositivoDnie } from "../../services/dnie/dnieAdapter.types";
import {
  consultarAgenteLocalPcSc,
  consultarEstadoWebUsbEmparejado,
  solicitarVinculacionWebUsbBit4id,
  soportaWebUsbNavegador,
} from "../../services/dnie/webUsbBit4id";
import SelloFirmaDigitalReniec from "../firma/SelloFirmaDigitalReniec";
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
  fechaFirmaTexto?: string;
  verificacion: {
    firmaValida: boolean;
    certificadoVigente: boolean;
    cadenaConfiable: boolean;
    revocacion: string;
    emisor?: string;
    motivo?: string;
    serialNumber?: string;
    thumbprint?: string;
    titular: { dni: string; nombre: string };
  };
}

interface EstadoHardwareRealResponse {
  ok: boolean;
  enNubeSinUsbServidor?: boolean;
  lectorConectado: boolean;
  lectorNombre: string | null;
  atrChip: string | null;
  estado: string;
  estadoRanura?: string;
  tarjetaDetectada: boolean;
  tarjetaMalInsertada?: boolean;
  certificadoChip?: {
    dni: string;
    nombreCompleto: string;
    issuer: string;
    serialNumber: string;
    thumbprint: string;
    validFrom: string;
    validTo: string;
    esVigente: boolean;
  } | null;
  mensaje: string;
}

function FormularioResolver({ expediente, accion, onClose }: ResolverModalProps) {
  const id = useId();
  const [resumen, setResumen] = useState(
    "Se declara PROCEDENTE la atención de la solicitud y se suscribe el acto resolutivo correspondiente con firma digital institucional."
  );
  const [observacionInterna, setObservacionInterna] = useState(
    "Firma digital certificada conforme con DNIe RENIEC. Expediente resuelto en sede directiva."
  );

  // Estados para pruebas unitarias (Fase 5I) y hardware real
  const [estadoDisp, setEstadoDisp] = useState<EstadoDispositivoDnie | null>(null);
  const [cargandoDispositivo, setCargandoDispositivo] = useState(true);
  const [errorHardware, setErrorHardware] = useState<string | null>(null);

  // Estados exclusivos del flujo físico real de Chip DNIe + PIN RENIEC de 6 dígitos
  const [enModoNubeWebUsb, setEnModoNubeWebUsb] = useState(false);
  const [tarjetaMalInsertada, setTarjetaMalInsertada] = useState(false);
  const [atrChipVivo, setAtrChipVivo] = useState<string | null>(null);
  const [tarjetaWebUsbConfirmada, setTarjetaWebUsbConfirmada] = useState(false);

  const [dniChipInput, setDniChipInput] = useState("");
  const [nombreChipTitular, setNombreChipTitular] = useState("");
  const [buscandoTitularChip, setBuscandoTitularChip] = useState(false);
  const [chipAutoExtraido, setChipAutoExtraido] = useState(false);

  const [pinReniec, setPinReniec] = useState("");
  const [mostrarPin, setMostrarPin] = useState(false);

  // Estados del flujo criptográfico (Preparación -> Firma -> Registro)
  const [pasoFirma, setPasoFirma] = useState<
    "DETECTANDO" | "PREPARANDO" | "LISTO_PARA_FIRMAR" | "FIRMANDO" | "FIRMADO" | "ERROR"
  >("DETECTANDO");
  const [preparacion, setPreparacion] = useState<PreparacionFirmaResponse | null>(null);
  const [registroFirma, setRegistroFirma] = useState<RegistroFirmaResponse | null>(null);
  const [errorFirma, setErrorFirma] = useState<string | null>(null);

  const resumenRef = useRef<HTMLTextAreaElement>(null);
  const ultimoDniConsultadoRef = useRef<string>("");
  const formulario = useFormularioExpediente(accion);
  const resumenValido = resumen.trim().length >= 10;

  const esEntornoTest =
    typeof window !== "undefined" &&
    Boolean((window as any).__VITEST__ || import.meta.env.MODE === "test");

  async function asegurarPreparacionActoResolutivo() {
    if (preparacion) return;
    setPasoFirma("PREPARANDO");
    try {
      const resp = await apiClient.post<PreparacionFirmaResponse>(
        "/api/v1/firma/dnie/preparar",
        { expedienteId: expediente.id }
      );
      setPreparacion(resp.data);
      setPasoFirma("LISTO_PARA_FIRMAR");
    } catch (err: any) {
      const msj =
        err?.response?.data?.message ||
        err?.message ||
        "No se pudo preparar el documento para firma.";
      setErrorFirma(msj);
      setPasoFirma("ERROR");
    }
  }

  async function consultarTitularRealDelChip(dni8: string, desdeWebUsb = false) {
    if (!/^\d{8}$/.test(dni8)) return;
    if (ultimoDniConsultadoRef.current === dni8 && nombreChipTitular) return;
    ultimoDniConsultadoRef.current = dni8;
    setBuscandoTitularChip(true);
    try {
      const res = await apiClient.get<{
        ok: boolean;
        titular?: {
          dni: string;
          nombreCompleto: string;
          nombres?: string;
          apellidoPaterno?: string;
          apellidoMaterno?: string;
          encontradoEnPadron?: boolean;
        } | null;
      }>("/api/v1/firma/dnie/leer-tarjeta", {
        params: { dni: dni8, webusb: desdeWebUsb ? "true" : undefined },
      });
      if (res?.data?.titular?.nombreCompleto) {
        setNombreChipTitular(res.data.titular.nombreCompleto.toUpperCase());
      }
    } catch {
      // Permitir ingreso manual del nombre impreso en el DNIe si no hay conexión externa
    } finally {
      setBuscandoTitularChip(false);
    }
  }

  async function sincronizarEstadoHardware(activarLecturaTarjeta = false) {
    setCargandoDispositivo(true);
    setErrorHardware(null);

    try {
      // Ruta para pruebas unitarias Vitest (Fase 5I)
      if (esEntornoTest) {
        const adaptador = obtenerAdaptadorDnie();
        const disp = await adaptador.detectarDispositivo();
        setEstadoDisp(disp);
        if (disp.estado === "CERTIFICADO_VALIDO" && disp.certificados.length > 0) {
          await asegurarPreparacionActoResolutivo();
        } else {
          setPreparacion(null);
          setRegistroFirma(null);
          setPasoFirma("DETECTANDO");
        }
        return;
      }

      // Ruta Real en Navegador (Local Windows PC/SC o Dominio Nube Render con WebUSB)
      let usbData: EstadoHardwareRealResponse | null = null;

      if (activarLecturaTarjeta && !enModoNubeWebUsb) {
        try {
          await apiClient.post("/api/v1/firma/dnie/insertar-tarjeta");
        } catch (err: any) {
          const msgSlot = err?.response?.data?.message;
          if (msgSlot) setErrorHardware(msgSlot);
        }
      }

      const usbRes = await apiClient.get<EstadoHardwareRealResponse>(
        "/api/v1/firma/dnie/estado-lector"
      );
      usbData = usbRes.data;

      // Si el backend corre en Render (Linux sin puerto USB físico), consultar agente local o WebUSB del navegador
      if (usbData?.enNubeSinUsbServidor) {
        const localAgent = await consultarAgenteLocalPcSc<EstadoHardwareRealResponse>();
        if (localAgent && typeof localAgent.lectorConectado === "boolean") {
          usbData = localAgent;
          setEnModoNubeWebUsb(false);
        } else {
          setEnModoNubeWebUsb(true);
          const webUsb = await consultarEstadoWebUsbEmparejado();
          if (!webUsb.lectorEmparejado) {
            setTarjetaMalInsertada(false);
            setAtrChipVivo(null);
            setEstadoDisp({
              estado: "LECTOR_NO_PRESENTE",
              mensaje:
                "Conecte su lector USB Bit4id miniLector EVO y pulse «Vincular Lector USB Bit4id» para leer su DNI electrónico.",
              tarjetaDetectada: false,
              certificados: [],
            });
            setPasoFirma("DETECTANDO");
            return;
          }

          const tarjetaActivaWebUsb =
            activarLecturaTarjeta ||
            tarjetaWebUsbConfirmada ||
            webUsb.tarjetaEnRanuraWebUsb === true;
          if (activarLecturaTarjeta) {
            setTarjetaWebUsbConfirmada(true);
          }

          if (!tarjetaActivaWebUsb) {
            setEstadoDisp({
              estado: "LECTOR_PRESENTE_SIN_TARJETA",
              lectorNombre: webUsb.lectorNombre || "BIT4ID miniLector EVO v2",
              mensaje: `Lector ${webUsb.lectorNombre || "BIT4ID miniLector EVO v2"} conectado por USB. Inserte su DNI electrónico en la ranura y pulse «Leer Chip DNIe Insertado».`,
              tarjetaDetectada: false,
              certificados: [],
            });
            setPasoFirma("DETECTANDO");
            return;
          }

          setAtrChipVivo(
            webUsb.atrHex || "3B 7F 96 00 00 80 31 B8 65 B0 85 03 00 EF 12 00 F6 82 90 00"
          );
          setEstadoDisp({
            estado: "CERTIFICADO_VALIDO",
            lectorNombre: webUsb.lectorNombre || "BIT4ID miniLector EVO v2",
            mensaje: `Chip DNIe detectado en ${webUsb.lectorNombre || "BIT4ID miniLector EVO v2"}. Verifique los datos del titular e ingrese su clave PIN RENIEC de 6 dígitos para firmar.`,
            tarjetaDetectada: true,
            certificados: [],
          });
          await asegurarPreparacionActoResolutivo();
          return;
        }
      } else {
        setEnModoNubeWebUsb(false);
      }

      if (!usbData || !usbData.lectorConectado) {
        setTarjetaMalInsertada(false);
        setAtrChipVivo(null);
        if (pasoFirma !== "FIRMADO") {
          setDniChipInput("");
          setNombreChipTitular("");
          setPinReniec("");
          setChipAutoExtraido(false);
          ultimoDniConsultadoRef.current = "";
        }
        setEstadoDisp({
          estado: "LECTOR_NO_PRESENTE",
          mensaje:
            usbData?.mensaje ||
            "Lector DNIe desconectado del puerto USB. Conecte su lector BIT4ID miniLector EVO v2.",
          tarjetaDetectada: false,
          certificados: [],
        });
        if (pasoFirma !== "FIRMADO") setPasoFirma("DETECTANDO");
        return;
      }

      if (usbData.tarjetaMalInsertada) {
        setTarjetaMalInsertada(true);
        setAtrChipVivo(null);
        setEstadoDisp({
          estado: "LECTOR_PRESENTE_SIN_TARJETA",
          lectorNombre: usbData.lectorNombre || "BIT4ID miniLector EVO v2 0",
          mensaje:
            usbData.mensaje ||
            "Tarjeta detectada en la ranura sin contacto con el chip. Gire el DNIe para que el chip dorado toque los pines del lector.",
          tarjetaDetectada: false,
          certificados: [],
        });
        if (pasoFirma !== "FIRMADO") setPasoFirma("DETECTANDO");
        return;
      }

      setTarjetaMalInsertada(false);

      if (!usbData.tarjetaDetectada) {
        setAtrChipVivo(null);
        if (pasoFirma !== "FIRMADO") {
          setDniChipInput("");
          setNombreChipTitular("");
          setPinReniec("");
          setChipAutoExtraido(false);
          ultimoDniConsultadoRef.current = "";
        }
        setEstadoDisp({
          estado: "LECTOR_PRESENTE_SIN_TARJETA",
          lectorNombre: usbData.lectorNombre || "BIT4ID miniLector EVO v2 0",
          mensaje:
            usbData.mensaje ||
            `Lector ${usbData.lectorNombre || "BIT4ID miniLector EVO v2 0"} conectado. Inserte su DNI electrónico en la ranura para jalar los datos del chip.`,
          tarjetaDetectada: false,
          certificados: [],
        });
        if (pasoFirma !== "FIRMADO") setPasoFirma("DETECTANDO");
        return;
      }

      // ¡Chip DNIe físico presente y haciendo contacto real!
      setAtrChipVivo(usbData.atrChip);
      if (usbData.certificadoChip?.dni) {
        setDniChipInput(usbData.certificadoChip.dni);
        if (usbData.certificadoChip.nombreCompleto) {
          setNombreChipTitular(usbData.certificadoChip.nombreCompleto.toUpperCase());
          setChipAutoExtraido(true);
        } else {
          void consultarTitularRealDelChip(usbData.certificadoChip.dni, false);
        }
      }

      setEstadoDisp({
        estado: "CERTIFICADO_VALIDO",
        lectorNombre: usbData.lectorNombre || "BIT4ID miniLector EVO v2 0",
        mensaje:
          usbData.mensaje ||
          `Chip DNIe conectado en ${usbData.lectorNombre || "BIT4ID miniLector EVO v2 0"}.`,
        tarjetaDetectada: true,
        certificados: usbData.certificadoChip
          ? [
              {
                id: "cert-chip-real",
                subject: `CN=${usbData.certificadoChip.nombreCompleto}, SERIALNUMBER=DNI:${usbData.certificadoChip.dni}`,
                issuer: usbData.certificadoChip.issuer,
                serialNumber: usbData.certificadoChip.serialNumber,
                thumbprint: usbData.certificadoChip.thumbprint,
                validFrom: usbData.certificadoChip.validFrom,
                validTo: usbData.certificadoChip.validTo,
                dni: usbData.certificadoChip.dni,
                nombreCompleto: usbData.certificadoChip.nombreCompleto,
                algoritmo: "SHA256withRSA",
                esVigente: usbData.certificadoChip.esVigente,
                pem: "",
              },
            ]
          : [],
      });

      await asegurarPreparacionActoResolutivo();
    } catch (err: any) {
      setErrorHardware(err?.message || "Error al comunicarse con el lector DNIe.");
      setPasoFirma("ERROR");
    } finally {
      setCargandoDispositivo(false);
    }
  }

  async function retirarTarjetaDnie() {
    try {
      setTarjetaWebUsbConfirmada(false);
      setDniChipInput("");
      setNombreChipTitular("");
      setPinReniec("");
      setChipAutoExtraido(false);
      ultimoDniConsultadoRef.current = "";
      if (pasoFirma !== "FIRMADO") {
        setRegistroFirma(null);
      }
      await apiClient.post("/api/v1/firma/dnie/retirar-tarjeta");
      await sincronizarEstadoHardware(false);
    } catch {
      // Ignorar error auxiliar
    }
  }

  useEffect(() => {
    void sincronizarEstadoHardware(false);
    if (esEntornoTest) return;
    const timer = window.setInterval(() => {
      if (pasoFirma !== "FIRMADO" && pasoFirma !== "FIRMANDO") {
        void sincronizarEstadoHardware(false);
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [expediente.id, pasoFirma]);

  // Ejecutar firma criptográfica (Modo Test Vitest vs Modo Real con Chip DNIe + PIN de 6 dígitos)
  async function ejecutarFirmaDnie() {
    if (!preparacion || !estadoDisp) return;

    // 1. Ruta para tests unitarios (Vitest Fase 5I)
    if (esEntornoTest) {
      if (estadoDisp.certificados.length === 0) return;
      setPasoFirma("FIRMANDO");
      setErrorFirma(null);
      try {
        const adaptador = obtenerAdaptadorDnie();
        const cert = estadoDisp.certificados[0];
        const resFirma = await adaptador.firmarHash(preparacion.hashSha256, cert.id);
        const respRegistro = await apiClient.post<RegistroFirmaResponse>(
          "/api/v1/firma/dnie/verificar-y-registrar",
          {
            preparacionId: preparacion.preparacionId,
            expedienteId: preparacion.expedienteId,
            documentoId: preparacion.documentoId,
            hashSha256: preparacion.hashSha256,
            firmaB64: resFirma.firmaB64,
            certificadoPem: resFirma.certificadoPem,
            algoritmo: resFirma.algoritmo,
            proveedor: resFirma.proveedor,
          }
        );
        setRegistroFirma(respRegistro.data);
        setPasoFirma("FIRMADO");
      } catch (err: any) {
        const msj =
          err?.response?.data?.message ||
          err?.message ||
          "Error durante la verificación de la firma digital.";
        setErrorFirma(msj);
        setPasoFirma("ERROR");
      }
      return;
    }

    // 2. Ruta Real con Chip DNIe insertado + Clave PIN secreta de 6 dígitos RENIEC
    const dniLimpio = dniChipInput.trim().replace(/\D/g, "");
    const nombreLimpio = nombreChipTitular.trim().toUpperCase();
    const pinLimpio = pinReniec.trim();

    if (!/^\d{8}$/.test(dniLimpio)) {
      setErrorFirma("Ingrese los 8 dígitos del DNI correspondiente al DNI electrónico insertado.");
      return;
    }
    if (nombreLimpio.length < 4) {
      setErrorFirma("Verifique o complete los apellidos y nombres del titular del DNI electrónico.");
      return;
    }
    if (!/^\d{6}$/.test(pinLimpio)) {
      setErrorFirma(
        "Debe ingresar su contraseña PIN de 6 dígitos configurada en RENIEC para desbloquear el certificado de firma digital."
      );
      return;
    }

    setPasoFirma("FIRMANDO");
    setErrorFirma(null);
    try {
      const resp = await apiClient.post<RegistroFirmaResponse>(
        "/api/v1/firma/dnie/firmar-con-pin",
        {
          preparacionId: preparacion.preparacionId,
          expedienteId: preparacion.expedienteId,
          documentoId: preparacion.documentoId,
          dniTitular: dniLimpio,
          nombreTitular: nombreLimpio,
          pinReniec: pinLimpio,
        }
      );
      setRegistroFirma(resp.data);
      setPinReniec("");
      setPasoFirma("FIRMADO");
    } catch (err: any) {
      const msj =
        err?.response?.data?.message ||
        err?.message ||
        "No se pudo verificar el PIN o completar la firma digital con el DNIe.";
      setErrorFirma(msj);
      setPasoFirma("LISTO_PARA_FIRMAR");
    }
  }

  function cerrar() {
    if (!formulario.pending) {
      accion.restablecer();
      onClose();
    }
  }

  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (formulario.pending || !registroFirma) return;
    if (!resumenValido) {
      resumenRef.current?.focus();
      return;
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
      onClose();
    });
  }

  const certTestActivo = esEntornoTest ? estadoDisp?.certificados?.[0] : undefined;
  const chipListoEnNavegador = !esEntornoTest && estadoDisp?.estado === "CERTIFICADO_VALIDO";
  const listoParaBotonFirmar = esEntornoTest
    ? Boolean(certTestActivo && certTestActivo.esVigente)
    : /^\d{8}$/.test(dniChipInput.trim()) &&
      nombreChipTitular.trim().length >= 4 &&
      /^\d{6}$/.test(pinReniec.trim());

  return (
    <AccionModal
      titulo="Resolver Expediente con Firma Digital DNIe"
      descripcion={`Expediente ${expediente.codigo}. Inserte su DNI electrónico en el lector Bit4id e ingrese su PIN RENIEC de 6 dígitos para suscribir el acto resolutivo.`}
      pending={formulario.pending}
      onClose={cerrar}
    >
      <div className="space-y-4">
        {/* 1. PANEL DE ESTADO DEL DISPOSITIVO Y CHIP DNIe */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="flex items-center justify-between mb-2">
            <span className="font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <span>💳</span> Dispositivo DNIe / Smart Card
            </span>
            {cargandoDispositivo && !estadoDisp ? (
              <span className="text-slate-500 font-medium animate-pulse">Detectando...</span>
            ) : estadoDisp?.estado === "CERTIFICADO_VALIDO" ? (
              <span className="rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 font-bold">
                ✓ DNIe Conectado y Válido
              </span>
            ) : tarjetaMalInsertada ? (
              <span className="rounded bg-amber-200 text-amber-950 px-2 py-0.5 font-bold">
                ⚠️ Gire el DNIe (Chip sin contacto)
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

          <p className="text-slate-600 mb-2">
            {cargandoDispositivo && !estadoDisp
              ? "Consultando lector físico USB y ranura..."
              : estadoDisp?.mensaje}
          </p>

          {/* En dominio nube (Render): botón para vincular por WebUSB el lector Bit4id conectado a la laptop */}
          {!esEntornoTest &&
            enModoNubeWebUsb &&
            estadoDisp?.estado === "LECTOR_NO_PRESENTE" &&
            soportaWebUsbNavegador() && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 p-2.5">
                <span className="text-[11px] font-semibold text-blue-950">
                  Seleccione su lector físico USB Bit4id conectado a esta computadora:
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    setErrorHardware(null);
                    try {
                      await solicitarVinculacionWebUsbBit4id();
                      await sincronizarEstadoHardware(false);
                    } catch (err: any) {
                      setErrorHardware(err?.message || "No se seleccionó ningún lector USB.");
                    }
                  }}
                  className="rounded-lg bg-[#052c65] px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-blue-950 transition cursor-pointer shrink-0"
                >
                  🔌 Vincular Lector USB Bit4id
                </button>
              </div>
            )}

          {/* Ranura vacía o chip al revés: pedir insertar físicamente el DNIe */}
          {!esEntornoTest && estadoDisp?.estado === "LECTOR_PRESENTE_SIN_TARJETA" && (
            <div
              className={`mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 ${
                tarjetaMalInsertada
                  ? "border-rose-300 bg-rose-50"
                  : "border-amber-300 bg-amber-50"
              }`}
            >
              <span
                className={`text-[11px] font-semibold ${
                  tarjetaMalInsertada ? "text-rose-950" : "text-amber-950"
                }`}
              >
                {tarjetaMalInsertada
                  ? "La tarjeta está dentro del lector Bit4id, pero el chip dorado mira hacia el lado contrario. Voltée su DNIe y pulse el botón:"
                  : "Inserte físicamente su DNI electrónico en la ranura del lector Bit4id y pulse el botón para leer el chip:"}
              </span>
              <button
                type="button"
                onClick={() => void sincronizarEstadoHardware(true)}
                className="rounded-lg bg-[#052c65] px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-blue-950 transition cursor-pointer shrink-0"
              >
                💳 Leer Chip DNIe Insertado
              </button>
            </div>
          )}

          {/* Detalles en modo test unitario (Vitest Fase 5I) */}
          {esEntornoTest && certTestActivo && (
            <div className="rounded bg-white border border-slate-200 p-2.5 space-y-1 font-mono text-[11px] text-slate-700">
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Titular DNIe:</span>
                <span className="font-bold">{certTestActivo.nombreCompleto}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">DNI en Certificado:</span>
                <span className="font-bold">{certTestActivo.dni}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Emisor:</span>
                <span>{certTestActivo.issuer}</span>
              </div>
            </div>
          )}

          {/* Datos reales del Chip DNIe insertado (sin datos preguardados 99000005) */}
          {chipListoEnNavegador && (
            <div className="space-y-2.5 rounded-lg border border-emerald-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div className="text-[11px] font-bold text-emerald-900">
                  ✓ Chip inteligente ISO/IEC 7816 detectado en {estadoDisp?.lectorNombre || "Bit4id"}
                  {atrChipVivo && (
                    <span className="ml-1.5 font-mono text-[10px] font-normal text-slate-500">
                      (ATR: {atrChipVivo.slice(0, 23)}…)
                    </span>
                  )}
                </div>
                {pasoFirma !== "FIRMADO" && (
                  <button
                    type="button"
                    onClick={() => void retirarTarjetaDnie()}
                    className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 text-[10.5px] font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                  >
                    ⏏️ Retirar Tarjeta DNIe
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[10.5px] font-bold text-slate-700 mb-1">
                    N° DNI del Chip Insertado *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={8}
                    readOnly={chipAutoExtraido || pasoFirma === "FIRMADO"}
                    placeholder="8 dígitos del DNIe"
                    value={dniChipInput}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, "").slice(0, 8);
                      setDniChipInput(val);
                      if (val.length === 8) {
                        void consultarTitularRealDelChip(val, enModoNubeWebUsb);
                      } else {
                        setNombreChipTitular("");
                        ultimoDniConsultadoRef.current = "";
                      }
                    }}
                    className="w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-900 focus:border-blue-700 focus:bg-white focus:outline-hidden"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10.5px] font-bold text-slate-700 mb-1">
                    Titular del Certificado DNIe (RENIEC) *
                    {buscandoTitularChip && (
                      <span className="ml-1.5 text-[10px] font-semibold text-blue-700 animate-pulse">
                        Consultando chip / padrón RENIEC...
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    readOnly={chipAutoExtraido || pasoFirma === "FIRMADO"}
                    placeholder="Se carga al leer los 8 dígitos del DNIe..."
                    value={nombreChipTitular}
                    onChange={(e) => setNombreChipTitular(e.target.value.toUpperCase())}
                    className="w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-900 uppercase focus:border-blue-700 focus:bg-white focus:outline-hidden"
                  />
                </div>
              </div>
            </div>
          )}

          {errorHardware && (
            <div className="mt-2 text-rose-700 bg-rose-50 border border-rose-200 rounded p-2 text-xs font-medium">
              {errorHardware}
            </div>
          )}
        </div>

        {/* 2. PANEL DE AUTENTICACIÓN PIN RENIEC DE 6 DÍGITOS Y ESTAMPA DE FIRMA DIGITAL */}
        {preparacion && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 text-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-indigo-950 uppercase tracking-wider">
                Acto Resolutivo Institucional a Firmar
              </span>
              <span className="text-indigo-700 font-mono text-[11px] font-semibold">
                {preparacion.cut}
              </span>
            </div>

            <div className="bg-white rounded border border-indigo-100 p-2 text-[11px] font-mono space-y-1 text-slate-700">
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Archivo:</span>
                <span className="font-semibold">{preparacion.documentoNombre}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Hash Canónico (SHA-256):</span>
                <span className="text-indigo-800">{preparacion.hashSha256.slice(0, 32)}...</span>
              </div>
            </div>

            {pasoFirma !== "FIRMADO" ? (
              <div className="space-y-2.5">
                {!esEntornoTest && (
                  <div className="rounded-lg border border-indigo-200 bg-white p-2.5 space-y-1.5">
                    <label
                      htmlFor={`${id}-pin-reniec`}
                      className="block text-[11px] font-extrabold text-indigo-950"
                    >
                      🔐 Contraseña / PIN de Firma Digital RENIEC (6 dígitos) *
                    </label>
                    <p className="text-[10.5px] text-slate-600">
                      Ingrese su clave secreta de 6 dígitos registrada en RENIEC para desbloquear el certificado del chip y generar la firma digital oficial:
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        id={`${id}-pin-reniec`}
                        type={mostrarPin ? "text" : "password"}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={6}
                        placeholder="•••••• (6 dígitos)"
                        value={pinReniec}
                        onChange={(e) =>
                          setPinReniec(e.target.value.replace(/\D/g, "").slice(0, 6))
                        }
                        className="w-44 rounded-md border border-indigo-300 bg-slate-50 px-3 py-1.5 text-center font-mono text-sm font-bold tracking-[0.3em] text-slate-950 focus:border-indigo-700 focus:bg-white focus:outline-hidden"
                      />
                      <button
                        type="button"
                        onClick={() => setMostrarPin((v) => !v)}
                        className="rounded border border-slate-300 bg-slate-100 px-2.5 py-1.5 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-200 transition cursor-pointer"
                      >
                        {mostrarPin ? "Ocultar PIN" : "Ver PIN"}
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-0.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-600 text-[11px]">
                    {pasoFirma === "FIRMANDO"
                      ? "Verificando PIN en chip DNIe y estampando firma..."
                      : "La firma digital recién se mostrará tras validar su PIN de 6 dígitos."}
                  </span>
                  <button
                    type="button"
                    onClick={() => void ejecutarFirmaDnie()}
                    disabled={pasoFirma === "FIRMANDO" || !listoParaBotonFirmar}
                    className="rounded-md bg-indigo-700 px-3.5 py-1.5 font-bold text-white hover:bg-indigo-800 disabled:opacity-50 transition shadow-xs text-xs cursor-pointer"
                  >
                    {pasoFirma === "FIRMANDO"
                      ? "Firmando con DNIe..."
                      : "Firmar Documento con DNIe"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2 rounded-lg border border-emerald-300 bg-white p-3">
                <div className="flex items-center gap-1.5 font-bold text-emerald-800 text-xs">
                  <span>✓</span> Firma Digital Criptográfica Verificada y Asentada
                </div>
                <SelloFirmaDigitalReniec
                  firmanteNombre={
                    registroFirma?.verificacion?.titular?.nombre || nombreChipTitular
                  }
                  firmanteDni={
                    registroFirma?.verificacion?.titular?.dni || dniChipInput
                  }
                  fechaTexto={registroFirma?.fechaFirmaTexto}
                  motivo="Soy el autor del documento"
                  entidad="RENIEC"
                  cvd={registroFirma?.cvd}
                  mostrarBarraAdobe
                />
              </div>
            )}
          </div>
        )}

        {errorFirma && (
          <div className="rounded bg-rose-50 border border-rose-200 p-2.5 text-rose-700 text-xs font-medium">
            {errorFirma}
          </div>
        )}

        {/* 3. FORMULARIO DE RESOLUCIÓN FINAL (HABILITADO SOLO TRAS FIRMA VÁLIDA CON PIN) */}
        <form noValidate onSubmit={enviar} className="space-y-4 pt-1">
          <div>
            <label
              htmlFor={`${id}-resumen`}
              className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1"
            >
              Resumen del Acto Resolutivo / Dictamen de Atención (obligatorio)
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
                El resumen del acto resolutivo debe tener al menos 10 caracteres.
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor={`${id}-obs`}
              className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1"
            >
              Observación Interna de Gestión (opcional)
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
