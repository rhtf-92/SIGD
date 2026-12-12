import { useLocation, useNavigate } from "react-router-dom";
import { useState } from "react";
import { Mail, FileText, FilePlus2, FolderOpen, Search, ShieldCheck, User, Menu, X } from "lucide-react";
import { useAuthStore } from "../stores/authStore";
import SelectorContextoPill from "./auth/SelectorContextoPill";
import {
  esCasillaHabilitadaUsuario,
  esContextoPersonalUsuario,
  obtenerPermisosNavegacionUsuario,
  puedeAccederMisExpedientesUsuario,
} from "../utils/portales";

export default function HeaderInstitucional() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { isAuthenticated, sesionVerificada, usuario, cerrarSesion } = useAuthStore();
  const [cerrando, setCerrando] = useState(false);
  const [errorCierre, setErrorCierre] = useState("");
  const [menuMovilAbierto, setMenuMovilAbierto] = useState(false);

  const sesionActiva =
    isAuthenticated &&
    sesionVerificada &&
    Boolean(usuario) &&
    !usuario?.contextoRevocado &&
    !usuario?.requiereSeleccionContexto;

  const modoPersonal = sesionActiva && esContextoPersonalUsuario(usuario);
  const nav = sesionActiva && !modoPersonal ? obtenerPermisosNavegacionUsuario(usuario) : null;

  const esAdmin = Boolean(nav?.administracion);
  const puedeFirmar = Boolean(nav?.firmaDigital);
  const puedeReportes = Boolean(nav?.reportes);
  const esVentanilla = Boolean(nav?.ventanilla);
  const esTesorero = Boolean(nav?.tesoreriaOperativa);
  const esDocente = Boolean(nav?.evaluacionesDocente);
  const esSupervisora = Boolean(nav?.supervision);
  const puedeProyectar = Boolean(nav?.resoluciones);
  const puedeDocumentos = Boolean(nav?.documentos);
  const esOperadorBandeja = Boolean(nav?.expedientes);

  const esPersonal =
    esAdmin ||
    esVentanilla ||
    puedeDocumentos ||
    puedeProyectar ||
    puedeFirmar ||
    esOperadorBandeja ||
    esDocente ||
    esSupervisora ||
    puedeReportes ||
    esTesorero;
  const esPortalPersonalOExterno = sesionActiva && (modoPersonal || !esPersonal);
  const mostrarCasilla = sesionActiva && esCasillaHabilitadaUsuario(usuario);
  const mostrarMisExpedientes = sesionActiva && puedeAccederMisExpedientesUsuario(usuario);

  async function salir() {
    if (cerrando) return;
    setCerrando(true);
    setErrorCierre("");
    try {
      await cerrarSesion();
      if (pathname === "/acceso-denegado") {
        navigate("/login", { replace: true });
      }
    } catch (error) {
      setErrorCierre(
        error instanceof Error
          ? error.message
          : "No se pudo cerrar la sesión. Intente nuevamente."
      );
    } finally {
      setCerrando(false);
    }
  }

  function irA(ruta: string) {
    setMenuMovilAbierto(false);
    navigate(ruta);
  }

  return (
    <header className="relative w-full max-w-full bg-gradient-to-r from-[#004593] via-[#004D9E] to-[#0055B3] text-white shadow-md print:hidden z-30">
      <div className="mx-auto flex min-h-[72px] w-full max-w-[1600px] items-center justify-between gap-x-3 gap-y-2 px-3 py-2 sm:px-5 lg:px-7">
        {/* Identidad Institucional: Insignia y Nombre */}
        <div
          className="flex shrink-0 cursor-pointer items-center gap-2.5 sm:gap-3 max-[360px]:gap-2 select-none"
          onClick={() => irA("/")}
        >
          <img
            src="/images/insignia-suiza.png"
            alt="Insignia IESTP Suiza"
            className="h-11 w-11 sm:h-12 sm:w-12 max-[360px]:h-10 max-[360px]:w-10 object-contain shrink-0 drop-shadow-xs"
          />
          <div className="flex min-w-0 flex-col justify-center leading-tight">
            <span className="text-[11px] xl:text-[12px] font-bold text-white tracking-wide uppercase font-sans whitespace-nowrap">
              INSTITUTO DE EDUCACIÓN SUPERIOR
            </span>
            <span className="text-[11px] xl:text-[12px] font-bold text-white tracking-wide uppercase font-sans whitespace-nowrap">
              TECNOLÓGICO PÚBLICO "SUIZA"
            </span>
          </div>
        </div>

        {/* Navegación Desktop */}
        <nav className="hidden lg:flex min-w-0 flex-1 flex-nowrap items-center justify-end gap-2.5 lg:gap-3.5 xl:gap-4 text-[11.5px] xl:text-[12.5px] font-medium">
          {!isAuthenticated ? (
            <>
              {/* 1. Casilla Electrónica */}
              <button
                type="button"
                onClick={() => irA("/casilla")}
                className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-white hover:text-blue-200 hover:bg-white/10 transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Casilla Electrónica</span>
              </button>

              <div className="h-5 w-[1px] bg-white/30 hidden xl:block" />

              {/* 2. Mesa de Partes */}
              <button
                type="button"
                onClick={() => irA("/tramite")}
                className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-white hover:text-blue-200 hover:bg-white/10 transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Mesa de Partes</span>
              </button>

              <div className="h-5 w-[1px] bg-white/30 hidden xl:block" />

              {/* 3. Consulta de Trámite */}
              <button
                type="button"
                onClick={() => irA("/consulta")}
                className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-white hover:text-blue-200 hover:bg-white/10 transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Consulta de Trámite</span>
              </button>

              <div className="h-5 w-[1px] bg-white/30 hidden xl:block" />

              {/* 4. Validador CVD */}
              <button
                type="button"
                onClick={() => irA("/validador-cvd")}
                className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-white hover:text-blue-200 hover:bg-white/10 transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Validador CVD</span>
              </button>

              <div className="h-5 w-[1px] bg-white/30 hidden xl:block" />

              {/* 5. Iniciar Sesión */}
              <button
                type="button"
                onClick={() => irA("/login")}
                className="flex items-center justify-center gap-1.5 bg-[#1D70F5] hover:bg-[#155CD4] border border-white/30 text-white font-semibold rounded-full px-4 xl:px-5 h-10 shadow-sm transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <User className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Iniciar Sesión</span>
              </button>
            </>
          ) : (
            <>
              {esPortalPersonalOExterno && (
                <>
                  {mostrarCasilla && (
                    <button
                      type="button"
                      onClick={() => irA("/casilla")}
                      className={`flex items-center gap-1.5 rounded-lg px-2.5 xl:px-3 py-2 text-white transition cursor-pointer whitespace-nowrap ${
                        pathname.startsWith("/casilla")
                          ? "bg-white/25 ring-1 ring-white/40 font-semibold"
                          : "bg-white/12 hover:bg-white/22"
                      }`}
                    >
                      <Mail className="w-4 h-4 shrink-0 opacity-95" aria-hidden="true" />
                      <span>Casilla Electrónica</span>
                    </button>
                  )}
                  {mostrarMisExpedientes && (
                    <button
                      type="button"
                      onClick={() => irA("/mis-expedientes")}
                      className={`flex items-center gap-1.5 rounded-lg px-2.5 xl:px-3 py-2 text-white transition cursor-pointer whitespace-nowrap ${
                        pathname.startsWith("/mis-expedientes")
                          ? "bg-white/25 ring-1 ring-white/40 font-semibold"
                          : "bg-white/12 hover:bg-white/22"
                      }`}
                    >
                      <FolderOpen className="w-4 h-4 shrink-0 opacity-95" aria-hidden="true" />
                      <span>Mis Expedientes</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => irA("/tramite")}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 xl:px-3 py-2 text-white transition cursor-pointer whitespace-nowrap ${
                      pathname.startsWith("/tramite")
                        ? "bg-white/25 ring-1 ring-white/40 font-semibold"
                        : "bg-white/12 hover:bg-white/22"
                    }`}
                  >
                    <FilePlus2 className="w-4 h-4 shrink-0 opacity-95" aria-hidden="true" />
                    <span>Nuevo Trámite</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => irA("/consulta")}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 xl:px-3 py-2 text-white transition cursor-pointer whitespace-nowrap ${
                      pathname.startsWith("/consulta")
                        ? "bg-white/25 ring-1 ring-white/40 font-semibold"
                        : "bg-white/12 hover:bg-white/22"
                    }`}
                  >
                    <Search className="w-4 h-4 shrink-0 opacity-95" aria-hidden="true" />
                    <span>Consulta de Trámite</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => irA("/validador-cvd")}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 xl:px-3 py-2 text-white transition cursor-pointer whitespace-nowrap ${
                      pathname.startsWith("/validador-cvd")
                        ? "bg-white/25 ring-1 ring-white/40 font-semibold"
                        : "bg-white/12 hover:bg-white/22"
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0 opacity-95" aria-hidden="true" />
                    <span>Validador CVD</span>
                  </button>
                </>
              )}

              {esPersonal && !modoPersonal && (
                <>
                  {esVentanilla && (
                    <button
                      type="button"
                      onClick={() => irA("/tramite/ventanilla-presencial")}
                      className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Ventanilla
                    </button>
                  )}
                  {puedeDocumentos && (
                    <button
                      type="button"
                      onClick={() => irA("/documentos")}
                      className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Documentos
                    </button>
                  )}
                  {puedeProyectar && (
                    <button
                      type="button"
                      onClick={() => irA("/flujos/proyector-resoluciones")}
                      className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Resoluciones
                    </button>
                  )}
                  {puedeFirmar && (
                    <button
                      type="button"
                      onClick={() => irA("/flujo-validez-legal/firma")}
                      className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Firma Digital
                    </button>
                  )}
                  {esOperadorBandeja && (
                    <button
                      type="button"
                      onClick={() => irA("/expedientes")}
                      className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Expedientes
                    </button>
                  )}
                  {esDocente && (
                    <button
                      type="button"
                      onClick={() => irA("/expedientes/mis-evaluaciones")}
                      className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Evaluaciones
                    </button>
                  )}
                  {esSupervisora && (
                    <button
                      type="button"
                      onClick={() => irA("/expedientes/supervision")}
                      className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Supervisión
                    </button>
                  )}
                  {puedeReportes && (
                    <button
                      type="button"
                      onClick={() => irA("/reportes/dashboard")}
                      className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Reportes
                    </button>
                  )}
                  {esAdmin && (
                    <button
                      type="button"
                      onClick={() => irA("/administracion")}
                      className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Administración
                    </button>
                  )}
                </>
              )}

              {esTesorero && (
                <button
                  type="button"
                  onClick={() => irA("/tesoreria")}
                  className="rounded-md bg-white/10 px-2.5 py-1.5 text-white hover:bg-white/20 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  Tesorería
                </button>
              )}

              <SelectorContextoPill />

              <button
                type="button"
                onClick={() => void salir()}
                disabled={cerrando}
                className="rounded-md bg-white/18 px-2.5 py-1.5 text-white hover:bg-white/28 transition disabled:opacity-50 font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                {cerrando ? "Cerrando…" : "Cerrar sesión"}
              </button>
            </>
          )}
        </nav>

        {/* Controles para Móviles y Tablets */}
        <div className="flex lg:hidden shrink-0 items-center gap-2">
          {!isAuthenticated ? (
            <button
              type="button"
              onClick={() => irA("/login")}
              className="flex items-center justify-center gap-1.5 bg-[#0073E6] hover:bg-[#005fb8] text-white font-semibold rounded-full px-3.5 h-10 text-xs shadow-sm transition cursor-pointer"
            >
              <User className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Ingresar</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void salir()}
              disabled={cerrando}
              className="rounded-lg bg-white/15 px-3 py-1.5 text-white text-xs font-medium cursor-pointer"
            >
              {cerrando ? "Cerrando…" : "Salir"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setMenuMovilAbierto(!menuMovilAbierto)}
            className="p-2 rounded-lg bg-white/10 text-white hover:bg-white/20 transition cursor-pointer"
            aria-label={menuMovilAbierto ? "Cerrar menú" : "Abrir menú"}
          >
            {menuMovilAbierto ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>
      </div>

      {/* Menú Desplegable Móvil */}
      {menuMovilAbierto && (
        <div className="block lg:hidden w-full bg-[#003b7a] border-t border-white/15 px-4 py-4 space-y-2 shadow-lg animate-in fade-in duration-150">
          {!isAuthenticated ? (
            <>
              <button
                type="button"
                onClick={() => irA("/casilla")}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-white hover:bg-white/10 text-left font-medium text-[13px]"
              >
                <Mail className="w-5 h-5 text-blue-300" />
                <span>Casilla Electrónica</span>
              </button>
              <button
                type="button"
                onClick={() => irA("/tramite")}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-white hover:bg-white/10 text-left font-medium text-[13px]"
              >
                <FileText className="w-5 h-5 text-blue-300" />
                <span>Mesa de Partes Virtual</span>
              </button>
              <button
                type="button"
                onClick={() => irA("/consulta")}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-white hover:bg-white/10 text-left font-medium text-[13px]"
              >
                <Search className="w-5 h-5 text-blue-300" />
                <span>Consulta de Trámite</span>
              </button>
              <button
                type="button"
                onClick={() => irA("/validador-cvd")}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-white hover:bg-white/10 text-left font-medium text-[13px]"
              >
                <ShieldCheck className="w-5 h-5 text-blue-300" />
                <span>Validador CVD</span>
              </button>
              <button
                type="button"
                onClick={() => irA("/login")}
                className="w-full flex items-center justify-center gap-2 mt-2 bg-[#0073E6] hover:bg-[#005fb8] text-white font-semibold rounded-lg py-2.5 text-[13px]"
              >
                <User className="w-4 h-4" />
                <span>Iniciar Sesión</span>
              </button>
            </>
          ) : (
            <>
              {esPortalPersonalOExterno && (
                <>
                  {mostrarCasilla && (
                    <button
                      type="button"
                      onClick={() => irA("/casilla")}
                      className="w-full flex items-center gap-3 px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      <Mail className="w-4 h-4 text-blue-300" />
                      <span>Casilla Electrónica</span>
                    </button>
                  )}
                  {mostrarMisExpedientes && (
                    <button
                      type="button"
                      onClick={() => irA("/mis-expedientes")}
                      className="w-full flex items-center gap-3 px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      <FileText className="w-4 h-4 text-blue-300" />
                      <span>Mis Expedientes</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => irA("/tramite")}
                    className="w-full flex items-center gap-3 px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                  >
                    <FileText className="w-4 h-4 text-blue-300" />
                    <span>Nuevo Trámite</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => irA("/consulta")}
                    className="w-full flex items-center gap-3 px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                  >
                    <Search className="w-4 h-4 text-blue-300" />
                    <span>Consulta de Trámite</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => irA("/validador-cvd")}
                    className="w-full flex items-center gap-3 px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                  >
                    <ShieldCheck className="w-4 h-4 text-blue-300" />
                    <span>Validador CVD</span>
                  </button>
                </>
              )}
              {esPersonal && !modoPersonal && (
                <>
                  {esVentanilla && (
                    <button
                      type="button"
                      onClick={() => irA("/tramite/ventanilla-presencial")}
                      className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      Ventanilla Presencial
                    </button>
                  )}
                  {puedeDocumentos && (
                    <button
                      type="button"
                      onClick={() => irA("/documentos")}
                      className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      Documentos Institucionales
                    </button>
                  )}
                  {puedeProyectar && (
                    <button
                      type="button"
                      onClick={() => irA("/flujos/proyector-resoluciones")}
                      className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      Resoluciones
                    </button>
                  )}
                  {puedeFirmar && (
                    <button
                      type="button"
                      onClick={() => irA("/flujo-validez-legal/firma")}
                      className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      Firma Digital
                    </button>
                  )}
                  {esOperadorBandeja && (
                    <button
                      type="button"
                      onClick={() => irA("/expedientes")}
                      className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      Gestión de Expedientes
                    </button>
                  )}
                  {esDocente && (
                    <button
                      type="button"
                      onClick={() => irA("/expedientes/mis-evaluaciones")}
                      className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      Mis Evaluaciones
                    </button>
                  )}
                  {esSupervisora && (
                    <button
                      type="button"
                      onClick={() => irA("/expedientes/supervision")}
                      className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      Supervisión Académica
                    </button>
                  )}
                  {puedeReportes && (
                    <button
                      type="button"
                      onClick={() => irA("/reportes/dashboard")}
                      className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      Reportes
                    </button>
                  )}
                  {esAdmin && (
                    <button
                      type="button"
                      onClick={() => irA("/administracion")}
                      className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                    >
                      Administración
                    </button>
                  )}
                </>
              )}
              {esTesorero && (
                <button
                  type="button"
                  onClick={() => irA("/tesoreria")}
                  className="w-full px-3 py-2 text-white hover:bg-white/10 text-left text-sm"
                >
                  Tesorería
                </button>
              )}
              <div className="pt-2 border-t border-white/20 mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setMenuMovilAbierto(false);
                    void salir();
                  }}
                  disabled={cerrando}
                  className="w-full px-3 py-2 text-white/90 hover:bg-white/10 text-left text-sm font-medium flex items-center justify-between cursor-pointer"
                >
                  <span>{cerrando ? "Cerrando sesión…" : "Cerrar sesión"}</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {errorCierre && (
        <p role="alert" className="mx-auto max-w-[1560px] px-4 pb-3 text-sm text-red-200">
          {errorCierre}
        </p>
      )}
    </header>
  );
}
