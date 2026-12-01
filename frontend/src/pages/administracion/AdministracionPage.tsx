import { useNavigate } from "react-router-dom";

import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import { useAuthStore } from "../../stores/authStore";

const modulos: Array<{
  titulo: string;
  descripcion: string;
  ruta: string;
  soloAdmin?: boolean;
  icono: React.ReactNode;
}> = [
  {
    titulo: "Usuarios",
    descripcion:
      "Administra cuentas existentes, estado, área, cargo y rol asignado.",
    ruta: "/administracion/usuarios",
    soloAdmin: true,
    icono: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 21v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 4v2" />
      </>
    ),
  },
  {
    titulo: "Roles y Permisos",
    descripcion:
      "Define qué puede ver y hacer cada rol dentro de los módulos del SIGD.",
    ruta: "/administracion/roles-permisos",
    soloAdmin: true,
    icono: (
      <>
        <path d="m12 3-9 4v5c0 5 9 10 9 10s9-5 9-10V7l-9-4Z" />
        <path d="m8 12 3 3 5-5" />
      </>
    ),
  },
  {
    titulo: "Auditoría",
    descripcion:
      "Consulta acciones de usuarios, accesos y eventos relevantes del sistema.",
    ruta: "/administracion/auditoria",
    icono: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h5M14 2v6h6l-6-6ZM20 8v3M8 7h2M8 11h3" />
        <circle cx="16" cy="16" r="4" />
        <path d="m19 19 3 3" />
      </>
    ),
  },
  {
    titulo: "Tablas Maestras",
    descripcion:
      "Configura sedes, áreas, organigrama y tipos documentales institucionales.",
    ruta: "/administracion/tablas-maestras",
    icono: (
      <>
        <ellipse cx="12" cy="5" rx="8" ry="3" />
        <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
      </>
    ),
  },
  {
    titulo: "Calendario Laboral",
    descripcion:
      "Configura días hábiles, horario, corte LPAG y feriados de Ucayali.",
    ruta: "/administracion/calendario-laboral",
    icono: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M8 3v4m8-4v4M3 11h18M7 15h2m3 0h2m3 0h1M7 18h2m3 0h2" />
      </>
    ),
  },
  {
    titulo: "Seguridad",
    descripcion:
      "Gestiona bloqueos, intentos fallidos y políticas básicas de acceso.",
    ruta: "/administracion/seguridad",
    icono: (
      <>
        <rect x="4" y="10" width="16" height="11" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3M12 15v2" />
      </>
    ),
  },
  {
    titulo: "Versiones del TUPA",
    descripcion:
      "Crea borradores, edita trámites y requisitos, y publica nuevas versiones del TUPA.",
    ruta: "/tupa/gestion",
    soloAdmin: true,
    icono: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z" />
        <path d="M14 2v6h6M8 13h8M8 17h8" />
      </>
    ),
  },
  {
    titulo: "Atencion de expedientes",
    descripcion:
      "Avanza un expediente por su recorrido y consulta la trazabilidad con fecha, hora y usuario.",
    ruta: "/administracion/atencion",
    icono: (
      <>
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </>
    ),
  },
  {
    titulo: "Tesorería (Medios y Tarifas)",
    descripcion:
      "Configura medios de pago institucionales (Caja, Banco, Yape) y tarifas de trámites TUPA.",
    ruta: "/administracion/tesoreria",
    soloAdmin: true,
    icono: (
      <>
        <rect x="2" y="5" width="20" height="14" rx="2" />
        <path d="M2 10h20M6 15h4M14 15h4" />
      </>
    ),
  },
  {
    titulo: "Caja y Validación de Pagos",
    descripcion:
      "Registra pagos presenciales en ventanilla y valida comprobantes de trámites observados o pendientes.",
    ruta: "/administracion/tesoreria/caja",
    soloAdmin: true,
    icono: (
      <>
        <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </>
    ),
  },
  {
    titulo: "Emisión y Registro CVD",
    descripcion:
      "Emite documentos con Código de Verificación Digital (CVD), estampa QR y gestiona su vigencia o revocación.",
    ruta: "/administracion/cvd",
    icono: (
      <>
        <path d="m9 12 2 2 4-4" />
        <path d="M12 3 4 7v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V7l-8-4Z" />
      </>
    ),
  },
  {
    titulo: "Firma Digital con DNIe",
    descripcion:
      "Conecta tu lector USB de DNI electrónico para firmar documentos PAdES-BES con PIN y emitir su CVD.",
    ruta: "/administracion/firma-dnie",
    icono: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M7 10h4M7 14h6M15 11.5a1.5 1.5 0 1 1 3 0v1a1.5 1.5 0 0 1-3 0v-1Z" />
      </>
    ),
  },
];

export default function AdministracionPage() {
  const navigate = useNavigate();
  const usuario = useAuthStore((s) => s.usuario);
  const esAdministrador = usuario?.rol === "ADMINISTRADOR";
  const modulosVisibles = modulos.filter((m) => !m.soloAdmin || esAdministrador);

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Panel de Administración"
        description="Administración, Seguridad y Auditoría: configuración y control administrativo del sistema."
      />

      <section className="mx-auto max-w-7xl px-6 py-8">
        <p className="mb-7 text-sm text-slate-600">
          Selecciona una opción para administrar el SIGD.
        </p>

        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {modulosVisibles.map((modulo) => (
            <article
              key={modulo.titulo}
              className="group rounded-xl border border-slate-200 bg-white p-6 shadow-sm transition duration-200 ease-out hover:shadow-md motion-safe:hover:-translate-y-1 motion-reduce:transition-none"
            >
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#006ec7]">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.75}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    focusable="false"
                    className="h-6 w-6 transition-transform duration-200 ease-out motion-safe:group-hover:scale-105 motion-reduce:transition-none"
                  >
                    {modulo.icono}
                  </svg>
                </span>
                <h3 className="text-lg font-bold">{modulo.titulo}</h3>
              </div>
              <p className="mt-2 min-h-12 text-sm leading-6 text-slate-600">
                {modulo.descripcion}
              </p>

              <button
                type="button"
                onClick={() => navigate(modulo.ruta)}
                className="mt-5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
              >
                Administrar
              </button>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
