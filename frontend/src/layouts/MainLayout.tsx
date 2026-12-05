import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import AsistenteVirtual from "../components/AsistenteVirtual";
import ErrorBoundary from "../components/ErrorBoundary";
import HeaderInstitucional from "../components/HeaderInstitucional";

interface MainLayoutProps {
  children: ReactNode;
}

export default function MainLayout({ children }: MainLayoutProps) {
  return (
    <div className="sigd-app-shell flex min-h-screen flex-col bg-[#F3F4F6] text-[#111111]">
      <a className="sigd-skip-link" href="#main-content">Saltar al contenido</a>
      <div aria-hidden="true" className="sigd-print-brand">
        <img alt="" height={40} src="/img/logo.jpg" width={40} />
        <span>SIGD SUIZA</span>
      </div>
      <HeaderInstitucional />

      <div id="main-content" className="flex-1" tabIndex={-1}>
        <ErrorBoundary>
          {children}
        </ErrorBoundary>
      </div>

      <footer className="bg-[#102a4c] text-white print:hidden">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 pr-44 text-xs sm:px-6 lg:px-8 lg:pr-48">
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-2.5">
              <img
                alt="Escudo del Instituto Suiza"
                className="h-8 w-8 rounded-full border border-white/25 bg-white object-contain p-0.5"
                height={32}
                src="/img/logo.jpg"
                width={32}
              />
              <div className="leading-tight">
                <strong className="block text-[11px] font-black tracking-wider uppercase">
                  IESTP SUIZA
                </strong>
                <span className="text-[10px] text-blue-200">Pucallpa</span>
              </div>
            </div>

            <nav aria-label="Servicios y ayuda" className="flex flex-wrap items-center gap-5 font-medium text-blue-100">
              <Link className="hover:text-white transition" to="/tupa">
                Servicios
              </Link>
              <Link className="hover:text-white transition" to="/consulta">
                Ayuda
              </Link>
              <Link className="hover:text-white transition" to="/validador-cvd">
                Validar documento
              </Link>
            </nav>
          </div>

          <p className="text-blue-200">© {new Date().getFullYear()} IESTP Suiza</p>
        </div>
      </footer>
      <AsistenteVirtual />
    </div>
  );
}
