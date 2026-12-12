import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import HeaderInstitucional from "../components/HeaderInstitucional";

interface MainLayoutProps {
  children: ReactNode;
}

export default function MainLayout({ children }: MainLayoutProps) {
  const location = useLocation();
  const esPortada = location.pathname === "/";
  const esLogin = location.pathname === '/login';

  return (
    <div className={`min-h-screen w-full min-w-0 flex flex-col ${esPortada || esLogin ? "bg-[#EEF5FC]" : "bg-[#F3F4F6]"} text-[#111111]`}>
      <HeaderInstitucional />

      {children}

      {!esPortada && !esLogin && (
        <footer className="border-t border-slate-200 bg-white/80 print:hidden">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-4 text-center text-xs font-medium text-slate-600 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
            <span>Instituto Suiza • Sistema Integral de Gestión Documentaria</span>
            <span>© 2026</span>
          </div>
        </footer>
      )}
    </div>
  );
}
