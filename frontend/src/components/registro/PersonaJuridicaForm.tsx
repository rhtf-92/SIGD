import { useEffect, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  juridicalSchema,
  domicilioNoSolicitadoSchema,
} from "../../schemas/registroCiudadano.schema";
import { UbigeoSelector } from "../common/UbigeoSelector";
import { DeclaracionJuradaCheckbox } from "./DeclaracionJuradaCheckbox";
import { ConsentimientoLey29733Modal } from "./ConsentimientoLey29733Modal";
import {
  EvaluadorPassword,
  type ProgresoPasos,
} from "../../pages/registro/RegistroCiudadanoPage";

interface PersonaJuridicaFormProps {
  solicitarDomicilio?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onSubmit: (data: any) => void | Promise<void>;
  password?: string;
  onPasswordChange?: (value: string) => void;
  mostrarPassword?: boolean;
  onToggleMostrarPassword?: () => void;
  onProgresoChange?: (progreso: ProgresoPasos) => void;
}

export default function PersonaJuridicaForm({
  solicitarDomicilio = true,
  onSubmit,
  password = "",
  onPasswordChange,
  mostrarPassword = false,
  onToggleMostrarPassword,
  onProgresoChange,
}: PersonaJuridicaFormProps) {
  const [isConsentimientoModalOpen, setIsConsentimientoModalOpen] =
    useState(false);
  const [ubigeoResetKey, setUbigeoResetKey] = useState(0);

  const schemaVigente = solicitarDomicilio
    ? juridicalSchema
    : juridicalSchema.extend({ domicilio: domicilioNoSolicitadoSchema });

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
      tipoPersona: "JURIDICA",
      ruc: "",
      razonSocial: "",
      representanteLegal: {
        tipoDocumento: "DNI",
        numeroDocumento: "",
        nombres: "",
        apellidos: "",
        cargo: "",
      },
      partidaSunarp: "",
      correoCorporativo: "",
      celularContacto: "",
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
  const repTipoDoc = watch("representanteLegal.tipoDocumento") ?? "DNI";
  const ruc = watch("ruc") ?? "";
  const razonSocial = watch("razonSocial") ?? "";
  const repDoc = watch("representanteLegal.numeroDocumento") ?? "";
  const repNombres = watch("representanteLegal.nombres") ?? "";
  const repApellidos = watch("representanteLegal.apellidos") ?? "";
  const cargo = watch("representanteLegal.cargo") ?? "";
  const correoCorporativo = watch("correoCorporativo") ?? "";
  const celularContacto = watch("celularContacto") ?? "";
  const direccionExacta = watch("domicilio.direccionExacta") ?? "";
  const declaracionJuradaAceptada = Boolean(watch("declaracionJuradaAceptada"));
  const consentimientoLey29733 = Boolean(watch("consentimientoLey29733"));

  const paso1Listo = Boolean(
    String(ruc).trim().length === 11 &&
      String(razonSocial).trim() &&
      String(repDoc).trim() &&
      String(repNombres).trim() &&
      String(repApellidos).trim() &&
      String(cargo).trim() &&
      String(correoCorporativo).trim() &&
      String(celularContacto).trim().length === 9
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
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {/* Tarjeta 1: Datos de la entidad y representante */}
        <section className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-[#0B3C78]">
                Datos de la persona jurídica
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                RUC, razón social y representante legal acreditado
              </p>
            </div>
            {badgePaso(paso1Listo, "PASO 1 · EMPRESA")}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="ruc"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                RUC <span className="text-red-600">*</span>
              </label>
              <input
                id="ruc"
                type="text"
                inputMode="numeric"
                maxLength={11}
                placeholder="10XXXXXXXXX o 20XXXXXXXXX"
                {...register("ruc", {
                  onChange: (e: ChangeEvent<HTMLInputElement>) => {
                    e.target.value = e.target.value
                      .replace(/\D/g, "")
                      .slice(0, 11);
                    setValue("ruc", e.target.value, { shouldValidate: true });
                  },
                })}
                className={getCampoClase(Boolean(errors?.ruc), "tabular-nums")}
              />
              {errors?.ruc?.message && (
                <p className="mt-1 text-xs text-red-600 font-medium">
                  {String(errors.ruc.message)}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="razonSocial"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Razón Social <span className="text-red-600">*</span>
              </label>
              <input
                id="razonSocial"
                type="text"
                placeholder="Razón o denominación social"
                {...register("razonSocial")}
                className={getCampoClase(Boolean(errors?.razonSocial))}
              />
              {errors?.razonSocial?.message && (
                <p className="mt-1 text-xs text-red-600 font-medium">
                  {String(errors.razonSocial.message)}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="representanteTipoDocumento"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Tipo Doc. Rep. <span className="text-red-600">*</span>
              </label>
              <select
                id="representanteTipoDocumento"
                {...register("representanteLegal.tipoDocumento")}
                className={getCampoClase(false)}
              >
                <option value="DNI">DNI</option>
                <option value="CE">CE</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="representanteNumeroDocumento"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                N° Doc. Rep. <span className="text-red-600">*</span>
              </label>
              <input
                id="representanteNumeroDocumento"
                type="text"
                inputMode={repTipoDoc === "DNI" ? "numeric" : "text"}
                maxLength={repTipoDoc === "DNI" ? 8 : 12}
                placeholder={repTipoDoc === "DNI" ? "8 dígitos" : "CE"}
                {...register("representanteLegal.numeroDocumento", {
                  onChange: (e: ChangeEvent<HTMLInputElement>) => {
                    if (repTipoDoc === "DNI") {
                      e.target.value = e.target.value
                        .replace(/\D/g, "")
                        .slice(0, 8);
                      setValue(
                        "representanteLegal.numeroDocumento",
                        e.target.value,
                        { shouldValidate: true }
                      );
                    }
                  },
                })}
                className={getCampoClase(false, "tabular-nums")}
              />
            </div>

            <div>
              <label
                htmlFor="cargo"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Cargo <span className="text-red-600">*</span>
              </label>
              <input
                id="cargo"
                type="text"
                placeholder="Ej. Gerente General"
                {...register("representanteLegal.cargo")}
                className={getCampoClase(false)}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="representanteNombres"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Nombres Representante <span className="text-red-600">*</span>
              </label>
              <input
                id="representanteNombres"
                type="text"
                {...register("representanteLegal.nombres", {
                  onChange: (e: ChangeEvent<HTMLInputElement>) => {
                    e.target.value = e.target.value.replace(
                      /[^A-Za-zÁÉÍÓÚáéíóúüÜñÑ\s]/g,
                      ""
                    );
                    setValue("representanteLegal.nombres", e.target.value, {
                      shouldValidate: true,
                    });
                  },
                })}
                className={getCampoClase(false)}
              />
            </div>

            <div>
              <label
                htmlFor="representanteApellidos"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Apellidos Representante <span className="text-red-600">*</span>
              </label>
              <input
                id="representanteApellidos"
                type="text"
                {...register("representanteLegal.apellidos", {
                  onChange: (e: ChangeEvent<HTMLInputElement>) => {
                    e.target.value = e.target.value.replace(
                      /[^A-Za-zÁÉÍÓÚáéíóúüÜñÑ\s]/g,
                      ""
                    );
                    setValue("representanteLegal.apellidos", e.target.value, {
                      shouldValidate: true,
                    });
                  },
                })}
                className={getCampoClase(false)}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="partidaSunarp"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Partida SUNARP
              </label>
              <input
                id="partidaSunarp"
                type="text"
                {...register("partidaSunarp")}
                className={getCampoClase(false)}
              />
            </div>

            <div>
              <label
                htmlFor="correoCorporativo"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Correo Corporativo <span className="text-red-600">*</span>
              </label>
              <input
                id="correoCorporativo"
                type="email"
                {...register("correoCorporativo")}
                className={getCampoClase(false)}
              />
            </div>

            <div>
              <label
                htmlFor="celularContacto"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Celular <span className="text-red-600">*</span>
              </label>
              <input
                id="celularContacto"
                type="tel"
                inputMode="numeric"
                maxLength={9}
                placeholder="987654321"
                {...register("celularContacto", {
                  onChange: (e: ChangeEvent<HTMLInputElement>) => {
                    e.target.value = e.target.value
                      .replace(/\D/g, "")
                      .slice(0, 9);
                    setValue("celularContacto", e.target.value, {
                      shouldValidate: true,
                    });
                  },
                })}
                className={getCampoClase(false, "tabular-nums")}
              />
            </div>
          </div>
        </section>

        {/* Tarjeta 2: Ubicación y domicilio */}
        <section className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 space-y-4">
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
                    {...register("domicilio.referencia")}
                    className={getCampoClase(false)}
                  />
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Fila 2: Seguridad + Declaraciones */}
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
              htmlFor="cuenta-password-juridica"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Contraseña para su cuenta <span className="text-red-600">*</span>
            </label>
            <div className="relative flex items-center">
              <input
                id="cuenta-password-juridica"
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
            </div>
          </div>
        </section>
      </div>

      <ConsentimientoLey29733Modal
        isOpen={isConsentimientoModalOpen}
        onClose={() => setIsConsentimientoModalOpen(false)}
      />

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
          {isSubmitting ? "Registrando..." : "Registrar Empresa y Crear Casilla"}
        </button>
      </div>
    </form>
  );
}