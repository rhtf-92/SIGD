import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import PersonaNaturalForm from "../../components/registro/PersonaNaturalForm";
import PersonaJuridicaForm from "../../components/registro/PersonaJuridicaForm";

type TipoPersonaTab = "NATURAL" | "JURIDICA";

export interface ProgresoPasos {
  datos: boolean;
  ubicacion: boolean;
  seguridad: boolean;
  declaraciones: boolean;
}

const PROGRESO_INICIAL: ProgresoPasos = {
  datos: false,
  ubicacion: false,
  seguridad: false,
  declaraciones: false,
};

interface EvaluadorPasswordProps {
  password: string;
}

export function EvaluadorPassword({ password }: EvaluadorPasswordProps) {
  const requisitos = useMemo(
    () => [
      {
        cumplido: password.length >= 8 && password.length <= 128,
        texto: "Entre 8 y 128 caracteres",
      },
      {
        cumplido: /[a-z]/.test(password) && /[A-Z]/.test(password),
        texto: "Mayúsculas y minúsculas",
      },
      {
        cumplido: /\d/.test(password),
        texto: "Al menos un número",
      },
      {
        cumplido: /[^A-Za-z0-9]/.test(password),
        texto: "Un símbolo (recomendado)",
      },
    ],
    [password]
  );

  const puntaje = requisitos.filter((r) => r.cumplido).length;

  return (
    <div className="space-y-3 pt-1">
      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
        {[0, 1, 2, 3].map((indice) => (
          <div
            key={indice}
            className={`h-1.5 rounded-full transition-colors ${
              indice < puntaje
                ? puntaje <= 1
                  ? "bg-amber-500"
                  : puntaje <= 3
                    ? "bg-[#1565C0]"
                    : "bg-emerald-600"
                : "bg-slate-200"
            }`}
          />
        ))}
      </div>

      <p className="text-xs text-slate-600 leading-relaxed">
        Elija una contraseña segura y personal. No la comparta con terceros.
      </p>

      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700">
        {requisitos.map((req) => (
          <li
            key={req.texto}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl border ${
              req.cumplido
                ? "bg-emerald-50/70 border-emerald-200 text-emerald-900 font-medium"
                : "bg-slate-50/70 border-slate-200/80 text-slate-600"
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full inline-flex items-center justify-center text-[10px] font-bold shrink-0 ${
                req.cumplido
                  ? "bg-emerald-600 text-white"
                  : "bg-white border border-slate-300 text-transparent"
              }`}
            >
              ✓
            </span>
            <span className="leading-snug">{req.texto}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function RegistroCiudadanoPage() {
  const [activeTab, setActiveTab] = useState<TipoPersonaTab>("NATURAL");
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [mostrarPassword, setMostrarPassword] = useState(false);
  const [progreso, setProgreso] = useState<ProgresoPasos>(PROGRESO_INICIAL);

  const pasos = useMemo(
    () => [
      { numero: 1, etiqueta: "Datos", completado: progreso.datos },
      { numero: 2, etiqueta: "Ubicación", completado: progreso.ubicacion },
      { numero: 3, etiqueta: "Seguridad", completado: progreso.seguridad },
      {
        numero: 4,
        etiqueta: "Declaraciones",
        completado: progreso.declaraciones,
      },
    ],
    [progreso]
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleNaturalSubmit = async (data: any) => {
    setSuccessMessage(null);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const doc = String(data?.numeroDocumento ?? "").trim();
    setSuccessMessage(
      `Registro completado. Su casilla electrónica ha sido creada: ${doc}@casilla.iestpsuiza.edu.pe`
    );
    setPassword("");
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleJuridicaSubmit = async (data: any) => {
    setSuccessMessage(null);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const ruc = String(data?.ruc ?? "").trim();
    setSuccessMessage(
      `Registro completado. Su casilla electrónica ha sido creada: ${ruc}@casilla.iestpsuiza.edu.pe`
    );
    setPassword("");
  };

  const cambiarPestana = (tab: TipoPersonaTab) => {
    setActiveTab(tab);
    setSuccessMessage(null);
    setProgreso(PROGRESO_INICIAL);
  };

  return (
    <div className="min-h-screen w-full bg-[#F3F6FA] py-6 px-4 sm:px-8 text-slate-900 antialiased">
      <div className="w-full max-w-[1440px] mx-auto space-y-5">
        {/* Cabecera superior */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
            >
              ← Volver al inicio
            </Link>
            <span className="inline-flex items-center h-9 px-4 rounded-full bg-white border border-blue-200/80 text-xs font-semibold text-[#1565C0]">
              Cuenta y Casilla Electrónica
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-700">
            <span className="h-8 px-3.5 rounded-full bg-white border border-slate-200 inline-flex items-center">
              Validación RENIEC / SUNAT
            </span>
            <span className="h-8 px-3.5 rounded-full bg-white border border-slate-200 inline-flex items-center">
              Ley N° 29733 · Datos protegidos
            </span>
            <span className="h-8 px-3.5 rounded-full bg-white border border-slate-200 inline-flex items-center">
              Notificaciones con validez legal
            </span>
          </div>
        </div>

        {/* Título principal */}
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-bold text-[#0B3C78] tracking-tight leading-tight">
            Registro de Usuario Externo
          </h1>
          <div className="h-1 w-24 rounded-full bg-[#1565C0]" />
          <p className="text-sm text-slate-600 leading-relaxed pt-1">
            Cree su cuenta y su Casilla Electrónica Institucional para presentar
            trámites y recibir notificaciones con validez legal.
          </p>
        </div>

        {/* Barra de pasos con relleno azul progresivo y pestañas */}
        <div className="bg-white border border-slate-200/90 rounded-2xl px-4 py-3 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <ol
            aria-label="Progreso de registro"
            className="flex flex-wrap items-center gap-2 sm:gap-2.5 text-xs sm:text-sm font-medium"
          >
            {pasos.map((paso, idx) => {
              const anteriorCompletado = idx > 0 && pasos[idx - 1].completado;
              return (
                <li key={paso.numero} className="inline-flex items-center gap-2 sm:gap-2.5">
                  {idx > 0 && (
                    <span
                      aria-hidden="true"
                      className={`hidden sm:inline-block h-0.5 w-6 rounded-full transition-colors duration-300 ${
                        anteriorCompletado && paso.completado
                          ? "bg-[#1565C0]"
                          : anteriorCompletado || paso.completado
                            ? "bg-[#1565C0]/50"
                            : "bg-slate-200"
                      }`}
                    />
                  )}
                  <span className="inline-flex items-center gap-2">
                    <span
                      className={`w-6 h-6 rounded-full text-xs font-bold inline-flex items-center justify-center tabular-nums transition-all duration-300 ${
                        paso.completado
                          ? "bg-[#1565C0] text-white shadow-xs"
                          : "border border-slate-300 bg-white text-slate-600"
                      }`}
                    >
                      {paso.numero}
                    </span>
                    <span
                      className={`transition-colors duration-300 ${
                        paso.completado
                          ? "font-semibold text-[#0B3C78]"
                          : "text-slate-600"
                      }`}
                    >
                      {paso.etiqueta}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>

          <div
            role="tablist"
            aria-label="Tipo de persona"
            className="inline-flex items-center gap-1.5 bg-slate-100 p-1 rounded-full self-start xl:self-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "NATURAL"}
              aria-controls="panel-natural"
              id="tab-natural"
              onClick={() => cambiarPestana("NATURAL")}
              className={`h-9 px-4 rounded-full text-xs sm:text-sm font-semibold transition ${
                activeTab === "NATURAL"
                  ? "bg-[#1565C0] text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Persona Natural
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "JURIDICA"}
              aria-controls="panel-juridica"
              id="tab-juridica"
              onClick={() => cambiarPestana("JURIDICA")}
              className={`h-9 px-4 rounded-full text-xs sm:text-sm font-semibold transition ${
                activeTab === "JURIDICA"
                  ? "bg-[#1565C0] text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Persona Jurídica
            </button>
          </div>
        </div>

        {/* Mensaje de confirmación */}
        {successMessage && (
          <div
            role="status"
            aria-live="polite"
            className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-medium flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <span>{successMessage}</span>
            <Link
              to="/login"
              className="text-xs font-bold text-emerald-900 underline shrink-0"
            >
              Ir a iniciar sesión →
            </Link>
          </div>
        )}

        {/* Paneles */}
        <main className="w-full">
          <div
            id="panel-natural"
            role="tabpanel"
            aria-labelledby="tab-natural"
            hidden={activeTab !== "NATURAL"}
          >
            {activeTab === "NATURAL" && (
              <PersonaNaturalForm
                solicitarDomicilio={true}
                onSubmit={handleNaturalSubmit}
                password={password}
                onPasswordChange={setPassword}
                mostrarPassword={mostrarPassword}
                onToggleMostrarPassword={() => setMostrarPassword((prev) => !prev)}
                onProgresoChange={setProgreso}
              />
            )}
          </div>

          <div
            id="panel-juridica"
            role="tabpanel"
            aria-labelledby="tab-juridica"
            hidden={activeTab !== "JURIDICA"}
          >
            {activeTab === "JURIDICA" && (
              <PersonaJuridicaForm
                solicitarDomicilio={true}
                onSubmit={handleJuridicaSubmit}
                password={password}
                onPasswordChange={setPassword}
                mostrarPassword={mostrarPassword}
                onToggleMostrarPassword={() => setMostrarPassword((prev) => !prev)}
                onProgresoChange={setProgreso}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}