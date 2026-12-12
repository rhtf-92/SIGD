import { useEffect, useState } from "react";
import { apiClient } from "../../api/client";

interface VinculoPendienteItem {
  vinculoId: string;
  idPersona: string;
  idUsuario: string | null;
  nombreCompleto: string;
  usuario: string | null;
  tipoVinculo: string;
  estado: string;
  programaCodigo: string | null;
  fechaInicio?: string | null;
  fechaFin: string | null;
  modalidadPractica: "ACADEMICA" | "ADMINISTRATIVA" | null;
  areaReceptoraId: string | null;
  areaReceptoraNombre: string | null;
  supervisorId: string | null;
  supervisorNombre: string | null;
  evidenciaVerificada: boolean;
  evidenciaReferencia: string | null;
  creadoEn: string;
}

function resolverFuentePorTipo(
  tipoVinculo: string,
  modalidadPractica?: "ACADEMICA" | "ADMINISTRATIVA" | null,
): string {
  if (
    tipoVinculo === "ESTUDIANTE" ||
    tipoVinculo === "EGRESADO" ||
    tipoVinculo === "TITULADO" ||
    (tipoVinculo === "PRACTICANTE_INTERNO" && modalidadPractica === "ACADEMICA")
  ) {
    return "SECRETARIA_ACADEMICA";
  }
  if (tipoVinculo === "DIRECTIVO") return "DIRECCION_GENERAL";
  return "RRHH_ADMINISTRACION";
}

export default function ValidacionVinculosPage() {
  const [estadoVista, setEstadoVista] = useState<"PENDIENTE_VALIDACION" | "ACTIVO" | "SUSPENDIDO">(
    "PENDIENTE_VALIDACION",
  );
  const [items, setItems] = useState<VinculoPendienteItem[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [sustento, setSustento] = useState("ACTA-VAL-2026");

  const cargar = async (estado = estadoVista) => {
    setCargando(true);
    setError("");
    try {
      const res = await apiClient.get("/api/v1/admin/vinculos/pendientes", {
        params: estado === "PENDIENTE_VALIDACION" ? undefined : { estado },
      });
      setItems(res.data?.data ?? []);
    } catch (e: any) {
      setError(e?.response?.data?.detail ?? e?.response?.data?.message ?? "No cuenta con autoridad validadora vigente.");
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    void cargar(estadoVista);
  }, [estadoVista]);

  const validar = async (item: VinculoPendienteItem) => {
    setError("");
    setMensaje("");
    try {
      const ruta = item.idUsuario
        ? `/api/v1/admin/usuarios/${item.idUsuario}/vinculos/${item.vinculoId}/validar`
        : `/api/v1/admin/usuarios/personas/${item.idPersona}/vinculos/${item.vinculoId}/validar`;
      await apiClient.post(ruta, {
        fuenteValidacion: resolverFuentePorTipo(item.tipoVinculo, item.modalidadPractica),
        documentoSustento: sustento.trim() || "ACTA-VAL-2026",
      });
      setMensaje(`Vínculo ${item.tipoVinculo} validado correctamente.`);
      await cargar(estadoVista);
    } catch (e: any) {
      setError(e?.response?.data?.detail ?? e?.response?.data?.message ?? "No se pudo validar el vínculo.");
    }
  };

  const cambiarEstado = async (item: VinculoPendienteItem, estadoDestino: "SUSPENDIDO" | "CESADO") => {
    setError("");
    setMensaje("");
    try {
      const ruta = item.idUsuario
        ? `/api/v1/admin/usuarios/${item.idUsuario}/vinculos/${item.vinculoId}/estado`
        : `/api/v1/admin/usuarios/personas/${item.idPersona}/vinculos/${item.vinculoId}/estado`;
      await apiClient.post(ruta, {
        estado: estadoDestino,
        motivoCese: sustento.trim() || `${estadoDestino} por autoridad validadora competente`,
      });
      setMensaje(`Vínculo ${item.tipoVinculo} actualizado a ${estadoDestino} (sesiones revocadas mediante M47).`);
      await cargar(estadoVista);
    } catch (e: any) {
      setError(e?.response?.data?.detail ?? e?.response?.data?.message ?? "No se pudo actualizar el estado del vínculo.");
    }
  };

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 text-slate-900">
      <header className="mb-6">
        <h1 className="text-xl font-bold">Validación de Vínculos Institucionales</h1>
        <p className="text-sm text-slate-600">
          Bandeja acotada a la competencia de la autoridad validadora vigente (sin requerir administración global de usuarios).
        </p>
      </header>

      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setEstadoVista("PENDIENTE_VALIDACION")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
              estadoVista === "PENDIENTE_VALIDACION"
                ? "bg-blue-700 text-white"
                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            Pendientes de validación
          </button>
          <button
            type="button"
            onClick={() => setEstadoVista("ACTIVO")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
              estadoVista === "ACTIVO"
                ? "bg-blue-700 text-white"
                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            Activos (Suspender / Cesar)
          </button>
          <button
            type="button"
            onClick={() => setEstadoVista("SUSPENDIDO")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
              estadoVista === "SUSPENDIDO"
                ? "bg-blue-700 text-white"
                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            Suspendidos (Reactivar / Cesar)
          </button>
        </div>

        <div className="w-full max-w-md">
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Documento de sustento / motivo de actuación
          </label>
          <input
            value={sustento}
            onChange={(e) => setSustento(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs"
          />
        </div>
      </div>

      {mensaje && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{mensaje}</div>}
      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}

      {cargando ? (
        <p className="text-xs text-slate-500">Cargando vínculos institucionales…</p>
      ) : error ? null : items.length === 0 ? (
        <p className="text-xs text-slate-500 italic">
          No existen vínculos en estado {estadoVista} dentro de su competencia institucional.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full table-fixed text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="w-[23%] px-3 py-2">Persona / Cuenta</th>
                <th className="w-[37%] px-3 py-2">Tipo / Modalidad / Detalle</th>
                <th className="w-[22%] px-3 py-2">Evidencia</th>
                <th className="w-[18%] px-3 py-2">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.vinculoId} className="align-top">
                  <td className="px-3 py-2 break-words">
                    <div className="font-semibold">{item.nombreCompleto}</div>
                    <div className="text-[11px] text-slate-500 break-all">{item.usuario ?? item.idPersona}</div>
                  </td>
                  <td className="px-3 py-2 break-words">
                    <div className="font-mono font-semibold break-words">
                      {item.tipoVinculo}
                      {item.modalidadPractica ? ` · ${item.modalidadPractica}` : ""}
                      {item.programaCodigo ? ` · ${item.programaCodigo}` : ""}
                    </div>
                    {item.tipoVinculo === "PRACTICANTE_INTERNO" && (
                      <div className="mt-0.5 text-[11px] text-slate-600 break-words">
                        Área: {item.areaReceptoraNombre ?? item.areaReceptoraId ?? "—"} · Supervisor:{" "}
                        {item.supervisorNombre ?? item.supervisorId ?? "—"}
                        {item.fechaInicio ? ` · Inicio: ${item.fechaInicio.slice(0, 10)}` : ""}
                        {item.fechaFin ? ` · Fin: ${item.fechaFin.slice(0, 10)}` : ""}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 break-words">
                    {item.evidenciaVerificada ? `Verificada (${item.evidenciaReferencia ?? "OK"})` : "Pendiente de evidencia"}
                  </td>
                  <td className="px-3 py-2">
                    {estadoVista === "PENDIENTE_VALIDACION" ? (
                      <button
                        type="button"
                        disabled={!item.evidenciaVerificada}
                        onClick={() => void validar(item)}
                        className="rounded bg-blue-700 px-2.5 py-1.5 font-semibold text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        Validar vínculo
                      </button>
                    ) : estadoVista === "SUSPENDIDO" ? (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={!item.evidenciaVerificada}
                          onClick={() => void validar(item)}
                          className="rounded bg-emerald-700 px-2.5 py-1 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          Reactivar
                        </button>
                        <button
                          type="button"
                          onClick={() => void cambiarEstado(item, "CESADO")}
                          className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                        >
                          Cesar
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => void cambiarEstado(item, "SUSPENDIDO")}
                          className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                        >
                          Suspender
                        </button>
                        <button
                          type="button"
                          onClick={() => void cambiarEstado(item, "CESADO")}
                          className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                        >
                          Cesar
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
