import { useNavigate } from "react-router-dom";

import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import { useAuthStore } from "../../stores/authStore";
import type { RolCanonica } from "../../config/navigation.config";

interface ModuloAdmin {
  titulo: string;
  descripcion: string;
  ruta: string;
  icono: React.ReactNode;
  rolesPermitidos?: readonly RolCanonica[];
}

const modulos: ModuloAdmin[] = [
  {
    titulo: "Usuarios",
    descripcion:
      "Consulta cuentas existentes, estado, área y rol asignado.",
    ruta: "/administracion/usuarios",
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
      "Consulta los permisos registrados para cada rol del SIGD.",
    ruta: "/administracion/roles-permisos",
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
      "Consulta catálogos y su disponibilidad en PostgreSQL.",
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
      "Consulta los días y feriados registrados en el calendario institucional.",
    ruta: "/administracion/calendario-laboral",
    icono: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M8 3v4m8-4v4M3 11h18M7 15h2m3 0h2m3 0h1M7 18h2m3 0h2" />
      </>
    ),
  },
  {
    titulo: "Gestión TUPA",
    descripcion:
      "Versiones, procedimientos, publicación e histórico del TUPA.",
    ruta: "/administracion/tupa",
    rolesPermitidos: ["ADMINISTRADOR", "SUPERADMINISTRADOR"],
    icono: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="16" y1="13" x2="8" y2="13" />
        <line x1="16" y1="17" x2="8" y2="17" />
      </>
    ),
  },
];

export default function AdministracionPage() {
  const navigate = useNavigate();
  const usuario = useAuthStore((state) => state.usuario);
  const rol = usuario?.rol as RolCanonica | undefined;

  const modulosVisibles = modulos.filter((modulo) => {
    if (modulo.rolesPermitidos) {
      return rol && modulo.rolesPermitidos.includes(rol);
    }
    return true;
  });

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Panel de Administración"
        description="Administración, Seguridad y Auditoría: configuración y control administrativo del sistema."
      />

      <section className="mx-auto max-w-7xl px-6 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-2xl border border-blue-100 bg-white px-5 py-4 shadow-xs">
          <div>
            <p className="text-sm font-semibold text-slate-800">
              Selecciona una opción para administrar el SIGD.
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Gobierno institucional conforme a la Ley N.° 30512, D.S. N.° 010-2017-MINEDU, RVM N.° 103-2022-MINEDU y TUPA 2026 del IESTP &quot;Suiza&quot;.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate("/reportes/dashboard")}
              className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-800 hover:bg-blue-100 transition cursor-pointer"
            >
              📊 Ver Reportes Directivos
            </button>
            <button
              type="button"
              onClick={() => navigate("/tupa")}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            >
              📘 Catálogo TUPA 2026
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 items-stretch">
          {modulosVisibles.map((modulo) => (
            <article
              key={modulo.titulo}
              className="group flex flex-col justify-between h-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition duration-200 ease-out hover:border-blue-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none"
            >
              <div>
                <div className="flex items-center gap-3.5">
                  <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#006ec7] border border-blue-100">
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
                  <h3 className="text-lg font-bold text-slate-900">{modulo.titulo}</h3>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">
                  {modulo.descripcion}
                </p>
              </div>

              <div className="pt-5 mt-4 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => navigate(modulo.ruta)}
                  className="w-full sm:w-auto rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-800 transition shadow-2xs cursor-pointer"
                >
                  Administrar
                </button>
                <span className="text-xs font-mono text-slate-400 group-hover:text-blue-600 transition">
                  →
                </span>
              </div>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
