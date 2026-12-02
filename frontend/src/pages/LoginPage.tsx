import {
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  ArrowRight,
  BarChart3,
  Eye,
  EyeOff,
  FileText,
  House,
  Layers,
  LockKeyhole,
  LogIn,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import sigdLogoHeader from '../assets/sigd-logo-header.png';
import campusLogin from '../assets/campus-iestp-suiza-login.png';
import '../styles/login-institucional.css';
import { useAuthStore, type RolInstitucional, type UsuarioPerfil } from '../stores/authStore';

const NOMBRE_ROL: Record<RolInstitucional, string> = {
  SUPER_ADMIN: 'Superadministrador',
  DIRECTOR: 'Director',
  DOCENTE: 'Docente',
  MESA_PARTES: 'Mesa de Partes',
  ESTUDIANTE: 'Estudiante',
};

const FUNCIONES_SIGD = [
  { label: 'Gestión documental', Icon: FileText },
  { label: 'Procesos institucionales', Icon: Layers },
  { label: 'Reportes y estadísticas', Icon: BarChart3 },
  { label: 'Seguridad y trazabilidad', Icon: ShieldCheck },
] as const;

const DESTINO_POR_ROL: Record<UsuarioPerfil['rol'], string> = {
  SUPER_ADMIN: '/administracion',
  DIRECTOR: '/',
  DOCENTE: '/expedientes',
  MESA_PARTES: '/tramite/ventanilla-presencial',
  ESTUDIANTE: '/casilla',
};

type FaseValidacion = 'idle' | 'validando' | 'verificando' | 'autorizado' | 'rechazado';

const MENSAJE_VALIDACION: Record<Exclude<FaseValidacion, 'idle'>, { titulo: string; detalle: string }> = {
  validando: {
    titulo: 'Validando credenciales...',
    detalle: 'Protegiendo la comunicación con el servidor institucional',
  },
  verificando: {
    titulo: 'Verificando credenciales...',
    detalle: 'Confirmando identidad, permisos y rol institucional',
  },
  autorizado: {
    titulo: '¡Acceso autorizado!',
    detalle: 'Credenciales confirmadas por el servidor SIGD',
  },
  rechazado: {
    titulo: 'Correo o contraseña incorrectos',
    detalle: 'Revisa tus credenciales e inténtalo nuevamente',
  },
};

function esperar(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

function mensajeDeError(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { detail?: unknown; message?: unknown };
    if (typeof candidate.detail === 'string') return candidate.detail;
    if (typeof candidate.message === 'string' && candidate.message !== 'Unauthorized') return candidate.message;
  }
  return 'Correo o contraseña incorrectos';
}

export default function LoginPage() {
  const navigate = useNavigate();
  const login = useAuthStore((state) => state.login);
  const seleccionarPerfil = useAuthStore((state) => state.seleccionarPerfil);
  const selectionToken = useAuthStore((state) => state.selectionToken);
  const rolesDisponibles = useAuthStore((state) => state.rolesDisponibles);
  const usuarioPendiente = useAuthStore((state) => state.usuarioPendiente);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [identificador, setIdentificador] = useState('');
  const [password, setPassword] = useState('');
  const [mostrarPassword, setMostrarPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [faseValidacion, setFaseValidacion] = useState<FaseValidacion>('idle');

  async function ingresar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');

    setBusy(true);
    setFaseValidacion('validando');
    const movimientoReducido = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const duracionFase = movimientoReducido ? 100 : 720;
    const resultadoAutenticacion = login({ identificador, password })
      .then((resultado) => ({ autorizado: true as const, resultado }))
      .catch((loginError: unknown) => ({ autorizado: false as const, error: loginError }));

    await esperar(duracionFase);
    setFaseValidacion('verificando');
    const [resultado] = await Promise.all([
      resultadoAutenticacion,
      esperar(movimientoReducido ? 120 : 880),
    ]);

    if (!resultado.autorizado) {
      setError(mensajeDeError(resultado.error));
      setFaseValidacion('rechazado');
      setBusy(false);
      return;
    }

    if (resultado.resultado.requiresRoleSelection) {
      setFaseValidacion('idle');
      setBusy(false);
      return;
    }

    const usuarioAutenticado = useAuthStore.getState().usuario;
    if (!usuarioAutenticado) {
      setError('No fue posible confirmar el perfil institucional.');
      setFaseValidacion('rechazado');
      setBusy(false);
      return;
    }

    setFaseValidacion('autorizado');
    await esperar(movimientoReducido ? 150 : 1050);
    navigate(DESTINO_POR_ROL[usuarioAutenticado.rol] ?? '/', { replace: true });
  }

  async function activarPerfil(rol: RolInstitucional) {
    if (busy) return;
    setBusy(true);
    setError('');
    setFaseValidacion('verificando');
    try {
      await seleccionarPerfil(rol);
      const usuarioAutenticado = useAuthStore.getState().usuario;
      if (!usuarioAutenticado) throw new Error('No fue posible confirmar el perfil institucional.');
      setFaseValidacion('autorizado');
      const movimientoReducido = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      await esperar(movimientoReducido ? 150 : 1050);
      navigate(DESTINO_POR_ROL[usuarioAutenticado.rol] ?? '/', { replace: true });
    } catch (selectionError) {
      setError(mensajeDeError(selectionError));
      setFaseValidacion('rechazado');
      setBusy(false);
    }
  }

  function cerrarValidacionRechazada() {
    if (faseValidacion !== 'rechazado') return;
    setFaseValidacion('idle');
    window.requestAnimationFrame(() => passwordRef.current?.focus());
  }

  return (
    <main className="sigd-auth sigd-auth--master">
      <div className="sigd-auth__layout">
        <section className="sigd-auth__hero" aria-labelledby="sigd-auth-hero-title">
          <img
            className="sigd-auth__campus-photo"
            src={campusLogin}
            alt="Comunidad del IESTP Suiza frente al ingreso de la institución"
            fetchPriority="high"
          />
          <div className="sigd-auth__hero-content">
            <div className="sigd-auth__copy">
              <h1 id="sigd-auth-hero-title">
                <span>Gestión documental</span>
                <strong>institucional, segura y eficiente</strong>
              </h1>
              <p>
                Centraliza documentos, procesos y seguimiento académico en un entorno digital confiable.
              </p>
            </div>
          </div>
          <svg className="sigd-auth__hero-waves" viewBox="0 0 1000 180" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="sigd-hero-wave" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0" stopColor="#0874dc" />
                <stop offset="1" stopColor="#082b63" />
              </linearGradient>
            </defs>
            <path className="sigd-auth__wave-fill" d="M0 124 C250 116 388 170 600 138 C770 112 888 54 1000 18 L1000 180 L0 180Z" />
            <path className="sigd-auth__wave-blue" d="M0 124 C250 116 388 170 600 138 C770 112 888 54 1000 18" />
            <path className="sigd-auth__wave-gold" d="M210 180 C410 151 514 150 664 126 C813 101 913 50 1000 18" />
          </svg>
        </section>

        <section className="sigd-auth__access" aria-labelledby="sigd-auth-title">
          <svg className="sigd-auth__divider" viewBox="0 0 900 1000" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="sigd-panel-fill" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#fffdf9" />
                <stop offset="1" stopColor="#fffefb" />
              </linearGradient>
            </defs>
            <path className="sigd-auth__divider-fill" d="M160 0 C118 134 67 304 56 472 C45 654 67 824 76 1000 L900 1000 L900 0Z" />
            <path className="sigd-auth__divider-blue" d="M146 0 C104 134 53 304 42 472 C31 654 53 824 62 1000" />
            <path className="sigd-auth__divider-gold" d="M160 0 C118 134 67 304 56 472 C45 654 67 824 76 1000" />
          </svg>

          <svg className="sigd-auth__architecture" viewBox="0 0 260 340" fill="none" aria-hidden="true">
            <path d="M8 108 130 14l122 94M22 103h216M34 104v218h192V104M20 151h220M34 218h192M34 282h192" />
            <path d="M52 166h28v38H52zM111 166h38v38h-38zM178 166h27v38h-27zM54 232h25v36H54zM115 230h31v44h-31zM179 232h25v36h-25z" />
            <path d="M124 284h30v38h-30zM18 322h224M8 108h244" />
          </svg>
          <div className="sigd-auth__top-accent" aria-hidden="true" />

          <nav className="sigd-auth__model-nav" aria-label="Navegación principal">
            <Link to="/" className="sigd-auth__model-link">
              <House aria-hidden="true" size={22} /> Inicio
            </Link>
            <Link to="/login" className="sigd-auth__model-link sigd-auth__model-link--secure" aria-current="page">
              <ShieldCheck aria-hidden="true" size={21} /> Acceso seguro
            </Link>
          </nav>

          <header className="sigd-auth__panel-header">
            <Link to="/" className="sigd-auth__brand" aria-label="SIGD SUIZA, ir al inicio">
              <img src={sigdLogoHeader} alt="" />
              <span>
                <strong>SIGD <em>SUIZA</em></strong>
                <small>Sistema Integrado de Gestión Documental</small>
              </span>
            </Link>
          </header>

          <div className="sigd-auth__login">
            <h2 id="sigd-auth-title">Iniciar sesión</h2>
            <span className="sigd-auth__gold-rule" aria-hidden="true" />
            <p className="sigd-auth__intro">
              Ingresa tus credenciales institucionales para acceder al sistema.
            </p>

            <form onSubmit={ingresar} className="sigd-auth__form">
              <div className={`sigd-auth__credentials is-visible${error ? ' has-error' : ''}`}>
                <label className="sigd-auth__field">
                  <span className="sigd-auth__sr-only">Usuario o correo</span>
                  <span className="sigd-auth__control">
                    <UserRound aria-hidden="true" size={30} />
                    <input
                      required
                      autoComplete="username"
                      value={identificador}
                      onChange={(event) => setIdentificador(event.target.value)}
                      placeholder="DNI, usuario o correo institucional"
                      disabled={busy}
                    />
                  </span>
                </label>

                <label className="sigd-auth__field">
                  <span className="sigd-auth__sr-only">Contraseña</span>
                  <span className="sigd-auth__control">
                    <LockKeyhole aria-hidden="true" size={30} />
                    <input
                      ref={passwordRef}
                      required
                      type={mostrarPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="Contraseña"
                      disabled={busy}
                    />
                    <button
                      type="button"
                      className="sigd-auth__password-toggle"
                      onClick={() => setMostrarPassword((visible) => !visible)}
                      aria-label={mostrarPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      aria-pressed={mostrarPassword}
                      disabled={busy}
                    >
                      {mostrarPassword ? <Eye aria-hidden="true" size={24} /> : <EyeOff aria-hidden="true" size={24} />}
                    </button>
                  </span>
                </label>

                {error && <p className="sigd-auth__error" role="alert">{error}</p>}

                <button
                  type="submit"
                  disabled={busy}
                  className="sigd-auth__submit"
                  aria-label={busy ? 'Validando acceso' : 'Ingresar al sistema'}
                >
                  {busy
                    ? <><span className="sigd-auth__spinner" aria-hidden="true" /> Validando acceso…</>
                    : <><LogIn aria-hidden="true" size={32} /> Iniciar sesión</>}
                </button>
              </div>
            </form>
          </div>

          <div className="sigd-auth__features" aria-label="Servicios disponibles en SIGD">
            {FUNCIONES_SIGD.map(({ label, Icon }) => (
              <div className="sigd-auth__feature" key={label}>
                <Icon aria-hidden="true" size={42} strokeWidth={1.8} />
                <strong>{label}</strong>
              </div>
            ))}
          </div>

          <footer className="sigd-auth__footer">© {new Date().getFullYear()} SIGD SUIZA – Gestión documental institucional</footer>
        </section>
      </div>

      {selectionToken && rolesDisponibles.length > 1 && faseValidacion === 'idle' ? (
        <div className="sigd-auth-profile" role="dialog" aria-modal="true" aria-labelledby="sigd-auth-profile-title">
          <div className="sigd-auth-profile__card">
            <span className="sigd-auth__tag"><ShieldCheck aria-hidden="true" size={14} /> Identidad confirmada</span>
            <h2 id="sigd-auth-profile-title">Selecciona tu perfil de trabajo</h2>
            <p>{usuarioPendiente?.nombreCompleto}, el servidor confirmó estos perfiles vigentes para tu cuenta.</p>
            <div className="sigd-auth-profile__roles">
              {rolesDisponibles.map((rol) => (
                <button key={rol} type="button" onClick={() => void activarPerfil(rol)} disabled={busy}>
                  <ShieldCheck aria-hidden="true" size={20} />
                  <span><strong>{NOMBRE_ROL[rol] ?? rol}</strong><small>Continuar con este perfil autorizado</small></span>
                  <ArrowRight aria-hidden="true" size={18} />
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {faseValidacion !== 'idle' ? (
        <div
          className="sigd-auth-validation"
          data-phase={faseValidacion}
          role="dialog"
          aria-modal="true"
          aria-labelledby="sigd-auth-validation-title"
          aria-describedby="sigd-auth-validation-detail"
        >
          <div className="sigd-auth-validation__card">
            <div className="sigd-auth-validation__device" aria-hidden="true">
              <span className="sigd-auth-validation__halo" />
              <span className="sigd-auth-validation__ring sigd-auth-validation__ring--outer" />
              <span className="sigd-auth-validation__ring sigd-auth-validation__ring--inner" />
              <svg className="sigd-auth-validation__scanner" viewBox="0 0 100 100">
                <path d="M31 14h-7c-6 0-10 4-10 10v8M69 14h7c6 0 10 4 10 10v8M14 68v8c0 6 4 10 10 10h7M86 68v8c0 6-4 10-10 10h-7" />
                <path className="sigd-auth-validation__key" d="M50 31a12 12 0 0 0-6 22v15h12V53a12 12 0 0 0-6-22Z" />
              </svg>
              <svg className="sigd-auth-validation__result" viewBox="0 0 100 100">
                <circle cx="50" cy="50" r="38" />
                {faseValidacion === 'rechazado'
                  ? <path d="m35 35 30 30M65 35 35 65" />
                  : <path d="m29 52 14 14 29-31" />}
              </svg>
              <span className="sigd-auth-validation__scanline" />
            </div>

            <p className="sigd-auth-validation__status">
              {faseValidacion === 'rechazado' ? 'Acceso rechazado' : 'Seguridad SIGD'}
            </p>
            <h2 id="sigd-auth-validation-title">
              {faseValidacion === 'rechazado' && error && error !== 'Correo o contraseña incorrectos'
                ? 'No se pudo iniciar sesión'
                : MENSAJE_VALIDACION[faseValidacion].titulo}
            </h2>
            <p id="sigd-auth-validation-detail">
              {faseValidacion === 'rechazado' && error ? error : MENSAJE_VALIDACION[faseValidacion].detalle}
            </p>

            {faseValidacion === 'rechazado' ? (
              <button type="button" onClick={cerrarValidacionRechazada}>Intentar nuevamente</button>
            ) : null}
          </div>
        </div>
      ) : null}

    </main>
  );
}
