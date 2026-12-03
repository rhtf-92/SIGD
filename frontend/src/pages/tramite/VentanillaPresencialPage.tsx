import { useState, type FormEvent } from "react";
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

interface RespuestaVentanilla {
  expedienteId: string;
  solicitanteId: string;
  cut: string;
  fechaRadicacion: string;
  fechaLimite: string;
  tipoTramite: {
    codigo: string;
    denominacion: string;
    unidadOrganica: string;
    plazoDias: number;
  } | null;
  cargo: {
    codigo: string;
    cut: string;
    remitente: string;
    dni: string;
    asunto: string;
    folios: number;
    fechaRecepcion: string;
    fechaLimite: string;
    hashSha256: string;
    qrSeguimientoUrl: string;
  };
  casilla?: { estado: "VINCULADA" | "PENDIENTE_VINCULACION" };
}

export default function VentanillaPresencialPage() {
  const queryClient = useQueryClient();
  const { isAfterCutoff, requiresProjection, legalDate } = useHorarioCorte();
  const esCorteSuperado = isAfterCutoff || requiresProjection;
  const proximoDiaHabil = legalDate;

  const [tipoPersona, setTipoPersona] = useState<"NATURAL" | "JURIDICA">("NATURAL");
  const [tipoDoc, setTipoDoc] = useState<"DNI" | "RUC" | "CE">("DNI");
  const [numeroDoc, setNumeroDoc] = useState("");
  const [nombre, setNombre] = useState("");
  const [correo, setCorreo] = useState("");
  const [telefono, setTelefono] = useState("");
  const [procedimientoTupa, setProcedimientoTupa] = useState("");
  const [tipoDocumento, setTipoDocumento] = useState("SOLICITUD");
  const [asunto, setAsunto] = useState("");
  const [cantidadFolios, setCantidadFolios] = useState(1);
  const [cargoGenerado, setCargoGenerado] = useState<CargoOficialTramite | null>(null);
  const [modalAbierto, setModalAbierto] = useState(false);
  const [confirmacionAbierta, setConfirmacionAbierta] = useState(false);
  const [error, setError] = useState("");
  const [registrando, setRegistrando] = useState(false);
  const [estadoCasilla, setEstadoCasilla] = useState<"VINCULADA" | "PENDIENTE_VINCULACION" | null>(null);

  const procedimientoSeleccionado = PROCEDIMIENTOS_TUPA_2026.find(
    (procedimiento) => procedimiento.codigo === procedimientoTupa,
  );

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (registrando) return;
    setError("");

    const asuntoFinal = asunto.trim();

    if (!numeroDoc.trim()) {
      setError("Ingrese el número de documento del administrado.");
      return;
    }
    if (tipoDoc === "DNI" && !/^\d{8}$/.test(numeroDoc.trim())) {
      setError("El DNI debe tener exactamente 8 dígitos.");
      return;
    }
    if (tipoDoc === "RUC" && !/^\d{11}$/.test(numeroDoc.trim())) {
      setError("El RUC debe tener exactamente 11 dígitos.");
      return;
    }
    if (nombre.trim().length < 3) {
      setError("Ingrese el nombre o razón social (al menos 3 caracteres).");
      return;
    }
    if (!correo.trim()) {
      setError("Ingrese un correo electrónico para las notificaciones.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) {
      setError("Ingrese un correo electrónico válido.");
      return;
    }
    if (!telefono.trim()) {
      setError("Ingrese un teléfono o celular de contacto.");
      return;
    }
    if (!procedimientoTupa) {
      setError("Seleccione un procedimiento TUPA o documentación general.");
      return;
    }
    if (!Number.isInteger(cantidadFolios) || cantidadFolios < 1) {
      setError("La cantidad de folios debe ser un número entero mayor que cero.");
      return;
    }
    if (asuntoFinal.length < 5) {
      setError("El asunto debe tener al menos 5 caracteres.");
      return;
    }

    setConfirmacionAbierta(true);
  }

  async function handleConfirmarRegistro() {
    if (registrando) return;
    const asuntoFinal = asunto.trim();
    setConfirmacionAbierta(false);

    try {
      setRegistrando(true);
      setCargoGenerado(null);
      const res = await apiClient.post<RespuestaVentanilla>(
        "/api/v1/tramites/ventanilla-presencial",
        {
          dniSolicitante: numeroDoc,
          datosRemitente: nombre,
          asunto: asuntoFinal,
          foliosTotales: Number(cantidadFolios),
          codigoTramiteTupa: /^\d+$/.test(procedimientoTupa)
            ? `TUPA-${procedimientoTupa.padStart(2, "0")}`
            : undefined,
          correoNotificacion: correo || undefined,
        },
      );
      const datos = res.data;
      const cargoServer = datos.cargo;
      if (!cargoServer?.cut) {
        throw new Error("El servidor no devolvió un CUT válido.");
      }

      const fechaRecepcion = cargoServer.fechaRecepcion || datos.fechaRadicacion;
      const nuevoCargo: CargoOficialTramite = {
        codigoExpediente: cargoServer.cut,
        codigoCargo: cargoServer.codigo,
        fechaRecepcionIso: fechaRecepcion,
        fechaIngresoFormalIso: esCorteSuperado ? proximoDiaHabil : fechaRecepcion,
        fechaLimiteIso: cargoServer.fechaLimite || datos.fechaLimite,
        tipoTramite: datos.tipoTramite?.denominacion ?? procedimientoSeleccionado?.nombre,
        areaResponsable: datos.tipoTramite?.unidadOrganica ?? procedimientoSeleccionado?.dependencia,
        horaRecepcion: new Date(fechaRecepcion).toLocaleTimeString("es-PE", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
        operadorVentanillaNombre: "Operador de Mesa de Partes (Ventanilla 1)",
        sedeInstitucional: "Sede Central - Jr. Tarapacá N° 645, Pucallpa",
        solicitante: {
          tipoPersona,
          tipoDocumento: tipoDoc,
          numeroDocumento: numeroDoc,
          nombreOrazonSocial: nombre,
          correoElectronico: correo,
          telefono,
        },
        asunto: asuntoFinal,
        documentoPrincipalTipo: tipoDocumento,
        cantidadFolios: Number(cantidadFolios),
        hashSha256Recepcion: cargoServer.hashSha256,
        horaCorteAplicada: "16:30",
        radicadoDiaSiguiente: esCorteSuperado,
        urlSeguimiento: resolverUrlConsulta(cargoServer.cut),
      };

      setCargoGenerado(nuevoCargo);
      setEstadoCasilla(datos.casilla?.estado ?? "PENDIENTE_VINCULACION");
      setModalAbierto(true);
      void queryClient.invalidateQueries({ queryKey: ["expedientes"] });
      void queryClient.invalidateQueries({ queryKey: ["casilla"] });
    } catch (error) {
      setError(formatearErrorApi(error, "No se pudo completar la radicación en ventanilla."));
    } finally {
      setRegistrando(false);
    }
  }

  function handleNuevoRegistro() {
    setNumeroDoc("");
    setNombre("");
    setCorreo("");
    setTelefono("");
    setProcedimientoTupa("");
    setAsunto("");
    setCantidadFolios(1);
    setModalAbierto(false);
    setError("");
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-sky-200 via-sky-300 to-sky-400 text-slate-900 pb-12">
      <header className="border-b border-sky-300 bg-sky-100/50 backdrop-blur-md shadow-sm">
        <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6">
          <nav className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-600">
            <Link to="/" className="hover:text-blue-700">Inicio</Link>
            <span>/</span>
            <Link to="/tramite" className="hover:text-blue-700">Trámite Documentario</Link>
            <span>/</span>
            <span className="text-slate-900 font-bold">Ventanilla Presencial</span>
          </nav>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
                Módulo 02 · Mesa de Partes y Registro Documentario
              </p>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Ventanilla Presencial de Atención al Ciudadano
              </h1>
              <p className="mt-1 text-sm text-slate-700">
                Digitación de mesa de partes física, asignación de CUT y emisión de ticket con QR (ENT-M02-05).
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {error && (
          <div role="alert" aria-live="assertive" className="mb-4 flex items-start gap-3 whitespace-pre-line rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 shadow-sm">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
            <div>
              <p className="font-bold">No se pudo validar o registrar el trámite</p>
              <p className="mt-1 font-medium">{error}</p>
            </div>
          </div>
        )}

        <form
          noValidate
          onSubmit={handleSubmit}
          className="space-y-6 rounded-2xl border border-sky-300 bg-sky-100/70 p-6 shadow-xl backdrop-blur-md sm:p-8"
        >
          <h2 className="text-lg font-bold text-slate-900 border-b border-sky-300 pb-3">
            DATOS DE RECEPCIÓN EN VENTANILLA
          </h2>

          <div className="flex gap-4">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="tipoPersona"
                checked={tipoPersona === "NATURAL"}
                onChange={() => {
                  setTipoPersona("NATURAL");
                  setTipoDoc("DNI");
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
                }}
                className="text-blue-600 focus:ring-blue-500"
              />
              Persona Jurídica
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="vp-tipo-doc" className="block text-xs font-semibold text-slate-700 mb-1">
                Tipo Documento Identidad *
              </label>
              <select
                id="vp-tipo-doc"
                value={tipoDoc}
                onChange={(e) => setTipoDoc(e.target.value as "DNI" | "RUC" | "CE")}
                className="w-full rounded-lg border-2 border-amber-300 bg-rose-100/60 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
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
              <label htmlFor="vp-numero-doc" className="block text-xs font-semibold text-slate-700 mb-1">
                Número de Documento *
              </label>
              <input
                id="vp-numero-doc"
                type="text"
                required
                maxLength={tipoDoc === "DNI" ? 8 : tipoDoc === "RUC" ? 11 : 20}
                inputMode={tipoDoc === "CE" ? "text" : "numeric"}
                pattern={tipoDoc === "DNI" ? "[0-9]{8}" : tipoDoc === "RUC" ? "[0-9]{11}" : undefined}
                value={numeroDoc}
                onChange={(e) => setNumeroDoc(e.target.value)}
                placeholder="45678910"
                className="w-full rounded-lg border-2 border-blue-400 bg-rose-100/60 px-3 py-2 text-sm text-slate-800 font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="vp-nombre" className="block text-xs font-semibold text-slate-700 mb-1">
                {tipoPersona === "NATURAL" ? "Apellidos y Nombres *" : "Razón Social *"}
              </label>
              <input
                id="vp-nombre"
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="JUAN RAMIRO PÉREZ GARCÍA"
                className="w-full rounded-lg border-2 border-amber-300 bg-rose-100/60 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="vp-correo" className="block text-xs font-semibold text-slate-700 mb-1">
                Correo Electrónico para Notificación *
              </label>
              <input
                id="vp-correo"
                type="email"
                required
                maxLength={150}
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                placeholder="ejemplo@correo.com"
                className="w-full rounded-lg border-2 border-amber-300 bg-rose-100/60 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="vp-telefono" className="block text-xs font-semibold text-slate-700 mb-1">
                Teléfono / Celular de Contacto *
              </label>
              <input
                id="vp-telefono"
                type="tel"
                required
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="9100000XX"
                className="w-full rounded-lg border-2 border-amber-300 bg-rose-100/60 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="vp-procedimiento" className="block text-xs font-semibold text-slate-700 mb-1">
                Procedimiento TUPA 2026 *
              </label>
              <select
                id="vp-procedimiento"
                required
                value={procedimientoTupa}
                onChange={(e) => setProcedimientoTupa(e.target.value)}
                className="w-full rounded-lg border-2 border-amber-300 bg-rose-100/60 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                <option value="">Seleccione un procedimiento o servicio</option>
                <option value="NO_TUPA">Trámite no TUPA / documentación general</option>
                {PROCEDIMIENTOS_TUPA_2026.map((procedimiento) => (
                  <option key={procedimiento.codigo} value={procedimiento.codigo}>
                    {procedimiento.codigo} - {procedimiento.nombre}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="vp-tipo-documento" className="block text-xs font-semibold text-slate-700 mb-1">
                Tipo de Documento Presentado *
              </label>
              <select
                id="vp-tipo-documento"
                value={tipoDocumento}
                onChange={(e) => setTipoDocumento(e.target.value)}
                className="w-full rounded-lg border-2 border-amber-300 bg-rose-100/60 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                <option value="SOLICITUD">Solicitud Simple / Formato Único</option>
                <option value="OFICIO">Oficio Institucional</option>
                <option value="CARTA">Carta / Carta Notarial</option>
              </select>
            </div>

            <div>
              <label htmlFor="vp-folios" className="block text-xs font-semibold text-slate-700 mb-1">
                Cantidad de Folios Físicos *
              </label>
              <input
                id="vp-folios"
                type="number"
                min={1}
                required
                value={cantidadFolios}
                onChange={(e) => setCantidadFolios(Number(e.target.value))}
                className="w-full rounded-lg border-2 border-amber-300 bg-rose-100/60 px-3 py-2 text-sm text-slate-800 font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {procedimientoSeleccionado && (
            <section className="rounded-xl border border-sky-300 bg-white/70 p-4 text-xs text-slate-700">
              <h3 className="mb-2 text-sm font-bold text-slate-900">
                TUPA {procedimientoSeleccionado.codigo} · {procedimientoSeleccionado.nombre}
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="font-semibold text-slate-800">Requisitos</p>
                  <ul className="mt-1 list-disc pl-4">
                    {procedimientoSeleccionado.requisitos?.map((requisito) => (
                      <li key={requisito}>{requisito}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1">
                  <p><span className="font-semibold">Derecho de pago:</span> {procedimientoSeleccionado.derechoPago}</p>
                  <p><span className="font-semibold">Plazo máximo:</span> {procedimientoSeleccionado.tiempoMaximo}</p>
                  <p><span className="font-semibold">Dependencia:</span> {procedimientoSeleccionado.dependencia}</p>
                  <p><span className="font-semibold">Autoridad:</span> {procedimientoSeleccionado.autoridad}</p>
                </div>
              </div>
            </section>
          )}

          <div>
            <label htmlFor="vp-asunto" className="block text-xs font-semibold text-slate-700 mb-1">
              ASUNTO / PETITORIO CONCRETO *
            </label>
            <textarea
              id="vp-asunto"
              rows={3}
              required
              minLength={5}
              maxLength={500}
              value={asunto}
              onChange={(e) => setAsunto(e.target.value)}
              placeholder="Describa brevemente el petitorio del administrado..."
              className="w-full rounded-lg border-2 border-amber-300 bg-rose-100/60 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-sky-300">
            <button
              type="button"
              onClick={handleNuevoRegistro}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition shadow-sm"
            >
              Limpiar Campos
            </button>
            <button
              type="submit"
              disabled={registrando}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-800 px-5 py-2.5 text-xs font-bold text-white shadow-md transition hover:bg-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:ring-offset-2 disabled:cursor-wait disabled:opacity-60"
            >
              {registrando ? "Registrando trámite..." : "✓ Registrar y Emitir Cargo CUT"}
            </button>
          </div>
        </form>
      </div>

      {cargoGenerado && (
        <div className="mx-auto max-w-5xl px-4 pb-8 sm:px-6">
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
        </div>
      )}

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
          aria-labelledby="confirmacion-ventanilla-titulo"
          className="fixed bottom-6 left-1/2 z-50 w-[92vw] max-w-lg -translate-x-1/2 rounded-2xl border border-blue-400/30 bg-slate-950 p-6 text-slate-100 shadow-[0_20px_60px_rgba(2,6,23,0.6)]"
        >
          <h2 id="confirmacion-ventanilla-titulo" className="text-lg font-bold text-white">
            Confirmar registro
          </h2>
          <p className="mt-3 text-sm text-slate-300">
            ¿Estás seguro de que quieres registrar este trámite?
          </p>
          <dl className="mt-4 space-y-2 rounded-xl border border-slate-700 bg-slate-900/80 p-4 text-sm">
            <div>
              <dt className="font-semibold text-slate-400">Solicitante</dt>
              <dd className="break-words text-slate-100">{nombre.trim()}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-400">Trámite</dt>
              <dd className="break-words text-slate-100">
                {procedimientoSeleccionado?.nombre ?? "Documentación general"}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-400">Asunto</dt>
              <dd className="break-words text-slate-100">{asunto.trim()}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-400">Folios</dt>
              <dd className="text-slate-100">{cantidadFolios}</dd>
            </div>
          </dl>
          <div className="mt-6 flex justify-end gap-3">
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
              Aceptar
            </button>
          </div>
        </section>
      )}
    </main>
  );
}