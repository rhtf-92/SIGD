import { AlertTriangle, CheckCircle2, Info, Lock } from "lucide-react";
import type { CategoriaPermisoUi, PermisoCatalogoItem } from "../../../services/rbacAdminService";

const CATEGORIAS_ORDENADAS: readonly CategoriaPermisoUi[] = [
  "Expedientes",
  "Documentos",
  "Firma",
  "Tesorería",
  "Auditoría",
  "Administración",
  "Portal ciudadano",
];

interface ArbolPermisosPanelProps {
  permisosCatalogo: PermisoCatalogoItem[];
  permisosSeleccionados: string[];
  onChangeSeleccion?: (nuevos: string[]) => void;
  soloLectura?: boolean;
  esAdministracionTecnica?: boolean;
  esPerfilSoloLectura?: boolean;
  esPerfilSistema?: boolean;
}

function esIncompatibleConPerfil(
  permiso: PermisoCatalogoItem,
  esAdministracionTecnica?: boolean,
  esPerfilSoloLectura?: boolean,
): { incompatible: boolean; razon?: string } {
  const c = permiso.codigo.toUpperCase();
  if (permiso.esHeredadoCompatibilidad) {
    return {
      incompatible: true,
      razon: `Heredado en COMPATIBILIDAD (${permiso.codigoReemplazo ?? "reemplazado"})`,
    };
  }
  if (esAdministracionTecnica && ["Expedientes", "Documentos", "Firma", "Tesorería", "Portal ciudadano"].includes(permiso.categoriaUi)) {
    return {
      incompatible: true,
      razon: "Incompatible con administración técnica (separación técnico/negocio)",
    };
  }
  if (
    esPerfilSoloLectura &&
    !["EXPEDIENTE_VER", "DOCUMENTO_VER", "PAGO_VER", "REPORTE_LEER", "AUDITORIA_GLOBAL_VER", "PERMISO_COMPARAR_VER", "CIUDADANO_EXPEDIENTE_VER"].includes(c)
  ) {
    return {
      incompatible: true,
      razon: "Incompatible con perfil de auditoría (solo lectura)",
    };
  }
  return { incompatible: false };
}

export default function ArbolPermisosPanel({
  permisosCatalogo,
  permisosSeleccionados,
  onChangeSeleccion,
  soloLectura = false,
  esAdministracionTecnica = false,
  esPerfilSoloLectura = false,
  esPerfilSistema = false,
}: ArbolPermisosPanelProps) {
  const activosSet = new Set(permisosSeleccionados.map((p) => p.toUpperCase()));

  const togglePermiso = (codigo: string, bloqueado: boolean) => {
    if (soloLectura || !onChangeSeleccion || bloqueado) return;
    const next = new Set(activosSet);
    if (next.has(codigo)) next.delete(codigo);
    else next.add(codigo);
    onChangeSeleccion([...next].sort());
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs text-blue-900">
        <p className="font-semibold flex items-center gap-1.5">
          <Info className="h-4 w-4 shrink-0" />
          Catálogo de {permisosCatalogo.length} permisos agrupados en 7 categorías canónicas (M62)
        </p>
        <p className="mt-1 text-blue-800">
          Los permisos críticos (firma, resolución, emisión, devoluciones y gobierno de seguridad) y los 3 códigos en{" "}
          <strong>COMPATIBILIDAD</strong> están protegidos en el árbol y validados estrictamente en el backend.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {CATEGORIAS_ORDENADAS.map((categoria) => {
          const items = permisosCatalogo.filter((p) => p.categoriaUi === categoria);
          const habilitadosCount = items.filter((p) => activosSet.has(p.codigo)).length;

          return (
            <section key={categoria} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <header className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-sm font-bold text-slate-900">{categoria}</h3>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  {habilitadosCount} / {items.length}
                </span>
              </header>

              {items.length === 0 ? (
                <p className="text-xs text-slate-500">Sin permisos en esta categoría.</p>
              ) : (
                <ul className="space-y-2">
                  {items.map((perm) => {
                    const checked = activosSet.has(perm.codigo);
                    const comp = esIncompatibleConPerfil(perm, esAdministracionTecnica, esPerfilSoloLectura);
                    // Un permiso crítico nunca puede otorgarse automáticamente desde el árbol
                    const restringidoParaOtorgar =
                      perm.restringidoEnArbol ||
                      comp.incompatible ||
                      (esPerfilSistema && perm.esPrivilegioCritico);
                    const deshabilitado = soloLectura || (!checked && restringidoParaOtorgar) || (checked && perm.esPrivilegioCritico);

                    return (
                      <li
                        key={perm.codigo}
                        className={`rounded-lg border p-2.5 text-xs transition ${
                          checked
                            ? "border-emerald-200 bg-emerald-50/40"
                            : comp.incompatible
                              ? "border-slate-200 bg-slate-100/70 opacity-80"
                              : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={deshabilitado}
                            onChange={() => togglePermiso(perm.codigo, deshabilitado)}
                            aria-label={`${perm.codigo} (${categoria})`}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 disabled:cursor-not-allowed"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <code className="font-mono font-bold text-slate-900">{perm.codigo}</code>
                              {checked && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  <CheckCircle2 className="h-3 w-3" /> Habilitado
                                </span>
                              )}
                              {perm.esHeredadoCompatibilidad && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                  <AlertTriangle className="h-3 w-3" /> Heredado · COMPATIBILIDAD
                                </span>
                              )}
                              {perm.esPrivilegioCritico && !perm.esHeredadoCompatibilidad && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                                  <Lock className="h-3 w-3" /> Restringido (Crítico)
                                </span>
                              )}
                              {comp.incompatible && !perm.esHeredadoCompatibilidad && (
                                <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                                  Incompatible
                                </span>
                              )}
                            </div>
                            <p className="text-slate-700">{perm.nombre}</p>
                            {(perm.motivoRestriccion || comp.razon) && (
                              <p className="text-[11px] text-slate-500">{comp.razon ?? perm.motivoRestriccion}</p>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
