import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, CheckCircle, KeyRound, UserPlus, X } from "lucide-react";

import { ApiHttpError } from "../../types/api";
import {
  crearUsuarioAdmin,
  type CrearUsuarioAdminDTO,
  type UsuarioCreado,
} from "../../services/adminUsuariosService";
import { PrimaryButton, SecondaryButton } from "./common/Buttons";

interface UserCreateModalProps {
  onClose: () => void;
}

interface FormularioUsuario extends Omit<CrearUsuarioAdminDTO, "apellidoMaterno" | "telefono"> {
  apellidoMaterno: string;
  telefono: string;
  confirmarPassword: string;
}

const ROLES = [
  { codigo: "MESA_PARTES", nombre: "Mesa de Partes" },
  { codigo: "ESPECIALISTA", nombre: "Especialista" },
  { codigo: "SECRETARIO", nombre: "Secretaría" },
  { codigo: "DIRECTOR", nombre: "Dirección" },
  { codigo: "ADMINISTRADOR", nombre: "Administrador" },
] as const;

const VALORES_INICIALES: FormularioUsuario = {
  tipoDocumento: "DNI",
  numeroDocumento: "",
  nombres: "",
  apellidoPaterno: "",
  apellidoMaterno: "",
  telefono: "",
  correo: "",
  username: "",
  passwordInicial: "",
  confirmarPassword: "",
  rolCodigo: "MESA_PARTES",
};

const CAMPO =
  "w-full rounded-xl border border-slate-700/80 bg-slate-950/60 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/20";
const ETIQUETA =
  "mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400";

function mensajeDeError(error: unknown): string {
  if (error instanceof ApiHttpError) return error.problemDetails.detail;
  if (error instanceof Error) return error.message;
  return "No se pudo crear la cuenta. Intente nuevamente.";
}

export default function UserCreateModal({ onClose }: UserCreateModalProps) {
  const [formulario, setFormulario] = useState<FormularioUsuario>(VALORES_INICIALES);
  const [creado, setCreado] = useState<UsuarioCreado | null>(null);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  function cambiar<K extends keyof FormularioUsuario>(
    campo: K,
    valor: FormularioUsuario[K],
  ) {
    setFormulario((actual) => ({ ...actual, [campo]: valor }));
    setError("");
  }

  async function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (formulario.passwordInicial !== formulario.confirmarPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setGuardando(true);
    try {
      const resultado = await crearUsuarioAdmin({
        tipoDocumento: formulario.tipoDocumento,
        numeroDocumento: formulario.numeroDocumento.trim(),
        nombres: formulario.nombres.trim(),
        apellidoPaterno: formulario.apellidoPaterno.trim(),
        apellidoMaterno: formulario.apellidoMaterno.trim() || undefined,
        telefono: formulario.telefono.trim() || undefined,
        correo: formulario.correo.trim().toLowerCase(),
        username: formulario.username.trim(),
        passwordInicial: formulario.passwordInicial,
        rolCodigo: formulario.rolCodigo,
      });
      setCreado(resultado);
      setFormulario((actual) => ({
        ...actual,
        passwordInicial: "",
        confirmarPassword: "",
      }));
    } catch (submitError: unknown) {
      setError(mensajeDeError(submitError));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crear-usuario-titulo"
    >
      <section className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-cyan-500/30 bg-slate-900 p-6 text-slate-100 shadow-2xl">
        <header className="mb-6 flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-500/15 text-cyan-300">
              {creado ? <CheckCircle aria-hidden="true" /> : <UserPlus aria-hidden="true" />}
            </div>
            <div>
              <h2 id="crear-usuario-titulo" className="text-lg font-bold text-white">
                {creado ? "Cuenta creada" : "Crear usuario institucional"}
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                {creado
                  ? "Ya puede iniciar sesión con las credenciales creadas."
                  : "Complete los datos de acceso y asigne un rol institucional."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700 p-2 text-slate-400 transition hover:text-white"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        {creado ? (
          <div className="space-y-5">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-4">
              <p className="mb-3 text-sm font-semibold text-emerald-200">
                El usuario quedó registrado correctamente.
              </p>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-slate-400">Usuario para ingresar</dt>
                  <dd className="mt-1 font-mono font-semibold text-white">{creado.username}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-400">Correo</dt>
                  <dd className="mt-1 break-all font-medium text-white">{creado.correo}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-400">Rol asignado</dt>
                  <dd className="mt-1 font-medium text-white">
                    {ROLES.find((rol) => rol.codigo === creado.rol)?.nombre ?? creado.rol}
                  </dd>
                </div>
              </dl>
            </div>
            <p className="flex items-start gap-2 text-xs leading-5 text-amber-200">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              La contraseña se guardó protegida y no se vuelve a mostrar. Entrará con el usuario
              indicado y la contraseña que acaba de definir.
            </p>
            <div className="flex flex-wrap justify-end gap-3 border-t border-slate-800 pt-4">
              <SecondaryButton type="button" onClick={onClose}>
                Volver a usuarios
              </SecondaryButton>
              <Link
                to="/login"
                className="inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-blue-600 via-sky-600 to-cyan-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md transition hover:brightness-110"
              >
                Ir a iniciar sesión
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={enviar} className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-tipo-documento">Documento</label>
                <select
                  id="nuevo-tipo-documento"
                  className={CAMPO}
                  value={formulario.tipoDocumento}
                  onChange={(event) =>
                    cambiar("tipoDocumento", event.target.value as FormularioUsuario["tipoDocumento"])
                  }
                >
                  <option value="DNI">DNI</option>
                  <option value="CE">Carné de extranjería</option>
                  <option value="PASAPORTE">Pasaporte</option>
                </select>
              </div>
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-numero-documento">Número de documento</label>
                <input
                  id="nuevo-numero-documento"
                  className={CAMPO}
                  required
                  maxLength={20}
                  value={formulario.numeroDocumento}
                  onChange={(event) => cambiar("numeroDocumento", event.target.value)}
                  autoComplete="off"
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-nombres">Nombres</label>
                <input
                  id="nuevo-nombres"
                  className={CAMPO}
                  required
                  maxLength={120}
                  value={formulario.nombres}
                  onChange={(event) => cambiar("nombres", event.target.value)}
                  autoComplete="given-name"
                />
              </div>
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-apellido-paterno">Apellido paterno</label>
                <input
                  id="nuevo-apellido-paterno"
                  className={CAMPO}
                  required
                  maxLength={120}
                  value={formulario.apellidoPaterno}
                  onChange={(event) => cambiar("apellidoPaterno", event.target.value)}
                  autoComplete="family-name"
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-apellido-materno">Apellido materno</label>
                <input
                  id="nuevo-apellido-materno"
                  className={CAMPO}
                  maxLength={120}
                  value={formulario.apellidoMaterno}
                  onChange={(event) => cambiar("apellidoMaterno", event.target.value)}
                />
              </div>
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-telefono">Teléfono (opcional)</label>
                <input
                  id="nuevo-telefono"
                  className={CAMPO}
                  maxLength={20}
                  value={formulario.telefono}
                  onChange={(event) => cambiar("telefono", event.target.value)}
                  autoComplete="tel"
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-correo">Correo institucional</label>
                <input
                  id="nuevo-correo"
                  type="email"
                  className={CAMPO}
                  required
                  maxLength={160}
                  placeholder="usuario@iestpsuiza.edu.pe"
                  value={formulario.correo}
                  onChange={(event) => cambiar("correo", event.target.value)}
                  autoComplete="email"
                />
              </div>
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-username">Usuario para iniciar sesión</label>
                <input
                  id="nuevo-username"
                  className={CAMPO}
                  required
                  minLength={4}
                  maxLength={50}
                  pattern="[a-zA-Z0-9._-]+"
                  value={formulario.username}
                  onChange={(event) => cambiar("username", event.target.value)}
                  autoComplete="username"
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-rol">Rol de acceso</label>
                <select
                  id="nuevo-rol"
                  className={CAMPO}
                  value={formulario.rolCodigo}
                  onChange={(event) =>
                    cambiar("rolCodigo", event.target.value as FormularioUsuario["rolCodigo"])
                  }
                >
                  {ROLES.map((rol) => (
                    <option key={rol.codigo} value={rol.codigo}>
                      {rol.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={ETIQUETA} htmlFor="nuevo-password">Contraseña inicial</label>
                <input
                  id="nuevo-password"
                  type="password"
                  className={CAMPO}
                  required
                  minLength={8}
                  maxLength={128}
                  value={formulario.passwordInicial}
                  onChange={(event) => cambiar("passwordInicial", event.target.value)}
                  autoComplete="new-password"
                />
              </div>
            </div>
            <div>
              <label className={ETIQUETA} htmlFor="nuevo-confirmar-password">Confirmar contraseña</label>
              <input
                id="nuevo-confirmar-password"
                type="password"
                className={CAMPO}
                required
                minLength={8}
                maxLength={128}
                value={formulario.confirmarPassword}
                onChange={(event) => cambiar("confirmarPassword", event.target.value)}
                autoComplete="new-password"
              />
            </div>

            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 p-3 text-sm text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </p>
            )}

            <p className="text-xs leading-5 text-slate-400">
              La contraseña se almacena como hash Argon2id y no será visible luego de crear la cuenta.
            </p>
            <div className="flex justify-end gap-3 border-t border-slate-800 pt-4">
              <SecondaryButton type="button" onClick={onClose} disabled={guardando}>
                Cancelar
              </SecondaryButton>
              <PrimaryButton type="submit" isLoading={guardando} icon={UserPlus}>
                {guardando ? "Creando cuenta..." : "Crear usuario"}
              </PrimaryButton>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
