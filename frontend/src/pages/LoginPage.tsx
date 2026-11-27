import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import SelloInstitucional from "../components/common/SelloInstitucional";
import { BotonIngresar } from "../components/common/AnimacionesSistema";
import { rutaEstaActiva } from "../config/modulosActivos";
import { useAuthStore } from "../stores/authStore";
import { ApiHttpError } from "../types/api";

const DESTINO_DOCENTE = rutaEstaActiva("/flujos/titulacion")
  ? "/flujos/titulacion"
  : "/expedientes";

export const DESTINO_POR_ROL: Record<string, string> = {
  SUPER_ADMIN: "/administracion",
  DIRECTOR: "/administracion",
  DOCENTE: DESTINO_DOCENTE,
  MESA_PARTES: "/tramite/ventanilla-presencial",
  ESTUDIANTE: "/casilla",
};

/* Bloqueo visual tras intentos fallidos (la protección real es el backend) */
const MAX_INTENTOS = 5;
const BLOQUEO_MS = 30_000;

/* [1] Se quitó la rama 429 (el backend de login no la emite).
   Vuelve a agregarla cuando implementes rate limiting en el backend. */
function mensajeDeError(err: unknown): string {
  if (err instanceof ApiHttpError) {
    const ref = err.correlationId ? ` (ref: ${err.correlationId})` : "";
    const detalle = `${err.problemDetails?.detail ?? ""} ${err.message ?? ""}`.toLowerCase();

    // client.ts convierte los errores de red en status 500 con "Network Error"
    if (detalle.includes("network error") || detalle.includes("timeout")) {
      return "No se pudo conectar con el servidor. Inténtelo más tarde.";
    }
    if (err.status === 401) return "Usuario o contraseña incorrectos.";
    if (err.status === 403) {
      return "Su cuenta está deshabilitada o sin acceso. Contacte al administrador.";
    }
    if (err.status >= 500) {
      return `El servicio no está disponible temporalmente.${ref}`;
    }
    return `No se pudo iniciar sesión.${ref}`;
  }
  return "No se pudo conectar con el servidor. Inténtelo más tarde.";
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const loginStore = useAuthStore((s) => s.login);
  const logout = useAuthStore((s) => s.logout);
  const estaAutenticado = useAuthStore((s) => s.isAuthenticated);
  const rolActivo = useAuthStore((s) => s.usuario?.rol);

  const [identificador, setIdentificador] = useState("");
  const [password, setPassword] = useState("");
  const [mostrar, setMostrar] = useState(false);
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  /* [2] aria-invalid solo cuando las credenciales son incorrectas (401) */
  const [credencialesInvalidas, setCredencialesInvalidas] = useState(false);

  /* Bloqueo temporal con cuenta regresiva */
  const [intentos, setIntentos] = useState(0);
  const [bloqueadoHasta, setBloqueadoHasta] = useState<number | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());

  const passwordRef = useRef<HTMLInputElement>(null);

  /* Ruta que el usuario quería visitar (ProtectedRoute debe enviar state.from).
     Se ignora /login para evitar bucles. */
  const origenCrudo = (location.state as { from?: { pathname?: string } } | null)?.from
    ?.pathname;
  const origen = origenCrudo && origenCrudo !== "/login" ? origenCrudo : undefined;

  /* [3] Redirección única: la hace solo este efecto (login correcto o sesión previa) */
  useEffect(() => {
    if (estaAutenticado && rolActivo) {
      navigate(origen || DESTINO_POR_ROL[rolActivo] || "/casilla", { replace: true });
    }
  }, [estaAutenticado, rolActivo, origen, navigate]);

  /* Cuenta regresiva del bloqueo */
  useEffect(() => {
    if (!bloqueadoHasta) return;
    const id = setInterval(() => {
      const t = Date.now();
      setAhora(t);
      if (t >= bloqueadoHasta) setBloqueadoHasta(null);
    }, 1000);
    return () => clearInterval(id);
  }, [bloqueadoHasta]);

  const segundosRestantes = bloqueadoHasta
    ? Math.max(0, Math.ceil((bloqueadoHasta - ahora) / 1000))
    : 0;
  const bloqueado = segundosRestantes > 0;

  async function iniciarSesion(event: FormEvent) {
    event.preventDefault();
    if (cargando || bloqueado) return;

    setError("");
    setCredencialesInvalidas(false);

    if (!identificador.trim() || !password.trim()) {
      setError("Ingrese su usuario y contraseña.");
      return;
    }

    setCargando(true);
    try {
      logout(); // limpia cualquier sesión anterior antes de intentar
      await loginStore({ identificador: identificador.trim(), password });
      setIntentos(0);
      setBloqueadoHasta(null);
      // La navegación la hace el useEffect de arriba
    } catch (err) {
      setError(mensajeDeError(err));

      if (err instanceof ApiHttpError && err.status === 401) {
        setCredencialesInvalidas(true);
        setPassword("");
        passwordRef.current?.focus();

        const n = intentos + 1;
        if (n >= MAX_INTENTOS) {
          const hasta = Date.now() + BLOQUEO_MS;
          setBloqueadoHasta(hasta);
          setAhora(Date.now());
          setIntentos(0);
          setError(`Demasiados intentos fallidos. Espere ${BLOQUEO_MS / 1000} segundos.`);
        } else {
          setIntentos(n);
        }
      }
    } finally {
      setCargando(false);
    }
  }

  return (
    <main className="lienzo-oficio flex min-h-screen items-center justify-center px-4 py-10 text-vault-tinta">
      <section className="w-full max-w-md overflow-hidden rounded-xl border border-vault-papel-3 bg-white shadow-[var(--shadow-ficha)]">
        <header className="flex items-center gap-3 border-b border-vault-papel-2 bg-vault-papel px-7 py-6">
          <span className="shrink-0 text-vault-azul">
            <SelloInstitucional className="h-11 w-11" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-vault-azul-tinta">
              IESTP Público “Suiza” · Pucallpa
            </p>
            <p className="mt-1 text-[13px] font-semibold leading-snug text-vault-tinta">
              Sistema Integral de Gestión Documentaria
            </p>
          </div>
        </header>

        <div className="px-7 py-6">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-md border border-vault-papel-3 bg-white px-3 py-1.5 text-xs font-semibold text-tinta-600 transition hover:bg-vault-papel hover:text-vault-tinta"
          >
            ← Volver al inicio
          </Link>

          <h1 className="mt-5 text-xl font-extrabold tracking-tight text-vault-tinta">
            Iniciar sesión
          </h1>
          <p className="mt-1.5 text-[13px] leading-5 text-tinta-500">
            Ingrese con su cuenta institucional. Cada usuario solo verá los módulos
            que le correspondan.
          </p>

          <form onSubmit={iniciarSesion} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="identificador"
                className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.1em] text-tinta-500"
              >
                Usuario o correo institucional
              </label>
              <input
                id="identificador"
                type="text"
                value={identificador}
                onChange={(e) => setIdentificador(e.target.value)}
                placeholder="Ingrese su usuario o correo"
                autoComplete="username"
                autoFocus
                aria-invalid={credencialesInvalidas}
                aria-describedby={error ? "login-error" : undefined}
                className="input-sigd"
                required
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.1em] text-tinta-500"
              >
                Contraseña institucional
              </label>
              <div className="relative">
                <input
                  ref={passwordRef}
                  id="password"
                  type={mostrar ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => setCapsLock(e.getModifierState("CapsLock"))}
                  onKeyUp={(e) => setCapsLock(e.getModifierState("CapsLock"))}
                  onBlur={() => setCapsLock(false)}
                  placeholder="Ingrese su contraseña"
                  autoComplete="current-password"
                  aria-invalid={credencialesInvalidas}
                  aria-describedby={error ? "login-error" : undefined}
                  className="input-sigd pr-24"
                  required
                />
                <button
                  type="button"
                  onClick={() => setMostrar((v) => !v)}
                  aria-label={mostrar ? "Ocultar contraseña" : "Mostrar contraseña"}
                  aria-pressed={mostrar}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-[11px] font-bold text-tinta-500 transition hover:text-vault-azul-tinta"
                >
                  {mostrar ? "Ocultar" : "Ver"}
                </button>
              </div>

              {capsLock && (
                <p className="mt-1 text-[11px] font-semibold text-amber-600">
                  Bloq Mayús está activado.
                </p>
              )}
            </div>

            {error && (
              <p
                id="login-error"
                role="alert"
                className="rounded-lg border border-estado-error/25 bg-estado-error-lavado px-3 py-2 text-xs font-semibold text-estado-error"
              >
                {error}
              </p>
            )}

            <div className="flex items-center justify-between text-xs">
              <Link
                to="/recuperar-password"
                className="font-semibold text-vault-azul-tinta hover:underline"
              >
                ¿Olvidaste tu contraseña?
              </Link>
              <Link
                to="/registro"
                className="font-semibold text-vault-azul-tinta hover:underline"
              >
                Crear cuenta
              </Link>
            </div>

            <BotonIngresar
              cargando={cargando}
              disabled={cargando || bloqueado}
              onClick={() => {}}
            >
              {bloqueado
                ? `Espere ${segundosRestantes} s`
                : cargando
                ? "Verificando…"
                : "Ingresar al sistema"}
            </BotonIngresar>
          </form>

          <p className="mt-4 border-t border-vault-papel-2 pt-3 text-center text-[10px] font-medium uppercase tracking-[0.1em] text-tinta-400">
            Ley N.º 27444 · TUO · Ley N.º 27269
          </p>
        </div>
      </section>
    </main>
  );
}