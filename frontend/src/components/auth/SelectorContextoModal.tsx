import { useEffect, useState } from "react";
import { Briefcase, CheckCircle2, AlertTriangle, X, LogOut } from "lucide-react";
import { useAuthStore, type ContextoUsuario } from "../../stores/authStore";
import { puedeUsarContextoPersonal } from "../../utils/portales";

interface SelectorContextoModalProps {
  abierto: boolean;
  alCerrar?: () => void;
  alCambiarContexto?: (contexto: ContextoUsuario) => void;
  bloqueante?: boolean;
}

export default function SelectorContextoModal({
  abierto,
  alCerrar,
  alCambiarContexto,
  bloqueante = false,
}: SelectorContextoModalProps) {
  const { usuario, seleccionarContexto, logout } = useAuthStore();
  const [seleccionandoId, setSeleccionandoId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!abierto || bloqueante || !alCerrar) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        alCerrar();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [abierto, bloqueante, alCerrar]);

  if (!abierto) return null;

  const contextos = usuario?.contextosDisponibles ?? [];
  const mostrarPersonal = puedeUsarContextoPersonal(usuario);
  const contextoPersonal = mostrarPersonal
    ? (usuario?.contextoPersonalDisponible ?? (
        usuario?.id
          ? {
              idAsignacion: usuario.id,
              tipo: "PERSONAL" as const,
              codigo: "PERSONAL",
              nombre: "Contexto Personal (Mis Trámites)",
              areaId: null,
              areaNombre: null,
              permisos: [],
              vigenteDesde: new Date(0).toISOString(),
              vigenteHasta: null,
              activo: true,
            }
          : null
      ))
    : null;
  const activo = usuario?.contextoActivo;
  const listaCompleta = mostrarPersonal && contextoPersonal ? [...contextos, contextoPersonal] : contextos;

  async function handleSeleccionar(idAsignacion: string) {
    if (seleccionandoId) return;
    setSeleccionandoId(idAsignacion);
    setError(null);
    try {
      const nuevoCtx = await seleccionarContexto(idAsignacion);
      if (nuevoCtx && alCambiarContexto) {
        alCambiarContexto(nuevoCtx);
      }
      if (alCerrar) alCerrar();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo cambiar el contexto de trabajo. Intente nuevamente."
      );
    } finally {
      setSeleccionandoId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-selector-contexto"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200"
    >
      <div className="relative w-full max-w-lg max-w-[calc(100vw-1.5rem)] max-h-[calc(100vh-2rem)] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-100 overflow-hidden">
        {/* Encabezado */}
        <div className="bg-[#004D9E] px-4 sm:px-6 py-4 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="rounded-lg bg-white/10 p-2 shrink-0">
              <Briefcase className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 id="titulo-selector-contexto" className="text-base sm:text-lg font-bold break-words">
                Contexto de Trabajo Institucional
              </h2>
              <p className="text-xs text-white/80 break-words">
                Seleccione el rol o capacidad operativa para esta sesión
              </p>
            </div>
          </div>
          {!bloqueante && alCerrar && (
            <button
              type="button"
              onClick={alCerrar}
              className="rounded-lg p-1.5 text-white/80 hover:bg-white/10 hover:text-white transition cursor-pointer shrink-0"
              aria-label="Cerrar modal"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Mensaje de Advertencia si es Selección Obligatoria */}
        {bloqueante && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-3 flex items-start gap-3 shrink-0">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-800 font-medium break-words">
              Su cuenta cuenta con múltiples asignaciones. Debe seleccionar el contexto con el que operará antes de acceder a los módulos institucionales.
            </p>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="mx-4 sm:mx-6 mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 break-words shrink-0">
            {error}
          </div>
        )}

        {/* Lista de Contextos */}
        <div className="flex-1 p-4 sm:p-6 space-y-3 overflow-y-auto">
          {listaCompleta.length === 0 ? (
            <div className="text-center py-8 text-slate-500 text-sm">
              No tiene asignaciones o capacidades activas registradas.
            </div>
          ) : (
            listaCompleta.map((ctx: ContextoUsuario) => {
              const esActivo = activo?.idAsignacion === ctx.idAsignacion;
              const cargando = seleccionandoId === ctx.idAsignacion;

              return (
                <div
                  key={ctx.idAsignacion}
                  className={`rounded-xl border p-4 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 ${
                    esActivo
                      ? "border-[#004D9E] bg-blue-50/50 shadow-xs ring-1 ring-[#004D9E]"
                      : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full font-semibold uppercase tracking-wider shrink-0 ${
                          ctx.tipo === "ROL"
                            ? "bg-blue-100 text-[#004D9E]"
                            : ctx.tipo === "PERSONAL"
                              ? "bg-violet-100 text-violet-800"
                              : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {ctx.tipo}
                      </span>
                      <h3 className="font-semibold text-slate-900 text-sm break-words min-w-0">
                        {ctx.nombre}
                      </h3>
                    </div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-medium text-slate-500 shrink-0">Ámbito:</span>
                      <span className="break-words min-w-0">
                        {ctx.tipo === "PERSONAL"
                          ? "Trámites personales (sin privilegios operativos)"
                          : ctx.areaNombre
                            ? ctx.areaNombre
                            : "Institucional Global"}
                      </span>
                    </div>
                  </div>

                  <div className="shrink-0 self-end sm:self-center">
                    {esActivo ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#004D9E] bg-white px-3 py-1.5 rounded-lg border border-[#004D9E]/30 shadow-xs whitespace-nowrap">
                        <CheckCircle2 className="w-4 h-4 text-[#004D9E]" />
                        Activo
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleSeleccionar(ctx.idAsignacion)}
                        disabled={cargando}
                        className="text-xs font-semibold px-4 py-2 rounded-lg bg-[#004D9E] hover:bg-[#003875] text-white transition disabled:opacity-50 cursor-pointer shadow-xs whitespace-nowrap"
                      >
                        {cargando ? "Cambiando…" : "Seleccionar"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pie */}
        <div className="bg-slate-50 px-4 sm:px-6 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 shrink-0">
          <span>{listaCompleta.length} {listaCompleta.length === 1 ? "asignación disponible" : "asignaciones disponibles"}</span>
          {bloqueante ? (
            <button
              type="button"
              onClick={() => {
                logout();
                alCerrar?.();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-red-700 transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Cerrar sesión
            </button>
          ) : (
            <span className="italic">El contexto rige las facultades en esta sesión</span>
          )}
        </div>
      </div>
    </div>
  );
}
