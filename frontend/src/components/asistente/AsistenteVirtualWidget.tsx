/**
 * Módulo: Widget del Asistente Virtual Institucional (AsistenteCore)
 * Botón flotante + panel de chat accesible (WCAG 2.1 AA) para atención al
 * administrado. Se monta una única vez en el MainLayout de la SPA.
 */

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { Bot, RotateCcw, Send, User, X } from "lucide-react";
import { useAsistente } from "../../hooks/useAsistente";
import type { MensajeAsistente } from "../../types/asistente";

const BOTON_TAMANO = 68;
const MARGEN_PANTALLA = 12;
const UMBRAL_ARRASTRE = 4;
const PANEL_ANCHO = 380;
const PANEL_ALTO = 560;

function limitar(valor: number, minimo: number, maximo: number): number {
  return Math.min(Math.max(valor, minimo), Math.max(minimo, maximo));
}

/** Pequeño robot institucional que da cuerpo al asistente. */
function RobotAvatar() {
  return (
    <svg
      className="sigd-asistente-robot"
      viewBox="0 0 64 64"
      role="img"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="sigd-robot-cuerpo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#e0f2fe" />
          <stop offset="100%" stopColor="#7dd3fc" />
        </linearGradient>
        <linearGradient id="sigd-robot-pantalla" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0b1f4d" />
          <stop offset="100%" stopColor="#15358d" />
        </linearGradient>
      </defs>

      <line
        x1="32"
        y1="6"
        x2="32"
        y2="12"
        stroke="#7dd3fc"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="32" cy="5" r="3" fill="#22d3ee">
        <animate
          attributeName="opacity"
          values="1;0.35;1"
          dur="1.8s"
          repeatCount="indefinite"
        />
      </circle>

      <rect
        x="14"
        y="12"
        width="36"
        height="26"
        rx="9"
        fill="url(#sigd-robot-cuerpo)"
        stroke="#38bdf8"
        strokeWidth="1.4"
      />
      <rect
        x="19"
        y="17"
        width="26"
        height="16"
        rx="6"
        fill="url(#sigd-robot-pantalla)"
      />
      <circle cx="26" cy="24" r="2.6" fill="#67e8f9">
        <animate
          attributeName="ry"
          values="2.6;0.6;2.6"
          keyTimes="0;0.5;1"
          dur="4.2s"
          repeatCount="indefinite"
        />
      </circle>
      <circle cx="38" cy="24" r="2.6" fill="#67e8f9">
        <animate
          attributeName="ry"
          values="2.6;0.6;2.6"
          keyTimes="0;0.5;1"
          dur="4.2s"
          repeatCount="indefinite"
        />
      </circle>
      <path
        d="M27 29 Q32 32 37 29"
        stroke="#67e8f9"
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
      />

      <rect x="29" y="38" width="6" height="3" fill="#60a5fa" />
      <rect
        x="20"
        y="41"
        width="24"
        height="16"
        rx="6"
        fill="url(#sigd-robot-cuerpo)"
        stroke="#38bdf8"
        strokeWidth="1.4"
      />
      <circle cx="32" cy="49" r="3" fill="#22d3ee" />
      <rect x="12" y="43" width="6" height="12" rx="3" fill="#93c5fd" />
      <rect x="46" y="43" width="6" height="12" rx="3" fill="#93c5fd" />
      <rect x="22" y="57" width="8" height="4" rx="2" fill="#60a5fa" />
      <rect x="34" y="57" width="8" height="4" rx="2" fill="#60a5fa" />
    </svg>
  );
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
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${
          esUsuario ? "bg-cyan-600 text-white" : "bg-blue-800 text-white"
        }`}
        aria-hidden="true"
      >
        {esUsuario ? <User size={16} /> : <Bot size={16} />}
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
//componente principal y estado del chat
export default function AsistenteVirtualWidget() {
  const [abierto, setAbierto] = useState(false);
  const { mensajes, cargando, error, enviar, reiniciar } = useAsistente();
  const [texto, setTexto] = useState("");
  const contenedorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [posicion, setPosicion] = useState(() => ({
    x:
      typeof window === "undefined"
        ? 0
        : Math.max(
            MARGEN_PANTALLA,
            window.innerWidth - BOTON_TAMANO - MARGEN_PANTALLA,
          ),
    y:
      typeof window === "undefined"
        ? 0
        : Math.max(
            MARGEN_PANTALLA,
            window.innerHeight - BOTON_TAMANO - MARGEN_PANTALLA,
          ),
  }));
  const [arrastrando, setArrastrando] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window === "undefined" ? 0 : window.innerWidth,
    h: typeof window === "undefined" ? 0 : window.innerHeight,
  }));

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
      setViewport({ w, h });
      setPosicion((actual) => ({
        x: limitar(
          actual.x,
          MARGEN_PANTALLA,
          w - BOTON_TAMANO - MARGEN_PANTALLA,
        ),
        y: limitar(
          actual.y,
          MARGEN_PANTALLA,
          h - BOTON_TAMANO - MARGEN_PANTALLA,
        ),
      }));
    };
    window.addEventListener("resize", alRedimensionar);
    return () => window.removeEventListener("resize", alRedimensionar);
  }, []);

  useEffect(() => {
    if (contenedorRef.current) {
      contenedorRef.current.scrollTop = contenedorRef.current.scrollHeight;
    }
  }, [mensajes, cargando, abierto]);

  useEffect(() => {
    if (abierto) inputRef.current?.focus();
  }, [abierto]);
//Arrastre del chat bot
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
    setPosicion({
      x: limitar(
        arrastre.current.posX + dx,
        MARGEN_PANTALLA,
        viewport.w - BOTON_TAMANO - MARGEN_PANTALLA,
      ),
      y: limitar(
        arrastre.current.posY + dy,
        MARGEN_PANTALLA,
        viewport.h - BOTON_TAMANO - MARGEN_PANTALLA,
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
    }
    setArrastrando(false);
  };

  const alternarPanel = () => {
    if (ignorarClick.current) {
      ignorarClick.current = false;
      return;
    }
    setAbierto((valor) => !valor);
  };

  const enviarMensaje = async (evento: FormEvent) => {
    evento.preventDefault();
    const mensaje = texto;
    setTexto("");
    await enviar(mensaje);
  };
//Sugerencia max 2
  const ultimasSugerencias = (
    mensajes[mensajes.length - 1]?.sugerencias ?? []
  ).slice(0, 2);

  const abrirAbajo =
    posicion.y < Math.min(PANEL_ALTO, viewport.h - 120) + MARGEN_PANTALLA;
  const alinearIzquierda =
    posicion.x < PANEL_ANCHO - BOTON_TAMANO + MARGEN_PANTALLA;
  const globoAbajo = posicion.y < 80;
  const globoIzquierda = posicion.x < 90;

  return (
    <div
      className="sigd-asistente print:hidden"
      style={{
        left: posicion.x,
        top: posicion.y,
        right: "auto",
        bottom: "auto",
      }}
    >
      {abierto ? (
        <section
        //panel que se reposiciona según dónde esté el robot
          className={`sigd-asistente-panel${
            abrirAbajo ? " sigd-asistente-panel--abajo" : ""
          }${alinearIzquierda ? " sigd-asistente-panel--izquierda" : ""}`}
          aria-label="Asistente virtual del SIGD"
        >
          <header className="sigd-asistente-header">
            <div className="flex items-center gap-2">
              <span
                className="grid h-9 w-9 place-items-center rounded-full bg-blue-800 text-white"
                aria-hidden="true"
              >
                <Bot size={18} />
              </span>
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
                <span
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-blue-800 text-white"
                  aria-hidden="true"
                >
                  <Bot size={16} />
                </span>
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
              onChange={(evento) => setTexto(evento.target.value)}
              placeholder="Escribe tu consulta…"
              maxLength={500}
              disabled={cargando}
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

      {!abierto ? (
        <button
          type="button"
          className={`sigd-asistente-globo${
            globoAbajo ? " sigd-asistente-globo--abajo" : ""
          }${globoIzquierda ? " sigd-asistente-globo--izquierda" : ""}`}
          onClick={alternarPanel}
        >
          Tienes alguna duda
        </button>
      ) : null}

      <button
        type="button"
        className={`sigd-asistente-boton${
          arrastrando ? " sigd-asistente-boton--arrastrando" : ""
        }`}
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
        <RobotAvatar />
        {!abierto ? <span className="sigd-asistente-badge">1</span> : null}
      </button>
    </div>
  );
}
