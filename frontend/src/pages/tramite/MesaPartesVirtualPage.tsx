import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AlertCircle, CheckCircle2, Download, FolderOpen, SearchCheck } from "lucide-react";
import CargoDigitalModal from "../../components/tramite/CargoDigitalModal";
import { PROCEDIMIENTOS_TUPA_2026 } from "../../data/tupaPasco2026";
import { useHorarioCorte } from "../../hooks/useHorarioCorte";
import type { CargoOficialTramite } from "../../types/cargoOficial";
import { apiClient } from "@/api/client";
import { formatearErrorApi } from "../../utils/formatearErrorApi";
import { resolverUrlConsulta } from "../../utils/urlPublica";

const TAMANO_MAXIMO_PDF_BYTES = 20 * 1024 * 1024;
const FORMATO_HORA_OFICIAL = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

interface TramiteTupa {
  id: string;
  codigo: string;
  denominacion: string;
  descripcion?: string | null;
  unidadOrganica?: string | null;
  plazoDias?: number | null;
  silencioAdministrativo?: string | null;
  baseLegal?: string | null;
}

interface PerfilUsuario {
  idPersona?: string;
  documento?: string;
}

interface RespuestaRadicacion {
  expedienteId: string;
  cut: string;
  anioFiscal: number;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  fechaLimite: string;
  diferidoPorCorte: boolean;
  totalFolios: number;
  tipoTramite: {
    codigo: string;
    denominacion: string;
    unidadOrganica: string;
    plazoDias: number;
  };
  areaResponsable: string;
  plazoDias: number;
  cargoDigital: {
    codigo: string;
    hashSha256: string;
    qrContenido: string;
    emitidoEn: string;
  };
  casilla?: { estado: "VINCULADA" | "PENDIENTE_VINCULACION" };
  mensajeLegal: string;
}

async function calcularSha256(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export default function MesaPartesVirtualPage() {
  const queryClient = useQueryClient();
  const {
    isAfterCutoff,
    requiresProjection,
    legalDate,
    serverTime,
    technicalTimestamp,
    isClockSynchronized,
    isClockSyncUnavailable,
  } = useHorarioCorte();
  const esCorteSuperado = isAfterCutoff || requiresProjection;
  const proximoDiaHabil = legalDate;
  const horaOficialRegistro = isClockSynchronized
    ? FORMATO_HORA_OFICIAL.format(serverTime)
    : isClockSyncUnavailable
      ? "No disponible"
      : "Sincronizando…";

  const [solicitante, setSolicitante] = useState("");
  const [asunto, setAsunto] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [estadoCarga, setEstadoCarga] = useState("Pendiente de archivo");
  const [resultado, setResultado] = useState("Pendiente");
  const [sha256Hash, setSha256Hash] = useState("---");
  const [timestampTecnico, setTimestampTecnico] = useState("---");
  const [timestampLegal, setTimestampLegal] = useState("---");
  const [idPersona, setIdPersona] = useState("");
  const [documento, setDocumento] = useState("");
  const [correo, setCorreo] = useState("");
  const [tramites, setTramites] = useState<TramiteTupa[]>([]);
  const [idTipoTramite, setIdTipoTramite] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fechaLimite, setFechaLimite] = useState("---");
  const [cargoGenerado, setCargoGenerado] = useState<CargoOficialTramite | null>(null);
  const [modalAbierto, setModalAbierto] = useState(false);
  const [confirmacionAbierta, setConfirmacionAbierta] = useState(false);
  const [registrando, setRegistrando] = useState(false);
  const [estadoCasilla, setEstadoCasilla] = useState<"VINCULADA" | "PENDIENTE_VINCULACION" | null>(null);

  const esExitoso = resultado.includes("exitosamente") || estadoCarga.includes("Completado");
  const tramiteSeleccionado = tramites.find((tramite) => tramite.id === idTipoTramite);
  const requisitosTupa = useMemo(() => {
    if (!tramiteSeleccionado) return [];
    const codigoLocal = tramiteSeleccionado.codigo.replace(/^TUPA-?/i, "");
    return (
      PROCEDIMIENTOS_TUPA_2026.find((procedimiento) => procedimiento.codigo === codigoLocal)
        ?.requisitos ?? []
    );
  }, [tramiteSeleccionado]);

  useEffect(() => {
    void (async () => {
      try {
        const [perfil, catalogo] = await Promise.all([
          apiClient.get<PerfilUsuario>("/api/v1/auth/me"),
          apiClient.get<TramiteTupa[]>("/api/v1/tramites/tipos"),
        ]);
        setIdPersona(perfil.data.idPersona ?? "");
        setDocumento(perfil.data.documento ?? "");
        setTramites(catalogo.data);
        if (catalogo.data.length > 0) setIdTipoTramite(catalogo.data[0].id);
      } catch {
        setError("Inicie sesión para radicar un trámite con su identidad institucional.");
      }
    })();
  }, []);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== "application/pdf") {
      setError("El documento debe ser un archivo PDF.");
      return;
    }
    if (file.size > TAMANO_MAXIMO_PDF_BYTES) {
      setError("El documento no puede superar los 20 MiB.");
      return;
    }
    try {
      setError(null);
      setArchivo(file);
      setSha256Hash(await calcularSha256(file));
      setEstadoCarga(`Archivo listo: ${file.name}`);
    } catch {
      setError("No fue posible calcular el hash SHA-256 del documento.");
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (registrando) return;
    setError(null);

    if (solicitante.trim().length < 2) {
      setError("Ingrese el nombre del solicitante (al menos 2 caracteres).");
      return;
    }
    if (!correo.trim()) {
      setError("Ingrese un correo para recibir las notificaciones.");
      return;
    }
    const campoCorreo = e.currentTarget.querySelector<HTMLInputElement>("#correo-notificaciones");
    if (!campoCorreo?.validity.valid) {
      setError("Ingrese un correo electrónico válido para las notificaciones.");
      return;
    }
    if (!idTipoTramite || !tramiteSeleccionado) {
      setError("Seleccione un procedimiento TUPA.");
      return;
    }
    if (!asunto.trim()) {
      setError("Ingrese el asunto o petitorio del trámite.");
      return;
    }
    if (asunto.trim().length < 10) {
      setError("El asunto debe tener al menos 10 caracteres, sin contar espacios al inicio o al final.");
      return;
    }
    if (!archivo || archivo.type !== "application/pdf") {
      setError("Adjunte el documento principal en formato PDF para registrar el trámite.");
      return;
    }
    if (archivo.size > TAMANO_MAXIMO_PDF_BYTES) {
      setError("El documento no puede superar los 20 MiB.");
      return;
    }
    if (!/^[0-9a-f]{64}$/i.test(sha256Hash)) {
      setError("No fue posible verificar el hash SHA-256 del documento PDF.");
      return;
    }
    if (!idPersona) {
      setError("No se pudo verificar la sesión institucional. Inicie sesión nuevamente.");
      return;
    }

    setConfirmacionAbierta(true);
  }

  async function handleConfirmarRegistro() {
    if (registrando) return;
    setConfirmacionAbierta(false);
    setError(null);
    setCargoGenerado(null);
    setModalAbierto(false);
    setFechaLimite("---");
    const archivoRegistro = archivo;
    if (!archivoRegistro) {
      setError("Adjunte el documento principal en formato PDF para registrar el trámite.");
      return;
    }

    try {
      setRegistrando(true);
      setEstadoCarga("Solicitando URL prefirmada...");
      setResultado("Procesando radicación...");
      const { data: presign } = await apiClient.post<{
        uploadUrl: string;
        s3Key: string;
      }>("/api/v1/storage/presigned-url", {
        nombreArchivo: archivoRegistro.name,
        tamanoBytes: archivoRegistro.size,
        mimeType: "application/pdf",
        sha256Hash: sha256Hash,
      });

      setEstadoCarga("Transmitiendo documento...");
      await apiClient.put(
        "/api/v1/storage/upload-binario",
        archivoRegistro,
        {
          params: { s3Key: presign.s3Key },
          headers: {
            "Content-Type": "application/pdf",
            "X-SHA256": sha256Hash,
          },
          timeout: 60_000,
        },
      );

      setEstadoCarga("Radicando en el sistema...");
      const { data } = await apiClient.post<RespuestaRadicacion>("/api/v1/tramites/radicacion-virtual", {
        asunto: asunto.trim(),
        idTipoTramiteTupa: idTipoTramite,
        idPersona,
        nombreSolicitante: solicitante,
        correo,
        totalFolios: 1,
        documentos: [
          {
            nombreArchivo: archivoRegistro.name,
            contentType: "application/pdf",
            tamanoBytes: archivoRegistro.size,
            hashSha256: sha256Hash,
            storagePath: presign.s3Key,
          },
        ],
      });

      setEstadoCarga("Completado");
      setResultado(`Radicado exitosamente con CUT ${data.cut}`);
      setTimestampTecnico(data.fechaEnvioReal);
      setTimestampLegal(data.fechaRadicacionLegal);
      setFechaLimite(data.fechaLimite);

      const fechaRecepcion = data.fechaEnvioReal;
      const nuevoCargo: CargoOficialTramite = {
        codigoExpediente: data.cut,
        codigoCargo: data.cargoDigital.codigo,
        fechaRecepcionIso: fechaRecepcion,
        fechaIngresoFormalIso: data.fechaRadicacionLegal,
        fechaLimiteIso: data.fechaLimite,
        horaRecepcion: new Date(fechaRecepcion).toLocaleString("es-PE", {
          dateStyle: "short",
          timeStyle: "medium",
        }),
        operadorVentanillaNombre: "Mesa de Partes Virtual (24x7)",
        sedeInstitucional: "Sede Central - Jr. Tarapacá N° 645, Pucallpa",
        solicitante: {
          tipoPersona: "NATURAL",
          tipoDocumento: "DNI",
          numeroDocumento: documento,
          nombreOrazonSocial: solicitante,
          correoElectronico: correo,
          telefono: "",
        },
        asunto,
        documentoPrincipalTipo: "SOLICITUD DIGITAL",
        cantidadFolios: data.totalFolios,
        hashSha256Recepcion: data.cargoDigital.hashSha256,
        horaCorteAplicada: "16:30",
        radicadoDiaSiguiente: data.diferidoPorCorte,
        urlSeguimiento: resolverUrlConsulta(data.cut),
        tipoTramite: data.tipoTramite.denominacion,
        areaResponsable: data.areaResponsable,
      };

      setCargoGenerado(nuevoCargo);
      setEstadoCasilla(data.casilla?.estado ?? "VINCULADA");
      setModalAbierto(true);
      void queryClient.invalidateQueries({ queryKey: ["expedientes"] });
      void queryClient.invalidateQueries({ queryKey: ["casilla"] });
    } catch (err) {
      setEstadoCarga("Error en la transferencia");
      setResultado("Fallido");
      setError(formatearErrorApi(err, "No fue posible radicar el trámite."));
    } finally {
      setRegistrando(false);
    }
  }

  return (
    <main className="min-h-screen w-full bg-gradient-to-br from-sky-200 via-sky-300 to-sky-400 text-slate-800 pb-12 px-4 sm:px-6 lg:px-8">
      {/* Cabecera de ancho completo */}
      <header className="border-b border-sky-300/60 bg-sky-100/40 backdrop-blur-md shadow-sm -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-5 mb-8">
        <div className="max-w-7xl mx-auto">
          <nav className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-700">
            <Link to="/" className="hover:text-blue-700">Inicio</Link>
            <span>/</span>
            <Link to="/tramite" className="hover:text-blue-700">Trámite Documentario</Link>
            <span>/</span>
            <span className="text-slate-900 font-semibold">Mesa de Partes Virtual</span>
          </nav>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="inline-block rounded bg-blue-100/80 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-blue-900 border border-blue-300 mb-1">
                SIGD · Módulo 01 Institucional
              </span>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Mesa de Partes Virtual
              </h1>
              <p className="mt-1 text-sm text-slate-700">
                Plataforma oficial para la recepción segura de documentos y control de horario legal LPAG.
              </p>
            </div>
            <Link
              to="/"
              className="rounded-lg bg-white/90 px-4 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-white border border-slate-300 transition"
            >
              ← Volver al inicio
            </Link>
          </div>
        </div>
      </header>

      {/* Contenedor principal de ancho fluido */}
      <div className="max-w-7xl mx-auto space-y-6">
        {error && (
          <div role="alert" aria-live="assertive" className="flex items-start gap-3 whitespace-pre-line rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 shadow-sm">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
            <div>
              <p className="font-bold">No se pudo validar o registrar el trámite</p>
              <p className="mt-1 font-medium">{error}</p>
            </div>
          </div>
        )}

        <div className="rounded-xl border border-sky-300/60 bg-white/90 p-4 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-md">
          <p>
            <strong className="text-blue-900">Nota técnica:</strong> El hash SHA-256 se calcula sobre el PDF real y la transmisión usa una URL prefirmada del repositorio institucional.
          </p>
        </div>

        <form noValidate onSubmit={handleSubmit} className="grid gap-6 md:grid-cols-2">
          {/* SECCIÓN 1: DATOS DEL TRÁMITE */}
          <div className="space-y-4 rounded-2xl border border-sky-300/60 bg-white/90 p-6 shadow-lg backdrop-blur-md md:col-span-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-blue-900 border-b border-sky-100 pb-2">
              1. Datos del Solicitante y Trámite
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="solicitante" className="block text-xs font-semibold text-slate-700 mb-1">Solicitante *</label>
                <input
                  id="solicitante"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={solicitante}
                  onChange={(e) => setSolicitante(e.target.value)}
                  placeholder="Nombres y Apellidos del administrado"
                  className="w-full rounded-lg border border-slate-300 bg-slate-50/50 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 focus:outline-none transition"
                />
              </div>
              <div>
                <label htmlFor="correo-notificaciones" className="block text-xs font-semibold text-slate-700 mb-1">Correo para notificaciones *</label>
                <input
                  id="correo-notificaciones"
                  type="email"
                  required
                  maxLength={150}
                  value={correo}
                  onChange={(e) => setCorreo(e.target.value)}
                  placeholder="correo@ejemplo.com"
                  className="w-full rounded-lg border border-slate-300 bg-slate-50/50 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 focus:outline-none transition"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Procedimiento TUPA *</label>
                <select
                  required
                  value={idTipoTramite}
                  onChange={(e) => setIdTipoTramite(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50/50 px-3 py-2 text-sm text-slate-800"
                >
                  {tramites.map((tramite) => (
                    <option key={tramite.id} value={tramite.id}>
                      {tramite.codigo} — {tramite.denominacion}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Asunto / Petitorio *</label>
                <input
                  type="text"
                  required
                  minLength={10}
                  maxLength={500}
                  value={asunto}
                  onChange={(e) => setAsunto(e.target.value)}
                  placeholder="Descripción detallada del trámite"
                  className="w-full rounded-lg border border-slate-300 bg-slate-50/50 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 focus:outline-none transition"
                />
              </div>
            </div>

            {tramiteSeleccionado && (
              <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-xs">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-blue-700 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                    {tramiteSeleccionado.codigo}
                  </span>
                  <span className="font-bold text-slate-900">
                    {tramiteSeleccionado.denominacion}
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-sky-200 bg-white/80 p-2.5">
                    <span className="block text-[10px] font-bold uppercase text-slate-400">
                      Área responsable
                    </span>
                    <span className="font-medium text-slate-800">
                      {tramiteSeleccionado.unidadOrganica ?? "Mesa de Partes"}
                    </span>
                  </div>
                  <div className="rounded-lg border border-sky-200 bg-white/80 p-2.5">
                    <span className="block text-[10px] font-bold uppercase text-slate-400">
                      Plazo TUPA
                    </span>
                    <span className="font-medium text-slate-800">
                      {tramiteSeleccionado.plazoDias ?? 30} días hábiles
                    </span>
                  </div>
                  <div className="rounded-lg border border-sky-200 bg-white/80 p-2.5">
                    <span className="block text-[10px] font-bold uppercase text-slate-400">
                      Silencio administrativo
                    </span>
                    <span className="font-medium text-slate-800">
                      {tramiteSeleccionado.silencioAdministrativo ?? "No aplica"}
                    </span>
                  </div>
                </div>
                {requisitosTupa.length > 0 && (
                  <div className="mt-3">
                    <p className="font-bold text-slate-700">Requisitos referenciales</p>
                    <ul className="mt-1 grid gap-1 sm:grid-cols-2">
                      {requisitosTupa.map((requisito) => (
                        <li
                          key={requisito}
                          className="flex items-start gap-1.5 rounded bg-white/70 px-2 py-1 text-[11px] text-slate-600"
                        >
                          <span className="mt-0.5 text-emerald-600">✓</span>
                          {requisito}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* SECCIÓN 2: CARGA DOCUMENTARIA */}
          <div className="space-y-4 rounded-2xl border border-sky-300/60 bg-white/90 p-6 shadow-lg backdrop-blur-md">
            <h2 className="text-xs font-bold uppercase tracking-wider text-blue-900 border-b border-sky-100 pb-2">
              2. Carga Documentaria (PDF)
            </h2>

            <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-sky-300 bg-sky-50/40 p-6 text-center cursor-pointer hover:bg-sky-50/80 transition">
              <span className="text-xs font-semibold text-slate-700">
                {archivo ? `Archivo seleccionado: ${archivo.name}` : "Haga clic para adjuntar archivo PDF"}
              </span>
              <span className="mt-1 text-[11px] text-slate-500">Documento principal firmado digitalmente (Máx. 20 MiB)</span>
              <input type="file" accept=".pdf" required onChange={handleFileChange} className="hidden" />
            </label>

            <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 font-medium">
              <div className="flex items-center gap-1.5 bg-slate-50/80 p-2 rounded border border-slate-200">Validación MIME real</div>
              <div className="flex items-center gap-1.5 bg-slate-50/80 p-2 rounded border border-slate-200">Hash SHA-256 real</div>
              <div className="flex items-center gap-1.5 bg-slate-50/80 p-2 rounded border border-slate-200">URL PUT prefirmada</div>
              <div className="flex items-center gap-1.5 bg-slate-50/80 p-2 rounded border border-slate-200">Radicación con CUT</div>
            </div>
          </div>

          {/* SECCIÓN 3: CONTROL DE HORARIO LPAG */}
          <div className="space-y-4 rounded-2xl border border-sky-300/60 bg-white/90 p-6 shadow-lg backdrop-blur-md">
            <h2 className="text-xs font-bold uppercase tracking-wider text-blue-900 border-b border-sky-100 pb-2">
              3. Control de Horario LPAG
            </h2>
            <p className="text-xs text-slate-600">
              El servidor aplica el horario oficial de America/Lima y proyecta la fecha legal cuando supera la corte de las 16:30.
            </p>

            <aside
              role="note"
              aria-label="Hora oficial de registro y regla de corte"
              className="rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2.5 text-xs text-slate-700"
            >
              <p>
                <span className="font-semibold">Hora oficial de registro:</span>{" "}
                {isClockSynchronized ? (
                  <time dateTime={technicalTimestamp}>{horaOficialRegistro}</time>
                ) : horaOficialRegistro}
                {" "}h (America/Lima)
              </p>
              <p className="mt-1">
                Las solicitudes enviadas después de las 16:30 se consideran recibidas a las 08:00 del siguiente día hábil.
              </p>
            </aside>

            {esCorteSuperado && (
              <div className="rounded-lg border border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-900 shadow-sm">
                <p className="font-bold">Aviso legal de recepción:</p>
                <p className="mt-0.5">
                  Las solicitudes presentadas posterior al horario de corte se consideran ingresadas a las 08:00 hrs del día hábil siguiente (<strong className="font-mono">{proximoDiaHabil}</strong>).
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-xs text-slate-700">
              <div className="bg-slate-50/80 p-2.5 rounded border border-slate-200">
                <span className="block font-bold text-[10px] text-slate-400 uppercase">Condición</span>
                <span className="font-medium">{esCorteSuperado ? "Fuera de jornada" : "Jornada ordinaria"}</span>
              </div>
              <div className="bg-slate-50/80 p-2.5 rounded border border-slate-200">
                <span className="block font-bold text-[10px] text-slate-400 uppercase">Efecto legal</span>
                <span className="font-mono font-medium">{proximoDiaHabil}</span>
              </div>
            </div>
          </div>

          {/* BOTÓN DE ACCIÓN INSTITUCIONAL */}
          <div className="md:col-span-2 flex justify-end pt-2">
            <button
              type="submit"
              disabled={registrando}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-6 py-2.5 text-xs font-bold text-white shadow-md transition hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:ring-offset-2 disabled:cursor-wait disabled:opacity-60"
            >
              {registrando ? "Registrando trámite..." : "✓ Iniciar Carga Segura y Registrar Trámite"}
            </button>
          </div>
        </form>

        {/* SECCIÓN 4: RESULTADO DE RADICACIÓN (TODOS VERDES CUANDO ES EXITOSO) */}
        <div className="space-y-4 rounded-2xl border border-sky-300/60 bg-white/90 p-6 shadow-lg backdrop-blur-md">
          <h2 className="text-xs font-bold uppercase tracking-wider text-blue-900 border-b border-sky-100 pb-2">
            4. Resultado Institucional de Radicación
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            {/* Estado de Transmisión */}
            <div className={`p-3 rounded-lg border transition-colors ${esExitoso ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-medium shadow-sm" : "bg-slate-50/80 border-slate-200 text-slate-800"}`}>
              <span className={`block font-bold uppercase text-[10px] ${esExitoso ? "text-emerald-700" : "text-slate-400"}`}>Estado de Transmisión</span>
              <span className="font-semibold">{estadoCarga}</span>
            </div>

            {/* Resultado de Radicación */}
            <div className={`p-3 rounded-lg border transition-colors ${esExitoso ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-medium shadow-sm" : "bg-slate-50/80 border-slate-200 text-slate-800"}`}>
              <span className={`block font-bold uppercase text-[10px] ${esExitoso ? "text-emerald-700" : "text-slate-400"}`}>Resultado de Radicación</span>
              <span className="font-semibold">{resultado}</span>
            </div>

            {/* Timestamp Técnico */}
            <div className={`p-3 rounded-lg border transition-colors ${esExitoso ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-medium shadow-sm" : "bg-slate-50/80 border-slate-200 text-slate-800"}`}>
              <span className={`block font-bold uppercase text-[10px] ${esExitoso ? "text-emerald-700" : "text-slate-400"}`}>Timestamp Técnico</span>
              <span className="font-mono text-[11px]">{timestampTecnico}</span>
            </div>

            {/* Timestamp Legal (LPAG) */}
            <div className={`p-3 rounded-lg border transition-colors ${esExitoso ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-medium shadow-sm" : "bg-slate-50/80 border-slate-200 text-slate-800"}`}>
              <span className={`block font-bold uppercase text-[10px] ${esExitoso ? "text-emerald-700" : "text-slate-400"}`}>Timestamp Legal (LPAG)</span>
              <span className="font-mono text-[11px]">{timestampLegal}</span>
            </div>

            <div className={`p-3 rounded-lg border transition-colors ${esExitoso ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-medium shadow-sm" : "bg-slate-50/80 border-slate-200 text-slate-800"}`}>
              <span className={`block font-bold uppercase text-[10px] ${esExitoso ? "text-emerald-700" : "text-slate-400"}`}>Fecha límite de atención</span>
              <span className="font-mono text-[11px]">
                {fechaLimite === "---" ? "---" : new Date(fechaLimite).toLocaleDateString("es-PE")}
              </span>
            </div>

            {/* Solicitante Registrado */}
            <div className={`p-3 rounded-lg border transition-colors ${esExitoso ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-medium shadow-sm" : "bg-slate-50/80 border-slate-200 text-slate-800"}`}>
              <span className={`block font-bold uppercase text-[10px] ${esExitoso ? "text-emerald-700" : "text-slate-400"}`}>Solicitante Registrado</span>
              <span className="font-medium">{solicitante || "---"}</span>
            </div>

            {/* Asunto Declarado */}
            <div className={`p-3 rounded-lg border transition-colors ${esExitoso ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-medium shadow-sm" : "bg-slate-50/80 border-slate-200 text-slate-800"}`}>
              <span className={`block font-bold uppercase text-[10px] ${esExitoso ? "text-emerald-700" : "text-slate-400"}`}>Asunto Declarado</span>
              <span className="font-medium">{asunto || "---"}</span>
            </div>

            {/* Hash SHA-256 */}
            <div className={`sm:col-span-2 p-3 rounded-lg border transition-colors ${esExitoso ? "bg-emerald-50 border-emerald-300 text-emerald-900 font-medium shadow-sm" : "bg-slate-50/80 border-slate-200 text-slate-800"}`}>
              <span className={`block font-bold uppercase text-[10px] ${esExitoso ? "text-emerald-700" : "text-slate-400"}`}>Hash SHA-256 (Verificación Íntegra)</span>
              <span className="font-mono text-[11px] break-all">{sha256Hash}</span>
            </div>
          </div>

          {esExitoso && cargoGenerado && (
            <section role="status" className="space-y-4 rounded-2xl border border-emerald-200 bg-gradient-to-br from-white to-emerald-50 p-5 shadow-lg shadow-emerald-950/5">
              <div className="flex items-start gap-3">
                <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-emerald-950">Trámite registrado correctamente</p>
                  <p className="mt-1 font-mono text-sm font-bold text-slate-800">{cargoGenerado.codigoExpediente}</p>
                  {cargoGenerado.codigoCargo && <p className="mt-0.5 text-xs font-medium text-slate-600">Cargo digital: {cargoGenerado.codigoCargo}</p>}
                  {estadoCasilla === "PENDIENTE_VINCULACION" && (
                    <p className="mt-2 text-xs text-amber-800">El cargo quedó en Casilla pendiente de vinculación. Inicie sesión con la cuenta del mismo administrado para verlo.</p>
                  )}
                  {estadoCasilla === "VINCULADA" && <p className="mt-2 text-xs text-emerald-800">Notificación depositada en Casilla Electrónica.</p>}
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <button type="button" onClick={() => setModalAbierto(true)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-3 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-2">
                  <Download aria-hidden="true" className="h-4 w-4" /> Descargar/Imprimir Cargo
                </button>
                <Link to={`/expedientes?buscar=${encodeURIComponent(cargoGenerado.codigoExpediente)}`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-center text-xs font-semibold text-slate-800 shadow-sm transition hover:border-blue-400 hover:bg-blue-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2">
                  <FolderOpen aria-hidden="true" className="h-4 w-4 text-blue-700" /> Ver en Bandeja de Expedientes
                </Link>
                <Link to={`/consulta/${encodeURIComponent(cargoGenerado.codigoExpediente)}`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-center text-xs font-semibold text-slate-800 shadow-sm transition hover:border-indigo-400 hover:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2">
                  <SearchCheck aria-hidden="true" className="h-4 w-4 text-indigo-700" /> Rastrear en Consulta Pública (CUT)
                </Link>
              </div>
            </section>
          )}

          <p className="text-[11px] text-slate-600 pt-2 border-t border-sky-100">
            Validación automatizada del sistema. Suite de pruebas configurada en <code className="bg-sky-100 px-1 py-0.5 rounded text-blue-900 font-mono">tests/unit</code> y <code className="bg-sky-100 px-1 py-0.5 rounded text-blue-900 font-mono">tests/integration/m2</code>.
          </p>
        </div>
      </div>

      {cargoGenerado && (
        <CargoDigitalModal
          isOpen={modalAbierto}
          onClose={() => setModalAbierto(false)}
          cargo={cargoGenerado}
        />
      )}

      {confirmacionAbierta && (
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirmacion-registro-titulo"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[92vw] max-w-md rounded-2xl border border-blue-400/30 bg-slate-950 p-4 text-slate-100 shadow-[0_20px_60px_rgba(2,6,23,0.6)]"
        >
          <h2 id="confirmacion-registro-titulo" className="text-base font-bold text-white">
            Confirmar registro de trámite
          </h2>
          <p className="mt-2 text-sm text-slate-300">
            Revisa el procedimiento TUPA y el PDF seleccionado antes de continuar.
          </p>
          <dl className="mt-3 space-y-2 rounded-xl border border-slate-700 bg-slate-900/80 p-3 text-sm">
            <div>
              <dt className="font-semibold text-slate-400">Procedimiento TUPA</dt>
              <dd className="break-words text-slate-100">
                {tramiteSeleccionado
                  ? `${tramiteSeleccionado.codigo} — ${tramiteSeleccionado.denominacion}`
                  : "No seleccionado"}
              </dd>
            </div>
            {archivo && (
              <div>
                <dt className="font-semibold text-slate-400">Archivo PDF</dt>
                <dd className="break-all text-slate-100">{archivo.name}</dd>
              </div>
            )}
          </dl>
          <div className="mt-4 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setConfirmacionAbierta(false)}
              className="rounded-lg border border-slate-600 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-2 focus:ring-offset-slate-950"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmarRegistro()}
              className="rounded-lg border border-blue-400/40 bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-2 focus:ring-offset-slate-950"
            >
              Registrar
            </button>
          </div>
        </section>
      )}

    </main>
  );
}