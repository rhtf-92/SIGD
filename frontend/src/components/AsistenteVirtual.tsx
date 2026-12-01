import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  detalleAsistente,
  resolverConsultaAsistente,
} from "../services/asistente";
import {
  obtenerPerfilAsistente,
  obtenerSugerenciaContextual,
  resolverRolAsistente,
  type AccionRapidaAsistente,
} from "../services/asistenteRoles";
import { tupaApi, type TupaTramite } from "../services/tupaApi";
import { useAuthStore } from "../stores/authStore";

interface RespuestaConocimiento {
  texto: string;
  fuente: string;
  validado: boolean;
}

interface Mensaje {
  id: string;
  autor: "usuario" | "asistente";
  texto: string;
  hora: string;
  tramites?: TupaTramite[];
  enlace?: { ruta: string; texto: string };
  acciones?: { label: string; ruta: string }[];
  fichaCodigo?: string;
  sugerencias?: string[];
  respuestasConocimiento?: RespuestaConocimiento[];
}

function formatoHoraActual(): string {
  try {
    return new Date().toLocaleTimeString("es-PE", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function crearMensajeBienvenida(
  rol: ReturnType<typeof resolverRolAsistente>,
  nombreCompleto?: string,
): Mensaje {
  const perfil = obtenerPerfilAsistente(rol);
  return {
    id: `inicio-${rol}-${Date.now()}`,
    autor: "asistente",
    texto: perfil.bienvenida(nombreCompleto),
    hora: formatoHoraActual(),
    sugerencias: perfil.sugerenciasIniciales,
  };
}

function formatoMonto(tramite: TupaTramite): string {
  if (tramite.derecho_monto !== null) {
    return `S/ ${Number(tramite.derecho_monto).toFixed(2)}`;
  }
  return tramite.derecho_texto || "Consultar";
}

function IconoAsistente({ abierto }: { abierto: boolean }) {
  if (abierto) {
    return (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 6 6 18" />
        <path d="m6 6 12 12" />
      </svg>
    );
  }

  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v2" />
      <rect x="4" y="6" width="16" height="12" rx="5" />
      <path d="M9 11.5h.01" strokeWidth="2.6" />
      <path d="M15 11.5h.01" strokeWidth="2.6" />
      <path d="M9.5 14.8c.7.5 1.55.7 2.5.7s1.8-.2 2.5-.7" />
      <path d="M2 11.5v2" />
      <path d="M22 11.5v2" />
      <path d="m19 3 1 2 2 1-2 1-1 2-1-2-2-1 2-1 1-2Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function AsistenteVirtual() {
  const navigate = useNavigate();
  const location = useLocation();
  const { usuario, isAuthenticated } = useAuthStore();

  const rol = resolverRolAsistente(isAuthenticated ? usuario?.rol : "ANONIMO");
  const perfil = useMemo(() => obtenerPerfilAsistente(rol), [rol]);
  const sugerenciaContextual = useMemo(
    () => obtenerSugerenciaContextual(location.pathname, rol),
    [location.pathname, rol],
  );

  const [abierto, setAbierto] = useState(false);
  const [consulta, setConsulta] = useState("");
  const [cargando, setCargando] = useState(false);
  const [mensajes, setMensajes] = useState<Mensaje[]>(() => [
    crearMensajeBienvenida(rol, usuario?.nombreCompleto),
  ]);

  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const identidadClaveRef = useRef(`${rol}:${usuario?.id ?? "anon"}`);

  useEffect(() => {
    const nuevaIdentidad = `${rol}:${usuario?.id ?? "anon"}`;
    if (identidadClaveRef.current !== nuevaIdentidad) {
      identidadClaveRef.current = nuevaIdentidad;
      setMensajes([crearMensajeBienvenida(rol, usuario?.nombreCompleto)]);
    }
  }, [rol, usuario?.id, usuario?.nombreCompleto]);

  useEffect(() => {
    if (!abierto) return;
    function alPresionar(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setAbierto(false);
        triggerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", alPresionar);
    return () => window.removeEventListener("keydown", alPresionar);
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return;
    messagesEndRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [abierto, mensajes, cargando]);

  const agregarMensaje = useCallback((nuevo: Omit<Mensaje, "id" | "hora">) => {
    setMensajes((actual) => [
      ...actual,
      {
        ...nuevo,
        id: `${Date.now()}-${actual.length}`,
        hora: formatoHoraActual(),
      },
    ]);
  }, []);

  const ejecutarConsulta = useCallback(
    async (textoOriginal: string) => {
      const texto = textoOriginal.trim();
      if (!texto || cargando) return;

      agregarMensaje({ autor: "usuario", texto });
      setCargando(true);

      try {
        const resultado = await resolverConsultaAsistente(
          texto,
          tupaApi.listarVigente,
          undefined,
          { rol },
        );

        if (resultado.tipo === "conocimiento") {
          agregarMensaje({
            autor: "asistente",
            texto: "Información verificada en el repositorio institucional:",
            respuestasConocimiento: resultado.respuestas,
          });
        } else if (resultado.tipo === "ruta") {
          agregarMensaje({
            autor: "asistente",
            texto: resultado.mensaje,
            enlace: {
              ruta: resultado.ruta,
              texto: resultado.etiquetaBoton ?? `Abrir ${resultado.ruta}`,
            },
          });
        } else if (resultado.tipo === "guia") {
          agregarMensaje({
            autor: "asistente",
            texto: resultado.mensaje,
            acciones: resultado.acciones,
          });
        } else if (resultado.tipo === "desconocida") {
          agregarMensaje({
            autor: "asistente",
            texto: resultado.mensaje,
            sugerencias: perfil.sugerenciasIniciales.slice(0, 3),
          });
        } else {
          agregarMensaje({
            autor: "asistente",
            texto: `Encontré ${resultado.tramites.length} procedimiento(s) en el TUPA vigente. Selecciona uno para ver costos y requisitos:`,
            tramites: resultado.tramites,
          });
        }
      } catch {
        agregarMensaje({
          autor: "asistente",
          texto:
            "No pude consultar el catálogo TUPA en este momento. Puedes revisar el listado completo directamente en TUPA vigente.",
          acciones: [{ label: "Ir a TUPA vigente", ruta: "/tupa" }],
        });
      } finally {
        setCargando(false);
      }
    },
    [agregarMensaje, cargando, perfil.sugerenciasIniciales, rol],
  );

  async function manejarEnvio(e: FormEvent) {
    e.preventDefault();
    const texto = consulta.trim();
    if (!texto) return;
    setConsulta("");
    await ejecutarConsulta(texto);
  }

  async function elegirTramite(tramite: TupaTramite) {
    setCargando(true);
    try {
      const detalle = await tupaApi.detalle(tramite.codigo);
      agregarMensaje({
        autor: "asistente",
        texto: detalleAsistente(detalle),
        fichaCodigo: detalle.codigo,
      });
    } catch {
      agregarMensaje({
        autor: "asistente",
        texto: detalleAsistente(tramite),
        fichaCodigo: tramite.codigo,
      });
    } finally {
      setCargando(false);
    }
  }

  function manejarAccionRapida(accion: AccionRapidaAsistente) {
    if (accion.ruta) {
      navigate(accion.ruta);
      setAbierto(false);
      return;
    }
    if (accion.consulta) {
      void ejecutarConsulta(accion.consulta);
    }
  }

  function reiniciarConversacion() {
    setMensajes([crearMensajeBienvenida(rol, usuario?.nombreCompleto)]);
  }

  function navegarYCerrar(ruta: string) {
    navigate(ruta);
    setAbierto(false);
  }

  return (
    <div className="sigd-assistant">
      {abierto && (
        <section
          ref={panelRef}
          className="sigd-assistant-panel"
          role="dialog"
          aria-modal="false"
          aria-labelledby="asistente-titulo"
        >
          <header className="sigd-assistant-header">
            <div className="sigd-assistant-header-brand">
              <div className="sigd-assistant-avatar-badge" aria-hidden="true">
                <IconoAsistente abierto={false} />
              </div>
              <div className="sigd-assistant-header-copy">
                <div className="sigd-assistant-title-row">
                  <h2 id="asistente-titulo">Asistente SIGD</h2>
                  <span className="sigd-assistant-role-badge" data-testid="assistant-role-badge">
                    {perfil.etiquetaRol}
                  </span>
                </div>
                <p>{perfil.subtitulo}</p>
              </div>
            </div>
            <div className="sigd-assistant-header-actions">
              <button
                type="button"
                className="sigd-assistant-icon-btn"
                onClick={reiniciarConversacion}
                aria-label="Reiniciar conversación"
                title="Reiniciar conversación"
              >
                ↺
              </button>
              <button
                type="button"
                className="sigd-assistant-close"
                onClick={() => {
                  setAbierto(false);
                  triggerRef.current?.focus();
                }}
                aria-label="Cerrar asistente"
                title="Cerrar"
              >
                ×
              </button>
            </div>
          </header>

          <div className="sigd-assistant-notice">{perfil.avisoLegal}</div>

          {sugerenciaContextual && (
            <div className="sigd-assistant-context" data-testid="assistant-context-tip">
              <span>{sugerenciaContextual.texto}</span>
              {sugerenciaContextual.ruta && sugerenciaContextual.etiquetaAccion && (
                <button
                  type="button"
                  className="sigd-assistant-context-btn"
                  onClick={() => navegarYCerrar(sugerenciaContextual.ruta!)}
                >
                  {sugerenciaContextual.etiquetaAccion}
                </button>
              )}
              {!sugerenciaContextual.ruta && sugerenciaContextual.consulta && (
                <button
                  type="button"
                  className="sigd-assistant-context-btn"
                  onClick={() => void ejecutarConsulta(sugerenciaContextual.consulta!)}
                >
                  Consultar
                </button>
              )}
            </div>
          )}

          <div className="sigd-assistant-quick-actions" aria-label="Accesos rápidos según tu rol">
            {perfil.accionesRapidas.map((accion) => (
              <button
                key={accion.id}
                type="button"
                className="sigd-assistant-quick-chip"
                onClick={() => manejarAccionRapida(accion)}
              >
                {accion.label}
              </button>
            ))}
          </div>

          <div className="sigd-assistant-messages" aria-live="polite">
            {mensajes.map((mensaje) => (
              <article
                key={mensaje.id}
                className={`sigd-assistant-message ${
                  mensaje.autor === "usuario" ? "sigd-assistant-usuario" : "sigd-assistant-asistente"
                }`}
              >
                <div className="sigd-assistant-message-meta">
                  <span>{mensaje.autor === "usuario" ? "Tú" : "Asistente SIGD"}</span>
                  {mensaje.hora && <time>{mensaje.hora}</time>}
                </div>
                <p className="sigd-assistant-message-text">{mensaje.texto}</p>

                {mensaje.sugerencias && mensaje.sugerencias.length > 0 && (
                  <div className="sigd-assistant-suggestions">
                    {mensaje.sugerencias.map((sugerencia) => (
                      <button
                        key={sugerencia}
                        type="button"
                        className="sigd-assistant-suggestion-chip"
                        disabled={cargando}
                        onClick={() => void ejecutarConsulta(sugerencia)}
                      >
                        {sugerencia}
                      </button>
                    ))}
                  </div>
                )}

                {mensaje.tramites && (
                  <div className="sigd-assistant-options">
                    {mensaje.tramites.map((tramite) => (
                      <button
                        key={tramite.codigo}
                        type="button"
                        className="sigd-assistant-tupa-btn"
                        disabled={cargando}
                        onClick={() => void elegirTramite(tramite)}
                      >
                        <span className="sigd-assistant-tupa-main">
                          <strong>{tramite.codigo}</strong> · {tramite.denominacion}
                        </span>
                        <span className="sigd-assistant-tupa-fee">{formatoMonto(tramite)}</span>
                      </button>
                    ))}
                  </div>
                )}

                {mensaje.respuestasConocimiento && (
                  <div className="sigd-assistant-knowledge">
                    {mensaje.respuestasConocimiento.map((item, indice) => (
                      <div key={indice} className="sigd-assistant-knowledge-item">
                        <p>{item.texto}</p>
                        <p className="sigd-assistant-knowledge-source">
                          Fuente: {item.fuente}
                          {!item.validado ? " — Pendiente de validación por la dirección." : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {mensaje.acciones && mensaje.acciones.length > 0 && (
                  <div className="sigd-assistant-options">
                    {mensaje.acciones.map((accion) => (
                      <button
                        key={`${accion.ruta}-${accion.label}`}
                        type="button"
                        onClick={() => navegarYCerrar(accion.ruta)}
                      >
                        {accion.label} →
                      </button>
                    ))}
                  </div>
                )}

                {mensaje.enlace && (
                  <div className="sigd-assistant-ficha-actions">
                    <Link
                      to={mensaje.enlace.ruta}
                      className="sigd-assistant-ficha-link"
                      onClick={() => setAbierto(false)}
                    >
                      {mensaje.enlace.texto} →
                    </Link>
                  </div>
                )}

                {mensaje.fichaCodigo && (
                  <div className="sigd-assistant-ficha-actions">
                    <Link
                      to={`/tupa?codigo=${encodeURIComponent(mensaje.fichaCodigo)}`}
                      className="sigd-assistant-ficha-link"
                      onClick={() => setAbierto(false)}
                    >
                      Ver ficha completa
                    </Link>
                    <Link
                      to="/tramite/mesa-partes-virtual"
                      className="sigd-assistant-ficha-link"
                      onClick={() => setAbierto(false)}
                    >
                      Iniciar trámite
                    </Link>
                  </div>
                )}
              </article>
            ))}

            {cargando && (
              <div className="sigd-assistant-typing" aria-label="Consultando respuesta">
                <span />
                <span />
                <span />
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <form className="sigd-assistant-form" onSubmit={manejarEnvio}>
            <label htmlFor="asistente-input">Consulta al Asistente ({perfil.etiquetaRol})</label>
            <div>
              <input
                id="asistente-input"
                type="text"
                value={consulta}
                onChange={(e) => setConsulta(e.target.value)}
                placeholder="Ej: certificado de estudios, firma DNIe, casilla..."
              />
              <button
                type="submit"
                className="sigd-button sigd-button-primary"
                disabled={cargando || !consulta.trim()}
              >
                {cargando ? "..." : "Enviar"}
              </button>
            </div>
          </form>
        </section>
      )}

      <div className="sigd-assistant-fab-wrap">
        {!abierto && (
          <span className="sigd-assistant-tooltip" aria-hidden="true">
            Asistente SIGD · {perfil.etiquetaRol}
          </span>
        )}
        <button
          ref={triggerRef}
          type="button"
          className={`sigd-assistant-trigger${abierto ? " is-open" : ""}`}
          aria-expanded={abierto}
          aria-label={abierto ? "Cerrar asistente virtual" : `Abrir asistente virtual (${perfil.etiquetaRol})`}
          title={abierto ? "Cerrar asistente virtual" : `Asistente SIGD (${perfil.etiquetaRol})`}
          onClick={() => setAbierto((actual) => !actual)}
        >
          <IconoAsistente abierto={abierto} />
          {!abierto && <span className="sigd-assistant-status-dot" aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

export default AsistenteVirtual;
