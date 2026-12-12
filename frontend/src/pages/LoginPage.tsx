import { useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AUTH_RETURN_TO_STORAGE_KEY, useAuthStore } from "../stores/authStore";
import { ApiHttpError } from "../types/api";
import { esCasillaHabilitadaUsuario, obtenerRutaInicioPorContexto } from "../utils/portales";
import SelectorContextoModal from "../components/auth/SelectorContextoModal";

const DESTINOS_POR_ROL: Record<string, string> = {
  ADMINISTRADOR: "/administracion",
  CIUDADANO: "/mis-expedientes",
  SECRETARIO: "/expedientes",
  SUPER_ADMIN: "/administracion",
  DIRECTOR: "/expedientes",
  JEFE_UNIDAD_ACADEMICA: "/expedientes",
  COORDINADOR_AREA: "/expedientes",
  DOCENTE: "/expedientes/mis-evaluaciones",
  MESA_PARTES: "/tramite/ventanilla-presencial",
  ESTUDIANTE: "/casilla",
  PERSONAL: "/mis-expedientes",
  GESTOR_APOYO_AREA: "/expedientes",
  TESORERO: "/tesoreria",
};

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const login = useAuthStore((state) => state.login);
  const [identificador, setIdentificador] = useState("");
  const [password, setPassword] = useState("");
  const [mostrarPassword, setMostrarPassword] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mostrarSelector, setMostrarSelector] = useState(false);
  const enviando = useRef(false);

  function redirigirSegunContexto() {
    const usuario = useAuthStore.getState().usuario;
    const codigoContexto = usuario?.rol || usuario?.capacidadActiva || usuario?.contextoActivo?.codigo || "";
    const esAdministrador = Boolean(
      usuario?.roles?.some((r) => r === "ADMINISTRADOR" || r === "SUPER_ADMIN") ||
      codigoContexto === "ADMINISTRADOR" ||
      codigoContexto === "SUPER_ADMIN" ||
      usuario?.permisos?.some(
        (p) => p.codigo === "ADMIN_USUARIOS" && p.ambito === "GLOBAL" && p.areaId === null,
      ),
    );
    const routeState = location.state as { from?: { pathname?: unknown; search?: unknown; hash?: unknown } } | null;
    const statePath = routeState?.from;
    const returnFromState = statePath && typeof statePath.pathname === "string"
      ? `${statePath.pathname}${typeof statePath.search === "string" ? statePath.search : ""}${typeof statePath.hash === "string" ? statePath.hash : ""}`
      : null;
    let storedReturn: string | null = null;
    try {
      storedReturn = window.sessionStorage.getItem(AUTH_RETURN_TO_STORAGE_KEY);
    } catch {
    }
    const returnTo = returnFromState ?? storedReturn;
    const safeReturnTo = returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//") &&
      !returnTo.startsWith("/login") && !returnTo.includes("\\")
      ? returnTo
      : null;
    try {
      window.sessionStorage.removeItem(AUTH_RETURN_TO_STORAGE_KEY);
    } catch {
    }
    const destinoPorRol =
      codigoContexto === "CIUDADANO" || codigoContexto === "ESTUDIANTE"
        ? (esCasillaHabilitadaUsuario(usuario) ? "/casilla" : "/mis-expedientes")
        : (codigoContexto && DESTINOS_POR_ROL[codigoContexto]
            ? DESTINOS_POR_ROL[codigoContexto]
            : obtenerRutaInicioPorContexto(usuario?.contextoActivo, usuario));
    navigate(
      esAdministrador
        ? "/administracion"
        : safeReturnTo ?? destinoPorRol,
      { replace: true },
    );
  }

  async function iniciarSesion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (enviando.current) return;
    enviando.current = true;
    setCargando(true);
    setError(null);

    try {
      await login({ identificador: identificador.trim(), password });
      const usuario = useAuthStore.getState().usuario;

      // Regla TSK-1.0A: Si la cuenta tiene múltiples asignaciones y no hay contexto activo,
      // exigir selección explícita mediante el modal bloqueante antes de ingresar.
      if (!usuario?.contextoActivo && usuario?.contextosDisponibles && usuario.contextosDisponibles.length > 1) {
        setMostrarSelector(true);
        return;
      }

      redirigirSegunContexto();
    } catch (errorLogin: unknown) {
      if (errorLogin instanceof ApiHttpError && errorLogin.status === 401) {
        setError("Credenciales incorrectas. Verifique su usuario y contraseña.");
      } else if (errorLogin instanceof ApiHttpError && errorLogin.status < 500) {
        setError(errorLogin.message);
      } else {
        setError("No se pudo iniciar sesión. Compruebe la conexión e inténtelo nuevamente.");
      }
    } finally {
      enviando.current = false;
      setCargando(false);
    }
  }

  return (
    <main className="relative flex flex-1 w-full overflow-x-hidden items-center lg:items-end justify-center lg:justify-end bg-[#E8F4FE] px-4 sm:px-6 lg:px-10 xl:px-14 pt-14 pb-6 sm:pb-8 lg:pb-9 xl:pb-11">
      {/* Botón accesible para volver al inicio, ubicado dentro del cuerpo visual debajo del encabezado */}
      <Link
        to="/"
        aria-label="Volver al inicio"
        className="absolute top-4 left-4 sm:left-6 z-40 inline-flex items-center gap-1.5 rounded-full border border-white/85 bg-white/85 px-3.5 py-1.5 text-xs font-semibold text-slate-700 backdrop-blur-md shadow-sm transition hover:bg-white hover:text-[#0052CC] hover:shadow-md"
      >
        <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
        </svg>
        <span>Volver al inicio</span>
      </Link>

      {/* Fondo panorámico institucional limpio del IESTP Suiza (proporción 2.31:1 para mostrar fachada y cuerpo completo de estudiantes) */}
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none select-none">
        <img
          src="/images/instituto_suiza_panoramica_limpia.png"
          alt="Composición institucional: Fachada completa del IESTP Suiza y jóvenes estudiantes con perspectiva amplia"
          className="h-full w-full object-cover object-bottom sm:object-[center_bottom]"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-slate-950/5 via-transparent to-slate-950/12" />
      </div>

      {/* Tarjeta compacta de inicio de sesión alineada y proporcionada */}
      <div className="relative z-30 w-full max-w-[360px] sm:max-w-[375px] lg:mr-2 xl:mr-8 2xl:mr-14">
        <section
          className="rounded-2xl border border-slate-200/80 bg-white/94 p-6 sm:p-7 shadow-[0_12px_32px_rgba(15,23,42,0.16)] backdrop-blur-md transition-all"
          aria-labelledby="login-heading"
        >
          {/* Encabezado compacto: icono institucional y título Iniciar sesión */}
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0052CC] to-[#0077FF] text-white shadow-sm shadow-blue-600/25"
              aria-hidden="true"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                <line x1="8" y1="21" x2="16" y2="21" />
                <line x1="12" y1="17" x2="12" y2="21" />
              </svg>
            </div>
            <div className="min-w-0">
              <h1
                id="login-heading"
                className="text-xl sm:text-2xl font-bold tracking-tight text-[#0047AB] leading-tight"
              >
                Iniciar sesión
              </h1>
            </div>
          </div>
          <p className="mt-2 text-xs sm:text-[13px] font-medium text-slate-600 leading-relaxed">
            Acceda con sus credenciales institucionales.
          </p>

          {/* Formulario de Inicio de Sesión */}
          <form onSubmit={iniciarSesion} aria-busy={cargando} className="mt-5 space-y-3.5">
            {/* Campo 1: Usuario o correo institucional */}
            <div>
              <label htmlFor="identificador" className="sr-only">
                Usuario o correo institucional
              </label>
              <div className="group flex h-11 items-center rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 transition-all focus-within:border-[#0052CC] focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-500/20 hover:border-slate-300 hover:bg-white">
                <div className="flex items-center text-[#0052CC] shrink-0" aria-hidden="true">
                  <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                    <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
                  </svg>
                  <span className="mx-2.5 h-4 w-px bg-slate-300" />
                </div>
                <input
                  id="identificador"
                  aria-label="Usuario o correo institucional"
                  type="text"
                  autoComplete="username"
                  required
                  minLength={3}
                  maxLength={100}
                  value={identificador}
                  onChange={(event) => setIdentificador(event.target.value)}
                  disabled={cargando}
                  placeholder="Usuario o correo institucional"
                  className="w-full min-w-0 bg-transparent text-sm font-medium text-slate-800 placeholder-slate-400 focus:outline-none"
                />
              </div>
            </div>

            {/* Campo 2: Contraseña con visualizador alternable */}
            <div>
              <label htmlFor="password" className="sr-only">
                Contraseña
              </label>
              <div className="group flex h-11 items-center rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 transition-all focus-within:border-[#0052CC] focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-500/20 hover:border-slate-300 hover:bg-white">
                <div className="flex items-center text-[#0052CC] shrink-0" aria-hidden="true">
                  <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                    <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z" />
                  </svg>
                  <span className="mx-2.5 h-4 w-px bg-slate-300" />
                </div>
                <input
                  id="password"
                  aria-label="Contraseña"
                  type={mostrarPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  minLength={6}
                  maxLength={128}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={cargando}
                  placeholder="Contraseña"
                  className="w-full min-w-0 bg-transparent text-sm font-medium text-slate-800 placeholder-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setMostrarPassword(!mostrarPassword)}
                  className="p-1.5 text-[#0052CC] hover:text-[#0038A8] transition-colors focus:outline-none cursor-pointer shrink-0"
                  aria-label={mostrarPassword ? "Ocultar contraseña" : "Ver contraseña"}
                >
                  {mostrarPassword ? (
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.1">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                    </svg>
                  ) : (
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.1">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            {/* Mensaje de error si la autenticación falla */}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
              >
                <span className="font-bold text-sm leading-none">!</span>
                <span>{error}</span>
              </div>
            )}

            {/* Botón Principal: Ingresar al sistema */}
            <button
              type="submit"
              disabled={cargando}
              className="mt-1 flex h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-[#0038A8] via-[#0052CC] to-[#0066FF] px-5 text-sm font-semibold text-white shadow-md shadow-blue-600/25 transition-all hover:from-[#002D88] hover:via-[#0047AB] hover:to-[#0052CC] hover:shadow-lg hover:shadow-blue-600/30 disabled:opacity-60"
            >
              {cargando ? (
                <>
                  <svg className="h-4 w-4 animate-spin text-white" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  <span>Ingresando…</span>
                </>
              ) : (
                <>
                  <svg className="h-4 w-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M14 5l7 7m0 0l-7 7m7-7H3" />
                  </svg>
                  <span className="h-4 w-px bg-white/35" aria-hidden="true" />
                  <span>Ingresar al sistema</span>
                </>
              )}
            </button>
          </form>

          {/* Sección inferior: ¿No tienes una cuenta? Crear cuenta */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2 border-t border-slate-100 pt-4 text-xs sm:text-[13px]">
            <span className="font-medium text-slate-600">¿No tienes una cuenta?</span>
            <Link
              to="/registro"
              className="inline-flex items-center gap-1.5 font-semibold text-[#0052CC] hover:text-[#0038A8] transition-colors hover:underline"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.1">
                <path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
              </svg>
              <span>Crear cuenta</span>
            </Link>
          </div>
        </section>
      </div>

      {/* Selector de Contexto Obligatorio para cuentas con múltiples roles */}
      <SelectorContextoModal
        abierto={mostrarSelector}
        alCerrar={() => {
          setMostrarSelector(false);
          redirigirSegunContexto();
        }}
        bloqueante
      />
    </main>
  );
}
