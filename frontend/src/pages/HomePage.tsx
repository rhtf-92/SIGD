import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuthStore } from "../stores/authStore";

type TipoIcono = "admin" | "documento" | "ventanilla" | "dashboard" | "busqueda" | "casilla" | "registro" | "tupa";

const accesosCiudadano: Array<{ ruta: string; titulo: string; descripcion: string; icono: TipoIcono; protegida?: boolean }> = [
  {
    ruta: "/tramite/mesa-partes-virtual",
    titulo: "Mesa de Partes Virtual",
    descripcion: "Presenta documentación mediante la mesa de partes digital.",
    icono: "documento",
  },
  {
    ruta: "/consulta",
    titulo: "Consulta y seguimiento",
    descripcion: "Revisa el estado y seguimiento de tus trámites.",
    icono: "busqueda",
  },
  {
    ruta: "/registro",
    titulo: "Registro de usuarios externos",
    descripcion: "Completa tu registro para acceder a los servicios.",
    icono: "registro",
  },
  {
    ruta: "/login",
    titulo: "Iniciar sesión",
    descripcion: "Accede con tus credenciales institucionales.",
    icono: "casilla",
  },
];

function AccesoIcono({ tipo }: { tipo: TipoIcono }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-50/90 border border-slate-200/80 shadow-xs"
    >
      {tipo === "admin" ? (
        <svg className="h-9 w-9" viewBox="0 0 48 48" fill="none">
          <circle cx="24" cy="24" r="14" fill="#6366F1" stroke="#1E293B" strokeWidth="2.5" />
          <circle cx="24" cy="24" r="6" fill="#F59E0B" stroke="#1E293B" strokeWidth="2.5" />
          <path d="M24 4v6M24 38v6M4 24h6M38 24h6M9.9 9.9l4.2 4.2M33.9 33.9l4.2 4.2M38.1 9.9l-4.2 4.2M14.1 33.9l-4.2 4.2" stroke="#1E293B" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      ) : tipo === "documento" ? (
        <svg className="h-9 w-9" viewBox="0 0 48 48" fill="none">
          <path d="M8 14a4 4 0 0 1 4-4h8l4 4h12a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V14Z" fill="#F59E0B" stroke="#1E293B" strokeWidth="2.5" />
          <rect x="14" y="6" width="20" height="16" rx="2" fill="#FFFFFF" stroke="#1E293B" strokeWidth="2.2" />
          <path d="M18 11h12M18 15h9" stroke="#3B82F6" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      ) : tipo === "ventanilla" ? (
        <svg className="h-9 w-9" viewBox="0 0 48 48" fill="none">
          <circle cx="24" cy="17" r="7" fill="#FDBA74" stroke="#1E293B" strokeWidth="2.5" />
          <path d="M16 16c0-5 3.6-8 8-8s8 3 8 8" stroke="#1E293B" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M12 40c0-6.6 5.4-12 12-12s12 5.4 12 12" fill="#0284C7" stroke="#1E293B" strokeWidth="2.5" />
          <rect x="18" y="34" width="12" height="6" rx="1.5" fill="#F8FAFC" stroke="#1E293B" strokeWidth="2" />
        </svg>
      ) : tipo === "dashboard" ? (
        <svg className="h-9 w-9" viewBox="0 0 48 48" fill="none">
          <rect x="6" y="8" width="36" height="28" rx="4" fill="#FFFFFF" stroke="#1E293B" strokeWidth="2.5" />
          <path d="M14 28v-8M21 28V16M28 28v-5M35 28V14" stroke="#10B981" strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="17" cy="15" r="4" fill="#3B82F6" stroke="#1E293B" strokeWidth="2" />
        </svg>
      ) : tipo === "busqueda" ? (
        <svg className="h-9 w-9" viewBox="0 0 48 48" fill="none">
          <circle cx="21" cy="21" r="11" fill="#DBEAFE" stroke="#1E293B" strokeWidth="2.5" />
          <path d="m29 29 10 10" stroke="#E58435" strokeWidth="4" strokeLinecap="round" />
        </svg>
      ) : tipo === "casilla" ? (
        <svg className="h-9 w-9" viewBox="0 0 48 48" fill="none">
          <rect x="6" y="12" width="36" height="24" rx="4" fill="#DBEAFE" stroke="#1E293B" strokeWidth="2.5" />
          <path d="m8 14 16 12 16-12" stroke="#1D4ED8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : tipo === "registro" ? (
        <svg className="h-9 w-9" viewBox="0 0 48 48" fill="none">
          <circle cx="20" cy="16" r="7" fill="#BFDBFE" stroke="#1E293B" strokeWidth="2.5" />
          <path d="M8 38c0-6.6 5.4-12 12-12s12 5.4 12 12" fill="#60A5FA" stroke="#1E293B" strokeWidth="2.5" />
          <path d="M36 16v10M31 21h10" stroke="#10B981" strokeWidth="3" strokeLinecap="round" />
        </svg>
      ) : (
        <svg className="h-9 w-9" viewBox="0 0 48 48" fill="none">
          <path d="M12 6h16l8 8v28H12V6Z" fill="#FEF3C7" stroke="#1E293B" strokeWidth="2.5" />
          <path d="M28 6v8h8M18 22h12M18 29h12M18 36h8" stroke="#1D4ED8" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}

export default function HomePage() {
  const navigate = useNavigate();
  const { isAuthenticated, usuario } = useAuthStore();
  const [busqueda, setBusqueda] = useState("");

  const accesosVisibles = useMemo(() => {
    if (!isAuthenticated) return accesosCiudadano;

    if (usuario?.rol === "MESA_PARTES") {
      return [
        {
          ruta: "/expedientes",
          titulo: "Bandeja de Expedientes",
          descripcion: "Califica, revisa y deriva expedientes a las distintas áreas orgánicas.",
          icono: "documento" as const,
        },
        {
          ruta: "/ventanilla",
          titulo: "Ventanilla Presencial",
          descripcion: "Radicación física presencial, generación de CUT y emisión de cargo térmico.",
          icono: "ventanilla" as const,
        },
        {
          ruta: "/administracion/atencion",
          titulo: "Atención de Trámites",
          descripcion: "Búsqueda por CUT y transición de estados del ciclo de vida procesal.",
          icono: "busqueda" as const,
        },
        {
          ruta: "/tramite/mesa-partes-virtual",
          titulo: "Mesa de Partes Virtual",
          descripcion: "Supervisa e ingresa trámites remitidos por administrados en canal digital.",
          icono: "registro" as const,
        },
      ];
    }

    if (usuario?.rol === "ADMINISTRADOR" || usuario?.rol === "DIRECTOR") {
      return [
        {
          ruta: "/administracion",
          titulo: "Panel de Administración",
          descripcion: "Configuración institucional, usuarios, roles, auditoría y tesorería.",
          icono: "admin" as const,
        },
        {
          ruta: "/expedientes",
          titulo: "Bandeja de Expedientes",
          descripcion: "Monitoreo global de expedientes institucionales y control de plazos SLA.",
          icono: "documento" as const,
        },
        {
          ruta: "/ventanilla",
          titulo: "Ventanilla Presencial",
          descripcion: "Recepción de documentos en ventanilla física y radicación inmediata.",
          icono: "ventanilla" as const,
        },
        {
          ruta: "/reportes",
          titulo: "Dashboard y Reportes",
          descripcion: "Métricas de gestión documental, tiempos de atención y reportes.",
          icono: "dashboard" as const,
        },
      ];
    }

    if (usuario?.rol === "SECRETARIO" || usuario?.rol === "ESPECIALISTA") {
      return [
        {
          ruta: "/expedientes",
          titulo: "Bandeja de Expedientes",
          descripcion: "Gestión y despacho de expedientes asignados a su unidad orgánica.",
          icono: "documento" as const,
        },
        {
          ruta: "/administracion/atencion",
          titulo: "Atención de Trámites",
          descripcion: "Búsqueda por CUT y avance de trámites según el recorrido procesal.",
          icono: "busqueda" as const,
        },
        {
          ruta: "/casilla",
          titulo: "Casilla Electrónica",
          descripcion: "Bandeja de actos administrativos y notificaciones oficiales.",
          icono: "casilla" as const,
        },
        {
          ruta: "/tupa",
          titulo: "TUPA Vigente",
          descripcion: "Consulta catálogo de procedimientos y requisitos normativos.",
          icono: "tupa" as const,
        },
      ];
    }

    if (usuario?.rol === "TESORERO") {
      return [
        {
          ruta: "/administracion/tesoreria/caja",
          titulo: "Caja y Validación de Pagos",
          descripcion: "Valida comprobantes de operación, registra cobros y habilita trámites.",
          icono: "dashboard" as const,
        },
        {
          ruta: "/administracion/tesoreria",
          titulo: "Medios de Pago y Tarifas",
          descripcion: "Configura canales (Caja, Banco, Yape) y tarifas por trámite del TUPA.",
          icono: "admin" as const,
        },
        {
          ruta: "/tesoreria",
          titulo: "Portal de Tesorería",
          descripcion: "Consulta pública de órdenes de pago por CUT y canales habilitados.",
          icono: "busqueda" as const,
        },
        {
          ruta: "/tupa",
          titulo: "TUPA Vigente",
          descripcion: "Revisa los procedimientos y derechos de tramitación oficiales.",
          icono: "tupa" as const,
        },
      ];
    }

    if (usuario?.rol === "CIUDADANO") {
      return [
        {
          ruta: "/tramite/mesa-partes-virtual",
          titulo: "Mesa de Partes Virtual",
          descripcion: "Presenta documentación mediante la mesa de partes digital.",
          icono: "documento" as const,
        },
        {
          ruta: "/consulta",
          titulo: "Consulta y seguimiento",
          descripcion: "Revisa el estado y seguimiento de tus trámites.",
          icono: "busqueda" as const,
        },
        {
          ruta: "/casilla",
          titulo: "Casilla Electrónica",
          descripcion: "Revisa notificaciones oficiales, constancias y acuses de recibo.",
          icono: "casilla" as const,
        },
        {
          ruta: "/tupa",
          titulo: "TUPA Vigente",
          descripcion: "Consulta catálogo de procedimientos, requisitos y costos vigentes.",
          icono: "tupa" as const,
        },
      ];
    }

    return accesosCiudadano;
  }, [isAuthenticated, usuario?.rol]);

  function buscar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const consulta = busqueda.trim();
    if (!consulta) return;
    navigate(`/tupa?q=${encodeURIComponent(consulta)}`);
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      {/* Hero + Tarjetas de Módulos con foto del frontis del IESTP Suiza */}
      <section
        className="relative overflow-hidden bg-cover bg-center"
        style={{ backgroundImage: "url('/img/campus-suiza.jpg')" }}
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-white/85 via-white/45 to-slate-900/20"
        />

        <div className="relative z-10 mx-auto max-w-6xl px-4 pt-10 pb-14 sm:px-6 lg:px-8">
          {/* Título y buscador */}
          <div className="mx-auto max-w-3xl text-center">
            <h1 className="text-3xl font-extrabold tracking-tight text-slate-950 sm:text-4xl drop-shadow-xs">
              Bienvenido al SIGD
            </h1>
            <p className="mt-2 text-sm font-medium text-slate-800 sm:text-base drop-shadow-xs">
              Sistema Integral de Gestión Documentaria para consultar y realizar trámites institucionales
            </p>

            <form
              onSubmit={buscar}
              role="search"
              className="mx-auto mt-6 flex max-w-xl items-center gap-2 rounded-xl border border-white/80 bg-white/95 p-1.5 shadow-lg backdrop-blur-md"
            >
              <label htmlFor="sigd-home-search-input" className="sr-only">
                Busca un trámite del TUPA
              </label>
              <input
                id="sigd-home-search-input"
                onChange={(evento) => setBusqueda(evento.target.value)}
                placeholder="Busca un trámite del TUPA (ejemplo: certificado de estudios...)"
                value={busqueda}
                className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!busqueda.trim()}
                className="rounded-lg bg-[#e58435] px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#cf7227] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              >
                Buscar
              </button>
            </form>
          </div>

          {/* Encabezado contextual de accesos */}
          <div className="mt-8 text-center">
            {isAuthenticated && usuario?.rol === "MESA_PARTES" ? (
              <div className="inline-flex flex-wrap items-center justify-center gap-3 rounded-full bg-white/85 px-4 py-1.5 shadow-xs backdrop-blur-sm">
                <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-700">
                  MESA DE PARTES · MÓDULOS OPERATIVOS
                </p>
                <span className="text-slate-300">|</span>
                <Link to="/expedientes" className="text-xs font-bold text-blue-700 hover:underline">
                  Ir a Bandeja de Expedientes →
                </Link>
              </div>
            ) : isAuthenticated && (usuario?.rol === "ADMINISTRADOR" || usuario?.rol === "DIRECTOR") ? (
              <div className="inline-flex flex-wrap items-center justify-center gap-3 rounded-full bg-white/85 px-4 py-1.5 shadow-xs backdrop-blur-sm">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                  MÓDULOS DE GESTIÓN
                </h2>
                <span className="text-slate-300">|</span>
                <Link to="/tupa" className="text-xs font-bold text-blue-700 hover:underline">
                  Consultar todos los trámites
                </Link>
              </div>
            ) : (
              <div className="inline-flex flex-wrap items-center justify-center gap-3 rounded-full bg-white/85 px-4 py-1.5 shadow-xs backdrop-blur-sm">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                  ACCESO DIRECTO
                </h2>
                <span className="text-slate-300">|</span>
                <Link to="/tupa" className="text-xs font-bold text-blue-700 hover:underline">
                  Consultar todos los trámites
                </Link>
              </div>
            )}
          </div>

          {/* 4 Tarjetas flotantes esmeriladas */}
          <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {accesosVisibles.map((acceso) => (
              <Link
                key={acceso.ruta}
                to={acceso.ruta}
                className="group flex flex-col items-center justify-between rounded-2xl border border-white/85 bg-white/88 p-6 text-center shadow-xl backdrop-blur-md transition duration-200 hover:-translate-y-1 hover:bg-white/95 hover:shadow-2xl"
              >
                <div className="flex flex-col items-center">
                  <AccesoIcono tipo={acceso.icono} />
                  {acceso.protegida && (
                    <span className="mt-2 rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-800">
                      Requiere iniciar sesión
                    </span>
                  )}
                  <h3 className="mt-4 text-base font-extrabold text-slate-900 leading-snug">
                    {acceso.titulo}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    {acceso.descripcion}
                  </p>
                </div>

                <span className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-[#1976d2] px-4 py-2 text-xs font-bold text-white shadow-xs transition group-hover:bg-[#1565c0]">
                  Ir al servicio <span aria-hidden="true">→</span>
                </span>
              </Link>
            ))}
          </div>

        </div>
      </section>

      {/* Sección inferior: Cómo funciona en pocos pasos */}
      <section className="border-t border-slate-200 bg-slate-50 py-10 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-5xl">
          <h2 className="text-center text-xl font-extrabold text-slate-900">
            Cómo funciona en pocos pasos
          </h2>

          <ol className="mt-7 grid items-center gap-4 md:grid-cols-[1fr_auto_1fr_auto_1.25fr]">
            <li className="text-center md:text-right">
              <p className="text-sm font-bold text-slate-800">1. Regístrate</p>
              <p className="mt-1 text-xs text-slate-500">
                Crea tu cuenta o ingresa con tus credenciales.
              </p>
            </li>

            <li aria-hidden="true" className="hidden h-px w-16 bg-slate-300 md:block" />

            <li className="text-center">
              <p className="text-sm font-bold text-slate-800">2. Presenta tu trámite</p>
              <p className="mt-1 text-xs text-slate-500">
                Elige tu procedimiento TUPA y obtén tu CUT al instante.
              </p>
            </li>

            <li aria-hidden="true" className="hidden h-px w-16 bg-slate-300 md:block" />

            <li className="text-center md:text-left">
              <p className="text-sm font-bold text-slate-800">
                3. Sigue tu expediente y recibe notificaciones en tu Casilla
              </p>
              <p className="mt-1 text-xs">
                <Link className="font-semibold text-[#1976d2] underline hover:text-blue-900" to="/consulta">
                  Consultar expediente
                </Link>
                <span className="mx-1.5 text-slate-400">/</span>
                <Link className="font-semibold text-[#1976d2] underline hover:text-blue-900" to="/casilla">
                  Abrir Casilla
                </Link>
              </p>
            </li>
          </ol>
        </div>
      </section>
    </main>
  );
}
