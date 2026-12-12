import { useEffect } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import {
  ArrowRight,
  BarChart3,
  Building2,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Coins,
  FilePlus2,
  FileText,
  FolderOpen,
  LayoutGrid,
  Mail,
  Monitor,
  PenTool,
  Search,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useAuthStore } from "../stores/authStore";
import AsistenteVirtual from "../components/asistente/AsistenteVirtual";
import {
  esAdministradorUsuario,
  esCasillaHabilitadaUsuario,
  esContextoPersonalUsuario,
  obtenerPermisosNavegacionUsuario,
  obtenerRolesActivosUsuario,
  puedeAccederMisExpedientesUsuario,
  resolverPortalUsuario,
} from "../utils/portales";

interface PublicCard {
  titulo: string;
  descripcion: string;
  accion: string;
  ruta: string;
  imagen: string;
}

interface SeccionModulo {
  titulo: string;
  subtitulo: string;
  descripcion: string;
  ruta: string;
  destacado?: boolean;
}

function renderIconoModulo(ruta: string) {
  switch (ruta) {
    case "/mis-expedientes":
      return <FolderOpen className="h-6 w-6" aria-hidden="true" />;
    case "/tramite":
      return <FilePlus2 className="h-6 w-6" aria-hidden="true" />;
    case "/consulta":
      return <Search className="h-6 w-6" aria-hidden="true" />;
    case "/validador-cvd":
      return <ShieldCheck className="h-6 w-6" aria-hidden="true" />;
    case "/tesoreria":
      return <Coins className="h-6 w-6" aria-hidden="true" />;
    case "/casilla":
      return <Mail className="h-6 w-6" aria-hidden="true" />;
    case "/expedientes/mis-evaluaciones":
      return <ClipboardCheck className="h-6 w-6" aria-hidden="true" />;
    case "/expedientes":
    case "/expedientes/supervision":
      return <ClipboardList className="h-6 w-6" aria-hidden="true" />;
    case "/flujo-validez-legal/firma":
      return <PenTool className="h-6 w-6" aria-hidden="true" />;
    case "/reportes/dashboard":
      return <BarChart3 className="h-6 w-6" aria-hidden="true" />;
    case "/administracion":
      return <Settings className="h-6 w-6" aria-hidden="true" />;
    case "/tramite/ventanilla-presencial":
      return <Building2 className="h-6 w-6" aria-hidden="true" />;
    default:
      return <FileText className="h-6 w-6" aria-hidden="true" />;
  }
}

const SERVICIOS_PUBLICOS: PublicCard[] = [
  {
    titulo: "Mesa de Partes Virtual",
    descripcion:
      "Presentación y radicación digital de trámites, requisitos formales TUPA y anexos documentales.",
    accion: "Acceder al servicio",
    ruta: "/tramite",
    imagen: "/images/mesa-partes.png",
  },
  {
    titulo: "Casilla Electrónica",
    descripcion:
      "Consulta y recepción de notificaciones electrónicas institucionales con plena validez legal.",
    accion: "Ingresar al servicio",
    ruta: "/casilla",
    imagen: "/images/casilla-electronica.png",
  },
  {
    titulo: "Consulta de Trámite",
    descripcion:
      "Consulta en línea del estado procesal del expediente mediante el Código Único de Trámite (CUT).",
    accion: "Consultar trámite",
    ruta: "/consulta",
    imagen: "/images/consulta-tramite.png",
  },
  {
    titulo: "Validador CVD",
    descripcion:
      "Valida la autenticidad e integridad de documentos firmados digitalmente mediante el Código de Verificación Digital.",
    accion: "Verificar documento",
    ruta: "/validador-cvd",
    imagen: "/images/validador-cvd.png",
  },
];

export default function HomePage() {
  const { isAuthenticated, sesionVerificada, usuario } = useAuthStore();
  const location = useLocation();
  const mostrarPortadaAdministrador =
    (location.state as { mostrarPortadaAdministrador?: boolean } | null)
      ?.mostrarPortadaAdministrador === true;

  useEffect(() => {
    const token = useAuthStore.getState().accessToken;
    if (token) {
      void useAuthStore.getState().verificarSesion?.();
    }
  }, []);

  const sesionActiva =
    isAuthenticated &&
    sesionVerificada &&
    Boolean(usuario) &&
    !usuario?.contextoRevocado &&
    !usuario?.requiereSeleccionContexto;

  const roles = sesionActiva ? obtenerRolesActivosUsuario(usuario) : [];
  const modoPersonal = sesionActiva && esContextoPersonalUsuario(usuario);
  const portalActual = resolverPortalUsuario(usuario);
  const nav = sesionActiva && !modoPersonal ? obtenerPermisosNavegacionUsuario(usuario) : null;

  const esAdmin = sesionActiva && esAdministradorUsuario(usuario);

  // El administrador en modo operativo tiene como punto de entrada su panel centralizado.
  if (sesionActiva && esAdmin && !mostrarPortadaAdministrador) {
    return <Navigate to="/administracion" replace />;
  }

  const puedeFirmar = Boolean(nav?.firmaDigital);
  const puedeReportes = Boolean(nav?.reportes);
  const esVentanilla = Boolean(nav?.ventanilla);
  const esDocente = Boolean(nav?.evaluacionesDocente);
  const esSupervisora = Boolean(nav?.supervision);
  const puedeProyectar = Boolean(nav?.resoluciones);
  const puedeDocumentos = Boolean(nav?.documentos);
  const esOperadorBandeja = Boolean(nav?.expedientes);
  const mostrarCasilla = sesionActiva && esCasillaHabilitadaUsuario(usuario);
  const mostrarMisExpedientes = sesionActiva && puedeAccederMisExpedientesUsuario(usuario);

  const modulosAutenticados: SeccionModulo[] = [];

  const esSoloTesoreria = !modoPersonal && roles.some(r => ['CAJERO','TESORERO','SUPERVISOR_TESORERIA','APROBADOR_DEVOLUCIONES'].includes(r)) &&
    !esAdmin && !roles.some(r => ['DIRECTOR','SECRETARIO','MESA_PARTES','CIUDADANO','DOCENTE'].includes(r));

  if (isAuthenticated && !esSoloTesoreria) {
    if (portalActual !== "PORTAL_ADMINISTRATIVO") {
      if (mostrarCasilla) {
        modulosAutenticados.push({
          titulo: "Casilla Electrónica",
          subtitulo: "Notificaciones Electrónicas",
          descripcion:
            "Revisa y gestiona los actos administrativos notificados formalmente a tu casilla digital.",
          ruta: "/casilla",
          destacado: true,
        });
      }
      if (esDocente) {
        modulosAutenticados.push({
          titulo: "Mis Evaluaciones Asignadas",
          subtitulo: "Evaluación Académica",
          descripcion:
            "Evalúa exclusivamente los expedientes asignados formalmente a tu usuario docente.",
          ruta: "/expedientes/mis-evaluaciones",
          destacado: true,
        });
      }
      if (mostrarMisExpedientes) {
        modulosAutenticados.push({
          titulo: "Mis Expedientes",
          subtitulo: portalActual === "PORTAL_EXTERNO" ? "Portal Externo" : "Portal Personal",
          descripcion:
            "Revisa tus expedientes propios, estado de órdenes y subsanaciones documentales.",
          ruta: "/mis-expedientes",
          destacado: true,
        });
      }
      modulosAutenticados.push(
        {
          titulo: "Nuevo Trámite",
          subtitulo: "Mesa de Partes Virtual · TUPA",
          descripcion:
            "Consulta procedimientos del TUPA y presenta solicitudes académicas o administrativas.",
          ruta: "/tramite",
          destacado: true,
        },
        {
          titulo: "Consulta de Trámite",
          subtitulo: "Seguimiento en Línea",
          descripcion:
            "Monitorea el avance de tus expedientes mediante tu Código Único de Trámite.",
          ruta: "/consulta",
        },
        {
          titulo: "Validador CVD",
          subtitulo: "Verificación Digital",
          descripcion:
            "Verifica la autenticidad e integridad de constancias y resoluciones institucionales emitidas.",
          ruta: "/validador-cvd",
        },
      );
    } else {
      if (esAdmin) {
        modulosAutenticados.push({
          titulo: "Panel de Administración",
          subtitulo: "Seguridad y Configuración",
          descripcion:
            "Gestión de cuentas institucionales, roles, permisos del sistema, tablas maestras y auditoría.",
          ruta: "/administracion",
          destacado: true,
        });
      }

      if (esVentanilla) {
        modulosAutenticados.push({
          titulo: "Ventanilla Presencial",
          subtitulo: "Atención en Mesa de Partes",
          descripcion:
            "Recepción física presencial de expedientes, captura de DNI y emisión de cargo foliado con CUT.",
          ruta: "/tramite/ventanilla-presencial",
          destacado: true,
        });
      }

      if (esOperadorBandeja) {
        modulosAutenticados.push({
          titulo: "Gestión de Expedientes",
          subtitulo: "Trazabilidad y Flujo Documental",
          descripcion:
            "Gestión de expedientes asignados a su área, recepción, derivación, providencias y foliado.",
          ruta: "/expedientes",
          destacado: true,
        });
      }

      if (esSupervisora) {
        modulosAutenticados.push({
          titulo: "Supervisión Académica",
          subtitulo: "Coordinación / Dirección",
          descripcion:
            "Seguimiento de evaluaciones técnicas asignadas dentro de la unidad orgánica competente.",
          ruta: "/expedientes/supervision",
        });
      }

      if (puedeFirmar) {
        modulosAutenticados.push({
          titulo: "Firma Digital",
          subtitulo: "SIGD Signer · DNIe PAdES",
          descripcion:
            "Bandeja centralizada de firma digital PAdES con DNIe mediante el componente nativo SIGD Signer.",
          ruta: "/flujo-validez-legal/firma",
          destacado: true,
        });
      }

      if (puedeDocumentos) {
        modulosAutenticados.push({
          titulo: "Documentos Institucionales",
          subtitulo: "Comunicaciones y Actos",
          descripcion:
            "Bandeja institucional de comunicaciones internas, documentos vinculados a trámites, comunicaciones externas y flujo de revisión/firma.",
          ruta: "/documentos",
          destacado: true,
        });
      }

      if (puedeProyectar) {
        modulosAutenticados.push({
          titulo: "Resoluciones",
          subtitulo: "Proyección Resolutoria",
          descripcion:
            "Proyección y redacción técnica de proyectos de resolución académica y administrativa.",
          ruta: "/flujos/proyector-resoluciones",
        });
      }

      if (puedeReportes) {
        modulosAutenticados.push({
          titulo: "Reportes y Tableros de Control",
          subtitulo: "Indicadores y Gerencia",
          descripcion:
            "Tablero de control gerencial, indicadores MGD, tiempos de atención y distribución de carga.",
          ruta: "/reportes/dashboard",
        });
      }

      modulosAutenticados.push({
        titulo: "Validador CVD",
        subtitulo: "Verificación Digital",
        descripcion:
          "Valida la autenticidad e integridad de actos administrativos firmados digitalmente.",
        ruta: "/validador-cvd",
      });
    }
  }

  if (sesionActiva && (modoPersonal || roles.includes('CIUDADANO') || roles.includes('ESTUDIANTE') || roles.includes('DOCENTE') || Boolean(nav?.tesoreriaOperativa))) {
    modulosAutenticados.push({ titulo: nav?.tesoreriaOperativa && !modoPersonal ? 'Tesorería' : 'Mis pagos y devoluciones',
      subtitulo: 'Gestión Económica', descripcion: 'Órdenes de pago, comprobantes, verificación y solicitudes de devolución.', ruta: '/tesoreria' });
  }
  return (
    <main className="w-full bg-[#ECF5FE] flex-1 flex flex-col justify-between overflow-x-hidden">
      {/* ------------------------------------------------------------------ */}
      {/* MODO AUTENTICADO: Banner institucional con estudiante + servicios   */}
      {/* ------------------------------------------------------------------ */}
      {sesionActiva && usuario && !mostrarPortadaAdministrador && (
        <div className="relative flex-1 flex flex-col justify-between w-full bg-[#ECF5FE]">
          <div>
            {/* Banner horizontal amplio con estudiante y fachada IESTP Suiza */}
            <section className="relative w-full overflow-hidden bg-gradient-to-r from-[#E2F0FE] via-[#F0F7FF] to-[#F4F9FF] border-b border-[#CBE1F8]">
              {/* Fotografía realista del instituto y la estudiante encuadrada de cuerpo superior completo a la derecha */}
              <div
                aria-hidden="true"
                className="pointer-events-none select-none absolute inset-y-0 right-0 flex justify-end overflow-hidden"
              >
                <div className="relative h-full w-[340px] sm:w-[410px] lg:w-[460px] xl:w-[500px]">
                  <img
                    src="/images/portal-ciudadano-banner-suiza.jpg"
                    alt=""
                    className="h-full w-full object-cover object-[74%_22%]"
                    loading="eager"
                  />
                  {/* Difuminado suave del borde izquierdo de la foto hacia el fondo celeste claro */}
                  <div className="absolute inset-y-0 left-0 w-36 sm:w-44 bg-gradient-to-r from-[#EDF6FF] via-[#EDF6FF]/80 to-transparent" />
                </div>
              </div>

              {/* Curvas institucionales azules y celestes en la parte inferior del banner */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-10 sm:h-12 z-[5]"
              >
                <svg
                  viewBox="0 0 1440 90"
                  preserveAspectRatio="none"
                  className="h-full w-full block"
                >
                  <defs>
                    <linearGradient id="portalBannerSky" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#60B8FA" stopOpacity="0.16" />
                      <stop offset="48%" stopColor="#38A8F8" stopOpacity="0.78" />
                      <stop offset="82%" stopColor="#0084F0" stopOpacity="0.65" />
                      <stop offset="100%" stopColor="#0073E6" stopOpacity="0.92" />
                    </linearGradient>
                    <linearGradient id="portalBannerDeep" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#1D8BF1" stopOpacity="0.2" />
                      <stop offset="56%" stopColor="#0073E6" stopOpacity="0.82" />
                      <stop offset="100%" stopColor="#004DA8" stopOpacity="0.98" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M0,84 C360,84 580,76 765,32 C850,12 910,36 1050,62 C1190,86 1320,56 1440,34 L1440,90 L0,90 Z"
                    fill="url(#portalBannerSky)"
                  />
                  <path
                    d="M0,90 C420,90 640,84 820,58 C960,38 1120,78 1265,68 C1345,62 1400,46 1440,30 L1440,90 L0,90 Z"
                    fill="url(#portalBannerDeep)"
                  />
                </svg>
              </div>

              {/* Contenido del banner: tarjeta de sesión ciudadana/institucional */}
              <div className="relative z-10 mx-auto w-[94%] max-w-[1440px] px-2 sm:px-4 lg:px-6 py-4 sm:py-5 lg:py-6 min-h-[172px] sm:min-h-[192px] lg:min-h-[208px] flex items-center">
                <div className="w-full max-w-[600px] xl:max-w-[640px] rounded-2xl border border-white/95 bg-white/90 backdrop-blur-md px-4 py-3.5 sm:px-6 sm:py-4.5 shadow-[0_8px_26px_rgba(8,47,124,0.08)]">
                  <div className="flex items-center gap-3.5 sm:gap-4">
                    <div className="flex h-12 w-12 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-xl bg-[#EAF2FD] text-[#082F7C] font-extrabold text-xl sm:text-2xl border border-[#D4E6FC]">
                      {usuario.nombreCompleto?.charAt(0)?.toUpperCase() || "U"}
                    </div>

                    <div
                      aria-hidden="true"
                      className="hidden sm:block h-11 w-[2px] shrink-0 rounded-full bg-[#93C5FD]/80"
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-[#0055B8]">
                          {portalActual === "PORTAL_ADMINISTRATIVO"
                            ? "Sesión institucional activa"
                            : portalActual === "PORTAL_PERSONAL"
                            ? "Sesión personal activa"
                            : "Sesión ciudadana activa"}
                        </span>
                        <span
                          data-testid="badge-portal-activo"
                          className="rounded-full bg-[#092049] px-2.5 sm:px-3 py-0.5 text-[10px] sm:text-[10.5px] font-bold text-white uppercase tracking-wider shadow-2xs"
                        >
                          {portalActual === "PORTAL_ADMINISTRATIVO"
                            ? "Portal Administrativo"
                            : portalActual === "PORTAL_PERSONAL"
                            ? "Portal Interno Personal"
                            : "Portal Externo"}
                        </span>
                        <span className="rounded-full bg-[#0066DB] px-2.5 sm:px-3 py-0.5 text-[10px] sm:text-[10.5px] font-bold text-white uppercase tracking-wider shadow-2xs">
                          {roles.join(", ") || usuario.rol}
                        </span>
                      </div>
                      <h1 className="mt-1 text-lg sm:text-[22px] font-extrabold text-[#0B1F44] tracking-tight leading-snug truncate">
                        {usuario.nombreCompleto || usuario.correo}
                      </h1>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Sección: Servicios disponibles en 3 columnas */}
            <section className="mx-auto w-[94%] max-w-[1440px] px-2 sm:px-4 lg:px-6 pt-4 sm:pt-5 pb-5 sm:pb-6">
              <div className="flex items-end gap-3 mb-4 sm:mb-5">
                <div className="inline-flex flex-col">
                  <div className="flex items-center gap-2.5 pb-1.5">
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0B3B8C] text-white shadow-2xs"
                    >
                      <LayoutGrid className="h-4 w-4" />
                    </span>
                    <h2 className="text-lg sm:text-[21px] font-extrabold text-[#082F7C] tracking-tight leading-none">
                      {portalActual === "PORTAL_EXTERNO"
                        ? "Servicios disponibles"
                        : "Módulos de Gestión Autorizados"}
                    </h2>
                  </div>
                  <div className="h-[3px] w-full rounded-full bg-[#0052B4]" />
                </div>
                <div className="mb-[1px] h-px flex-1 bg-[#C7DFF8]" />
              </div>

              <div className="grid w-full grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 xl:gap-5">
                {modulosAutenticados.map((mod) => (
                  <Link
                    key={mod.ruta}
                    to={mod.ruta}
                    className="group relative flex items-center justify-between gap-3.5 rounded-2xl border border-[#DCEBFA] bg-white p-4 sm:p-5 shadow-[0_6px_20px_rgba(8,47,124,0.06)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#93C5FD] hover:shadow-[0_12px_26px_rgba(0,77,158,0.13)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066DB]"
                  >
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <div className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0078EB] to-[#0050B3] text-white shadow-sm shadow-blue-600/20 transition-transform duration-200 group-hover:scale-105">
                        {renderIconoModulo(mod.ruta)}
                      </div>

                      <div className="min-w-0 flex-1">
                        {mod.subtitulo && (
                          <span className="block text-[10.5px] font-bold uppercase tracking-wider text-[#0066CC]">
                            {mod.subtitulo}
                          </span>
                        )}
                        <h3 className="mt-0.5 text-[16px] sm:text-[17px] font-extrabold text-[#082F7C] leading-snug group-hover:text-[#0052CC] transition-colors">
                          {mod.titulo}
                        </h3>
                        <p className="mt-1 text-[12.5px] sm:text-[13px] leading-snug text-[#475E77]">
                          {mod.descripcion}
                        </p>
                      </div>
                    </div>

                    <div
                      aria-hidden="true"
                      className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-full bg-[#EFF6FF] text-[#0055B8] transition-all duration-200 group-hover:bg-[#0066DB] group-hover:text-white group-hover:translate-x-0.5"
                    >
                      <ChevronRight className="h-4 w-4" strokeWidth={2.5} />
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          </div>

          {/* Onda decorativa institucional inferior en azul y celeste */}
          <div
            aria-hidden="true"
            className="pointer-events-none w-full overflow-hidden leading-none h-9 sm:h-11"
          >
            <svg
              viewBox="0 0 1440 100"
              preserveAspectRatio="none"
              className="block h-full w-full"
            >
              <defs>
                <linearGradient id="portalFooterLight" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#9ED4FC" stopOpacity="0.65" />
                  <stop offset="55%" stopColor="#4DB5FB" stopOpacity="0.85" />
                  <stop offset="100%" stopColor="#0084F0" stopOpacity="0.9" />
                </linearGradient>
                <linearGradient id="portalFooterDeep" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#3DA6F8" stopOpacity="0.75" />
                  <stop offset="50%" stopColor="#007CEB" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#0060CC" />
                </linearGradient>
              </defs>
              <path
                d="M0,46 C260,84 560,72 880,46 C1130,26 1300,6 1440,12 L1440,100 L0,100 Z"
                fill="url(#portalFooterLight)"
              />
              <path
                d="M0,74 C290,94 640,86 960,54 C1180,32 1320,24 1440,28 L1440,100 L0,100 Z"
                fill="url(#portalFooterDeep)"
              />
            </svg>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* PORTADA INSTITUCIONAL FIEL (Pública cuando no hay sesión activa)   */}
      {/* ------------------------------------------------------------------ */}
      {(!sesionActiva || mostrarPortadaAdministrador) && (
        <div className="w-full flex flex-col bg-[#EEF5FC]">
          {/* B. Fotografía principal del instituto y el equipo (De borde a borde con altura proporcional al ancho) */}
          <section
            className="relative w-full h-[clamp(300px,31.5vw,640px)] overflow-hidden border-0"
            style={{
              background: "linear-gradient(180deg, #74BAFA 0%, #BFE1FD 54%, #EEF5FC 100%)",
            }}
          >
            {/* Árbol izquierdo anclado al borde izquierdo superior (solo copa verde y cielo, sin pilares del edificio) */}
            <div
              aria-hidden="true"
              className="hidden sm:block absolute left-0 top-0 h-[58%] w-[23%] pointer-events-none z-[1]"
              style={{
                backgroundImage: 'url("/images/equipo-institucional.png")',
                backgroundSize: "320% auto",
                backgroundPosition: "left -8px top 0px",
                backgroundRepeat: "no-repeat",
                WebkitMaskImage:
                  "radial-gradient(ellipse 72% 78% at 14% 18%, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.7) 44%, rgba(0,0,0,0.18) 72%, transparent 96%)",
                maskImage:
                  "radial-gradient(ellipse 72% 78% at 14% 18%, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.7) 44%, rgba(0,0,0,0.18) 72%, transparent 96%)",
              }}
            />

            {/* Fotografía institucional pegada al borde derecho real (~71% de ancho, degradado suave solo a la izquierda) */}
            <img
              src="/images/equipo-institucional.png"
              alt="Equipo institucional frente al Instituto Suiza"
              className="pointer-events-none absolute right-0 top-0 bottom-0 z-[2] h-full w-full sm:w-[76%] md:w-[71%] object-cover object-[center_9%]"
              style={{
                WebkitMaskImage:
                  "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.88) 9%, black 14%, black 100%)",
                maskImage:
                  "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.88) 9%, black 14%, black 100%)",
              }}
              loading="eager"
            />

            {/* Difuminado radial blanco centrado únicamente detrás del bloque de texto izquierdo */}
            <div
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none z-[4]"
              style={{
                background:
                  "radial-gradient(ellipse 32% 64% at 18% 58%, rgba(255,255,255,0.92) 0%, rgba(238,245,252,0.8) 46%, rgba(238,245,252,0.28) 72%, rgba(238,245,252,0) 100%)",
              }}
            />

            {/* Título y descripción institucional alineados a Servicios digitales */}
            <div className="relative z-10 mx-auto h-full w-[92%] max-w-[1600px] px-2 sm:px-4 lg:px-6 flex items-center">
              <div className="w-full max-w-[390px] sm:max-w-[27vw] xl:max-w-[390px] text-left pb-[4.2vw] sm:pb-[3.2vw]">
                <h1 className="text-[25px] sm:text-[clamp(26px,2.45vw,38px)] font-bold text-[#082F7C] leading-[1.12] tracking-tight">
                  Sistema Integral de{" "}
                  <br />
                  Gestión Documentaria
                </h1>
                <div className="w-[100px] h-[4px] bg-[#005bb5] my-3 rounded-full" />
                <p className="text-[13.5px] sm:text-[clamp(13px,1.04vw,16px)] text-[#082F7C] leading-[1.42] font-medium max-w-[355px]">
                  Plataforma institucional para la atención de trámites, servicios digitales y notificaciones electrónicas con validez legal.
                </p>
              </div>
            </div>

            {/* Curva SVG sin costura inferior: altura proporcional y fill sólido #EEF5FC */}
            <div className="absolute -bottom-[2px] left-0 w-full overflow-hidden leading-none z-10 pointer-events-none">
              <svg
                aria-hidden="true"
                viewBox="0 0 1440 84"
                preserveAspectRatio="none"
                className="block w-full h-[42px] sm:h-[4.3vw] max-h-[84px]"
              >
                <defs>
                  <linearGradient id="hero-onda-celeste" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#C8E4FC" stopOpacity="0.9" />
                    <stop offset="45%" stopColor="#D6ECFE" stopOpacity="0.6" />
                    <stop offset="85%" stopColor="#D6ECFE" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#D6ECFE" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path
                  d="M0,18 C240,56 540,68 860,54 C1120,42 1300,20 1440,10 L1440,84 L0,84 Z"
                  fill="url(#hero-onda-celeste)"
                />
                <path
                  d="M0,34 C250,66 560,74 890,60 C1150,48 1320,30 1440,22 L1440,84 L0,84 Z"
                  fill="#EEF5FC"
                />
              </svg>
            </div>
          </section>

          {/* C. Sección «Servicios digitales» y D. Cuatro Tarjetas (fondo idéntico #EEF5FC sin borde ni salto) */}
          <section className="w-full bg-[#EEF5FC] border-0 pt-2 pb-5 sm:pb-6">
            <div className="mx-auto w-[92%] max-w-[1600px] px-2 sm:px-4 lg:px-6">
              {/* Encabezado de la sección */}
              <div className="flex items-start gap-3 mb-4">
                <div className="w-[4.5px] h-[36px] bg-[#005bb5] rounded-full mt-0.5 shrink-0" />
                <div>
                  <h2 className="text-[23px] sm:text-[26px] font-bold text-[#082F7C] leading-none">
                    Servicios digitales
                  </h2>
                  <p className="text-[13.5px] sm:text-[14.5px] text-[#082F7C]/80 mt-1 font-normal">
                    Accede a nuestros servicios públicos y realiza tus trámites de forma rápida, segura y confiable.
                  </p>
                </div>
              </div>

              {/* Cuatro tarjetas de servicios públicos de ancho óptimo y homogéneo */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-5">
                {SERVICIOS_PUBLICOS.map((card) => {
                  const rutaDestino =
                    card.titulo === "Casilla Electrónica"
                      ? (sesionActiva && mostrarCasilla ? "/casilla" : "/casilla/login")
                      : card.ruta;

                  return (
                    <Link
                      key={card.ruta}
                      to={rutaDestino}
                      className="group flex flex-col justify-between bg-white rounded-[14px] border border-[#D7E8F8] shadow-[0_3px_12px_rgba(8,47,124,0.06)] hover:shadow-[0_10px_24px_rgba(8,47,124,0.13)] hover:-translate-y-0.5 transition duration-200 ease-out overflow-hidden min-h-[225px] lg:min-h-[235px] p-3"
                    >
                      <div>
                        {/* Fotografía panorámica superior (ya incluye su insignia azul institucional integrada) */}
                        <div className="w-full h-[82px] sm:h-[88px] overflow-hidden rounded-[10px] bg-slate-100">
                          <img
                            src={card.imagen}
                            alt={card.titulo}
                            className="w-full h-full object-cover object-center group-hover:scale-103 transition duration-300"
                          />
                        </div>

                        {/* Textos de la tarjeta */}
                        <div className="pt-2.5 px-1">
                          <h3 className="text-[16.5px] sm:text-[17.5px] font-bold text-[#082F7C] leading-snug group-hover:text-[#005bb5] transition">
                            {card.titulo}
                          </h3>
                          <p className="mt-1 text-[13px] sm:text-[13.5px] text-[#334E68] leading-snug">
                            {card.descripcion}
                          </p>
                        </div>
                      </div>

                      {/* CTA en la parte inferior alineado */}
                      <div className="flex items-center justify-between pt-2.5 pb-0.5 px-1 border-t border-slate-100/80 mt-2.5">
                        <span className="text-[13.5px] font-semibold text-[#082F7C] group-hover:text-[#005bb5] group-hover:underline">
                          {card.accion}
                        </span>
                        <div className="w-8 h-8 rounded-full bg-[#0073E6] group-hover:bg-[#005bb5] flex items-center justify-center text-white shadow-sm transition shrink-0">
                          <ArrowRight className="w-4 h-4" />
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          </section>

          {/* E. Franja inferior de beneficios institucionales (Ancho completo 92% max 1600px, con respiro para asistente virtual) */}
          <section className="w-full bg-[#D6EAFC] border-y border-[#BBD5EE] py-3 sm:py-3.5">
            <div className="mx-auto w-[92%] max-w-[1600px] px-2 sm:px-4 lg:pl-6 lg:pr-24 xl:pr-24">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-y-2 lg:gap-0 lg:divide-x divide-[#BDD8F1]">
                {/* Beneficio 1 */}
                <div className="flex items-center gap-3 px-3 py-1.5 justify-center">
                  <div className="w-10 h-10 rounded-full bg-white/85 flex items-center justify-center shrink-0 shadow-xs">
                    <ShieldCheck className="w-6 h-6 text-[#005bb5]" />
                  </div>
                  <span className="text-[13.5px] sm:text-[14.5px] font-medium text-[#082F7C] leading-snug">
                    Trámites seguros
                    <br />
                    y confiables
                  </span>
                </div>

                {/* Beneficio 2 */}
                <div className="flex items-center gap-3 px-3 py-1.5 justify-center">
                  <div className="w-10 h-10 rounded-full bg-white/85 flex items-center justify-center shrink-0 shadow-xs">
                    <Users className="w-6 h-6 text-[#005bb5]" />
                  </div>
                  <span className="text-[13.5px] sm:text-[14.5px] font-medium text-[#082F7C] leading-snug">
                    Atención transparente
                    <br />
                    y eficiente
                  </span>
                </div>

                {/* Beneficio 3 */}
                <div className="flex items-center gap-3 px-3 py-1.5 justify-center">
                  <div className="w-10 h-10 rounded-full bg-white/85 flex items-center justify-center shrink-0 shadow-xs">
                    <FileText className="w-6 h-6 text-[#005bb5]" />
                  </div>
                  <span className="text-[13.5px] sm:text-[14.5px] font-medium text-[#082F7C] leading-snug">
                    Servicio con validez legal
                  </span>
                </div>

                {/* Beneficio 4 */}
                <div className="flex items-center gap-3 px-3 py-1.5 justify-center">
                  <div className="w-10 h-10 rounded-full bg-white/85 flex items-center justify-center shrink-0 shadow-xs">
                    <Monitor className="w-6 h-6 text-[#005bb5]" />
                  </div>
                  <span className="text-[13.5px] sm:text-[14.5px] font-medium text-[#082F7C] leading-snug">
                    Al servicio de la
                    <br />
                    comunidad educativa
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Remate inferior compacto para mantener 1440x900 sin scroll innecesario y sin cruce con el asistente */}
          <div className="w-full h-8 sm:h-10 lg:h-6 xl:h-2 bg-[#EEF5FC]" />
          <AsistenteVirtual />
        </div>
      )}
    </main>
  );
}
