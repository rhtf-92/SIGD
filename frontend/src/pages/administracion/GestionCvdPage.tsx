import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import axios from "axios";

import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import {
  TIPOS_DOCUMENTO_CVD,
  actualizarEstadoCvd,
  emitirDocumentoCvd,
  listarRegistrosCvd,
  type EmitirCvdRespuesta,
  type EstadoCvd,
  type RegistroCvdItem,
  type TipoDocumentoCvd,
} from "../../services/cvdService";
import { useAuthStore } from "../../stores/authStore";
import type { ApiProblemDetails } from "../../types/api";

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

function mensajeError(err: unknown): string {
  if (axios.isAxiosError<ApiProblemDetails>(err)) {
    return (
      err.response?.data?.detail ??
      err.response?.data?.title ??
      err.message
    );
  }
  if (err instanceof Error) return err.message;
  return "Ocurrió un error al procesar la solicitud.";
}

function badgeEstado(estado: EstadoCvd) {
  switch (estado) {
    case "VIGENTE":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "ANULADO":
      return "bg-amber-100 text-amber-800 border-amber-200";
    case "REVOCADO":
      return "bg-red-100 text-red-800 border-red-200";
  }
}

export default function GestionCvdPage() {
  const { usuario } = useAuthStore();
  const puedeCambiarEstado =
    usuario?.rol === "ADMINISTRADOR" || usuario?.rol === "DIRECTOR";

  const [registros, setRegistros] = useState<RegistroCvdItem[]>([]);
  const [total, setTotal] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [errorListado, setErrorListado] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [filtroEstado, setFiltroEstado] = useState<EstadoCvd | "TODOS">("TODOS");

  const [tipoDocumento, setTipoDocumento] = useState<TipoDocumentoCvd>("RD");
  const [numeroDocumento, setNumeroDocumento] = useState("");
  const [asunto, setAsunto] = useState("");
  const [codigoExpediente, setCodigoExpediente] = useState("");
  const [firmanteNombre, setFirmanteNombre] = useState(usuario?.nombreCompleto ?? "");
  const [firmanteCargo, setFirmanteCargo] = useState("");
  const [entidadCertificadora, setEntidadCertificadora] = useState(
    "Emisión Digital Institucional",
  );
  const [archivoPdf, setArchivoPdf] = useState<File | null>(null);
  const [emitiendo, setEmitiendo] = useState(false);
  const [errorEmision, setErrorEmision] = useState<string | null>(null);
  const [ultimoEmitido, setUltimoEmitido] = useState<EmitirCvdRespuesta | null>(null);
  const [copiadoCvd, setCopiadoCvd] = useState<string | null>(null);

  const [registroEnAccion, setRegistroEnAccion] = useState<RegistroCvdItem | null>(null);
  const [nuevoEstado, setNuevoEstado] = useState<EstadoCvd>("REVOCADO");
  const [motivoEstado, setMotivoEstado] = useState("");
  const [guardandoEstado, setGuardandoEstado] = useState(false);
  const [errorEstado, setErrorEstado] = useState<string | null>(null);

  const cargarRegistros = useCallback(async () => {
    setCargando(true);
    setErrorListado(null);
    try {
      const resp = await listarRegistrosCvd({
        busqueda: busqueda.trim() || undefined,
        estado: filtroEstado,
        pagina: 1,
        porPagina: 30,
      });
      setRegistros(resp.registros);
      setTotal(resp.total);
    } catch (err) {
      setErrorListado(mensajeError(err));
    } finally {
      setCargando(false);
    }
  }, [busqueda, filtroEstado]);

  useEffect(() => {
    void cargarRegistros();
  }, [cargarRegistros]);

  const copiarCvd = async (cvd: string) => {
    try {
      await navigator.clipboard.writeText(cvd);
      setCopiadoCvd(cvd);
      setTimeout(() => setCopiadoCvd(null), 2000);
    } catch {
      setCopiadoCvd(null);
    }
  };

  const handleEmitir = async (e: FormEvent) => {
    e.preventDefault();
    setErrorEmision(null);

    if (archivoPdf && archivoPdf.size > 8 * 1024 * 1024) {
      setErrorEmision("El PDF adjunto supera el límite máximo permitido de 8 MB.");
      return;
    }

    setEmitiendo(true);
    try {
      let pdfBase64: string | undefined;
      if (archivoPdf) {
        pdfBase64 = await leerArchivoABase64(archivoPdf);
      }

      const resp = await emitirDocumentoCvd({
        tipoDocumento,
        numeroDocumento: numeroDocumento.trim(),
        asunto: asunto.trim(),
        codigoExpediente: codigoExpediente.trim() || undefined,
        firmanteNombre: firmanteNombre.trim(),
        firmanteCargo: firmanteCargo.trim(),
        entidadCertificadora: entidadCertificadora.trim() || undefined,
        pdfBase64,
        nombreArchivo: archivoPdf?.name,
      });

      setUltimoEmitido(resp);
      setNumeroDocumento("");
      setAsunto("");
      setCodigoExpediente("");
      setArchivoPdf(null);
      await cargarRegistros();
    } catch (err) {
      setErrorEmision(mensajeError(err));
    } finally {
      setEmitiendo(false);
    }
  };

  const handleConfirmarEstado = async (e: FormEvent) => {
    e.preventDefault();
    if (!registroEnAccion) return;
    setErrorEstado(null);
    setGuardandoEstado(true);
    try {
      await actualizarEstadoCvd(registroEnAccion.cvd, {
        estado: nuevoEstado,
        motivoEstado: motivoEstado.trim() || undefined,
      });
      setRegistroEnAccion(null);
      setMotivoEstado("");
      await cargarRegistros();
    } catch (err) {
      setErrorEstado(mensajeError(err));
    } finally {
      setGuardandoEstado(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Emisión y Registro de CVD"
        description="Emite documentos con Código de Verificación Digital (CVD), estampa código QR y controla su vigencia o revocación."
      />

      <section className="mx-auto max-w-7xl space-y-6 px-6 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">
            Cada documento emitido se estampa con código CVD, código QR y huella SHA-256 verificables públicamente.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/administracion/firma-dnie"
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800 transition hover:bg-emerald-100"
            >
              Firmar con Lector DNIe
            </Link>
            <Link
              to="/validador-cvd"
              className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-100"
            >
              Ir al Validador Público CVD ↗
            </Link>
          </div>
        </div>

        {/* Formulario de emisión */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-bold text-slate-900">Emitir nuevo documento con CVD</h2>
          <p className="mt-1 text-xs text-slate-500">
            Puedes adjuntar un PDF existente para estamparle el sello marginal CVD + QR, o dejar el
            campo vacío para que el sistema genere automáticamente el PDF oficial estampado.
          </p>

          <form onSubmit={handleEmitir} className="mt-5 grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="tipoDocumento" className="block text-xs font-bold uppercase text-slate-600">
                Tipo de documento
              </label>
              <select
                id="tipoDocumento"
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
              <label htmlFor="numeroDocumento" className="block text-xs font-bold uppercase text-slate-600">
                Número de documento
              </label>
              <input
                id="numeroDocumento"
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={numeroDocumento}
                onChange={(e) => setNumeroDocumento(e.target.value)}
                placeholder="Ej. RD N.° 001-2026-DG"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="firmanteNombre" className="block text-xs font-bold uppercase text-slate-600">
                Nombre del firmante
              </label>
              <input
                id="firmanteNombre"
                type="text"
                required
                minLength={3}
                maxLength={200}
                value={firmanteNombre}
                onChange={(e) => setFirmanteNombre(e.target.value)}
                placeholder="Nombre completo del suscriptor"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="firmanteCargo" className="block text-xs font-bold uppercase text-slate-600">
                Cargo del firmante
              </label>
              <input
                id="firmanteCargo"
                type="text"
                required
                minLength={2}
                maxLength={160}
                value={firmanteCargo}
                onChange={(e) => setFirmanteCargo(e.target.value)}
                placeholder="Ej. Director General / Secretario Académico"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="codigoExpediente" className="block text-xs font-bold uppercase text-slate-600">
                Expediente vinculado (opcional)
              </label>
              <input
                id="codigoExpediente"
                type="text"
                maxLength={30}
                value={codigoExpediente}
                onChange={(e) => setCodigoExpediente(e.target.value)}
                placeholder="Ej. EXP-2026-000001"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="entidadCertificadora" className="block text-xs font-bold uppercase text-slate-600">
                Entidad certificadora
              </label>
              <input
                id="entidadCertificadora"
                type="text"
                maxLength={160}
                value={entidadCertificadora}
                onChange={(e) => setEntidadCertificadora(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="asuntoCvd" className="block text-xs font-bold uppercase text-slate-600">
                Asunto del documento
              </label>
              <textarea
                id="asuntoCvd"
                required
                minLength={5}
                maxLength={1000}
                rows={2}
                value={asunto}
                onChange={(e) => setAsunto(e.target.value)}
                placeholder="Describe brevemente el objeto del documento emitido"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="archivoPdfCvd" className="block text-xs font-bold uppercase text-slate-600">
                PDF a estampar (opcional, máx. 8 MB)
              </label>
              <input
                id="archivoPdfCvd"
                type="file"
                accept="application/pdf"
                onChange={(e) => setArchivoPdf(e.target.files?.[0] ?? null)}
                className="mt-1 block w-full text-sm text-slate-600 file:mr-4 file:rounded-lg file:border file:border-slate-300 file:bg-slate-50 file:px-4 file:py-2 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-100"
              />
            </div>

            {errorEmision && (
              <div role="alert" className="md:col-span-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                {errorEmision}
              </div>
            )}

            <div className="md:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={emitiendo}
                className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:opacity-50"
              >
                {emitiendo ? "Emitiendo y estampando QR..." : "Emitir documento con CVD"}
              </button>
            </div>
          </form>

          {ultimoEmitido && (
            <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-bold">Documento emitido correctamente</p>
                  <p className="mt-1 font-mono text-base font-black text-emerald-800">
                    {ultimoEmitido.registro.cvd}
                  </p>
                  <p className="mt-1 break-all font-mono text-xs text-emerald-700">
                    SHA-256: {ultimoEmitido.registro.sha256Documento}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void copiarCvd(ultimoEmitido.registro.cvd)}
                    className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    {copiadoCvd === ultimoEmitido.registro.cvd ? "Copiado ✓" : "Copiar CVD"}
                  </button>
                  {ultimoEmitido.urlDescargaPdf && (
                    <a
                      href={ultimoEmitido.urlDescargaPdf}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      Descargar PDF estampado ↗
                    </a>
                  )}
                  <Link
                    to={ultimoEmitido.urlVerificacion}
                    className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                  >
                    Validar en Portal Público →
                  </Link>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Listado y control de vigencia */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Registro de documentos emitidos</h2>
              <p className="text-xs text-slate-500">Total registrados: {total}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar por CVD, documento, asunto..."
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
              />
              <select
                value={filtroEstado}
                onChange={(e) => setFiltroEstado(e.target.value as EstadoCvd | "TODOS")}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
              >
                <option value="TODOS">Todos los estados</option>
                <option value="VIGENTE">Vigente</option>
                <option value="ANULADO">Anulado</option>
                <option value="REVOCADO">Revocado</option>
              </select>
            </div>
          </div>

          {errorListado && (
            <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {errorListado}
            </div>
          )}

          {cargando ? (
            <p className="mt-6 text-sm text-slate-500">Cargando registros CVD...</p>
          ) : registros.length === 0 ? (
            <p className="mt-6 text-sm text-slate-500">
              No hay documentos CVD registrados con los filtros seleccionados.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-3">CVD</th>
                    <th className="px-3 py-3">Documento</th>
                    <th className="px-3 py-3">Firmante</th>
                    <th className="px-3 py-3">Estado</th>
                    <th className="px-3 py-3">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {registros.map((reg) => (
                    <tr key={reg.cvdId} className="hover:bg-slate-50">
                      <td className="px-3 py-3 align-top">
                        <p className="font-mono text-xs font-bold text-slate-800">{reg.cvd}</p>
                        <p className="mt-1 font-mono text-[11px] text-slate-400">
                          {reg.sha256Documento.slice(0, 16)}…
                        </p>
                      </td>
                      <td className="px-3 py-3 align-top">
                        <p className="font-semibold text-slate-800">
                          {reg.numeroDocumento}{" "}
                          <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                            {reg.tipoDocumento}
                          </span>
                        </p>
                        <p className="mt-0.5 max-w-md text-xs text-slate-600">{reg.asunto}</p>
                        {reg.codigoExpediente && (
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                            Exp: {reg.codigoExpediente}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top text-xs text-slate-600">
                        <p className="font-semibold text-slate-800">{reg.firmanteNombre}</p>
                        <p>{reg.firmanteCargo}</p>
                      </td>
                      <td className="px-3 py-3 align-top">
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${badgeEstado(reg.estado)}`}
                        >
                          {reg.estado}
                        </span>
                        {reg.motivoEstado && (
                          <p className="mt-1 max-w-xs text-[11px] text-slate-500">
                            {reg.motivoEstado}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top">
                        <div className="flex flex-wrap gap-2">
                          <Link
                            to={reg.urlVerificacion}
                            className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                          >
                            Validar
                          </Link>
                          {reg.urlDescargaPdf && reg.estado === "VIGENTE" && (
                            <a
                              href={reg.urlDescargaPdf}
                              target="_blank"
                              rel="noreferrer"
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              PDF
                            </a>
                          )}
                          {puedeCambiarEstado && (
                            <button
                              type="button"
                              onClick={() => {
                                setRegistroEnAccion(reg);
                                setNuevoEstado(reg.estado === "VIGENTE" ? "REVOCADO" : "VIGENTE");
                                setMotivoEstado("");
                                setErrorEstado(null);
                              }}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              Cambiar estado
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>

      {registroEnAccion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              Actualizar estado del CVD
            </h3>
            <p className="mt-1 font-mono text-xs text-slate-500">{registroEnAccion.cvd}</p>

            <form onSubmit={handleConfirmarEstado} className="mt-4 space-y-4">
              <div>
                <label htmlFor="nuevoEstadoCvd" className="block text-xs font-bold uppercase text-slate-600">
                  Nuevo estado
                </label>
                <select
                  id="nuevoEstadoCvd"
                  value={nuevoEstado}
                  onChange={(e) => setNuevoEstado(e.target.value as EstadoCvd)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                >
                  <option value="VIGENTE">VIGENTE</option>
                  <option value="ANULADO">ANULADO</option>
                  <option value="REVOCADO">REVOCADO</option>
                </select>
              </div>

              <div>
                <label htmlFor="motivoEstadoCvd" className="block text-xs font-bold uppercase text-slate-600">
                  Motivo {nuevoEstado !== "VIGENTE" ? "(obligatorio)" : "(opcional)"}
                </label>
                <textarea
                  id="motivoEstadoCvd"
                  rows={3}
                  required={nuevoEstado !== "VIGENTE"}
                  minLength={nuevoEstado !== "VIGENTE" ? 5 : undefined}
                  value={motivoEstado}
                  onChange={(e) => setMotivoEstado(e.target.value)}
                  placeholder="Indique el sustento administrativo del cambio de estado"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>

              {errorEstado && (
                <p role="alert" className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
                  {errorEstado}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRegistroEnAccion(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardandoEstado}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {guardandoEstado ? "Guardando..." : "Guardar"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
