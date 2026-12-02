/**
 * Módulo: Widget del Asistente Virtual Institucional (AsistenteCore)
 * Botón flotante + panel de chat accesible (WCAG 2.1 AA) para atención al
 * administrado. Se monta una única vez en el MainLayout de la SPA.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { RotateCcw, Send, User, X } from "lucide-react";
import ChatbotAvatar, { CHATBOT_AVATAR_SRC } from "./ChatbotAvatar";
import type { EstadoChatbotAvatar } from "./ChatbotAvatar";
import ChatbotGreeting from "./ChatbotGreeting";
import { useAsistente } from "../../hooks/useAsistente";
import type { MensajeAsistente } from "../../types/asistente";

const MARGEN_PANTALLA = 12;
const UMBRAL_ARRASTRE = 4;
const PANEL_ANCHO = 380;
const PANEL_ALTO = 560;
const TAMANO_AVATAR_DESKTOP = 120;
const TAMANO_AVATAR_TABLET = 105;
const TAMANO_AVATAR_MOVIL = 85;
const SEPARACION_PANEL = 12;

export function obtenerTamanoBoton(anchoVentana: number): number {
  if (anchoVentana <= 620) return TAMANO_AVATAR_MOVIL;
  if (anchoVentana <= 980) return TAMANO_AVATAR_TABLET;
  return TAMANO_AVATAR_DESKTOP;
}

function limitar(valor: number, minimo: number, maximo: number): number {
  return Math.min(Math.max(valor, minimo), Math.max(minimo, maximo));
}

function obtenerAlturaPanel(altoVentana: number, tamano: number): number {
  return Math.min(
    PANEL_ALTO,
    Math.max(0, altoVentana - tamano - MARGEN_PANTALLA * 3),
  );
}

function obtenerPosicionConPanelEncima(
  posicion: { x: number; y: number },
  anchoVentana: number,
  altoVentana: number,
  tamano: number,
): { x: number; y: number } {
  const alturaPanel = obtenerAlturaPanel(altoVentana, tamano);
  const yMinimo = alturaPanel + MARGEN_PANTALLA * 2;
  const yMaximo = altoVentana - tamano - MARGEN_PANTALLA;
  return {
    x: limitar(posicion.x, MARGEN_PANTALLA, anchoVentana - tamano - MARGEN_PANTALLA),
    y: limitar(Math.max(posicion.y, yMinimo), yMinimo, yMaximo),
  };
}

export function obtenerPosicionRedimensionada(
  posicion: { x: number; y: number },
  anchoVentana: number,
  altoVentana: number,
  tamano: number,
  posicionPersonalizada: boolean,
): { x: number; y: number } {
  const derecha = anchoVentana - tamano - MARGEN_PANTALLA;
  const abajo = altoVentana - tamano - MARGEN_PANTALLA;
  if (!posicionPersonalizada) {
    return {
      x: limitar(derecha, MARGEN_PANTALLA, derecha),
      y: limitar(abajo, MARGEN_PANTALLA, abajo),
    };
  }
  return {
    x: limitar(posicion.x, MARGEN_PANTALLA, derecha),
    y: limitar(posicion.y, MARGEN_PANTALLA, abajo),
  };
}

function BurbujaMensaje({
  mensaje,
  onNavegar,
}: {
  mensaje: MensajeAsistente;
  onNavegar?: () => void;
}) {
  const esUsuario = mensaje.rol === "usuario";
  const enRouter = useInRouterContext();
  return (
    <div className={`flex gap-2 ${esUsuario ? "flex-row-reverse" : "flex-row"}`}>
      <span
        className={`grid h-8 w-8 shrink-0 place-items-center ${
          esUsuario ? "rounded-full bg-cyan-600 text-white" : ""
        }`}
        aria-hidden="true"
      >
        {esUsuario ? (
          <User size={16} />
        ) : (
          <img className="sigd-asistente-avatar-mini" src={CHATBOT_AVATAR_SRC} alt="" />
        )}
      </span>
      <div
        className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm leading-relaxed shadow-sm ${
          esUsuario
            ? "bg-cyan-600 text-white"
            : "bg-white text-slate-800 ring-1 ring-slate-200"
        }`}
      >
        <p style={{ whiteSpace: "pre-line" }}>{mensaje.texto}</p>
        {mensaje.enlaces && mensaje.enlaces.length > 0 ? (
          <ul className="sigd-asistente-enlaces" aria-label="Enlaces relacionados">
            {mensaje.enlaces.map((enlace) => (
              <li key={`${enlace.ruta}-${enlace.etiqueta}`}>
                {enRouter ? (
                  <Link
                    className="sigd-asistente-enlace"
                    to={enlace.ruta}
                    title={enlace.descripcion}
                    onClick={onNavegar}
                  >
                    {enlace.etiqueta} →
                  </Link>
                ) : (
                  <a
                    className="sigd-asistente-enlace"
                    href={enlace.ruta}
                    title={enlace.descripcion}
                    onClick={onNavegar}
                  >
                    {enlace.etiqueta} →
                  </a>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

export default function AsistenteVirtualWidget() {
  const [abierto, setAbierto] = useState(false);
  const [vozHablando, setVozHablando] = useState(false);
  const [avatarEscuchando, setAvatarEscuchando] = useState(false);
  const { mensajes, cargando, error, enviar, reiniciar } = useAsistente();
  const [texto, setTexto] = useState("");
  const contenedorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window === "undefined" ? 0 : window.innerWidth,
    h: typeof window === "undefined" ? 0 : window.innerHeight,
  }));
  const [tamanoBoton, setTamanoBoton] = useState(() =>
    obtenerTamanoBoton(viewport.w || 1280),
  );
  const [posicion, setPosicion] = useState(() => ({
    x: Math.max(MARGEN_PANTALLA, viewport.w - tamanoBoton - MARGEN_PANTALLA),
    y: Math.max(MARGEN_PANTALLA, viewport.h - tamanoBoton - MARGEN_PANTALLA),
  }));

  const onSpeakingChange = useCallback((speaking: boolean) => {
    setVozHablando(speaking);
    if (!speaking) setAvatarEscuchando(false);
  }, []);

  const [arrastrando, setArrastrando] = useState(false);
  const posicionPersonalizada = useRef(false);

  const arrastre = useRef({
    activo: false,
    movido: 0,
    x: 0,
    y: 0,
    posX: 0,
    posY: 0,
  });
  const ignorarClick = useRef(false);

  useEffect(() => {
    const alRedimensionar = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const siguienteTamano = obtenerTamanoBoton(w);
      setTamanoBoton(siguienteTamano);
      setViewport({ w, h });
      setPosicion((actual) => {
        const redimensionada = obtenerPosicionRedimensionada(
          actual,
          w,
          h,
          siguienteTamano,
          posicionPersonalizada.current,
        );
        return abierto
          ? obtenerPosicionConPanelEncima(redimensionada, w, h, siguienteTamano)
          : redimensionada;
      });
    };
    window.addEventListener("resize", alRedimensionar);
    return () => window.removeEventListener("resize", alRedimensionar);
  }, [abierto]);

  useEffect(() => {
    if (contenedorRef.current) {
      contenedorRef.current.scrollTop = contenedorRef.current.scrollHeight;
    }
  }, [mensajes, cargando, abierto]);

  useEffect(() => {
    if (abierto) inputRef.current?.focus();
  }, [abierto]);

  const iniciarArrastre = (evento: ReactPointerEvent<HTMLButtonElement>) => {
    if (evento.pointerType === "mouse" && evento.button !== 0) return;
    arrastre.current = {
      activo: true,
      movido: 0,
      x: evento.clientX,
      y: evento.clientY,
      posX: posicion.x,
      posY: posicion.y,
    };
    if (typeof evento.currentTarget.setPointerCapture === "function") {
      evento.currentTarget.setPointerCapture(evento.pointerId);
    }
    setArrastrando(true);
  };

  const moverArrastre = (evento: ReactPointerEvent<HTMLButtonElement>) => {
    if (!arrastre.current.activo) return;
    const dx = evento.clientX - arrastre.current.x;
    const dy = evento.clientY - arrastre.current.y;
    arrastre.current.movido = Math.max(
      arrastre.current.movido,
      Math.hypot(dx, dy),
    );
    if (arrastre.current.movido < UMBRAL_ARRASTRE) return;
    const yMinimo = abierto
      ? obtenerAlturaPanel(viewport.h, tamanoBoton) + MARGEN_PANTALLA * 2
      : MARGEN_PANTALLA;
    setPosicion({
      x: limitar(
        arrastre.current.posX + dx,
        MARGEN_PANTALLA,
        viewport.w - tamanoBoton - MARGEN_PANTALLA,
      ),
      y: limitar(
        arrastre.current.posY + dy,
        yMinimo,
        viewport.h - tamanoBoton - MARGEN_PANTALLA,
      ),
    });
  };

  const terminarArrastre = (evento: ReactPointerEvent<HTMLButtonElement>) => {
    if (!arrastre.current.activo) return;
    arrastre.current.activo = false;
    if (
      typeof evento.currentTarget.hasPointerCapture === "function" &&
      evento.currentTarget.hasPointerCapture(evento.pointerId)
    ) {
      evento.currentTarget.releasePointerCapture(evento.pointerId);
    }
    if (arrastre.current.movido >= UMBRAL_ARRASTRE) {
      ignorarClick.current = true;
      posicionPersonalizada.current = true;
    }
    setArrastrando(false);
  };

  const alternarPanel = () => {
    if (ignorarClick.current) {
      ignorarClick.current = false;
      return;
    }
    if (!abierto) {
      setPosicion((actual) =>
        obtenerPosicionConPanelEncima(actual, viewport.w, viewport.h, tamanoBoton),
      );
    }
    setAbierto((valor) => !valor);
  };

  const enviarMensaje = async (evento: FormEvent) => {
    evento.preventDefault();
    const mensaje = texto;
    setTexto("");
    await enviar(mensaje);
  };

  const ultimasSugerencias = (
    mensajes[mensajes.length - 1]?.sugerencias ?? []
  ).slice(0, 2);

  const alinearPanelHaciaLaDerecha =
    posicion.x < PANEL_ANCHO - tamanoBoton + MARGEN_PANTALLA;
  const anchoPanel = Math.max(
    0,
    Math.min(PANEL_ANCHO, viewport.w - MARGEN_PANTALLA * 2),
  );
  const altoPanel = obtenerAlturaPanel(viewport.h, tamanoBoton);
  const xPanelPreferido = alinearPanelHaciaLaDerecha
    ? posicion.x
    : posicion.x + tamanoBoton - anchoPanel;
  const xPanel = limitar(
    xPanelPreferido,
    MARGEN_PANTALLA,
    viewport.w - anchoPanel - MARGEN_PANTALLA,
  );
  const yPanel = posicion.y - altoPanel - SEPARACION_PANEL;
  const espacioSaludoIzquierda = Math.max(0, posicion.x - MARGEN_PANTALLA - 14);
  const espacioSaludoDerecha = Math.max(
    0,
    viewport.w - posicion.x - tamanoBoton - MARGEN_PANTALLA - 14,
  );
  const saludoADerecha = espacioSaludoDerecha > espacioSaludoIzquierda;
  const anchoMaximoSaludo = Math.min(
    320,
    saludoADerecha ? espacioSaludoDerecha : espacioSaludoIzquierda,
  );
  const estadoAvatar: EstadoChatbotAvatar = vozHablando
    ? "talking"
    : avatarEscuchando
      ? "listening"
      : "idle";

  return (
    <div
      className="sigd-asistente print:hidden"
      style={{
        left: posicion.x,
        top: posicion.y,
        right: "auto",
        bottom: "auto",
        width: tamanoBoton,
        height: tamanoBoton,
      }}
    >
      <ChatbotGreeting
        visible={!abierto}
        alinearDerecha={saludoADerecha}
        anchoMaximo={anchoMaximoSaludo}
        desplazamientoFlecha={tamanoBoton / 2 - 7}
        onSpeakingChange={onSpeakingChange}
      />

      {abierto ? (
        <section
          className="sigd-asistente-panel"
          style={{
            position: "fixed",
            left: xPanel,
            top: yPanel,
            right: "auto",
            bottom: "auto",
            width: anchoPanel,
            height: altoPanel,
          }}
          aria-label="Asistente virtual del SIGD"
        >
          <header className="sigd-asistente-header">
            <div className="flex items-center gap-2">
              <img
                className="sigd-asistente-avatar-mini sigd-asistente-avatar-mini--header"
                src={CHATBOT_AVATAR_SRC}
                alt=""
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-bold text-white">Asistente SIGD</p>
                <p className="text-[11px] text-blue-200">IESTP “Suiza” · en línea</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="sigd-asistente-icono"
                onClick={reiniciar}
                aria-label="Reiniciar conversación"
                title="Reiniciar conversación"
              >
                <RotateCcw size={17} />
              </button>
              <button
                type="button"
                className="sigd-asistente-icono"
                onClick={() => setAbierto(false)}
                aria-label="Cerrar asistente"
                title="Cerrar asistente"
              >
                <X size={18} />
              </button>
            </div>
          </header>

          <div
            ref={contenedorRef}
            className="sigd-asistente-mensajes"
            role="log"
            aria-live="polite"
            aria-label="Historial de conversación"
          >
            {mensajes.map((mensaje) => (
              <BurbujaMensaje
                key={mensaje.id}
                mensaje={mensaje}
                onNavegar={() => setAbierto(false)}
              />
            ))}
            {cargando ? (
              <div className="flex gap-2">
                <img
                  className="sigd-asistente-avatar-mini"
                  src={CHATBOT_AVATAR_SRC}
                  alt=""
                  aria-hidden="true"
                />
                <div className="rounded-2xl bg-white/80 px-3 py-2 text-sm text-slate-500 ring-1 ring-slate-200">
                  Escribiendo
                  <span className="sigd-asistente-puntos" aria-hidden="true">
                    .
                  </span>
                  <span className="sigd-asistente-puntos" aria-hidden="true">
                    .
                  </span>
                  <span className="sigd-asistente-puntos" aria-hidden="true">
                    .
                  </span>
                </div>
              </div>
            ) : null}
          </div>

          {error ? (
            <p className="px-3 pb-1 text-xs font-medium text-red-300" role="alert">
              {error}
            </p>
          ) : null}

          {ultimasSugerencias.length > 0 && !cargando ? (
            <div className="sigd-asistente-sugerencias">
              {ultimasSugerencias.map((sugerencia) => (
                <button
                  key={sugerencia}
                  type="button"
                  className="sigd-asistente-sugerencia"
                  onClick={() => enviar(sugerencia)}
                >
                  {sugerencia}
                </button>
              ))}
            </div>
          ) : null}

          <form className="sigd-asistente-form" onSubmit={enviarMensaje}>
            <label htmlFor="sigd-asistente-input" className="sr-only">
              Escribe tu consulta al asistente
            </label>
            <input
              id="sigd-asistente-input"
              ref={inputRef}
              type="text"
              value={texto}
              placeholder="Escribe tu consulta…"
              maxLength={500}
              disabled={cargando}
              onFocus={() => setAvatarEscuchando(true)}
              onBlur={() => setAvatarEscuchando(false)}
              onKeyDown={() => setAvatarEscuchando(true)}
              onChange={(evento) => {
                setTexto(evento.target.value);
                setAvatarEscuchando(true);
              }}
              className="sigd-asistente-input"
            />
            <button
              type="submit"
              className="sigd-asistente-enviar"
              aria-label="Enviar consulta"
              disabled={cargando || texto.trim().length === 0}
            >
              <Send size={17} />
            </button>
          </form>
        </section>
      ) : null}

      <button
        type="button"
        className={`sigd-asistente-boton${
          arrastrando ? " sigd-asistente-boton--arrastrando" : ""
        } sigd-asistente-boton--${estadoAvatar}`}
        onClick={alternarPanel}
        onPointerDown={iniciarArrastre}
        onPointerMove={moverArrastre}
        onPointerUp={terminarArrastre}
        onPointerCancel={terminarArrastre}
        aria-label={
          abierto ? "Cerrar asistente virtual" : "Abrir asistente virtual"
        }
        aria-expanded={abierto}
        title="Arrastra el robot para moverlo"
      >
        <ChatbotAvatar estado={estadoAvatar} />
        {!abierto ? <span className="sigd-asistente-badge">1</span> : null}
      </button>
    </div>
  );
}
