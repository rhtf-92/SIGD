import { useState, useEffect, type FormEvent } from "react";
import { Link } from "react-router-dom";
import CargoDigitalModal from "../../components/tramite/CargoDigitalModal";
import { PROCEDIMIENTOS_TUPA_2026 } from "../../data/tupaUcayali2026";
import { useHorarioCorte } from "../../hooks/useHorarioCorte";
import type { CargoOficialTramite } from "../../types/cargoOficial";
import { apiClient } from "@/api/client";

interface VentanillaPresencialResultado {
  expedienteId: string;
  cut: string;
  anioFiscal: number;
  fechaRadicacion: string;
  fechaRadicacionLegal: string;
  fueraDeHorario: boolean;
  ticketImpresion: string;
  cargo: {
    cut: string;
    remitente: string;
    dni: string;
    asunto: string;
    folios: number;
    fechaRecepcion: string;
    hashSha256: string;
    qrSeguimientoUrl: string;
    operadorNombre: string;
  };
}

interface TipoTramiteTupa {
  id: string;
  codigo: string;
  denominacion: string;
  unidad_organica: string;
  plazo_dias: number;
  base_legal: string | null;
}

export default function VentanillaPresencialPage() {
  const { isAfterCutoff, requiresProjection } = useHorarioCorte();
  const esCorteSuperado = isAfterCutoff || requiresProjection;
  const enJornada = !requiresProjection;

  const [tipoPersona, setTipoPersona] = useState<"NATURAL" | "JURIDICA">("NATURAL");
  const [tipoDoc, setTipoDoc] = useState<"DNI" | "RUC" | "CE">("DNI");
  const [numeroDoc, setNumeroDoc] = useState("");
  const [nombre, setNombre] = useState("");
  const [correo, setCorreo] = useState("");
  const [telefono, setTelefono] = useState("");
  const [procedimientoTupa, setProcedimientoTupa] = useState("");
  const [requisitosRecibidos, setRequisitosRecibidos] = useState<Set<number>>(new Set());
  const [tipoDocumento, setTipoDocumento] = useState("SOLICITUD");
  const [asunto, setAsunto] = useState("");
  const [cantidadFolios, setCantidadFolios] = useState(1);
  const [cargoGenerado, setCargoGenerado] = useState<CargoOficialTramite | null>(null);
  const [modalAbierto, setModalAbierto] = useState(false);

  const [tiposTupa, setTiposTupa] = useState<TipoTramiteTupa[]>([]);
  const [tupaLoadError, setTupaLoadError] = useState(false);
  const [tupaLoading, setTupaLoading] = useState(true);

  useEffect(() => {
    apiClient
      .get<TipoTramiteTupa[]>("/api/v1/tramites/tupa")
      .then((res) => setTiposTupa(res.data))
      .catch(() => setTupaLoadError(true))
      .finally(() => setTupaLoading(false));
  }, []);
  const tipoTupaSeleccionado = tiposTupa.find((tipo) => tipo.id === procedimientoTupa);
  const procedimientoSeleccionado = PROCEDIMIENTOS_TUPA_2026.find(
    (procedimiento) => procedimiento.codigo === tipoTupaSeleccionado?.codigo,
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    // ── Validaciones de cliente ──────────────────────────────────────────────
    // 1. DNI: exactamente 8 dígitos — sin sustitución silenciosa por valor fijo.
    if (tipoPersona !== 'NATURAL' || tipoDoc !== 'DNI') {
      alert("Este formulario admite por ahora personas naturales identificadas con DNI.");
      return;
    }
    if (!/^[0-9]{8}$/.test(numeroDoc)) {
      alert("El número de DNI debe contener exactamente 8 dígitos numéricos.");
      return;
    }

    // 2. Nombre del solicitante — campo obligatorio; no se reemplaza por genérico.
    if (nombre.trim().length < 3 || nombre.trim().length > 120) {
      alert("Debe ingresar el nombre del solicitante (entre 3 y 120 caracteres).");
      return;
    }

    // 3. Correo — requerido por el contrato HTTP del backend.
    const REGEX_CORREO = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/;
    if (!REGEX_CORREO.test(correo.trim()) || correo.trim().length > 150) {
      alert("Debe ingresar un correo electrónico válido para las notificaciones.");
      return;
    }

    // 4. El identificador procede del catálogo vigente publicado por el backend.
    const idTupaUuid = tipoTupaSeleccionado?.id;
    if (!idTupaUuid) {
      if (tupaLoadError) {
        alert(
          "No se pudo cargar el catálogo TUPA desde el servidor. " +
          "Verifique la conexión e intente nuevamente.",
        );
      } else {
        alert(
          "Debe seleccionar un procedimiento TUPA vigente del catálogo.",
        );
      }
      return;
    }

    // 5. Asunto — no se sustituye silenciosamente.
    const asuntoIngresado = asunto.trim();
    if (asuntoIngresado.length < 5) {
      alert("El asunto debe tener al menos 5 caracteres.");
      return;
    }
    const asuntoFinal = tipoTupaSeleccionado
      ? `${tipoTupaSeleccionado.codigo}: ${tipoTupaSeleccionado.denominacion} - ${asuntoIngresado}`
      : asuntoIngresado;
    if (asuntoFinal.length > 500) {
      alert("El asunto completo no puede superar 500 caracteres.");
      return;
    }
    if (!Number.isInteger(cantidadFolios) || cantidadFolios < 1 || cantidadFolios > 500) {
      alert("La cantidad de folios debe ser un entero entre 1 y 500.");
      return;
    }
    if (tipoDocumento !== 'SOLICITUD') {
      alert("El tipo documental seleccionado no está disponible en este formulario.");
      return;
    }

    // ── Envío al backend ─────────────────────────────────────────────────────
    try {
      const res = await apiClient.post<VentanillaPresencialResultado>(
        "/api/v1/tramites/ventanilla-presencial",
        {
          dniSolicitante:    numeroDoc,
          datosRemitente:    nombre.trim(),
          nombreSolicitante: nombre.trim(),
          asunto:            asuntoFinal,
          foliosTotales:     cantidadFolios,
          correo:            correo.trim(),
          idTipoTramiteTupa: idTupaUuid,
        },
      );

      const serverData = res.data;
      const cargoServer = serverData.cargo;
      const fechaRecepcion = cargoServer.fechaRecepcion;

      const nuevoCargo: CargoOficialTramite = {
        codigoExpediente: cargoServer.cut,
        fechaRecepcionIso: fechaRecepcion,
        fechaIngresoFormalIso: serverData.fechaRadicacionLegal,
        horaRecepcion: new Date(fechaRecepcion).toLocaleTimeString("es-PE", {
          timeZone: "America/Lima",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
        operadorVentanillaNombre: cargoServer.operadorNombre,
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
        cantidadFolios: cantidadFolios,
        hashSha256Recepcion: cargoServer.hashSha256,
        horaCorteAplicada: "16:30",
        radicadoDiaSiguiente: serverData.fueraDeHorario,
        urlSeguimiento: cargoServer.qrSeguimientoUrl,
      };

      setCargoGenerado(nuevoCargo);
      setModalAbierto(true);
    } catch (error) {
      console.error("[VentanillaPresencial] Error al radicar en ventanilla:", error);
      alert("Error al conectar con el servidor de radicación de ventanilla. Intente nuevamente.");
    }
  }

  function handleNuevoRegistro() {
    setNumeroDoc("");
    setNombre("");
    setCorreo("");
    setTelefono("");
    setProcedimientoTupa("");
    setRequisitosRecibidos(new Set());
    setAsunto("");
    setCantidadFolios(1);
    setModalAbierto(false);
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6">
          <nav className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-500">
            <Link to="/" className="hover:text-blue-700">Inicio</Link>
            <span>/</span>
            <Link to="/tramite" className="hover:text-blue-700">Trámite Documentario</Link>
            <span>/</span>
            <span className="text-slate-800">Ventanilla Presencial</span>
          </nav>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-700">
                Módulo 02 · Mesa de Partes y Registro Documentario
              </p>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Ventanilla Presencial de Atención al Ciudadano
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Digitación de mesa de partes física, asignación de CUT y emisión de ticket con QR (ENT-M02-05).
              </p>
            </div>

            <div className="flex items-center gap-2">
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
        </div>
      </header>

      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {esCorteSuperado && (
          <div
            role="note"
            className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs font-medium text-amber-900 shadow-sm"
          >
            <p className="font-bold">Aviso Legal — Horario de Corte LPAG:</p>
            <p className="mt-0.5">
              La fecha legal de radicación será confirmada por el servidor según el calendario laboral institucional.
            </p>
          </div>
        )}

        {tupaLoadError && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-red-300 bg-red-50 p-4 text-xs font-medium text-red-900 shadow-sm"
          >
            <p className="font-bold">Error al cargar el catálogo TUPA</p>
            <p className="mt-0.5">
              No se pudo obtener el catálogo de procedimientos desde el servidor.
              El formulario no puede enviarse sin el catálogo. Recargue la página o contacte soporte técnico.
            </p>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
        >
          <h2 className="text-lg font-bold text-slate-900 border-b border-slate-200 pb-3">
            Datos de Recepción en Ventanilla
          </h2>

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
                disabled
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
              <label htmlFor="tipo-doc-select" className="block text-xs font-semibold text-slate-700 mb-1">
                Tipo Documento Identidad *
              </label>
              <select
                id="tipo-doc-select"
                value={tipoDoc}
                onChange={(e) => setTipoDoc(e.target.value as "DNI" | "RUC" | "CE")}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                {tipoPersona === "NATURAL" ? (
                  <>
                    <option value="DNI">DNI (8 dígitos)</option>
                    <option value="CE" disabled>Carné Extranjería (CE) — no disponible en este formulario</option>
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
                onChange={(e) => setNumeroDoc(e.target.value)}
                placeholder={tipoDoc === "DNI" ? "8 dígitos" : "11 dígitos"}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 font-mono focus:border-blue-600 focus:outline-none"
              />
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
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              />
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
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="9XXXXXXXX"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              />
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
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                <option value="">{tupaLoading ? 'Cargando catálogo...' : 'Seleccione un procedimiento vigente'}</option>
                {tiposTupa.map((tipo) => (
                  <option key={tipo.id} value={tipo.id}>
                    {tipo.codigo} - {tipo.denominacion}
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
                <option value="OFICIO" disabled>Oficio Institucional — no disponible en este formulario</option>
                <option value="CARTA" disabled>Carta / Carta Notarial — no disponible en este formulario</option>
                <option value="EXPEDIENTE_EXTERNO" disabled>Expediente Externo — no disponible en este formulario</option>
                <option value="INFORME" disabled>Informe Técnico — no disponible en este formulario</option>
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

          {tipoTupaSeleccionado && (
            <section
              aria-labelledby="detalle-tupa-heading"
              className="rounded-lg border border-blue-200 bg-blue-50/60 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-blue-200 pb-3">
                <div>
                  <h3 id="detalle-tupa-heading" className="text-sm font-bold text-slate-900">
                    {tipoTupaSeleccionado.codigo}: {tipoTupaSeleccionado.denominacion}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">Fuente: catálogo TUPA vigente del SIGD</p>
                </div>
                {procedimientoSeleccionado?.derechoPago && (
                  <p className="max-w-xl text-sm font-semibold text-slate-800">
                    Derecho de pago: {procedimientoSeleccionado.derechoPago}
                  </p>
                )}
              </div>

              <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
                <div><dt className="font-bold text-slate-700">Unidad orgánica</dt><dd>{tipoTupaSeleccionado.unidad_organica}</dd></div>
                <div><dt className="font-bold text-slate-700">Plazo</dt><dd>{tipoTupaSeleccionado.plazo_dias} días</dd></div>
                {tipoTupaSeleccionado.base_legal && (
                  <div><dt className="font-bold text-slate-700">Base legal</dt><dd>{tipoTupaSeleccionado.base_legal}</dd></div>
                )}
              </dl>

              {procedimientoSeleccionado?.requisitos && (
                <div className="mt-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase text-slate-700">Requisitos documentarios</h4>
                    <span className="text-xs text-slate-600">
                      {requisitosRecibidos.size} de {procedimientoSeleccionado.requisitos.length} verificados
                    </span>
                  </div>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {procedimientoSeleccionado.requisitos.map((requisito, index) => (
                      <li key={`${procedimientoSeleccionado.codigo}-${index}`}>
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
                </div>
              )}

              {procedimientoSeleccionado?.detalleTarifas && (
                <div className="mt-3">
                  <h4 className="mb-2 text-xs font-bold uppercase text-slate-700">Servicios y tarifas</h4>
                  <ul className="grid gap-1 text-sm text-slate-700 sm:grid-cols-2">
                    {procedimientoSeleccionado.detalleTarifas.map((tarifa) => (
                      <li key={tarifa}>{tarifa}</li>
                    ))}
                  </ul>
                </div>
              )}

              {(procedimientoSeleccionado?.dependencia || procedimientoSeleccionado?.autoridad || procedimientoSeleccionado?.tiempoMaximo) && (
                <dl className="mt-3 grid gap-2 border-t border-blue-200 pt-3 text-xs sm:grid-cols-3">
                  {procedimientoSeleccionado?.dependencia && (
                    <div><dt className="font-bold text-slate-700">Dependencia</dt><dd className="mt-0.5 text-slate-600">{procedimientoSeleccionado.dependencia}</dd></div>
                  )}
                  {procedimientoSeleccionado?.autoridad && (
                    <div><dt className="font-bold text-slate-700">Autoridad</dt><dd className="mt-0.5 text-slate-600">{procedimientoSeleccionado.autoridad}</dd></div>
                  )}
                  {procedimientoSeleccionado?.tiempoMaximo && (
                    <div><dt className="font-bold text-slate-700">Tiempo máximo</dt><dd className="mt-0.5 text-slate-600">{procedimientoSeleccionado.tiempoMaximo}</dd></div>
                  )}
                </dl>
              )}
              {procedimientoSeleccionado?.nota && (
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
              placeholder="Describa brevemente el petitorio del administrado..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={handleNuevoRegistro}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
            >
              Limpiar Campos
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-blue-800 transition"
            >
              ✓ Registrar y Emitir Cargo CUT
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
    </main>
  );
}
