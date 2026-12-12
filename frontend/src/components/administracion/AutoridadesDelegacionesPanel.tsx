import { useEffect, useState, type FormEvent } from "react";
import { apiClient } from "../../api/client";
import { useCatalogosOperativosQuery } from "../../services/asignacionesService";

interface FacultadEfectiva {
  codigo: string;
  origen: "PROPIA" | "ENCARGATURA" | "DELEGADA" | "TEMPORAL";
  ambito: string;
  areaId: string | null;
  expedienteId?: string | null;
  vigenteHasta?: string | null;
  documentoSustento?: string | null;
}

interface DelegacionItem {
  delegacionId: string;
  autoridadDeleganteNombre: string;
  usuarioDelegadoNombre: string;
  areaCodigo: string | null;
  codigoFacultad: string;
  alcance: string;
  documentoSustento: string;
  motivo: string;
  vigenteDesde: string;
  vigenteHasta: string;
  estadoEfectivo: string;
  esVigente: boolean;
}

interface ParticipanteItem {
  participanteId: string;
  expedienteId: string;
  nombreCompleto: string;
  tipoParticipacion: "EVALUADOR" | "JURADO" | "COMISION" | "ASESOR" | "SUPERVISOR" | "OTRO";
  facultadAlcance: string;
  documentoSustento: string;
  autoridadDesignanteNombre: string;
  vigenteDesde: string;
  vigenteHasta: string | null;
  estadoEfectivo: string;
  esVigente: boolean;
}

const ETIQUETA_ORIGEN: Record<FacultadEfectiva["origen"], { texto: string; clase: string }> = {
  PROPIA: { texto: "Propia", clase: "bg-blue-100 text-blue-800" },
  ENCARGATURA: { texto: "Encargatura", clase: "bg-purple-100 text-purple-800" },
  DELEGADA: { texto: "Delegada", clase: "bg-amber-100 text-amber-900" },
  TEMPORAL: { texto: "Temporal (Expediente)", clase: "bg-teal-100 text-teal-800" },
};

export default function AutoridadesDelegacionesPanel() {
  const { data: catalogos } = useCatalogosOperativosQuery(true);
  const personas = catalogos?.personas ?? [];
  const areas = catalogos?.areas ?? [];

  const [tab, setTab] = useState<"DELEGACIONES" | "PARTICIPANTES" | "FACULTADES">("DELEGACIONES");
  const [esquemaM48Disponible, setEsquemaM48Disponible] = useState(true);
  const [delegaciones, setDelegaciones] = useState<DelegacionItem[]>([]);
  const [participantes, setParticipantes] = useState<ParticipanteItem[]>([]);
  const [usuarioConsultaId, setUsuarioConsultaId] = useState("");
  const [facultades, setFacultades] = useState<FacultadEfectiva[]>([]);
  const [cargando, setCargando] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");

  // Form Delegación
  const [deleganteId, setDeleganteId] = useState("");
  const [delegadoId, setDelegadoId] = useState("");
  const [areaDelId, setAreaDelId] = useState("");
  const [codigoFacultad, setCodigoFacultad] = useState("EXPEDIENTE_ASIGNAR");
  const [sustentoDel, setSustentoDel] = useState("");
  const [motivoDel, setMotivoDel] = useState("");
  const [finDel, setFinDel] = useState(() => new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 16));

  // Form Participante Temporal
  const [expPartId, setExpPartId] = useState("");
  const [usuarioPartId, setUsuarioPartId] = useState("");
  const [autoridadPartId, setAutoridadPartId] = useState("");
  const [tipoPart, setTipoPart] = useState<ParticipanteItem["tipoParticipacion"]>("EVALUADOR");
  const [alcancePart, setAlcancePart] = useState("EXPEDIENTE_EVALUAR");
  const [sustentoPart, setSustentoPart] = useState("");

  async function cargarTodo() {
    setCargando(true);
    setError("");
    try {
      const [resDel, resPart] = await Promise.all([
        apiClient.get<{ data: { esquemaDisponible: boolean; items: DelegacionItem[] } }>("/api/v1/admin/delegaciones"),
        apiClient.get<{ data: { esquemaDisponible: boolean; items: ParticipanteItem[] } }>("/api/v1/admin/participantes-temporales"),
      ]);
      const dData = resDel.data?.data;
      const pData = resPart.data?.data;
      setEsquemaM48Disponible(Boolean(dData?.esquemaDisponible && pData?.esquemaDisponible));
      setDelegaciones(dData?.items ?? []);
      setParticipantes(pData?.items ?? []);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "No se pudo consultar delegaciones y participantes temporales.");
    } finally {
      setCargando(false);
    }
  }

  useEffect(() => {
    void cargarTodo();
  }, []);

  async function consultarFacultades(uid: string) {
    setUsuarioConsultaId(uid);
    if (!uid) {
      setFacultades([]);
      return;
    }
    setError("");
    try {
      const res = await apiClient.get<{ data: { facultades: FacultadEfectiva[] } }>(
        `/api/v1/admin/autoridades/facultades-efectivas/${encodeURIComponent(uid)}`,
      );
      setFacultades(res.data?.data?.facultades ?? []);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "No se pudieron consultar las facultades efectivas.");
    }
  }

  async function manejarCrearDelegacion(e: FormEvent) {
    e.preventDefault();
    setError("");
    setMensaje("");
    try {
      await apiClient.post("/api/v1/admin/delegaciones", {
        autoridadDeleganteId: deleganteId,
        usuarioDelegadoId: delegadoId,
        areaId: areaDelId || null,
        codigoFacultad,
        alcance: "AREA",
        documentoSustento: sustentoDel.trim(),
        motivo: motivoDel.trim(),
        vigenteHasta: new Date(finDel).toISOString(),
      });
      setMensaje("Delegación limitada registrada con trazabilidad y prohibición de subdelegación.");
      setSustentoDel("");
      setMotivoDel("");
      await cargarTodo();
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || err?.message || "No se pudo registrar la delegación.");
    }
  }

  async function manejarRevocarDelegacion(id: string) {
    setError("");
    setMensaje("");
    try {
      await apiClient.patch(`/api/v1/admin/delegaciones/${encodeURIComponent(id)}/revocar`, {
        motivo: "Revocación administrativa controlada desde panel de autoridades",
      });
      setMensaje("Delegación revocada y sesiones del delegado invalidadas mediante M47.");
      await cargarTodo();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "No se pudo revocar la delegación.");
    }
  }

  async function manejarCrearParticipante(e: FormEvent) {
    e.preventDefault();
    setError("");
    setMensaje("");
    try {
      await apiClient.post("/api/v1/admin/participantes-temporales", {
        expedienteId: expPartId.trim(),
        usuarioId: usuarioPartId,
        autoridadDesignanteId: autoridadPartId,
        tipoParticipacion: tipoPart,
        facultadAlcance: alcancePart.trim(),
        documentoSustento: sustentoPart.trim(),
      });
      setMensaje("Participante temporal designado exclusivamente para el expediente indicado.");
      setSustentoPart("");
      await cargarTodo();
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.response?.data?.message || err?.message || "No se pudo designar al participante temporal.");
    }
  }

  async function manejarRevocarParticipante(id: string) {
    setError("");
    setMensaje("");
    try {
      await apiClient.patch(`/api/v1/admin/participantes-temporales/${encodeURIComponent(id)}/revocar`, {
        motivo: "Cierre de participación temporal desde panel de autoridades",
      });
      setMensaje("Participación temporal revocada y sesión del participante invalidada (M47).");
      await cargarTodo();
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || "No se pudo revocar al participante.");
    }
  }

  return (
    <section className="mt-8 rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Autoridades Efectivas, Delegaciones y Participantes Temporales (IMP-03)
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Diferencia facultades <strong>Propias</strong>, por <strong>Encargatura</strong>, <strong>Delegadas</strong> (no subdelegables) y <strong>Temporales</strong> por expediente (Evaluadores, Jurados, Comisiones, Asesores, Supervisores).
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 text-xs font-semibold">
          {(["DELEGACIONES", "PARTICIPANTES", "FACULTADES"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-1.5 cursor-pointer ${tab === t ? "bg-white text-blue-800 shadow-xs" : "text-slate-600"}`}
            >
              {t === "DELEGACIONES" ? `Delegaciones (${delegaciones.length})` : t === "PARTICIPANTES" ? `Participantes (${participantes.length})` : "Facultades efectivas"}
            </button>
          ))}
        </div>
      </div>

      {!esquemaM48Disponible && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <strong>Migración 48 pendiente de autorización:</strong> las tablas <code className="font-mono">sigd_org.delegacion_facultad</code> y <code className="font-mono">sigd_org.participante_temporal</code> se encuentran preparadas en <code className="font-mono">48_sigd_org_autoridades_delegaciones_participantes.sql</code> y se habilitarán en cuanto se autorice su aplicación. La consulta de facultades propias y encargaturas vigentes (M46) permanece operativa.
        </div>
      )}

      {mensaje && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{mensaje}</div>}
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}

      {tab === "DELEGACIONES" && (
        <div className="space-y-4">
          <form onSubmit={manejarCrearDelegacion} className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 md:grid-cols-3 text-xs">
            <div>
              <label className="mb-1 block font-semibold">Autoridad delegante</label>
              <select value={deleganteId} onChange={(e) => setDeleganteId(e.target.value)} required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2">
                <option value="">Seleccionar delegante…</option>
                {personas.map((p) => <option key={p.id} value={p.id}>{p.nombreCompleto} ({p.username})</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Persona delegada</label>
              <select value={delegadoId} onChange={(e) => setDelegadoId(e.target.value)} required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2">
                <option value="">Seleccionar delegado…</option>
                {personas.map((p) => <option key={p.id} value={p.id}>{p.nombreCompleto} ({p.username})</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Área de alcance</label>
              <select value={areaDelId} onChange={(e) => setAreaDelId(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-2">
                <option value="">Seleccionar área…</option>
                {areas.map((a) => <option key={a.id} value={a.id}>{a.codigo} — {a.nombre}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Facultad delegable</label>
              <input value={codigoFacultad} onChange={(e) => setCodigoFacultad(e.target.value)} required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2 font-mono uppercase" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Sustento documental</label>
              <input value={sustentoDel} onChange={(e) => setSustentoDel(e.target.value)} placeholder="Ej. MEMO-010-2026-DG" required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Vigente hasta</label>
              <input type="datetime-local" value={finDel} onChange={(e) => setFinDel(e.target.value)} required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2" />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block font-semibold">Motivo</label>
              <input value={motivoDel} onChange={(e) => setMotivoDel(e.target.value)} placeholder="Motivo institucional de la delegación limitada" required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2" />
            </div>
            <div className="flex items-end">
              <button type="submit" disabled={!esquemaM48Disponible} className="w-full rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer">
                Registrar delegación
              </button>
            </div>
          </form>

          {cargando ? (
            <p className="text-xs text-slate-500">Cargando delegaciones…</p>
          ) : delegaciones.length === 0 ? (
            <p className="text-xs text-slate-500 italic">No existen delegaciones registradas.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Facultad</th>
                    <th className="px-3 py-2">Delegante → Delegado</th>
                    <th className="px-3 py-2">Sustento / Vigencia</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {delegaciones.map((d) => (
                    <tr key={d.delegacionId}>
                      <td className="px-3 py-2 font-mono font-bold text-amber-900">
                        {d.codigoFacultad}
                        <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px]">Delegada</span>
                      </td>
                      <td className="px-3 py-2">{d.autoridadDeleganteNombre} → <strong>{d.usuarioDelegadoNombre}</strong></td>
                      <td className="px-3 py-2">{d.documentoSustento} · hasta {new Date(d.vigenteHasta).toLocaleDateString("es-PE")}</td>
                      <td className="px-3 py-2 font-semibold">{d.estadoEfectivo}</td>
                      <td className="px-3 py-2">
                        {d.esVigente && (
                          <button type="button" onClick={() => void manejarRevocarDelegacion(d.delegacionId)} className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer">
                            Revocar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "PARTICIPANTES" && (
        <div className="space-y-4">
          <form onSubmit={manejarCrearParticipante} className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 md:grid-cols-3 text-xs">
            <div>
              <label className="mb-1 block font-semibold">Expediente (UUID)</label>
              <input value={expPartId} onChange={(e) => setExpPartId(e.target.value)} placeholder="UUID del expediente asignado" required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2 font-mono" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Persona designada</label>
              <select value={usuarioPartId} onChange={(e) => setUsuarioPartId(e.target.value)} required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2">
                <option value="">Seleccionar persona…</option>
                {personas.map((p) => <option key={p.id} value={p.id}>{p.nombreCompleto} ({p.username})</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Tipo de participación</label>
              <select value={tipoPart} onChange={(e) => setTipoPart(e.target.value as any)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-2">
                <option value="EVALUADOR">Evaluador</option>
                <option value="JURADO">Jurado</option>
                <option value="COMISION">Comisión</option>
                <option value="ASESOR">Asesor</option>
                <option value="SUPERVISOR">Supervisor</option>
                <option value="OTRO">Otro participante designado</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Autoridad designante</label>
              <select value={autoridadPartId} onChange={(e) => setAutoridadPartId(e.target.value)} required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2">
                <option value="">Seleccionar autoridad…</option>
                {personas.map((p) => <option key={p.id} value={p.id}>{p.nombreCompleto} ({p.username})</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Facultad / alcance</label>
              <input value={alcancePart} onChange={(e) => setAlcancePart(e.target.value)} required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Sustento documental</label>
              <input value={sustentoPart} onChange={(e) => setSustentoPart(e.target.value)} placeholder="Ej. OFICIO-020-2026-UA" required className="w-full rounded border border-slate-300 bg-white px-2.5 py-2" />
            </div>
            <div className="md:col-span-3 flex justify-end">
              <button type="submit" disabled={!esquemaM48Disponible} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer">
                Designar participante temporal
              </button>
            </div>
          </form>

          {participantes.length === 0 ? (
            <p className="text-xs text-slate-500 italic">No existen participantes temporales registrados.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Tipo / Alcance</th>
                    <th className="px-3 py-2">Participante</th>
                    <th className="px-3 py-2">Expediente</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {participantes.map((p) => (
                    <tr key={p.participanteId}>
                      <td className="px-3 py-2 font-semibold text-teal-900">{p.tipoParticipacion} · {p.facultadAlcance}</td>
                      <td className="px-3 py-2">{p.nombreCompleto}</td>
                      <td className="px-3 py-2 font-mono">{p.expedienteId}</td>
                      <td className="px-3 py-2">{p.estadoEfectivo}</td>
                      <td className="px-3 py-2">
                        {p.esVigente && (
                          <button type="button" onClick={() => void manejarRevocarParticipante(p.participanteId)} className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer">
                            Finalizar / Revocar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "FACULTADES" && (
        <div className="space-y-4 text-xs">
          <div className="max-w-md">
            <label className="mb-1 block font-semibold">Consultar facultades efectivas de usuario</label>
            <select value={usuarioConsultaId} onChange={(e) => void consultarFacultades(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-3 py-2">
              <option value="">Seleccionar persona…</option>
              {personas.map((p) => <option key={p.id} value={p.id}>{p.nombreCompleto} ({p.username})</option>)}
            </select>
          </div>
          {facultades.length === 0 ? (
            <p className="text-slate-500 italic">Seleccione una cuenta para inspeccionar sus facultades efectivas (propias, encargaturas, delegadas y temporales).</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {facultades.map((f, idx) => {
                const badge = ETIQUETA_ORIGEN[f.origen];
                return (
                  <span key={`${f.codigo}-${f.origen}-${idx}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badge.clase}`}>{badge.texto}</span>
                    <span className="font-mono font-semibold text-slate-800">{f.codigo}</span>
                    <span className="text-slate-500">({f.ambito})</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
