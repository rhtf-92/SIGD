import { useState, useMemo, type FormEvent } from "react";
import { Link } from "react-router-dom";
import CargoDigitalModal from "../../components/tramite/CargoDigitalModal";
import { useCatalogoTupa } from "../../hooks/useCatalogoTupa";
import { useHorarioCorte } from "../../hooks/useHorarioCorte";
import type { CargoOficialTramite } from "../../types/cargoOficial";
import { useAuthStore } from "../../stores/authStore";
import { apiClient } from "@/api/client";

type TipoDocumentoIdentidad = "DNI" | "RUC" | "CE";

interface VentanillaPresencialResultado {
  expedienteId: string;
  cut: string;
  anioFiscal: number;
  fechaRadicacion: string;
  fechaEfectoLegal?: string;
  diferidoPorCorte?: boolean;
  mensajeLegal?: string | null;
  ticketImpresion: string;
  cargo: {
    cut: string;
    remitente: string;
    dni: string;
    numeroDocumento?: string;
    asunto: string;
    folios: number;
    fechaRecepcion: string;
    fechaEfectoLegal?: string;
    hashSha256: string;
    qrSeguimientoUrl: string;
    operador?: { id: string | null; nombre: string };
    sede?: string;
  };
}

/** Mismas reglas que el backend (tramites.schemas.ts). */
const REGEX_DOCUMENTO: Record<TipoDocumentoIdentidad, RegExp> = {
  DNI: /^[0-9]{8}$/,
  RUC: /^(10|15|17|20)[0-9]{9}$/,
  CE: /^[A-Z0-9]{9,12}$/,
};

const AYUDA_DOCUMENTO: Record<TipoDocumentoIdentidad, string> = {
  DNI: "El DNI debe tener exactamente 8 dígitos.",
  RUC: "El RUC debe tener 11 dígitos y empezar con 10, 15, 17 o 20.",
  CE: "El Carné de Extranjería debe tener entre 9 y 12 caracteres (letras y números).",
};

const REGEX_TELEFONO = /^(9[0-9]{8}|0?[1-8][0-9]{5,7})$/;
const REGEX_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SEDE_POR_DEFECTO = "Sede Central - Jr. Tarapacá N° 645, Pucallpa";

type CampoValidado = "numeroDoc" | "correo" | "telefono" | "requisitos";

/** Extrae un mensaje legible del error de Axios (formato RFC 7807 del backend). */
function mensajeDeError(error: unknown): string {
  const respuesta = (error as { response?: { status?: number; data?: Record<string, unknown> } })?.response;
  if (!respuesta) {
    return "No se pudo conectar con el servidor de radicación. Verifique la conexión e intente nuevamente.";
  }
  if (respuesta.status === 401) return "Su sesión expiró. Vuelva a iniciar sesión para registrar el trámite.";
  if (respuesta.status === 403) return "Su usuario no tiene permiso de Mesa de Partes para registrar en ventanilla.";

  const data = respuesta.data ?? {};
  const invalidos = (data.invalidParams ?? data.invalid_params) as { reason?: string }[] | undefined;
  if (Array.isArray(invalidos) && invalidos.length > 0) {
    return invalidos.map((p) => p.reason).filter(Boolean).join(" ");
  }
  const detalle = (data.detail ?? data.message ?? data.title) as string | undefined;
  return detalle || "El servidor rechazó el registro. Revise los datos e intente nuevamente.";
}

export default function VentanillaPresencialPage() {
  const { isAfterCutoff, requiresProjection, legalDate } = useHorarioCorte();
  const esCorteSuperado = isAfterCutoff || requiresProjection;
  const enJornada = !requiresProjection;
  const proximoDiaHabil = legalDate;

  const { catalogo, obtenerPorCodigo } = useCatalogoTupa();
  const { usuario } = useAuthStore();

  const [tipoPersona, setTipoPersona] = useState<"NATURAL" | "JURIDICA">("NATURAL");
  const [tipoDoc, setTipoDoc] = useState<TipoDocumentoIdentidad>("DNI");
  const [numeroDoc, setNumeroDoc] = useState("");
  const [nombre, setNombre] = useState("");
  const [correo, setCorreo] = useState("");
  const [telefono, setTelefono] = useState("");
  const [procedimientoTupa, setProcedimientoTupa] = useState("");
  const [requisitosRecibidos, setRequisitosRecibidos] = useState<Set<number>>(new Set());
  const [recibirConObservaciones, setRecibirConObservaciones] = useState(false);
  const [tipoDocumento, setTipoDocumento] = useState("SOLICITUD");
  const [asunto, setAsunto] = useState("");
  const [cantidadFolios, setCantidadFolios] = useState(1);
  const [cargoGenerado, setCargoGenerado] = useState<CargoOficialTramite | null>(null);
  const [modalAbierto, setModalAbierto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [errorEnvio, setErrorEnvio] = useState<string | null>(null);
  const [erroresCampo, setErroresCampo] = useState<Partial<Record<CampoValidado, string>>>({});

  const procedimientoSeleccionado = useMemo(() => {
    if (!procedimientoTupa) return undefined;
    if (procedimientoTupa === "NO_TUPA") {
      return (
        obtenerPorCodigo("LIBRE-01") ?? {
          id: "00000000-0000-0000-0001-000000000099",
          codigo: "LIBRE-01",
          codigoCorto: "NO_TUPA",
          nombre: "Trámite no TUPA / documentación general",
          requisitos: [
            "Solicitud formal dirigida a la Dirección o FUT debidamente fundamentado",
            "Copia simple de documento de identidad del solicitante",
          ],
          derechoPago: "Gratuito",
          dependencia: "Mesa de Partes General",
          tiempoMaximo: "30 días hábiles",
          esTupa: false,
        }
      );
    }
    return obtenerPorCodigo(procedimientoTupa);
  }, [procedimientoTupa, obtenerPorCodigo]);

  const totalRequisitos = procedimientoSeleccionado?.requisitos?.length ?? 0;
  const requisitosIncompletos = totalRequisitos > 0 && requisitosRecibidos.size < totalRequisitos;

  function validarFormulario(): Partial<Record<CampoValidado, string>> {
    const errores: Partial<Record<CampoValidado, string>> = {};
    const documento = numeroDoc.trim().toUpperCase();
    if (!REGEX_DOCUMENTO[tipoDoc].test(documento)) errores.numeroDoc = AYUDA_DOCUMENTO[tipoDoc];
    if (!REGEX_CORREO.test(correo.trim())) errores.correo = "Ingrese un correo electrónico válido.";
    if (!REGEX_TELEFONO.test(telefono.trim())) {
      errores.telefono = "Ingrese un celular de 9 dígitos (9XXXXXXXX) o un teléfono fijo.";
    }
    if (requisitosIncompletos && !recibirConObservaciones) {
      errores.requisitos = "Para continuar, marque los requisitos recibidos o confirme la recepción con observaciones.";
    }
    return errores;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;

    setErrorEnvio(null);
    const errores = validarFormulario();
    setErroresCampo(errores);
    if (Object.keys(errores).length > 0) return;

    const asuntoFinal = procedimientoSeleccionado
      ? `TUPA ${procedimientoSeleccionado.codigoCorto}: ${procedimientoSeleccionado.nombre} - ${asunto.trim()}`
      : asunto.trim();

    const idTipoTramiteTupa =
      procedimientoSeleccionado?.id &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(procedimientoSeleccionado.id)
        ? procedimientoSeleccionado.id
        : undefined;

    const codigoTupa =
      procedimientoSeleccionado?.codigo ??
      (procedimientoTupa === "NO_TUPA" ? "LIBRE-01" : undefined);

    const requisitosVerificados = (procedimientoSeleccionado?.requisitos ?? []).filter((_, indice) =>
      requisitosRecibidos.has(indice),
    );

    const documento = numeroDoc.trim().toUpperCase();
    const folios = Math.max(1, Math.trunc(Number(cantidadFolios) || 1));

    setEnviando(true);
    try {
      const res = await apiClient.post<VentanillaPresencialResultado>(
        "/api/v1/tramites/ventanilla-presencial",
        {
          tipoPersona,
          tipoDocumentoIdentidad: tipoDoc,
          numeroDocumento: documento,
          datosRemitente: nombre.trim(),
          correo: correo.trim(),
          telefono: telefono.trim(),
          asunto: asuntoFinal,
          tipoDocumentoPresentado: tipoDocumento,
          foliosTotales: folios,
          idTipoTramiteTupa,
          codigoTupa,
          requisitosVerificados,
          requisitosTotales: totalRequisitos,
          recibirConObservaciones: requisitosIncompletos && recibirConObservaciones,
        },
      );

      const serverData = res.data;
      const cargoServer = serverData.cargo;
      const fechaRecepcion = cargoServer?.fechaRecepcion || serverData.fechaRadicacion;
      const fechaEfectoLegal = cargoServer?.fechaEfectoLegal || serverData.fechaEfectoLegal;
      const diferido = serverData.diferidoPorCorte ?? esCorteSuperado;

      const nuevoCargo: CargoOficialTramite = {
        codigoExpediente: cargoServer?.cut || serverData.cut,
        fechaRecepcionIso: fechaRecepcion,
        fechaIngresoFormalIso: fechaEfectoLegal || (diferido ? proximoDiaHabil : fechaRecepcion),
        horaRecepcion: new Date(fechaRecepcion).toLocaleTimeString("es-PE", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          timeZone: "America/Lima",
        }),
        operadorVentanillaNombre:
          cargoServer?.operador?.nombre || usuario?.nombreCompleto || "Operador de Mesa de Partes",
        sedeInstitucional: cargoServer?.sede || SEDE_POR_DEFECTO,
        solicitante: {
          tipoPersona,
          tipoDocumento: tipoDoc,
          numeroDocumento: cargoServer?.numeroDocumento || documento,
          nombreOrazonSocial: nombre.trim(),
          correoElectronico: correo.trim(),
          telefono: telefono.trim(),
        },
        asunto: asuntoFinal,
        documentoPrincipalTipo: tipoDocumento,
        cantidadFolios: cargoServer?.folios ?? folios,
        hashSha256Recepcion: cargoServer?.hashSha256,
        horaCorteAplicada: "16:30",
        radicadoDiaSiguiente: diferido,
        urlSeguimiento: cargoServer?.qrSeguimientoUrl,
      };

      setCargoGenerado(nuevoCargo);
      setModalAbierto(true);
    } catch (error) {
      console.error("[VentanillaPresencial] Error al radicar en ventanilla:", error);
      setErrorEnvio(mensajeDeError(error));
    } finally {
      setEnviando(false);
    }
  }

  function handleNuevoRegistro() {
    setNumeroDoc("");
    setNombre("");
    setCorreo("");
    setTelefono("");
    setProcedimientoTupa("");
    setRequisitosRecibidos(new Set());
    setRecibirConObservaciones(false);
    setTipoDocumento("SOLICITUD");
    setAsunto("");
    setCantidadFolios(1);
    setErroresCampo({});
    setErrorEnvio(null);
    setModalAbierto(false);
  }

  function claseCampo(campo: CampoValidado, base: string) {
    return `${base} ${erroresCampo[campo] ? "border-red-500 focus:border-red-600" : "border-slate-300 focus:border-blue-600"}`;
  }

  return (
    <div className="flex-1 w-full bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="w-full px-4 sm:px-6 lg:px-8 xl:px-12 2xl:px-16 py-4 sm:py-5">
          <nav
            aria-label="Migajas de pan de ventanilla"
            className="mb-3 flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-500"
          >
            <Link to="/" className="hover:text-blue-700 hover:underline transition-colors">Inicio</Link>
            <span className="text-slate-300">/</span>
            <Link to="/tramite" className="hover:text-blue-700 hover:underline transition-colors">Trámite Documentario</Link>
            <span className="text-slate-300">/</span>
            <span aria-current="page" className="font-semibold text-blue-700">Ventanilla Presencial</span>
          </nav>

          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/tramite"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-100 hover:text-blue-700"
              >
                ← Volver a Trámites
              </Link>
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              >
                Volver al inicio
              </Link>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-center">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                  enJornada && !esCorteSuperado
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                    : "bg-amber-50 text-amber-900 border border-amber-300"
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-current" />
                {enJornada && !esCorteSuperado
                  ? "Atención Ordinaria LPAG (< 16:30 hrs)"
                  : "Horario Posterior al Corte (Art. 138 LPAG)"}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                Ventanilla Presencial de Atención al Ciudadano
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-slate-500">
                Digitación de mesa de partes física, asignación de CUT y emisión de ticket con QR institucional.
              </p>
            </div>
          </div>

          {/* Botones de navegación intermodular */}
          <nav
            aria-label="Navegación entre componentes de trámite y despacho"
            className="flex items-center gap-2 overflow-x-auto pt-3 pb-1 mt-4 border-t border-slate-100 scrollbar-none"
          >
            <Link
              to="/ventanilla"
              aria-current="page"
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold bg-blue-700 text-white shadow-xs"
            >
              <span>🏛️ Ventanilla Presencial</span>
            </Link>
            <Link
              to="/tramite"
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold bg-slate-50 text-slate-700 border border-slate-200 hover:bg-blue-50 hover:text-blue-700"
            >
              <span>📝 Mesa de Partes Virtual</span>
            </Link>
            <Link
              to="/consulta"
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold bg-slate-50 text-slate-700 border border-slate-200 hover:bg-blue-50 hover:text-blue-700"
            >
              <span>🔍 Consulta CUT</span>
            </Link>
            <Link
              to="/expedientes"
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold bg-slate-50 text-slate-700 border border-slate-200 hover:bg-blue-50 hover:text-blue-700"
            >
              <span>📂 Bandeja de Expedientes</span>
            </Link>
          </nav>
        </div>
      </header>

      <div className="w-full px-4 sm:px-6 lg:px-8 xl:px-12 2xl:px-16 py-5 sm:py-8">
        {esCorteSuperado && (
          <div
            role="note"
            className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs font-medium text-amber-900 shadow-sm"
          >
            <p className="font-bold">Aviso Legal — Horario de Corte LPAG:</p>
            <p className="mt-0.5">
              Son más de las 16:30 hrs. Los documentos recepcionados se registrarán con la fecha física actual,
              pero surtirán efectos legales a partir de las 08:00 hrs del día hábil siguiente ({proximoDiaHabil}).
            </p>
          </div>
        )}

        {errorEnvio && (
          <div
            role="alert"
            className="mb-6 flex items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 shadow-sm"
          >
            <div>
              <p className="font-bold">No se pudo registrar el trámite</p>
              <p className="mt-0.5">{errorEnvio}</p>
            </div>
            <button
              type="button"
              onClick={() => setErrorEnvio(null)}
              aria-label="Cerrar mensaje de error"
              className="rounded px-2 text-red-700 hover:bg-red-100"
            >
              ✕
            </button>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          aria-busy={enviando}
          className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-3">
            <h2 className="text-lg font-bold text-slate-900">Datos de Recepción en Ventanilla</h2>
            {usuario?.nombreCompleto && (
              <p className="text-xs text-slate-500">
                Operador: <span className="font-semibold text-slate-700">{usuario.nombreCompleto}</span>
              </p>
            )}
          </div>

          {/* Tipo de Persona */}
          <div className="flex gap-4">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="tipoPersona"
                checked={tipoPersona === "NATURAL"}
                onChange={() => {
                  setTipoPersona("NATURAL");
                  setTipoDoc("DNI");
                  setErroresCampo((e) => ({ ...e, numeroDoc: undefined }));
                }}
                className="text-blue-600 focus:ring-blue-500"
              />
              Persona Natural
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="tipoPersona"
                checked={tipoPersona === "JURIDICA"}
                onChange={() => {
                  setTipoPersona("JURIDICA");
                  setTipoDoc("RUC");
                  setErroresCampo((e) => ({ ...e, numeroDoc: undefined }));
                }}
                className="text-blue-600 focus:ring-blue-500"
              />
              Persona Jurídica
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="tipo-doc-select" className="block text-xs font-semibold text-slate-700 mb-1">
                Tipo Documento Identidad *
              </label>
              <select
                id="tipo-doc-select"
                value={tipoDoc}
                onChange={(e) => {
                  setTipoDoc(e.target.value as TipoDocumentoIdentidad);
                  setErroresCampo((errores) => ({ ...errores, numeroDoc: undefined }));
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                {tipoPersona === "NATURAL" ? (
                  <>
                    <option value="DNI">DNI (8 dígitos)</option>
                    <option value="CE">Carné Extranjería (CE)</option>
                  </>
                ) : (
                  <option value="RUC">RUC (11 dígitos)</option>
                )}
              </select>
            </div>

            <div>
              <label htmlFor="num-doc-input" className="block text-xs font-semibold text-slate-700 mb-1">
                Número de Documento *
              </label>
              <input
                id="num-doc-input"
                type="text"
                required
                value={numeroDoc}
                onChange={(e) =>
                  setNumeroDoc(
                    tipoDoc === "CE"
                      ? e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")
                      : e.target.value.replace(/\D/g, ""),
                  )
                }
                inputMode={tipoDoc === "CE" ? "text" : "numeric"}
                maxLength={tipoDoc === "DNI" ? 8 : tipoDoc === "RUC" ? 11 : 12}
                autoComplete="off"
                aria-invalid={Boolean(erroresCampo.numeroDoc)}
                aria-describedby={erroresCampo.numeroDoc ? "num-doc-error" : undefined}
                placeholder={tipoDoc === "DNI" ? "8 dígitos" : tipoDoc === "RUC" ? "11 dígitos" : "9 a 12 caracteres"}
                className={claseCampo("numeroDoc", "w-full rounded-lg border px-3 py-2 text-sm text-slate-800 font-mono focus:outline-none")}
              />
              {erroresCampo.numeroDoc && (
                <p id="num-doc-error" className="mt-1 text-xs font-medium text-red-700">
                  {erroresCampo.numeroDoc}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="nombre-input" className="block text-xs font-semibold text-slate-700 mb-1">
                {tipoPersona === "NATURAL" ? "Apellidos y Nombres *" : "Razón Social *"}
              </label>
              <input
                id="nombre-input"
                type="text"
                required
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="correo-input" className="block text-xs font-semibold text-slate-700 mb-1">
                Correo Electrónico para Notificación *
              </label>
              <input
                id="correo-input"
                type="email"
                required
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                placeholder="ejemplo@correo.com"
                aria-invalid={Boolean(erroresCampo.correo)}
                aria-describedby={erroresCampo.correo ? "correo-error" : undefined}
                className={claseCampo("correo", "w-full rounded-lg border px-3 py-2 text-sm text-slate-800 focus:outline-none")}
              />
              {erroresCampo.correo && (
                <p id="correo-error" className="mt-1 text-xs font-medium text-red-700">
                  {erroresCampo.correo}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="tel-input" className="block text-xs font-semibold text-slate-700 mb-1">
                Teléfono / Celular de Contacto *
              </label>
              <input
                id="tel-input"
                type="tel"
                required
                value={telefono}
                onChange={(e) => setTelefono(e.target.value.replace(/\D/g, ""))}
                inputMode="numeric"
                maxLength={9}
                placeholder="9XXXXXXXX"
                aria-invalid={Boolean(erroresCampo.telefono)}
                aria-describedby={erroresCampo.telefono ? "tel-error" : undefined}
                className={claseCampo("telefono", "w-full rounded-lg border px-3 py-2 text-sm text-slate-800 focus:outline-none")}
              />
              {erroresCampo.telefono && (
                <p id="tel-error" className="mt-1 text-xs font-medium text-red-700">
                  {erroresCampo.telefono}
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="procedimiento-tupa-select" className="block text-xs font-semibold text-slate-700 mb-1">
                Procedimiento TUPA 2026 *
              </label>
              <select
                id="procedimiento-tupa-select"
                required
                value={procedimientoTupa}
                onChange={(e) => {
                  setProcedimientoTupa(e.target.value);
                  setRequisitosRecibidos(new Set());
                  setRecibirConObservaciones(false);
                  setErroresCampo((errores) => ({ ...errores, requisitos: undefined }));
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                <option value="">Seleccione un procedimiento o servicio</option>
                <option value="NO_TUPA">Trámite no TUPA / documentación general</option>
                {catalogo
                  .filter((procedimiento) => procedimiento.esTupa)
                  .map((procedimiento) => (
                    <option key={procedimiento.id} value={procedimiento.codigoCorto}>
                      {procedimiento.codigoCorto} - {procedimiento.nombre}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label htmlFor="tipo-documento-select" className="block text-xs font-semibold text-slate-700 mb-1">
                Tipo de Documento Presentado *
              </label>
              <select
                id="tipo-documento-select"
                value={tipoDocumento}
                onChange={(e) => setTipoDocumento(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                <option value="SOLICITUD">Solicitud Simple / Formato Único</option>
                <option value="OFICIO">Oficio Institucional</option>
                <option value="CARTA">Carta / Carta Notarial</option>
                <option value="EXPEDIENTE_EXTERNO">Expediente Externo</option>
                <option value="INFORME">Informe Técnico</option>
              </select>
            </div>

            <div>
              <label htmlFor="folios-input" className="block text-xs font-semibold text-slate-700 mb-1">
                Cantidad de Folios Físicos *
              </label>
              <input
                id="folios-input"
                type="number"
                min={1}
                max={500}
                required
                value={cantidadFolios}
                onChange={(e) => setCantidadFolios(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {procedimientoSeleccionado && (
            <section
              aria-labelledby="detalle-tupa-heading"
              className="rounded-lg border border-blue-200 bg-blue-50/60 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-blue-200 pb-3">
                <div>
                  <h3 id="detalle-tupa-heading" className="text-sm font-bold text-slate-900">
                    TUPA {procedimientoSeleccionado.codigoCorto || procedimientoSeleccionado.codigo}: {procedimientoSeleccionado.nombre}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">Fuente: TUPA 2026 del IESTP Pasco</p>
                </div>
                {procedimientoSeleccionado.derechoPago && (
                  <p className="max-w-xl text-sm font-semibold text-slate-800">
                    Derecho de pago: {procedimientoSeleccionado.derechoPago}
                  </p>
                )}
              </div>

              {procedimientoSeleccionado.requisitos && (
                <div className="mt-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase text-slate-700">Requisitos documentarios</h4>
                    <span className="text-xs text-slate-600">
                      {requisitosRecibidos.size} de {procedimientoSeleccionado.requisitos.length} verificados
                    </span>
                  </div>
                  <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {procedimientoSeleccionado.requisitos.map((requisito, index) => (
                      <li key={`${procedimientoSeleccionado.id}-${index}`}>
                        <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
                          <input
                            type="checkbox"
                            checked={requisitosRecibidos.has(index)}
                            onChange={(event) => {
                              setRequisitosRecibidos((actuales) => {
                                const siguientes = new Set(actuales);
                                if (event.target.checked) siguientes.add(index);
                                else siguientes.delete(index);
                                return siguientes;
                              });
                            }}
                            className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                          />
                          <span>{requisito}</span>
                        </label>
                      </li>
                    ))}
                  </ul>

                  {requisitosIncompletos && (
                    <div
                      className={`mt-3 rounded-lg border p-3 text-xs ${
                        erroresCampo.requisitos
                          ? "border-red-300 bg-red-50 text-red-900"
                          : "border-amber-300 bg-amber-50 text-amber-900"
                      }`}
                    >
                      <p className="font-semibold">
                        Faltan {totalRequisitos - requisitosRecibidos.size} requisito(s) por verificar.
                      </p>
                      <label className="mt-2 flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          checked={recibirConObservaciones}
                          onChange={(event) => {
                            setRecibirConObservaciones(event.target.checked);
                            setErroresCampo((errores) => ({ ...errores, requisitos: undefined }));
                          }}
                          className="mt-0.5 rounded border-slate-300 text-amber-700 focus:ring-amber-600"
                        />
                        <span>
                          Recibir con observaciones: se informó al administrado que tiene 2 días hábiles para
                          subsanar (Art. 136 TUO Ley 27444).
                        </span>
                      </label>
                      {erroresCampo.requisitos && (
                        <p role="alert" className="mt-2 font-medium">{erroresCampo.requisitos}</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {procedimientoSeleccionado.detalleTarifas && (
                <div className="mt-3">
                  <h4 className="mb-2 text-xs font-bold uppercase text-slate-700">Servicios y tarifas</h4>
                  <ul className="grid gap-1 text-sm text-slate-700 sm:grid-cols-2">
                    {procedimientoSeleccionado.detalleTarifas.map((tarifa) => (
                      <li key={tarifa}>{tarifa}</li>
                    ))}
                  </ul>
                </div>
              )}

              {(procedimientoSeleccionado.dependencia || procedimientoSeleccionado.autoridad || procedimientoSeleccionado.tiempoMaximo) && (
                <dl className="mt-3 grid gap-2 border-t border-blue-200 pt-3 text-xs sm:grid-cols-3">
                  {procedimientoSeleccionado.dependencia && (
                    <div><dt className="font-bold text-slate-700">Dependencia</dt><dd className="mt-0.5 text-slate-600">{procedimientoSeleccionado.dependencia}</dd></div>
                  )}
                  {procedimientoSeleccionado.autoridad && (
                    <div><dt className="font-bold text-slate-700">Autoridad</dt><dd className="mt-0.5 text-slate-600">{procedimientoSeleccionado.autoridad}</dd></div>
                  )}
                  {procedimientoSeleccionado.tiempoMaximo && (
                    <div><dt className="font-bold text-slate-700">Tiempo máximo</dt><dd className="mt-0.5 text-slate-600">{procedimientoSeleccionado.tiempoMaximo}</dd></div>
                  )}
                </dl>
              )}
              {procedimientoSeleccionado.nota && (
                <p className="mt-3 text-xs text-slate-600">{procedimientoSeleccionado.nota}</p>
              )}
            </section>
          )}

          <div>
            <label htmlFor="asunto-input" className="block text-xs font-semibold text-slate-700 mb-1">
              Asunto / Petitorio Concreto *
            </label>
            <textarea
              id="asunto-input"
              rows={3}
              required
              value={asunto}
              onChange={(e) => setAsunto(e.target.value)}
              minLength={5}
              maxLength={400}
              placeholder="Describa brevemente el petitorio del administrado..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={handleNuevoRegistro}
              disabled={enviando}
              className="w-full sm:w-auto rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition text-center"
            >
              Limpiar Campos
            </button>
            <button
              type="submit"
              disabled={enviando}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-blue-800 transition text-center disabled:cursor-not-allowed disabled:opacity-60"
            >
              {enviando ? "Registrando…" : "✓ Registrar y Emitir Cargo CUT"}
            </button>
          </div>
        </form>
      </div>

      {cargoGenerado && (
        <CargoDigitalModal
          isOpen={modalAbierto}
          onClose={() => setModalAbierto(false)}
          cargo={cargoGenerado}
        />
      )}
    </div>
  );
}
