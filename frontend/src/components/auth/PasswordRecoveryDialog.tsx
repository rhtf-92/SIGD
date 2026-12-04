import { useState, type FormEvent } from "react";
import { Smartphone, X } from "lucide-react";
import { apiClient } from "../../api/client";
import { ApiHttpError } from "../../types/api";

interface PasswordRecoveryDialogProps {
  initialIdentifier: string;
  onClose: () => void;
}

export default function PasswordRecoveryDialog({
  initialIdentifier,
  onClose,
}: PasswordRecoveryDialogProps) {
  const [identificador, setIdentificador] = useState(initialIdentifier);
  const [codigoSolicitado, setCodigoSolicitado] = useState(false);
  const [actualizada, setActualizada] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [passwordNueva, setPasswordNueva] = useState("");
  const [confirmacion, setConfirmacion] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");

  async function solicitarCodigo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setEnviando(true);
    try {
      await apiClient.post("/api/v1/auth/password-reset/request", {
        identificador: identificador.trim(),
      });
      setCodigoSolicitado(true);
    } catch (requestError: unknown) {
      setError(
        requestError instanceof ApiHttpError
          ? requestError.problemDetails.detail
          : "No se pudo solicitar el código SMS. Inténtalo nuevamente.",
      );
    } finally {
      setEnviando(false);
    }
  }

  async function confirmarCodigo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (passwordNueva !== confirmacion) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setEnviando(true);
    try {
      await apiClient.post("/api/v1/auth/password-reset/confirm", {
        identificador: identificador.trim(),
        codigo: codigo.trim(),
        passwordNueva,
      });
      setActualizada(true);
    } catch (resetError: unknown) {
      setError(
        resetError instanceof ApiHttpError
          ? resetError.problemDetails.detail
          : "No se pudo actualizar la contraseña. Verifica el código e inténtalo otra vez.",
      );
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="password-recovery-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget && !enviando) onClose();
      }}
    >
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl">
        <header className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 text-[#0c2340]">
            <Smartphone className="h-5 w-5" aria-hidden="true" />
            <h2 id="password-recovery-title" className="text-base font-bold">
              Recuperar contraseña por SMS
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={enviando}
            aria-label="Cerrar recuperación de contraseña"
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {actualizada ? (
          <div className="space-y-4">
            <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-900">
              Tu contraseña se actualizó correctamente. Ya puedes iniciar sesión.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-[#0c2340] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0f3261]"
            >
              Volver al inicio de sesión
            </button>
          </div>
        ) : codigoSolicitado ? (
          <div className="space-y-4">
            <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-900">
              Si la cuenta existe y tiene un celular registrado, recibirás un código SMS. El código vence en 10 minutos.
            </p>
            <form onSubmit={confirmarCodigo} className="space-y-4">
              <div>
                <label htmlFor="password-recovery-code" className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Código de 6 dígitos
                </label>
                <input
                  id="password-recovery-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  minLength={6}
                  maxLength={6}
                  required
                  value={codigo}
                  onChange={(event) => setCodigo(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none transition focus:border-blue-700 focus:ring-4 focus:ring-blue-700/10"
                />
              </div>
              <div>
                <label htmlFor="password-recovery-new-password" className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Nueva contraseña
                </label>
                <input
                  id="password-recovery-new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  maxLength={128}
                  required
                  value={passwordNueva}
                  onChange={(event) => setPasswordNueva(event.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none transition focus:border-blue-700 focus:ring-4 focus:ring-blue-700/10"
                />
              </div>
              <div>
                <label htmlFor="password-recovery-confirm-password" className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Confirma la nueva contraseña
                </label>
                <input
                  id="password-recovery-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  maxLength={128}
                  required
                  value={confirmacion}
                  onChange={(event) => setConfirmacion(event.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none transition focus:border-blue-700 focus:ring-4 focus:ring-blue-700/10"
                />
              </div>
              {error && (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={enviando || codigo.length !== 6 || passwordNueva.length < 10}
                className="w-full rounded-xl bg-[#0c2340] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0f3261] disabled:cursor-wait disabled:opacity-60"
              >
                {enviando ? "Verificando código..." : "Verificar código y cambiar contraseña"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCodigoSolicitado(false);
                  setCodigo("");
                  setError("");
                }}
                disabled={enviando}
                className="w-full text-sm font-semibold text-blue-800 underline disabled:opacity-50"
              >
                Solicitar otro código
              </button>
            </form>
          </div>
        ) : (
          <form onSubmit={solicitarCodigo} className="space-y-4">
            <p className="text-sm leading-6 text-slate-600">
              Ingresa tu usuario, DNI o correo. Enviaremos un código al celular registrado en tu cuenta.
            </p>
            <div>
              <label htmlFor="password-recovery-identifier" className="mb-1.5 block text-sm font-semibold text-slate-700">
                Usuario, DNI o correo
              </label>
              <input
                id="password-recovery-identifier"
                type="text"
                autoComplete="username"
                required
                minLength={3}
                maxLength={160}
                value={identificador}
                onChange={(event) => setIdentificador(event.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none transition focus:border-blue-700 focus:ring-4 focus:ring-blue-700/10"
              />
            </div>
            {error && (
              <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={enviando || identificador.trim().length < 3}
              className="w-full rounded-xl bg-[#0c2340] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0f3261] disabled:cursor-wait disabled:opacity-60"
            >
              {enviando ? "Enviando código..." : "Enviar código SMS"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
