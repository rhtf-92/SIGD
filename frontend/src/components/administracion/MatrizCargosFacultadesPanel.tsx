import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../../api/client";
import { useAuthStore } from "../../stores/authStore";

interface MatrizCargosFacultadesResponse {
  reglaSegregacion: {
    cargoNoEquivaleARol: boolean;
    herenciaJerarquicaAutomatica: boolean;
    concedePermisosAutomaticos: boolean;
    nota: string;
  };
  autoridadesValidacionPropuestas: Array<{
    codigoAutoridad: string;
    organoPropuesto: string;
    tiposVinculoCompetentes: string[];
    tiposExcluidosPendientesDefinicion: string[];
    estadoAprobacion: string;
    concedePermisosAutomaticos: boolean;
  }>;
  matrizPropuestaVsEfectiva: Array<{
    codigoPerfil: string;
    cargoReferencial: string;
    cargosCodigos: string[];
    rolRbacAsociado: string;
    permisosPropuestos: string[];
    alcanceModelo: string;
    descripcionAlcance: string;
    herenciaJerarquicaAutomatica: boolean;
    observacionSegregacion: string;
    estadoPropuesta: string;
    rolRbacExisteEnBd: boolean;
    permisosEfectivosActualesEnRol: string[];
    ejecutableEnMotorActual?: boolean;
    mecanismoEjecucion?: string;
    dependenciaPendiente?: string | null;
    notaModelo: string;
  }>;
  asignacionesConAutorizacionEfectiva: Array<{
    idAsignacion: string;
    idUsuario: string;
    nombreCompleto: string;
    cargoCodigo: string;
    cargoNombre: string;
    areaCodigo: string;
    areaNombre: string;
    alcanceArea: string;
    esResponsableFormal: boolean;
    esEncargadoTemporal: boolean;
    rolesEfectivos: Array<{
      rolCodigo: string;
      rolNombre: string;
      areaCodigo: string | null;
      vigenteDesde: string;
      vigenteHasta: string | null;
      origenAutorizacion: string;
      permisosEfectivos: string[];
    }>;
    vigenteDesde: string;
    vigenteHasta: string | null;
  }>;
}

interface RequisitosActivacionResponse {
  modeloActivadoActual: boolean;
  listoParaActivar: boolean;
  esquemaM41Disponible: boolean;
  esquemaM46Disponible: boolean;
  cuentasInternasActivas: number;
  personasInternasDistintasActivas?: number;
  cuentasInternasConVinculoValidado?: number;
  personasInternasConVinculoValidado?: number;
  cuentasInternasPendientesValidacion?: number;
  personasInternasPendientesValidacion?: number;
  cuentasAdministrativasTecnicas?: number;
  cuentasExternas?: number;
  cuentasInactivas?: number;
  asignacionesVigentes?: number;
  asignacionesFinalizadas?: number;
  responsablesFormalesVigentes?: number;
  encargaturasVigentes?: number;
  cuentasSinVinculoActivoValidado: number;
  areasTotales: number;
  areasSinResponsableTitularFormal: number;
  autoridadesValidacionConfiguradas: number;
  encargaturasContradictorias: number;
  requisitosBloqueantes?: string[];
  observacionesInformativasNoBloqueantes?: string[];
  pendientes: string[];
}

export default function MatrizCargosFacultadesPanel() {
  const cuenta = useAuthStore((s) => s.usuario?.id ?? null);

  const { data: matriz, isLoading, error } = useQuery({
    queryKey: ["admin", "matriz-facultades", cuenta],
    queryFn: async () => {
      const res = await apiClient.get<{ data: MatrizCargosFacultadesResponse }>("/api/v1/admin/matriz-facultades");
      return res.data.data;
    },
    refetchOnWindowFocus: false,
  });

  const { data: requisitos } = useQuery({
    queryKey: ["admin", "identidad-requisitos", cuenta],
    queryFn: async () => {
      const res = await apiClient.get<{ data: RequisitosActivacionResponse }>("/api/v1/admin/identidad-activacion/requisitos");
      return res.data.data;
    },
    refetchOnWindowFocus: false,
  });

  if (isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
        Consultando matriz de cargos, facultades y alcances desde PostgreSQL...
      </div>
    );
  }

  if (error || !matriz) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        No se pudo cargar la matriz institucional de facultades.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-amber-200 bg-amber-50/80 p-5 text-xs text-amber-950 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold">
            Segregación Estructural: Cargo ≠ Rol · Propuesta ≠ Autorización Efectiva
          </h3>
          <span className="rounded-full bg-amber-200 px-2.5 py-0.5 font-bold text-amber-900">
            Modelo Identidad: {requisitos?.modeloActivadoActual ? "ACTIVO" : "PASIVO (desactivado)"}
          </span>
        </div>
        <p>{matriz.reglaSegregacion.nota}</p>
        {requisitos && (
          <div className="mt-2 space-y-3 rounded-lg border border-amber-300 bg-white/90 p-3.5 text-slate-800">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-[11px]">
              <div className="rounded border border-slate-200 bg-slate-50 p-2">
                <div className="text-slate-500">Internas activas</div>
                <div className="font-bold">{requisitos.cuentasInternasActivas} cuentas / {requisitos.personasInternasDistintasActivas ?? requisitos.cuentasInternasActivas} personas</div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2">
                <div className="text-slate-500">Vínculo validado / pendiente</div>
                <div className="font-bold">{requisitos.cuentasInternasConVinculoValidado ?? 0} validado · {requisitos.cuentasInternasPendientesValidacion ?? requisitos.cuentasSinVinculoActivoValidado} pend.</div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2">
                <div className="text-slate-500">Técnicas / Externas / Inactivas</div>
                <div className="font-bold">{requisitos.cuentasAdministrativasTecnicas ?? 0} admin · {requisitos.cuentasExternas ?? 0} ext · {requisitos.cuentasInactivas ?? 0} inact</div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2">
                <div className="text-slate-500">Asig. vig/fin · Resp · Enc · Aut</div>
                <div className="font-bold">{requisitos.asignacionesVigentes ?? 0}/{requisitos.asignacionesFinalizadas ?? 0} · {requisitos.responsablesFormalesVigentes ?? 0} · {requisitos.encargaturasVigentes ?? 0} · {requisitos.autoridadesValidacionConfiguradas}</div>
              </div>
            </div>
            {(requisitos.requisitosBloqueantes ?? requisitos.pendientes).length > 0 && (
              <div>
                <p className="font-bold text-red-800 mb-1">
                  Requisitos bloqueantes para activar SIGD_IDENTIDAD_MODELO_ACTIVO:
                </p>
                <ul className="list-disc pl-5 space-y-0.5 text-red-900">
                  {(requisitos.requisitosBloqueantes ?? requisitos.pendientes).map((p, idx) => (
                    <li key={idx}>{p}</li>
                  ))}
                </ul>
              </div>
            )}
            {requisitos.observacionesInformativasNoBloqueantes && requisitos.observacionesInformativasNoBloqueantes.length > 0 && (
              <div>
                <p className="font-bold text-slate-700 mb-1">
                  Observaciones informativas (NO bloquean activación):
                </p>
                <ul className="list-disc pl-5 space-y-0.5 text-slate-600">
                  {requisitos.observacionesInformativasNoBloqueantes.map((obs, idx) => (
                    <li key={idx}>{obs}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <h4 className="text-sm font-bold text-slate-900">
            Autoridades Propuestas de Validación de Vínculos (Pendientes de Aprobación — Sin Concesión Efectiva)
          </h4>
        </div>
        <div className="grid gap-3 p-5 md:grid-cols-3 text-xs">
          {matriz.autoridadesValidacionPropuestas.map((aut) => (
            <div key={aut.codigoAutoridad} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">{aut.organoPropuesto}</span>
                <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                  {aut.estadoAprobacion}
                </span>
              </div>
              <div className="text-slate-600">
                Competencia propuesta: <strong>{aut.tiposVinculoCompetentes.join(", ")}</strong>
              </div>
              <div className="text-[11px] text-slate-500">
                Excluidos hasta definición: {aut.tiposExcluidosPendientesDefinicion.join(", ")}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <h4 className="text-sm font-bold text-slate-900">
            Matriz Referencial de Cargos, Roles RBAC, Alcances y Permisos (Propuesta vs Efectiva)
          </h4>
          <p className="mt-0.5 text-xs text-slate-600">
            Sin herencia jerárquica automática: cada programa o unidad utiliza su alcance expreso sin duplicar roles ni conceder permisos pendientes como activos.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1050px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Cargo Referencial</th>
                <th className="px-4 py-3">Rol RBAC Base</th>
                <th className="px-4 py-3">Alcance y Segregación</th>
                <th className="px-4 py-3">Permisos Propuestos (Diseño)</th>
                <th className="px-4 py-3">Permisos Efectivos Reales en Rol</th>
                <th className="px-4 py-3">Estado Propuesta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {matriz.matrizPropuestaVsEfectiva.map((fila) => (
                <tr key={fila.codigoPerfil} className="hover:bg-slate-50/70 align-top">
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900">{fila.cargoReferencial}</div>
                    <div className="font-mono text-[11px] text-slate-500">{fila.cargosCodigos.join(", ")}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-blue-50 border border-blue-200 px-2 py-0.5 font-mono font-bold text-blue-800">
                      {fila.rolRbacAsociado}
                    </span>
                  </td>
                  <td className="px-4 py-3 space-y-1">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="inline-block rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                        {fila.alcanceModelo}
                      </span>
                      <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        fila.ejecutableEnMotorActual === false
                          ? "bg-red-100 text-red-800 border border-red-200"
                          : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      }`}>
                        {fila.ejecutableEnMotorActual === false ? "Cerrado / Pendiente" : "Ejecutable en motor"}
                      </span>
                    </div>
                    <div className="text-slate-600">{fila.descripcionAlcance}</div>
                    {fila.dependenciaPendiente && (
                      <div className="text-[11px] text-red-700">{fila.dependenciaPendiente}</div>
                    )}
                    <div className="text-[11px] text-amber-800">{fila.observacionSegregacion}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {fila.permisosPropuestos.map((p) => (
                        <span key={p} className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] text-amber-800">
                          {p}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {fila.permisosEfectivosActualesEnRol.length === 0 ? (
                        <span className="text-slate-400">Sin permisos asignados</span>
                      ) : (
                        fila.permisosEfectivosActualesEnRol.map((p) => (
                          <span key={p} className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] text-emerald-800">
                            {p}
                          </span>
                        ))
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-slate-100 border border-slate-300 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                      {fila.estadoPropuesta}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <h4 className="text-sm font-bold text-slate-900">
            Asignaciones Vigentes vs Autorización RBAC Efectiva ({matriz.asignacionesConAutorizacionEfectiva.length})
          </h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Persona</th>
                <th className="px-4 py-2.5">Cargo y Área (Asignación)</th>
                <th className="px-4 py-2.5">Vigencia Asignación</th>
                <th className="px-4 py-2.5">Origen y Autorización Efectiva en RBAC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {matriz.asignacionesConAutorizacionEfectiva.map((asig) => (
                <tr key={asig.idAsignacion}>
                  <td className="px-4 py-2.5 font-bold text-slate-900">{asig.nombreCompleto}</td>
                  <td className="px-4 py-2.5">
                    <div>{asig.cargoNombre} ({asig.cargoCodigo})</div>
                    <div className="text-[11px] text-slate-500">{asig.areaCodigo} — {asig.areaNombre}</div>
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">
                    Desde {new Date(asig.vigenteDesde).toLocaleDateString("es-PE")}
                    {asig.vigenteHasta ? ` hasta ${new Date(asig.vigenteHasta).toLocaleDateString("es-PE")}` : " (Indefinida)"}
                  </td>
                  <td className="px-4 py-2.5">
                    {asig.rolesEfectivos.length === 0 ? (
                      <span className="text-slate-400">Sin rol RBAC explícito</span>
                    ) : (
                      asig.rolesEfectivos.map((rol, idx) => (
                        <div key={idx} className="mb-1">
                          <span className="font-mono font-bold text-emerald-800">{rol.rolCodigo}</span>
                          {rol.areaCodigo && <span className="ml-1 text-slate-500">({rol.areaCodigo})</span>}
                          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                            {rol.origenAutorizacion}
                          </span>
                        </div>
                      ))
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
