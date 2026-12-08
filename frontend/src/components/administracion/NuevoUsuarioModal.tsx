import { useState, type FormEvent } from "react";
import { X, UserPlus, Search, ShieldCheck, AlertCircle } from "lucide-react";
import { apiClient } from "../../api/client";
import {
  buscarPersonaPorDocumento,
  otorgarHabilitacionUsuario,
  type AreaCatalogo,
  type RolCatalogo,
} from "../../services/adminUsuariosService";
import type { PersonaIdentidadExistente } from "../../types/usuarioAdmin";
import { useAuthStore } from "../../stores/authStore";

export interface NuevoUsuarioModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (nombre: string) => void;
  roles?: readonly RolCatalogo[];
  areas?: readonly AreaCatalogo[];
  rolSolicitante?: string;
}

const CATALOGO_VINCULOS = [
  { codigo: "ADMINISTRATIVO", label: "Administrativo (Interno)", condicion: "INTERNO" as const },
  { codigo: "DOCENTE", label: "Docente (Interno)", condicion: "INTERNO" as const },
  { codigo: "EGRESADO", label: "Egresado (Comunidad Académica Interna)", condicion: "INTERNO" as const },
  { codigo: "ESTUDIANTE_ACTIVO", label: "Estudiante Activo (Comunidad Interna)", condicion: "INTERNO" as const },
  { codigo: "TITULADO", label: "Titulado (Comunidad Académica Interna)", condicion: "INTERNO" as const },
  { codigo: "DIRECTIVO", label: "Directivo (Interno)", condicion: "INTERNO" as const },
  { codigo: "POSTULANTE", label: "Postulante (Externo)", condicion: "EXTERNO" as const },
  { codigo: "EXTERNO", label: "Ciudadano Externo", condicion: "EXTERNO" as const },
] as const;

export default function NuevoUsuarioModal({
  isOpen,
  onClose,
  onSuccess,
  roles = [],
  areas = [],
  rolSolicitante,
}: NuevoUsuarioModalProps) {
  const rolSesion = useAuthStore((s) => s.usuario?.rol);
  const esSuperAdmin = (rolSolicitante ?? rolSesion) === "SUPERADMINISTRADOR";

  const [numeroDocumento, setNumeroDocumento] = useState("");
  const [personaEncontrada, setPersonaEncontrada] = useState<PersonaIdentidadExistente | null>(null);
  const [buscandoPersona, setBuscandoPersona] = useState(false);

  const [nombres, setNombres] = useState("");
  const [apellidos, setApellidos] = useState("");
  const [correo, setCorreo] = useState("");
  const [usuario, setUsuario] = useState("");
  const [password, setPassword] = useState("");

  const [tipoVinculo, setTipoVinculo] = useState<string>("ADMINISTRATIVO");
  const [habilitarInstitucionalmente, setHabilitarInstitucionalmente] = useState(true);
  const [rolId, setRolId] = useState("");
  const [areaId, setAreaId] = useState("");
  const [fechaInicio, setFechaInicio] = useState("");
  const [fechaFin, setFechaFin] = useState("");
  const [motivo, setMotivo] = useState("");
  const [activo, setActivo] = useState(true);

  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const rolesDisponibles = roles.filter((r) => {
    const code = r.codigo.toUpperCase();
    if (code === "CIUDADANO") return false;
    if (!esSuperAdmin && (code === "DIRECTOR" || code === "SUPERADMINISTRADOR" || code === "ADMINISTRADOR")) {
      return false;
    }
    return true;
  });

  function resetearFormulario() {
    setNumeroDocumento("");
    setPersonaEncontrada(null);
    setNombres("");
    setApellidos("");
    setCorreo("");
    setUsuario("");
    setPassword("");
    setTipoVinculo("ADMINISTRATIVO");
    setHabilitarInstitucionalmente(true);
    setRolId("");
    setAreaId("");
    setFechaInicio("");
    setFechaFin("");
    setMotivo("");
    setActivo(true);
    setError(null);
  }

  function handleCerrar() {
    if (enviando) return;
    resetearFormulario();
    onClose();
  }

  async function handleBuscarPersona() {
    if (numeroDocumento.trim().length < 4) {
      setError("Ingrese al menos 4 dígitos de DNI/CE para verificar si la persona ya existe.");
      return;
    }
    setBuscandoPersona(true);
    setError(null);
    try {
      const res = await buscarPersonaPorDocumento(numeroDocumento.trim());
      setPersonaEncontrada(res);
      if (res.encontrada && res.persona) {
        if (res.persona.nombres) setNombres(res.persona.nombres);
        if (res.persona.apellidos) setApellidos(res.persona.apellidos);
        if (res.persona.correo && !correo) setCorreo(res.persona.correo);
        if (res.vinculos.length > 0) {
          setTipoVinculo(res.vinculos[0].codigo);
        }
      }
    } catch {
      setError("No se pudo consultar el padrón de personas por documento.");
    } finally {
      setBuscandoPersona(false);
    }
  }

  const cuentaPreexistente = personaEncontrada?.encontrada ? personaEncontrada.cuenta : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!/^\d{8}$/.test(numeroDocumento.trim())) {
      setError("El DNI debe contener exactamente 8 dígitos numéricos.");
      return;
    }

    // Caso A: La persona ya tiene cuenta SIGD (ej. EGRESADO con cuenta personal) -> no duplicar cuenta, habilitar directamente
    if (cuentaPreexistente) {
      if (!habilitarInstitucionalmente) {
        setError("Esta persona ya tiene cuenta registrada. Marque «Habilitar funciones institucionales» para asignarle un rol o use «Privilegios y Cargo».");
        return;
      }
      if (!rolId) {
        setError("Debe seleccionar el rol institucional para habilitar a esta persona.");
        return;
      }
      if (motivo.trim().length < 6) {
        setError("Debe indicar el motivo formal de la habilitación (mínimo 6 caracteres).");
        return;
      }

      setEnviando(true);
      try {
        await otorgarHabilitacionUsuario(cuentaPreexistente.idUsuario, {
          rolId,
          areaId: areaId || null,
          idVinculoOrigen: personaEncontrada?.vinculos[0]?.idVinculo ?? null,
          fechaInicio: fechaInicio ? new Date(fechaInicio).toISOString() : undefined,
          fechaFin: fechaFin ? new Date(fechaFin).toISOString() : null,
          motivo: motivo.trim(),
        });
        const nombreHabilitado = personaEncontrada?.persona?.nombreCompleto || cuentaPreexistente.usuario;
        resetearFormulario();
        onSuccess(`${nombreHabilitado} (habilitación institucional sobre cuenta existente)`);
        onClose();
      } catch (err: unknown) {
        const er = err as { response?: { data?: { detail?: string; message?: string } }; message?: string };
        setError(er?.response?.data?.detail || er?.response?.data?.message || er?.message || "No se pudo otorgar la habilitación institucional.");
      } finally {
        setEnviando(false);
      }
      return;
    }

    // Caso B: Crear nueva cuenta (asociando persona existente sin cuenta si corresponde)
    if (!nombres.trim() || !apellidos.trim()) {
      setError("Nombres y apellidos son obligatorios.");
      return;
    }
    const vinculoMeta = CATALOGO_VINCULOS.find((v) => v.codigo === tipoVinculo);
    if (habilitarInstitucionalmente && !correo.trim().toLowerCase().endsWith("@iestpsuiza.edu.pe")) {
      setError("Para cuentas con habilitación institucional directa, el correo debe pertenecer a @iestpsuiza.edu.pe");
      return;
    }
    if (!correo.trim().includes("@")) {
      setError("Ingrese un correo electrónico válido.");
      return;
    }
    if (usuario.trim().length < 3) {
      setError("El nombre de usuario debe contener al menos 3 caracteres.");
      return;
    }
    if (password.length < 8) {
      setError("La contraseña inicial debe tener al menos 8 caracteres.");
      return;
    }
    if (habilitarInstitucionalmente && !rolId) {
      setError("Debe seleccionar un rol institucional o desmarcar la habilitación institucional opcional.");
      return;
    }

    setEnviando(true);
    try {
      await apiClient.post("/api/v1/admin/usuarios/institucional", {
        tipoDocumento: "DNI",
        numeroDocumento: numeroDocumento.trim(),
        nombres: nombres.trim(),
        apellidos: apellidos.trim(),
        correo: correo.trim().toLowerCase(),
        usuario: usuario.trim(),
        password,
        habilitarInstitucionalmente,
        rolId: habilitarInstitucionalmente ? rolId : "",
        areaId: habilitarInstitucionalmente ? (areaId || null) : null,
        condicionActor: vinculoMeta?.condicion ?? "INTERNO",
        tipoVinculo,
        verificarVinculo: true,
        ...(fechaInicio ? { fechaInicio: new Date(fechaInicio).toISOString() } : {}),
        ...(fechaFin ? { fechaFin: new Date(fechaFin).toISOString() } : {}),
        ...(motivo.trim() ? { motivo: motivo.trim() } : {}),
        activo,
      });

      const nombreRegistrado = `${nombres.trim()} ${apellidos.trim()}`;
      resetearFormulario();
      onSuccess(nombreRegistrado);
      onClose();
    } catch (err: unknown) {
      const er = err as { response?: { data?: { detail?: string; message?: string } }; message?: string };
      setError(er?.response?.data?.detail || er?.response?.data?.message || er?.message || "Error al registrar el usuario.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-nuevo-usuario-titulo"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs overflow-y-auto"
    >
      <div className="my-8 w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
              <UserPlus className="h-5 w-5" />
            </div>
            <div>
              <h2 id="modal-nuevo-usuario-titulo" className="text-base font-bold text-slate-900">
                Nuevo Usuario Institucional
              </h2>
              <p className="text-xs text-slate-500">
                Verifica identidades existentes antes de crear cuenta y separa vínculo académico de habilitación laboral.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCerrar}
            aria-label="Cerrar modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Paso 1: Buscar Persona por Documento */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end">
              <div>
                <label htmlFor="modal-dni" className="block text-xs font-semibold text-slate-700">
                  DNI <span className="text-red-500">*</span>
                </label>
                <div className="mt-1 flex gap-1.5">
                  <input
                    id="modal-dni"
                    type="text"
                    required
                    maxLength={8}
                    pattern="\d{8}"
                    value={numeroDocumento}
                    onChange={(e) => {
                      setNumeroDocumento(e.target.value.replace(/\D/g, ""));
                      setPersonaEncontrada(null);
                    }}
                    placeholder="71234567"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-blue-600 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleBuscarPersona()}
                    disabled={buscandoPersona}
                    title="Verificar si la persona ya existe en el padrón"
                    className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 py-2 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                  >
                    <Search className="h-3.5 w-3.5" />
                    {buscandoPersona ? "..." : "Buscar"}
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="modal-nombres" className="block text-xs font-semibold text-slate-700">
                  Nombres <span className="text-red-500">*</span>
                </label>
                <input
                  id="modal-nombres"
                  type="text"
                  required={!cuentaPreexistente}
                  disabled={Boolean(cuentaPreexistente)}
                  value={nombres}
                  onChange={(e) => setNombres(e.target.value)}
                  placeholder="Juan Carlos"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-blue-600 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label htmlFor="modal-apellidos" className="block text-xs font-semibold text-slate-700">
                  Apellidos <span className="text-red-500">*</span>
                </label>
                <input
                  id="modal-apellidos"
                  type="text"
                  required={!cuentaPreexistente}
                  disabled={Boolean(cuentaPreexistente)}
                  value={apellidos}
                  onChange={(e) => setApellidos(e.target.value)}
                  placeholder="Pérez García"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-blue-600 disabled:bg-slate-100"
                />
              </div>
            </div>

            {personaEncontrada && (
              <div className="rounded-lg border border-cyan-200 bg-white p-2.5 text-[11px] text-slate-700 flex items-start gap-2">
                {personaEncontrada.encontrada ? (
                  <>
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-bold text-slate-900">
                        Persona encontrada: {personaEncontrada.persona?.nombreCompleto} (Condición:{" "}
                        {personaEncontrada.cuenta?.condicionActor ?? "SIN CUENTA"})
                      </p>
                      <p>
                        Vínculos:{" "}
                        {personaEncontrada.vinculos.length > 0
                          ? personaEncontrada.vinculos.map((v) => `${v.codigo}${v.verificado ? " ✓" : ""}`).join(", ")
                          : "Ninguno"}
                      </p>
                      {cuentaPreexistente ? (
                        <p className="text-blue-800 font-semibold">
                          Ya posee la cuenta «{cuentaPreexistente.usuario}». Se conservará su historial personal y se otorgará habilitación directa sin duplicar identidad.
                        </p>
                      ) : (
                        <p className="text-slate-600">Persona sin cuenta de acceso; complete credenciales para crearle cuenta única.</p>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <span>No se encontró registro previo con este documento. Se creará una identidad única nueva.</span>
                  </>
                )}
              </div>
            )}
          </div>

          {!cuentaPreexistente && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="modal-vinculo" className="block text-xs font-semibold text-slate-700">
                    Vínculo y Condición
                  </label>
                  <select
                    id="modal-vinculo"
                    value={tipoVinculo}
                    onChange={(e) => setTipoVinculo(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-blue-600"
                  >
                    {CATALOGO_VINCULOS.map((v) => (
                      <option key={v.codigo} value={v.codigo}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="modal-correo" className="block text-xs font-semibold text-slate-700">
                    Correo {habilitarInstitucionalmente ? "(@iestpsuiza.edu.pe)" : "(personal/académico)"} <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="modal-correo"
                    type="email"
                    required
                    value={correo}
                    onChange={(e) => setCorreo(e.target.value)}
                    placeholder={habilitarInstitucionalmente ? "colaborador@iestpsuiza.edu.pe" : "usuario@correo.com"}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="modal-usuario" className="block text-xs font-semibold text-slate-700">
                    Nombre de Usuario (Login) <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="modal-usuario"
                    type="text"
                    required
                    value={usuario}
                    onChange={(e) => setUsuario(e.target.value)}
                    placeholder="jperez"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-blue-600 font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="modal-password" className="block text-xs font-semibold text-slate-700">
                  Contraseña Inicial (mínimo 8 caracteres) <span className="text-red-500">*</span>
                </label>
                <input
                  id="modal-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-blue-600 font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Se cifrará con Argon2id en el backend.
                </p>
              </div>
            </>
          )}

          {/* Habilitación Institucional Opcional */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-3">
            <div className="flex items-center gap-2">
              <input
                id="modal-habilitar-inst"
                type="checkbox"
                checked={habilitarInstitucionalmente}
                onChange={(e) => setHabilitarInstitucionalmente(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <label htmlFor="modal-habilitar-inst" className="text-xs font-bold text-slate-800">
                Habilitar funciones institucionales (rol operativo / área de gestión)
              </label>
            </div>

            {habilitarInstitucionalmente && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="modal-rol" className="block text-xs font-semibold text-slate-700">
                      Rol Institucional <span className="text-red-500">*</span>
                    </label>
                    <select
                      id="modal-rol"
                      required={habilitarInstitucionalmente}
                      value={rolId}
                      onChange={(e) => setRolId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-blue-600"
                    >
                      <option value="">-- Seleccionar Rol --</option>
                      {rolesDisponibles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.nombre || r.codigo}
                        </option>
                      ))}
                    </select>
                    {!esSuperAdmin && (
                      <p className="mt-1 text-[10px] text-slate-500">
                        Roles directivos, administración y superadministración reservados para SUPERADMINISTRADOR.
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="modal-area" className="block text-xs font-semibold text-slate-700">
                      Unidad Orgánica / Área
                    </label>
                    <select
                      id="modal-area"
                      value={areaId}
                      onChange={(e) => setAreaId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-blue-600"
                    >
                      <option value="">-- Sin unidad asignada --</option>
                      {areas.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.sigla ? `${a.sigla} - ${a.nombre}` : a.nombre}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="modal-inicio" className="block text-xs font-semibold text-slate-700">
                      Inicio de vigencia
                    </label>
                    <input
                      id="modal-inicio"
                      type="date"
                      value={fechaInicio}
                      onChange={(e) => setFechaInicio(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="modal-fin" className="block text-xs font-semibold text-slate-700">
                      Fin de vigencia (opcional)
                    </label>
                    <input
                      id="modal-fin"
                      type="date"
                      value={fechaFin}
                      onChange={(e) => setFechaFin(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="modal-motivo" className="block text-xs font-semibold text-slate-700">
                      Motivo / Sustento {cuentaPreexistente ? "*" : "(opcional)"}
                    </label>
                    <input
                      id="modal-motivo"
                      type="text"
                      required={Boolean(cuentaPreexistente)}
                      value={motivo}
                      onChange={(e) => setMotivo(e.target.value)}
                      placeholder="Ej. Apoyo temporal Mesa de Partes"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          {!cuentaPreexistente && (
            <div className="flex items-center gap-2 pt-1">
              <input
                id="modal-activo"
                type="checkbox"
                checked={activo}
                onChange={(e) => setActivo(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <label htmlFor="modal-activo" className="text-xs font-medium text-slate-700">
                Cuenta habilitada y activa inmediatamente para inicio de sesión
              </label>
            </div>
          )}

          <div className="mt-6 flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={handleCerrar}
              disabled={enviando}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={enviando}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 transition disabled:opacity-50 shadow-xs"
            >
              <UserPlus className="h-4 w-4" />
              {enviando
                ? "Procesando..."
                : cuentaPreexistente
                  ? "Otorgar Habilitación Institucional"
                  : "Registrar usuario"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
