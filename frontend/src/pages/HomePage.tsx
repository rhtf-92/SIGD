import {
  ArrowUpRight,
  BarChart3,
  BellRing,
  Boxes,
  CheckCircle2,
  FileCheck2,
  FileInput,
  Fingerprint,
  Search,
  Receipt,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Link } from "react-router-dom";
import heroEstudianteImg from "../assets/hero-estudiante-sigd.jpg";
import { useAuthStore } from "../stores/authStore";
import { PERMISOS, tienePermiso } from "../auth/permissions";
import "../styles/home-moderno.css";

const secciones = [
  {
    titulo: "Flujo y Validez Legal",
    subtitulo: "Firma digital y validez",
    descripcion: "Firma digital, re-firma, workflow académico y verificación pública de documentos.",
    ruta: "/flujo-validez-legal",
    icono: FileCheck2,
    destacado: true,
    acento: "violet",
    permisos: ["EXPEDIENTE_LEER", "FIRMA_FIRMAR"],
  },
  {
    titulo: "Consulta de Trámites",
    subtitulo: "Sin cuenta · Código CUT",
    descripcion: "Consulta el estado de tu expediente con tu código CUT y revisa plazos TUPA, sin necesidad de cuenta.",
    ruta: "/consulta",
    icono: Search,
    destacado: true,
    acento: "emerald",
  },
  {
    titulo: "Tarifario TUPA",
    subtitulo: "Precios y conceptos",
    descripcion: "Consulta los importes del tarifario institucional vigente antes de realizar un pago.",
    ruta: "/tarifario-tupa",
    icono: Receipt,
    destacado: true,
    acento: "teal",
  },
  {
    titulo: "Tesorería",
    subtitulo: "Pagos institucionales",
    descripcion: "Consulta los movimientos TUPA, registra comprobantes y revisa la conciliación según tus permisos.",
    ruta: "/tesoreria",
    icono: Receipt,
    destacado: false,
    acento: "cyan",
    permisos: [PERMISOS.TESORERIA_LEER],
  },
  {
    titulo: "Validador CVD",
    subtitulo: "Verificación pública",
    descripcion: "Verifica la autenticidad e integridad de resoluciones, certificados y documentos firmados.",
    ruta: "/validador-cvd",
    icono: ShieldCheck,
    destacado: true,
    acento: "cyan",
  },
  {
    titulo: "Registro Ciudadano",
    subtitulo: "Crea tu cuenta",
    descripcion: "Crea tu cuenta estudiantil o ciudadana con tu DNI o RUC para presentar trámites y recibir notificaciones.",
    ruta: "/registro",
    icono: Fingerprint,
    destacado: true,
    acento: "teal",
  },
  {
    titulo: "Casilla Electrónica",
    subtitulo: "Notificaciones institucionales",
    descripcion: "Revisa tus notificaciones institucionales, detalles, acuses digitales y documentos disponibles.",
    ruta: "/casilla",
    icono: BellRing,
    destacado: true,
    acento: "cyan",
    requiereSesion: true,
  },
  {
    titulo: "Mesa de Partes Virtual",
    subtitulo: "Presenta una solicitud",
    descripcion: "Presentación y radicación formal de trámites digitales, requisitos TUPA y anexos PDF.",
    ruta: "/tramite",
    icono: FileInput,
    destacado: true,
    acento: "violet",
    requiereSesion: true,
  },
  {
    titulo: "Bandeja de Expedientes",
    subtitulo: "Gestión interna",
    descripcion: "Gestión de estados, trazabilidad, providencias y foliado de expedientes.",
    ruta: "/expedientes",
    icono: Boxes,
    destacado: false,
    acento: "cyan",
    permisos: ["EXPEDIENTE_LEER"],
  },
  {
    titulo: "Panel de Administración",
    subtitulo: "Administración",
    descripcion: "Usuarios, roles, permisos, auditoría, catálogos y calendario laboral.",
    ruta: "/administracion",
    icono: Boxes,
    destacado: false,
    acento: "violet",
    permisos: [PERMISOS.ADMIN_ACCESO],
  },
  {
    titulo: "Reportes y Tableros",
    subtitulo: "Control de gestión",
    descripcion: "Indicadores ejecutivos, tendencias, distribución y cuellos de botella.",
    ruta: "/reportes/dashboard",
    icono: BarChart3,
    destacado: false,
    acento: "teal",
    permisos: ["REPORTE_LEER"],
  },
] as const;

export default function HomePage() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const rol = useAuthStore((state) => state.usuario?.rol);
  const permisosUsuario = useAuthStore((state) => state.usuario?.permisos) ?? [];

  const seccionesVisibles = secciones.filter((seccion) => {
    if (rol === "ESTUDIANTE" && ["/expedientes", "/reportes/dashboard", "/administracion"].includes(seccion.ruta)) {
      return false;
    }
    if ("requiereSesion" in seccion && seccion.requiereSesion && !isAuthenticated) {
      return false;
    }
    return !("permisos" in seccion) || seccion.permisos.some((permiso) => tienePermiso(permisosUsuario, permiso));
  });

  return (
    <main className="sigd-home-page">
      <section className="sigd-home-hero-grid" aria-labelledby="home-title">
        <div className="sigd-home-hero-copy">
          <div className="sigd-home-eyebrow-pill">
            <span className="sigd-home-eyebrow-dot" aria-hidden="true" />
            <span>IESTP “Suiza” · Pucallpa · Plataforma Digital</span>
          </div>

          <h1 id="home-title">
            Gestión documental
            <br />
            <em>conectada y segura.</em>
          </h1>

          <p>
            Consulta el estado de tu documentación estudiantil al instante sin cuenta,
            o administra trámites, notificaciones y verificación legal desde una sola plataforma moderna.
          </p>

          <div className="sigd-home-cta-row" aria-label="Acciones principales">
            <Link to="/consulta" className="sigd-home-btn-primary">
              <Search aria-hidden="true" size={18} />
              <span>Consultar mi trámite</span>
              <ArrowUpRight aria-hidden="true" size={17} />
            </Link>
            <Link to="/validador-cvd" className="sigd-home-btn-secondary">
              <ShieldCheck aria-hidden="true" size={17} />
              <span>Verificar documento</span>
            </Link>
          </div>

          <div className="sigd-home-metrics-modern" aria-label="Capacidades principales">
            <span><strong>360°</strong> Trazabilidad</span>
            <span><strong>24/7</strong> Consulta sin cuenta</span>
            <span><strong>CVD</strong> Validez documental</span>
          </div>
        </div>

        <div className="sigd-home-visual">
          <div className="sigd-home-visual-aura" aria-hidden="true" />
          <div className="sigd-home-visual-frame">
            <div className="sigd-home-visual-media">
              <img
                src={heroEstudianteImg}
                alt="Estudiante consultando el estado de su documentación académica en línea"
              />
            </div>
          </div>

          <div className="sigd-home-float-badge sigd-home-float-badge--top">
            <span className="sigd-home-float-icon sigd-home-float-icon--emerald" aria-hidden="true">
              <CheckCircle2 size={18} />
            </span>
            <div>
              <strong>Consulta 24/7 sin cuenta</strong>
              <small>Solo con tu código CUT</small>
            </div>
          </div>

          <div className="sigd-home-float-badge sigd-home-float-badge--bottom">
            <span className="sigd-home-float-icon sigd-home-float-icon--violet" aria-hidden="true">
              <Sparkles size={18} />
            </span>
            <div>
              <strong>Seguimiento en tiempo real</strong>
              <small>Protegido · Ley N° 29733</small>
            </div>
          </div>
        </div>
      </section>

      <section className="sigd-module-section" aria-labelledby="modules-title">
        <div className="sigd-section-heading">
          <div>
            <span className="sigd-section-kicker">Servicios en línea</span>
            <h2 id="modules-title">¿Qué necesitas hacer?</h2>
          </div>
          <p>Consulta un trámite, verifica un documento o accede a tu cuenta.</p>
        </div>

        <div className="sigd-module-grid sigd-module-grid--balanced">
          {seccionesVisibles.map(({ titulo, subtitulo, descripcion, ruta, icono: Icono, destacado, acento }) => (
            <Link
              key={ruta}
              to={ruta}
              data-accent={acento}
              className={`sigd-module-card--modern${destacado ? " is-featured" : ""}${ruta === "/consulta" ? " is-primary" : ""}`}
            >
              <span className="sigd-module-icon"><Icono aria-hidden="true" size={23} /></span>
              <span className="sigd-module-code">{subtitulo}</span>
              <h3>{titulo}</h3>
              <p>{descripcion}</p>
              <span className="sigd-module-action">Abrir módulo <ArrowUpRight aria-hidden="true" size={16} /></span>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
