import { useEffect, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  naturalSchema,
  domicilioNoSolicitadoSchema,
} from "../../schemas/registroCiudadano.schema";
import { UbigeoSelector } from "../common/UbigeoSelector";
import { DeclaracionJuradaCheckbox } from "./DeclaracionJuradaCheckbox";
import { ConsentimientoLey29733Modal } from "./ConsentimientoLey29733Modal";
import {
  EvaluadorPassword,
  type ProgresoPasos,
} from "../../pages/registro/RegistroCiudadanoPage";

interface PersonaNaturalFormProps {
  solicitarDomicilio?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onSubmit: (data: any) => void | Promise<void>;
  password?: string;
  onPasswordChange?: (value: string) => void;
  mostrarPassword?: boolean;
  onToggleMostrarPassword?: () => void;
  onProgresoChange?: (progreso: ProgresoPasos) => void;
}

export default function PersonaNaturalForm({
  solicitarDomicilio = true,
  onSubmit,
  password = "",
  onPasswordChange,
  mostrarPassword = false,
  onToggleMostrarPassword,
  onProgresoChange,
}: PersonaNaturalFormProps) {
  const [isConsentimientoModalOpen, setIsConsentimientoModalOpen] =
    useState(false);
  const [ubigeoResetKey, setUbigeoResetKey] = useState(0);

  const schemaVigente = solicitarDomicilio
    ? naturalSchema
    : naturalSchema.extend({ domicilio: domicilioNoSolicitadoSchema });

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    formState: { errors, isSubmitting },
  } = useForm<any>({
    resolver: zodResolver(schemaVigente),
    defaultValues: {
      tipoPersona: "NATURAL",
      nombres: "",
      apellidos: "",
      fechaNacimiento: "",
      correo: "",
      celular: "",
      tipoDocumento: "DNI",
      numeroDocumento: "",
      domicilio: {
        departamentoCodigo: "25",
        provinciaCodigo: "2501",
        distritoCodigo: "",
        direccionExacta: "",
        referencia: "",
      },
      declaracionJuradaAceptada: false,
      consentimientoLey29733: false,
      version: "1.0",
      fechaAceptacion: "",
    },
  });

  const domicilioValue = watch("domicilio") ?? {};
  const tipoDocumento = watch("tipoDocumento") ?? "DNI";
  const numeroDocumento = watch("numeroDocumento") ?? "";
  const fechaNacimiento = watch("fechaNacimiento") ?? "";
  const nombres = watch("nombres") ?? "";
  const apellidos = watch("apellidos") ?? "";
  const correo = watch("correo") ?? "";
  const celular = watch("celular") ?? "";
  const direccionExacta = watch("domicilio.direccionExacta") ?? "";
  const declaracionJuradaAceptada = Boolean(watch("declaracionJuradaAceptada"));
  const consentimientoLey29733 = Boolean(watch("consentimientoLey29733"));

  const paso1Listo = Boolean(
    String(numeroDocumento).trim().length >= (tipoDocumento === "DNI" ? 8 : 9) &&
      String(fechaNacimiento).trim() &&
      String(nombres).trim() &&
      String(apellidos).trim() &&
      String(correo).trim() &&
      String(celular).trim().length === 9
  );

  const paso2Listo = solicitarDomicilio
    ? Boolean(
        String(domicilioValue?.distritoCodigo ?? "").trim() &&
          String(direccionExacta).trim()
      )
    : true;

  const paso3Listo = password.length >= 8 && password.length <= 128;
  const paso4Listo = Boolean(declaracionJuradaAceptada && consentimientoLey29733);

  useEffect(() => {
    onProgresoChange?.({
      datos: paso1Listo,
      ubicacion: paso2Listo,
      seguridad: paso3Listo,
      declaraciones: paso4Listo,
    });
  }, [paso1Listo, paso2Listo, paso3Listo, paso4Listo, onProgresoChange]);

  const domicilioErrors = errors?.domicilio as
    | Record<string, { message?: unknown }>
    | undefined;
  const direccionErrorMessage = domicilioErrors?.direccionExacta?.message
    ? String(domicilioErrors.direccionExacta.message)
    : undefined;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleUbigeoChange = (_ubigeoCod: string, dto: any) => {
    const updatedDomicilio = {
      ...domicilioValue,
      departamentoCodigo: String(dto?.departamento?.id ?? ""),
      provinciaCodigo: String(dto?.provincia?.id ?? ""),
      distritoCodigo: String(dto?.distrito?.id ?? ""),
    };
    setValue("domicilio", updatedDomicilio, {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const handleLimpiarUbigeo = () => {
    setUbigeoResetKey((prev) => prev + 1);
    setValue(
      "domicilio",
      {
        ...domicilioValue,
        departamentoCodigo: "25",
        provinciaCodigo: "2501",
        distritoCodigo: "",
      },
      { shouldValidate: true, shouldDirty: true }
    );
  };

  const handleConsentimientoChange = (checked: boolean) => {
    setValue("consentimientoLey29733", checked, {
      shouldValidate: true,
      shouldDirty: true,
    });
    setValue("fechaAceptacion", checked ? new Date().toISOString() : "", {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const puedeEnviar =
    declaracionJuradaAceptada && consentimientoLey29733 && !isSubmitting;

  const campoBase =
    "w-full h-10 px-3.5 text-sm bg-white border rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1565C0]/20 focus:border-[#1565C0] transition";

  const getCampoClase = (tieneError: boolean, extra = "") =>
    `${campoBase} ${tieneError ? "border-red-500 bg-red-50/20" : "border-slate-300/90"} ${extra}`.trim();

  const badgePaso = (listo: boolean, etiquetaPendiente: string) =>
    listo ? (
      <span className="px-2.5 py-1 rounded-full bg-[#1565C0] text-white text-[11px] font-semibold shrink-0">
        COMPLETADO
      </span>
    ) : (
      <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-[11px] font-semibold shrink-0">
        {etiquetaPendiente}
      </span>
    );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
      {/* Fila 1: Datos del solicitante + Ubicación y domicilio */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {/* Tarjeta 1: Datos del solicitante */}
        <section className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-[#0B3C78]">
                  Datos del solicitante
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Identificación y contacto · se validan con RENIEC / SUNAT
                </p>
              </div>
              {badgePaso(paso1Listo, "PASO 1 · 1/7")}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="tipoDocumento"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Tipo de Documento <span className="text-red-600">*</span>
                </label>
                <select
                  id="tipoDocumento"
                  {...register("tipoDocumento")}
                  className={getCampoClase(Boolean(errors?.tipoDocumento))}
                >
                  <option value="DNI">DNI</option>
                  <option value="CE">CE</option>
                </select>
                {errors?.tipoDocumento?.message && (
                  <p className="mt-1 text-xs text-red-600 font-medium">
                    {String(errors.tipoDocumento.message)}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="numeroDocumento"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Número de Documento <span className="text-red-600">*</span>
                </label>
                <input
                  id="numeroDocumento"
                  type="text"
                  inputMode={tipoDocumento === "DNI" ? "numeric" : "text"}
                  maxLength={tipoDocumento === "DNI" ? 8 : 12}
                  placeholder={
                    tipoDocumento === "DNI" ? "8 dígitos" : "9 a 12 caracteres"
                  }
                  {...register("numeroDocumento", {
                    onChange: (e: ChangeEvent<HTMLInputElement>) => {
                      if (tipoDocumento === "DNI") {
                        e.target.value = e.target.value
                          .replace(/\D/g, "")
                          .slice(0, 8);
                        setValue("numeroDocumento", e.target.value, {
                          shouldValidate: true,
                        });
                      }
                    },
                  })}
                  className={getCampoClase(
                    Boolean(errors?.numeroDocumento),
                    "tabular-nums"
                  )}
                />
                {errors?.numeroDocumento?.message && (
                  <p className="mt-1 text-xs text-red-600 font-medium">
                    {String(errors.numeroDocumento.message)}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="fechaNacimiento"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Fecha de Nacimiento <span className="text-red-600">*</span>
                </label>
                <input
                  id="fechaNacimiento"
                  type="date"
                  {...register("fechaNacimiento")}
                  className={getCampoClase(
                    Boolean(errors?.fechaNacimiento),
                    "tabular-nums"
                  )}
                />
                {errors?.fechaNacimiento?.message && (
                  <p className="mt-1 text-xs text-red-600 font-medium">
                    {String(errors.fechaNacimiento.message)}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="nombres"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Nombres <span className="text-red-600">*</span>
                </label>
                <input
                  id="nombres"
                  type="text"
                  placeholder="Ingrese sus nombres"
                  {...register("nombres", {
                    onChange: (e: ChangeEvent<HTMLInputElement>) => {
                      e.target.value = e.target.value.replace(
                        /[^A-Za-zÁÉÍÓÚáéíóúüÜñÑ\s]/g,
                        ""
                      );
                      setValue("nombres", e.target.value, {
                        shouldValidate: true,
                      });
                    },
                  })}
                  className={getCampoClase(Boolean(errors?.nombres))}
                />
                {errors?.nombres?.message && (
                  <p className="mt-1 text-xs text-red-600 font-medium">
                    {String(errors.nombres.message)}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="apellidos"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Apellidos <span className="text-red-600">*</span>
                </label>
                <input
                  id="apellidos"
                  type="text"
                  placeholder="Apellido paterno y materno"
                  {...register("apellidos", {
                    onChange: (e: ChangeEvent<HTMLInputElement>) => {
                      e.target.value = e.target.value.replace(
                        /[^A-Za-zÁÉÍÓÚáéíóúüÜñÑ\s]/g,
                        ""
                      );
                      setValue("apellidos", e.target.value, {
                        shouldValidate: true,
                      });
                    },
                  })}
                  className={getCampoClase(Boolean(errors?.apellidos))}
                />
                {errors?.apellidos?.message && (
                  <p className="mt-1 text-xs text-red-600 font-medium">
                    {String(errors.apellidos.message)}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label
                  htmlFor="correo"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Correo Electrónico <span className="text-red-600">*</span>
                </label>
                <input
                  id="correo"
                  type="email"
                  placeholder="usuario@correo.com"
                  {...register("correo")}
                  className={getCampoClase(Boolean(errors?.correo))}
                />
                {errors?.correo?.message && (
                  <p className="mt-1 text-xs text-red-600 font-medium">
                    {String(errors.correo.message)}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="celular"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Celular <span className="text-red-600">*</span>
                </label>
                <input
                  id="celular"
                  type="tel"
                  inputMode="numeric"
                  maxLength={9}
                  placeholder="987654321"
                  {...register("celular", {
                    onChange: (e: ChangeEvent<HTMLInputElement>) => {
                      e.target.value = e.target.value
                        .replace(/\D/g, "")
                        .slice(0, 9);
                      setValue("celular", e.target.value, {
                        shouldValidate: true,
                      });
                    },
                  })}
                  className={getCampoClase(
                    Boolean(errors?.celular),
                    "tabular-nums"
                  )}
                />
                {errors?.celular?.message && (
                  <p className="mt-1 text-xs text-red-600 font-medium">
                    {String(errors.celular.message)}
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Tarjeta 2: Ubicación y domicilio */}
        <section className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-[#0B3C78]">
                  Ubicación y domicilio
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Departamento, provincia y distrito · el código INEI se genera
                  solo
                </p>
              </div>
              {badgePaso(paso2Listo, "PASO 2 · 2/4")}
            </div>

            {solicitarDomicilio && (
              <>
                <UbigeoSelector
                  key={ubigeoResetKey}
                  soloUcayali={false}
                  initialDepartamentoId={domicilioValue?.departamentoCodigo}
                  initialProvinciaId={domicilioValue?.provinciaCodigo}
                  initialDistritoId={domicilioValue?.distritoCodigo}
                  onChange={handleUbigeoChange}
                  showCodeBadge={false}
                  className="!p-0 !border-0 !shadow-none !bg-transparent"
                />

                <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl border border-dashed border-blue-200 bg-blue-50/40">
                  <span className="text-xs font-semibold text-slate-700">
                    Código INEI generado
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="px-3 py-1 rounded-full bg-[#1565C0] text-white text-xs font-mono font-bold tabular-nums">
                      INEI: {domicilioValue?.distritoCodigo || "250100"}
                    </span>
                    <button
                      type="button"
                      onClick={handleLimpiarUbigeo}
                      className="text-xs font-semibold text-slate-600 hover:text-[#1565C0] transition"
                    >
                      ↺ Limpiar
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="direccionExacta"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Dirección Exacta <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="direccionExacta"
                      type="text"
                      placeholder="Ej. Jr. Tarapacá N° 645"
                      {...register("domicilio.direccionExacta")}
                      className={getCampoClase(Boolean(direccionErrorMessage))}
                    />
                    {direccionErrorMessage && (
                      <p className="mt-1 text-xs text-red-600 font-medium">
                        {direccionErrorMessage}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="referencia"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Referencia
                    </label>
                    <input
                      id="referencia"
                      type="text"
                      placeholder="Ej. Referencia del domicilio"
                      {...register("domicilio.referencia")}
                      className={getCampoClase(false)}
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      {/* Fila 2: Seguridad de la cuenta + Declaraciones */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        <section className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-[#0B3C78]">
                Seguridad de la cuenta
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Su contraseña de acceso a la cuenta y a la Casilla Electrónica
              </p>
            </div>
            {badgePaso(paso3Listo, "PASO 3 · PENDIENTE")}
          </div>

          <div>
            <label
              htmlFor="cuenta-password"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Contraseña para su cuenta <span className="text-red-600">*</span>
            </label>
            <div className="relative flex items-center">
              <input
                id="cuenta-password"
                type={mostrarPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Ingrese su contraseña"
                value={password}
                onChange={(e) => onPasswordChange?.(e.target.value)}
                className={getCampoClase(false, "pr-20")}
              />
              {onToggleMostrarPassword && (
                <button
                  type="button"
                  onClick={onToggleMostrarPassword}
                  className="absolute right-3 text-xs font-semibold text-slate-600 hover:text-[#1565C0]"
                >
                  {mostrarPassword ? "Ocultar" : "Mostrar"}
                </button>
              )}
            </div>
          </div>

          <EvaluadorPassword password={password} />
        </section>

        <section className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-[#0B3C78]">
                Declaraciones
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Lea con atención: tienen efectos legales
              </p>
            </div>
            {badgePaso(paso4Listo, "PASO 4 · PENDIENTE")}
          </div>

          <div className="space-y-3.5 text-xs text-slate-700 leading-relaxed">
            <DeclaracionJuradaCheckbox
              checked={declaracionJuradaAceptada}
              onChange={(checked: boolean) =>
                setValue("declaracionJuradaAceptada", checked, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
              }
              error={
                errors?.declaracionJuradaAceptada?.message
                  ? String(errors.declaracionJuradaAceptada.message)
                  : undefined
              }
            />

            <div className="space-y-1">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentimientoLey29733}
                  onChange={(e) => handleConsentimientoChange(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1565C0] focus:ring-[#1565C0]"
                />
                <span>
                  He leído y acepto el consentimiento de tratamiento de datos
                  personales conforme a la Ley N° 29733{" "}
                  <span className="text-red-600 font-bold">*</span>
                  <button
                    type="button"
                    onClick={() => setIsConsentimientoModalOpen(true)}
                    className="block text-[#1565C0] hover:underline font-semibold mt-0.5"
                  >
                    Ver política de tratamiento de datos personales
                  </button>
                </span>
              </label>
              {errors?.consentimientoLey29733?.message && (
                <p className="text-xs text-red-600 font-medium ml-6">
                  {String(errors.consentimientoLey29733.message)}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>

      <ConsentimientoLey29733Modal
        isOpen={isConsentimientoModalOpen}
        onClose={() => setIsConsentimientoModalOpen(false)}
      />

      {/* Pie del formulario */}
      <div className="bg-white border border-slate-200/90 rounded-2xl px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1 text-xs text-slate-600">
          <p className="font-semibold text-slate-800">
            Conexión segura · Ley N° 29733 · Notificación con validez legal
            (TUO Ley N° 27444)
          </p>
          <p>
            ¿Ya tiene una cuenta?{" "}
            <Link
              to="/login"
              className="text-[#1565C0] font-semibold hover:underline"
            >
              Iniciar sesión
            </Link>
          </p>
        </div>

        <button
          type="submit"
          disabled={!puedeEnviar}
          className={`h-11 px-7 rounded-full text-sm font-semibold text-white transition shrink-0 ${
            !puedeEnviar
              ? "bg-slate-300 text-slate-500 cursor-not-allowed"
              : "bg-[#1565C0] hover:bg-[#0B3C78]"
          }`}
        >
          {isSubmitting ? "Registrando..." : "Registrar y Crear Casilla"}
        </button>
      </div>
    </form>
  );
}