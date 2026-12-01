import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuthStore } from "../stores/authStore";
import { CasillaBadgeRealtime } from "./casilla/CasillaBadgeRealtime";

function getRolBadge(rol?: string) {
  switch (rol) {
    case "MESA_PARTES":
      return {
        label: "Mesa de Partes",
        className: "bg-[#e58435] text-white border border-amber-500/30 shadow-xs",
      };
    case "TESORERO":
      return {
        label: "Tesorero",
        className: "bg-emerald-700 text-white border border-emerald-600/30 shadow-xs",
      };
    case "ADMINISTRADOR":
      return {
        label: "Administrador",
        className: "bg-[#e58435] text-white border border-amber-500/30 shadow-xs",
      };
    case "DIRECTOR":
      return {
        label: "Director",
        className: "bg-[#e58435] text-white border border-amber-500/30 shadow-xs",
      };
    case "SECRETARIO":
      return {
        label: "Secretario",
        className: "bg-[#e58435] text-white border border-amber-500/30 shadow-xs",
      };
    case "ESPECIALISTA":
      return {
        label: "Especialista",
        className: "bg-[#e58435] text-white border border-amber-500/30 shadow-xs",
      };
    case "CIUDADANO":
      return {
        label: "Ciudadano",
        className: "bg-[#1976d2] text-white border border-blue-600/30 shadow-xs",
      };
    default:
      return null;
  }
}

export default function HeaderInstitucional() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, usuario, logout } = useAuthStore();
  const [menuAbierto, setMenuAbierto] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 640 : true,
  );

  const rol = usuario?.rol;
  const rolBadge = getRolBadge(rol);

  return (
    <header className="header-sigd sticky top-0 z-40 shadow-xs print:hidden">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
        <div
          className="flex cursor-pointer items-center gap-3 shrink-0"
          onClick={() => navigate("/")}
        >
          <img
            alt="Escudo del Instituto Suiza"
            className="sigd-brand-logo rounded-full border border-slate-200 bg-white p-0.5 shadow-xs"
            height={44}
            src="/img/logo.jpg"
            width={44}
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-black tracking-wide uppercase text-[#0f294a]">
                SIGD SUIZA
              </span>
            </div>
            <p className="text-[11px] leading-tight text-slate-600 font-medium max-w-[16rem]">
              Instituto de Educación Superior Tecnológico Público &quot;Suiza&quot;
            </p>
          </div>
        </div>

        <button
          type="button"
          className="header-menu-toggle rounded-md border border-slate-300 p-2 text-slate-700 hover:bg-slate-100"
          aria-label={menuAbierto ? "Cerrar menú" : "Abrir menú"}
          aria-expanded={menuAbierto}
          onClick={() => setMenuAbierto((abierto) => !abierto)}
        >
          <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            {menuAbierto ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M3 6h18M3 12h18M3 18h18" />}
          </svg>
        </button>

        <nav className={`header-nav text-xs font-semibold ${menuAbierto ? "" : "header-nav-collapsed"}`}>
          {/* Menú adaptativo según rol */}
          {isAuthenticated && rol === "MESA_PARTES" ? (
            <>
              <button
                type="button"
                onClick={() => navigate("/expedientes")}
                className={`header-nav-link ${location.pathname.startsWith("/expedientes") ? "header-nav-active" : ""}`}
              >
                Bandeja de Expedientes
              </button>
              <button
                type="button"
                onClick={() => navigate("/ventanilla")}
                className={`header-nav-link ${location.pathname.startsWith("/ventanilla") || location.pathname.startsWith("/tramite/ventanilla-presencial") ? "header-nav-active" : ""}`}
              >
                Ventanilla Presencial
              </button>
              <button
                type="button"
                onClick={() => navigate("/administracion/atencion")}
                className={`header-nav-link ${location.pathname === "/administracion/atencion" ? "header-nav-active" : ""}`}
              >
                Atención de Trámites
              </button>
              <button
                type="button"
                onClick={() => navigate("/tramite/mesa-partes-virtual")}
                className={`header-nav-link ${location.pathname.startsWith("/tramite/mesa-partes") ? "header-nav-active" : ""}`}
              >
                Mesa Virtual
              </button>
              <button
                type="button"
                onClick={() => navigate("/tupa")}
                className={`header-nav-link ${location.pathname === "/tupa" ? "header-nav-active" : ""}`}
              >
                TUPA
              </button>
            </>
          ) : isAuthenticated && rol === "TESORERO" ? (
            <>
              <button
                type="button"
                onClick={() => navigate("/administracion/tesoreria/caja")}
                className={`header-nav-link ${location.pathname === "/administracion/tesoreria/caja" ? "header-nav-active" : ""}`}
              >
                Caja y Pagos
              </button>
              <button
                type="button"
                onClick={() => navigate("/administracion/tesoreria")}
                className={`header-nav-link ${location.pathname === "/administracion/tesoreria" ? "header-nav-active" : ""}`}
              >
                Configurar Tesorería
              </button>
              <button
                type="button"
                onClick={() => navigate("/tupa")}
                className={`header-nav-link ${location.pathname === "/tupa" ? "header-nav-active" : ""}`}
              >
                TUPA vigente
              </button>
              <button
                type="button"
                onClick={() => navigate("/casilla")}
                className={`header-nav-link ${location.pathname === "/casilla" || location.pathname === "/casilla-electronica" ? "header-nav-active" : ""}`}
              >
                Casilla Electrónica
              </button>
            </>
          ) : isAuthenticated && (rol === "ADMINISTRADOR" || rol === "DIRECTOR") ? (
            <>
              <button
                type="button"
                onClick={() => navigate("/expedientes")}
                className={`header-nav-link ${location.pathname.startsWith("/expedientes") ? "header-nav-active" : ""}`}
              >
                Expedientes
              </button>
              <button
                type="button"
                onClick={() => navigate("/administracion")}
                className={`header-nav-link ${location.pathname.startsWith("/administracion") && !location.pathname.startsWith("/administracion/tesoreria") ? "header-nav-active" : ""}`}
              >
                Administración
              </button>
              {rol === "ADMINISTRADOR" && (
                <button
                  type="button"
                  onClick={() => navigate("/administracion/tesoreria")}
                  className={`header-nav-link ${location.pathname.startsWith("/administracion/tesoreria") ? "header-nav-active" : ""}`}
                >
                  Tesorería
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate("/tupa")}
                className={`header-nav-link ${location.pathname === "/tupa" ? "header-nav-active" : ""}`}
              >
                TUPA vigente
              </button>
              <button
                type="button"
                onClick={() => navigate("/casilla")}
                className={`header-nav-link ${location.pathname === "/casilla" || location.pathname === "/casilla-electronica" ? "header-nav-active" : ""}`}
              >
                Casilla Electrónica
              </button>
            </>
          ) : isAuthenticated && (rol === "SECRETARIO" || rol === "ESPECIALISTA") ? (
            <>
              <button
                type="button"
                onClick={() => navigate("/expedientes")}
                className={`header-nav-link ${location.pathname.startsWith("/expedientes") ? "header-nav-active" : ""}`}
              >
                Expedientes
              </button>
              <button
                type="button"
                onClick={() => navigate("/administracion/atencion")}
                className={`header-nav-link ${location.pathname === "/administracion/atencion" ? "header-nav-active" : ""}`}
              >
                Atención de Trámites
              </button>
              <button
                type="button"
                onClick={() => navigate("/tupa")}
                className={`header-nav-link ${location.pathname === "/tupa" ? "header-nav-active" : ""}`}
              >
                TUPA vigente
              </button>
              <button
                type="button"
                onClick={() => navigate("/tesoreria")}
                className={`header-nav-link ${location.pathname === "/tesoreria" ? "header-nav-active" : ""}`}
              >
                Tesorería y Pagos
              </button>
              <button
                type="button"
                onClick={() => navigate("/casilla")}
                className={`header-nav-link ${location.pathname === "/casilla" || location.pathname === "/casilla-electronica" ? "header-nav-active" : ""}`}
              >
                Casilla Electrónica
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => navigate("/tupa")}
                className={`header-nav-link ${location.pathname === "/tupa" ? "header-nav-active" : ""}`}
              >
                TUPA vigente
              </button>
              <button
                type="button"
                onClick={() => navigate("/tesoreria")}
                className={`header-nav-link ${location.pathname === "/tesoreria" ? "header-nav-active" : ""}`}
              >
                Tesorería y Pagos
              </button>
              <button
                type="button"
                onClick={() => navigate("/casilla")}
                className={`header-nav-link ${location.pathname === "/casilla" || location.pathname === "/casilla-electronica" ? "header-nav-active" : ""}`}
              >
                Casilla Electrónica
              </button>
              {!isAuthenticated && (
                <button
                  type="button"
                  onClick={() => navigate("/login")}
                  className={`header-nav-link ${location.pathname === "/login" ? "header-nav-active" : ""}`}
                >
                  Iniciar sesión
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => navigate("/validador-cvd")}
            className={`header-nav-link ${location.pathname === "/validador-cvd" ? "header-nav-active" : ""}`}
          >
            Validar CVD
          </button>

          {(location.pathname === "/casilla" || location.pathname === "/casilla-electronica") && (
            <CasillaBadgeRealtime />
          )}

          {isAuthenticated && (
            <button
              type="button"
              onClick={logout}
              className="header-nav-link text-red-700 hover:bg-red-50 hover:text-red-800"
            >
              Cerrar sesión
            </button>
          )}

          {isAuthenticated && (
            <div className="flex items-center gap-2 pl-1">
              <span className="hidden text-xs font-medium text-slate-600 xl:inline">
                {usuario?.nombreCompleto ?? "Sesión iniciada"}
              </span>
              {rolBadge && (
                <span className={`rounded-lg px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide ${rolBadge.className}`}>
                  {rolBadge.label}
                </span>
              )}
            </div>
          )}
        </nav>
      </div>
      <div className="header-accent-stripe" />
    </header>
  );
}
