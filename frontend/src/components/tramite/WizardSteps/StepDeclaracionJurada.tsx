import React, { useId, useMemo, useState, useEffect } from 'react';
import { apiClient } from '../../../api/client';
import { useAuthStore } from '../../../stores/authStore';
import type {
  DeclaracionJuradaData,
  WizardAction,
} from '../../../types/tramiteWizardState';

interface DeclaracionVeracidadVigente {
  version: string;
  esTextoOficialAprobado: boolean;
  titulo: string;
  textoCompleto: string;
  textoSha256?: string;
  notaInstitucional: string;
}

const DECLARACION_VERACIDAD_FALLBACK: DeclaracionVeracidadVigente = {
  version: 'VERACIDAD-IESTP-SUIZA-2026-V1-PROPUESTA',
  esTextoOficialAprobado: false,
  titulo: 'DECLARACIÓN JURADA DE VERACIDAD DE LA INFORMACIÓN Y DOCUMENTACIÓN PRESENTADA',
  textoCompleto: [
    'Declaro bajo juramento que los datos personales, de contacto, académicos y particulares del procedimiento consignados en el presente Formulario Único de Trámite (FUT), así como todos los documentos y anexos adjuntos, responden estrictamente a la verdad de los hechos que se afirman.',
    'Manifiesto conocer que la presente solicitud queda sujeta al principio de presunción de veracidad y a la facultad de fiscalización posterior del Instituto de Educación Superior Tecnológico Público "Suiza", conforme a los artículos IV numeral 1.7, 34 y 51 del Texto Único Ordenado de la Ley N.° 27444, Ley del Procedimiento Administrativo General.',
    'En caso de comprobarse fraude o falsedad en la declaración, información o documentación presentada, asumo la responsabilidad administrativa, civil y penal correspondiente (incluyendo la nulidad del acto administrativo y las sanciones previstas en los artículos 411 y 427 del Código Penal).',
    'Autorizo el uso del correo electrónico consignado para la remisión del presente FUT y de las comunicaciones vinculadas al estado de mi trámite, sin necesidad de crear una cuenta institucional cuando la solicitud sea presentada por canal externo.',
  ].join('\n\n'),
  notaInstitucional:
    'Texto de declaración de veracidad basado en el TUO de la Ley N.° 27444.',
};

export interface StepDeclaracionJuradaProps {
  /** Datos reactivos del paso de declaración jurada */
  data: DeclaracionJuradaData;
  /** Despachador de acciones atómicas hacia el reducer del wizard */
  dispatch: React.Dispatch<WizardAction>;
  /** Callback para avanzar al siguiente paso del asistente */
  onNext: () => void;
  /** Callback para retroceder al paso anterior */
  onBack: () => void;
  /** Indicador de procesamiento asíncrono o bloqueo de formulario */
  isSubmitting?: boolean;
}

export const StepDeclaracionJurada: React.FC<StepDeclaracionJuradaProps> = ({
  data,
  dispatch,
  onNext,
  onBack,
  isSubmitting = false,
}) => {
  const formId = useId();
  const isAuthenticated = useAuthStore((auth) => auth.isAuthenticated);
  useEffect(() => {
    if (!isAuthenticated && data.autorizaNotificacionCasilla) {
      dispatch({ type: 'UPDATE_DECLARACION', payload: { autorizaNotificacionCasilla: false } });
    }
  }, [isAuthenticated, data.autorizaNotificacionCasilla, dispatch]);

  const [declaracionVigente, setDeclaracionVigente] = useState<DeclaracionVeracidadVigente>(DECLARACION_VERACIDAD_FALLBACK);
  useEffect(() => {
    const controller = new AbortController();
    const ruta = isAuthenticated
      ? '/api/v1/tramites/declaracion-veracidad'
      : '/api/v1/tramites/publico/declaracion-veracidad';
    apiClient
      .get<DeclaracionVeracidadVigente>(ruta, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted && res.data?.textoCompleto && res.data?.version) {
          setDeclaracionVigente(res.data);
          if (data.versionDeclaracionVeracidad !== res.data.version) {
            dispatch({ type: 'UPDATE_DECLARACION', payload: { versionDeclaracionVeracidad: res.data.version } });
          }
        }
      })
      .catch(() => {
        // Conserva el texto local canónico como respaldo
      });
    return () => controller.abort();
  }, [isAuthenticated, data.versionDeclaracionVeracidad, dispatch]);

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [mostrarDeclaracionCompleta, setMostrarDeclaracionCompleta] = useState(false);
  const [mostrarCondicionesCompletas, setMostrarCondicionesCompletas] = useState(false);

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!data.declaracionVeracidad) {
      errs.declaracionVeracidad = 'Debe aceptar la Declaración Jurada de Veracidad para continuar.';
    }
    if (!data.aceptaTerminos) {
      errs.aceptaTerminos = 'Debe aceptar las condiciones de uso de la Mesa de Partes Virtual.';
    }
    return errs;
  }, [data]);

  const isValid = Object.keys(errors).length === 0;

  const markTouched = (field: string) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
  };

  const handleCheckboxChange = (field: keyof DeclaracionJuradaData, checked: boolean) => {
    dispatch({
      type: 'UPDATE_DECLARACION',
      payload: { [field]: checked },
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({
      declaracionVeracidad: true,
      aceptaTerminos: true,
    });
    if (isValid && !isSubmitting) {
      onNext();
    }
  };

  return (
    <form
      id={`${formId}-form`}
      onSubmit={handleSubmit}
      noValidate
      className="space-y-6"
    >
      <header className="border-b border-slate-200 pb-4">
        <span className="text-xs font-bold uppercase tracking-wider text-[#006EC7]">
          Paso 3 de 4
        </span>
        <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-1">
          Declaración de Veracidad y Condiciones
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Confirma la veracidad de tu solicitud y las condiciones de uso de la Mesa de Partes Virtual.
        </p>
      </header>

      <div className="space-y-4 pt-1">
        {/* Checkbox 1: Declaración Jurada de Veracidad */}
        <div
          className={`rounded-xl border p-4.5 transition ${
            touched.declaracionVeracidad && errors.declaracionVeracidad
              ? 'border-red-300 bg-red-50/30'
              : 'border-slate-200 bg-white hover:border-[#006EC7]'
          }`}
        >
          <div className="flex items-start gap-3">
            <input
              id={`${formId}-declaracionVeracidad`}
              name="declaracionVeracidad"
              type="checkbox"
              required
              aria-required="true"
              aria-invalid={touched.declaracionVeracidad && Boolean(errors.declaracionVeracidad)}
              aria-describedby={
                touched.declaracionVeracidad && errors.declaracionVeracidad
                  ? `${formId}-declaracionVeracidad-error`
                  : undefined
              }
              checked={data.declaracionVeracidad}
              onChange={(e) => {
                handleCheckboxChange('declaracionVeracidad', e.target.checked);
                if (e.target.checked) {
                  dispatch({
                    type: 'UPDATE_DECLARACION',
                    payload: { versionDeclaracionVeracidad: declaracionVigente.version },
                  });
                }
                markTouched('declaracionVeracidad');
              }}
              disabled={isSubmitting}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-[#006EC7] focus:ring-[#006EC7] cursor-pointer"
            />
            <div className="flex-1 text-xs sm:text-sm text-slate-700 leading-relaxed">
              <label
                htmlFor={`${formId}-declaracionVeracidad`}
                className="cursor-pointer select-none block"
              >
                <strong className="font-bold text-slate-900 block mb-0.5">
                  Declaración Jurada de Veracidad <span className="text-red-600">*</span>
                </strong>
                <span>
                  Declaro que la información proporcionada y los documentos adjuntos son veraces y que están sujetos a verificación posterior por parte de la institución, conforme a la normativa aplicable.
                </span>
              </label>
              <button
                type="button"
                onClick={() => setMostrarDeclaracionCompleta((prev) => !prev)}
                aria-expanded={mostrarDeclaracionCompleta}
                className="mt-1.5 inline-flex items-center text-xs font-semibold text-[#006EC7] hover:underline cursor-pointer"
              >
                {mostrarDeclaracionCompleta ? 'Ocultar declaración completa' : 'Leer declaración completa'}
              </button>
              {mostrarDeclaracionCompleta && (
                <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 whitespace-pre-line leading-relaxed">
                  {declaracionVigente.textoCompleto}
                </div>
              )}
            </div>
          </div>

          {touched.declaracionVeracidad && errors.declaracionVeracidad && (
            <p
              id={`${formId}-declaracionVeracidad-error`}
              role="alert"
              className="mt-2 text-xs text-red-600 font-medium pl-7"
            >
              ⚠️ {errors.declaracionVeracidad}
            </p>
          )}
        </div>

        {/* Checkbox 2: Términos y Condiciones */}
        <div
          className={`rounded-xl border p-4.5 transition ${
            touched.aceptaTerminos && errors.aceptaTerminos
              ? 'border-red-300 bg-red-50/30'
              : 'border-slate-200 bg-white hover:border-[#006EC7]'
          }`}
        >
          <div className="flex items-start gap-3">
            <input
              id={`${formId}-aceptaTerminos`}
              name="aceptaTerminos"
              type="checkbox"
              required
              aria-required="true"
              aria-invalid={touched.aceptaTerminos && Boolean(errors.aceptaTerminos)}
              aria-describedby={
                touched.aceptaTerminos && errors.aceptaTerminos
                  ? `${formId}-aceptaTerminos-error`
                  : undefined
              }
              checked={data.aceptaTerminos}
              onChange={(e) => {
                handleCheckboxChange('aceptaTerminos', e.target.checked);
                markTouched('aceptaTerminos');
              }}
              disabled={isSubmitting}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-[#006EC7] focus:ring-[#006EC7] cursor-pointer"
            />
            <div className="flex-1 text-xs sm:text-sm text-slate-700 leading-relaxed">
              <label
                htmlFor={`${formId}-aceptaTerminos`}
                className="cursor-pointer select-none block"
              >
                <strong className="font-bold text-slate-900 block mb-0.5">
                  Términos y Condiciones de Uso <span className="text-red-600">*</span>
                </strong>
                Acepto las condiciones de uso de la Mesa de Partes Virtual.
              </label>
              <button
                type="button"
                onClick={() => setMostrarCondicionesCompletas((prev) => !prev)}
                aria-expanded={mostrarCondicionesCompletas}
                className="mt-1.5 inline-flex items-center text-xs font-semibold text-[#006EC7] hover:underline cursor-pointer"
              >
                {mostrarCondicionesCompletas ? 'Ocultar condiciones de uso' : 'Leer condiciones de uso'}
              </button>
              {mostrarCondicionesCompletas && (
                <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1.5 leading-relaxed">
                  <p>La Mesa de Partes Virtual del IESTP Público «Suiza» recibe solicitudes las 24 horas del día.</p>
                  <p>Las solicitudes registradas en horario hábil (lunes a viernes de 08:00 a 16:30) se radican el mismo día; las presentadas fuera de horario o en días inhábiles adquieren fecha legal de radicación el siguiente día hábil.</p>
                  <p>Los pagos por derechos de tramitación se realizan en Tesorería conforme al procedimiento seleccionado y su disponibilidad cuando corresponda.</p>
                </div>
              )}
            </div>
          </div>

          {touched.aceptaTerminos && errors.aceptaTerminos && (
            <p
              id={`${formId}-aceptaTerminos-error`}
              role="alert"
              className="mt-2 text-xs text-red-600 font-medium pl-7"
            >
              ⚠️ {errors.aceptaTerminos}
            </p>
          )}
        </div>

        {/* Checkbox 3: Notificación en Casilla Electrónica (solo usuarios con cuenta) */}
        {isAuthenticated && (
          <div className="rounded-xl border border-slate-200 bg-white p-4.5 hover:border-[#006EC7] transition">
            <div className="flex items-start gap-3">
              <input
                id={`${formId}-autorizaNotificacionCasilla`}
                name="autorizaNotificacionCasilla"
                type="checkbox"
                checked={data.autorizaNotificacionCasilla}
                onChange={(e) => handleCheckboxChange('autorizaNotificacionCasilla', e.target.checked)}
                disabled={isSubmitting}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-[#006EC7] focus:ring-[#006EC7] cursor-pointer"
              />
              <label
                htmlFor={`${formId}-autorizaNotificacionCasilla`}
                className="text-xs sm:text-sm text-slate-700 cursor-pointer select-none leading-relaxed"
              >
                <strong className="font-bold text-slate-900 block mb-0.5">
                  Notificación por Casilla Electrónica{' '}
                  <span className="text-emerald-700 font-normal">(Opcional)</span>
                </strong>
                Autorizo recibir las notificaciones de este trámite en mi Casilla Electrónica Institucional y correo registrado.
              </label>
            </div>
          </div>
        )}
        {!isAuthenticated && (
          <p className="text-xs text-slate-600">
            Recibirás el FUT y las actualizaciones de tu trámite en el correo electrónico registrado, sin necesidad de crear una cuenta.
          </p>
        )}
      </div>

      {/* BOTONERA DE NAVEGACIÓN ACCESIBLE */}
      <footer className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-slate-200 pt-5">
        <button
          type="button"
          onClick={onBack}
          disabled={isSubmitting}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-xs font-bold text-slate-700 shadow-xs transition hover:bg-slate-50 cursor-pointer"
        >
          ← Anterior
        </button>

        <button
          type="submit"
          disabled={!isValid || isSubmitting}
          className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg px-6 py-2.5 text-xs font-bold text-white shadow-xs transition ${
            isValid && !isSubmitting
              ? 'bg-[#006EC7] hover:bg-[#005ba3] cursor-pointer'
              : 'bg-slate-300 text-slate-500 cursor-not-allowed'
          }`}
        >
          Siguiente →
        </button>
      </footer>
    </form>
  );
};
