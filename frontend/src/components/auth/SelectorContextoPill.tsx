import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Briefcase, ChevronDown, AlertCircle } from "lucide-react";
import { useAuthStore, type ContextoUsuario } from "../../stores/authStore";
import { esRutaPublica } from "../../utils/rutasPublicas";
import {
  esRutaPermitidaParaContexto,
  obtenerRutaInicioPorContexto,
  puedeUsarContextoPersonal,
} from "../../utils/portales";
import SelectorContextoModal from "./SelectorContextoModal";

export default function SelectorContextoPill() {
  const { usuario } = useAuthStore();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [modalAbierto, setModalAbierto] = useState(false);

  const activo = usuario?.contextoActivo;
  const contextos = usuario?.contextosDisponibles ?? [];
  const requiereSeleccion =
    !activo &&
    (contextos.length > 1 || Boolean(usuario?.requiereSeleccionContexto) || Boolean(usuario?.contextoRevocado));
  const enRutaPublica = esRutaPublica(pathname);
  const bloquearEnRutaActual = requiereSeleccion && !enRutaPublica;
  const puedeCambiarAPersonal = puedeUsarContextoPersonal(usuario);

  function handleContextoCambiado(nuevoCtx: ContextoUsuario) {
    const usuarioActual = useAuthStore.getState().usuario;
    if (!esRutaPermitidaParaContexto(pathname, nuevoCtx, usuarioActual)) {
      navigate(obtenerRutaInicioPorContexto(nuevoCtx, usuarioActual), { replace: true });
    }
  }

  if (contextos.length <= 1 && !requiereSeleccion && !puedeCambiarAPersonal) {
    if (!activo) return null;
    return (
      <div className="hidden sm:flex items-center gap-1.5 rounded-md bg-white/12 px-2.5 py-1.5 text-[11px] xl:text-[11.5px] text-white border border-white/25 whitespace-nowrap max-w-[200px] truncate shrink-0">
        <Briefcase className="w-3.5 h-3.5 opacity-90 shrink-0" />
        <span className="font-semibold truncate">{activo.nombre}</span>
      </div>
    );
  }

  return (
    <>
      {requiereSeleccion ? (
        <button
          type="button"
          onClick={() => setModalAbierto(true)}
          className="flex items-center gap-1.5 rounded-md bg-amber-500 hover:bg-amber-600 px-2.5 py-1.5 text-xs font-bold text-white transition shadow-sm cursor-pointer shrink-0 whitespace-nowrap"
        >
          <AlertCircle className="w-3.5 h-3.5" />
          <span>Elegir Contexto</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setModalAbierto(true)}
          className="flex items-center gap-1.5 rounded-md bg-white/15 hover:bg-white/25 px-2.5 py-1 text-[11px] font-medium text-white transition border border-white/20 cursor-pointer shrink-0 max-w-[185px]"
          title="Haga clic para cambiar de rol o ámbito de trabajo"
        >
          <Briefcase className="w-3.5 h-3.5 opacity-90 shrink-0" />
          <div className="flex flex-col text-left leading-tight min-w-0">
            <span className="font-bold truncate">
              {activo?.tipo === "PERSONAL" ? "Modo Personal" : activo?.nombre}
            </span>
            {activo?.tipo === "PERSONAL" ? (
              <span className="text-[10px] opacity-80 font-normal truncate">
                Trámites propios
              </span>
            ) : activo?.areaNombre ? (
              <span className="text-[10px] opacity-80 font-normal truncate">
                {activo.areaNombre}
              </span>
            ) : null}
          </div>
          <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
        </button>
      )}

      <SelectorContextoModal
        abierto={modalAbierto || bloquearEnRutaActual}
        alCerrar={() => setModalAbierto(false)}
        alCambiarContexto={handleContextoCambiado}
        bloqueante={bloquearEnRutaActual}
      />
    </>
  );
}
