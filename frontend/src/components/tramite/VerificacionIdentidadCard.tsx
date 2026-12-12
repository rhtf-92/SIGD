import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { publicRequest } from '../../services/radicacionPublicaService';
import type { IdentificacionData } from '../../types/tramiteWizardState';

type TipoIncidencia =
  | 'IDENTIDAD_NO_RECONOCIDA'
  | 'RECUPERACION_ACCESO'
  | 'DATOS_DESACTUALIZADOS'
  | 'CONFLICTO_CONTACTO';

interface Props {
  identificacion: IdentificacionData;
  onRevisarDatos: () => void;
  onPreservarBorrador?: () => void;
}

export const VerificacionIdentidadCard: React.FC<Props> = ({
  identificacion,
  onRevisarDatos,
  onPreservarBorrador,
}) => {
  let location: { pathname: string; search: string; hash: string } | null = null;
  try {
    location = useLocation();
  } catch {
    location = null;
  }

  const [panelSoporteAbierto, setPanelSoporteAbierto] = useState(false);
  const [tipoIncidencia, setTipoIncidencia] = useState<TipoIncidencia>('RECUPERACION_ACCESO');
  const [descripcion, setDescripcion] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [errorEnvio, setErrorEnvio] = useState<string | null>(null);
  const [incidenciaCreada, setIncidenciaCreada] = useState<{
    codigoIncidencia: string;
    mensaje: string;
  } | null>(null);

  const nombresCompletos = [identificacion.nombres, identificacion.apellidos].filter(Boolean).join(' ').trim();

  const abrirPanel = (tipo: TipoIncidencia) => {
    setTipoIncidencia(tipo);
    setPanelSoporteAbierto(true);
    setErrorEnvio(null);
    if (!descripcion.trim()) {
      setDescripcion(
        tipo === 'RECUPERACION_ACCESO'
          ? 'Necesito ayuda para recuperar el acceso a mi cuenta institucional o verificar mis datos registrados.'
          : 'No reconozco una cuenta registrada con mis datos y solicito verificación institucional de identidad.',
      );
    }
  };

  const handleEnviarIncidencia = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enviando) return;
    if (descripcion.trim().length < 10) {
      setErrorEnvio('Describe brevemente tu situación (al menos 10 caracteres) para que nuestro equipo pueda ayudarte.');
      return;
    }
    setEnviando(true);
    setErrorEnvio(null);
    try {
      const res = await publicRequest<{ codigoIncidencia: string; mensaje: string }>('/incidencia-identidad', {
        method: 'POST',
        body: JSON.stringify({
          tipoIncidencia,
          tipoDocumento: identificacion.tipoDocumento,
          numeroDocumento: identificacion.numeroDocumento.trim(),
          nombresDeclarados: nombresCompletos || identificacion.nombres.trim(),
          correoContacto: identificacion.correo.trim().toLowerCase(),
          telefonoContacto: identificacion.telefono.trim() || null,
          descripcion: descripcion.trim(),
        }),
      });
      setIncidenciaCreada(res.data);
    } catch (err) {
      setErrorEnvio(
        err instanceof Error
          ? err.message
          : 'No pudimos registrar tu aviso en este momento. También puedes acercarte a Mesa de Partes con tu DNI.',
      );
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div
      role="alert"
      className="rounded-2xl border border-blue-200 bg-white p-5 sm:p-6 shadow-sm space-y-4"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#003B8B] border border-blue-200">
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 11c1.657 0 3-1.343 3-3S13.657 5 12 5s-3 1.343-3 3 1.343 3 3 3zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
          </svg>
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-extrabold text-[#003B8B]">
            Necesitamos verificar tus datos
          </h3>
          <p className="text-sm text-slate-700 leading-relaxed">
            Algunos de los datos ingresados podrían estar relacionados con un registro existente en nuestra plataforma.
          </p>
          <p className="text-xs text-slate-600 leading-relaxed">
            Si ya tienes una cuenta, inicia sesión para continuar con tu solicitud sin perder los datos que completaste. Si no reconoces este registro o tienes dificultades para acceder, comunícate con nuestro equipo de atención.
          </p>
        </div>
      </div>

      {/* 4 opciones funcionales */}
      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        {location ? (
          <Link
            to="/login"
            state={{ from: { pathname: location.pathname, search: location.search, hash: location.hash } }}
            onClick={() => onPreservarBorrador?.()}
            className="inline-flex items-center justify-center rounded-lg bg-[#003B8B] px-4 py-2 text-xs font-bold text-white hover:bg-[#002c6a] transition"
          >
            Iniciar sesión
          </Link>
        ) : (
          <a
            href="/login"
            onClick={() => onPreservarBorrador?.()}
            className="inline-flex items-center justify-center rounded-lg bg-[#003B8B] px-4 py-2 text-xs font-bold text-white hover:bg-[#002c6a] transition"
          >
            Iniciar sesión
          </a>
        )}

        <button
          type="button"
          onClick={() => abrirPanel('RECUPERACION_ACCESO')}
          className="inline-flex items-center justify-center rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs font-bold text-[#003B8B] hover:bg-blue-100 transition cursor-pointer"
        >
          Recuperar acceso
        </button>

        <button
          type="button"
          onClick={() => abrirPanel('IDENTIDAD_NO_RECONOCIDA')}
          className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
        >
          Contactar con soporte
        </button>

        <button
          type="button"
          onClick={onRevisarDatos}
          className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
        >
          Revisar mis datos
        </button>
      </div>

      <p className="text-[11px] text-slate-500">
        Conservamos temporalmente los datos de tu formulario en este navegador para que no tengas que volver a completarlos.
      </p>

      {/* Formulario sencillo de incidencia de identidad / recuperación de acceso */}
      {panelSoporteAbierto && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
          {incidenciaCreada ? (
            <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 space-y-1.5 text-xs text-emerald-950">
              <p className="font-bold text-emerald-900">
                ✓ Solicitud de atención registrada · Código {incidenciaCreada.codigoIncidencia}
              </p>
              <p className="leading-relaxed">{incidenciaCreada.mensaje}</p>
              <p className="text-[11px] text-emerald-800">
                Atención gratuita institucional. No genera trámite TUPA pagado ni crea cuentas duplicadas.
              </p>
            </div>
          ) : (
            <form onSubmit={handleEnviarIncidencia} className="space-y-3">
              <div>
                <p className="text-xs font-bold text-slate-900">
                  Atención de identidad y recuperación de acceso
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  El personal autorizado del IESTP «Suiza» revisará tu caso (puede solicitar verificación presencial de DNI) para habilitar tu acceso o rectificar el registro, sin costo.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label htmlFor="tipo-incidencia-select" className="block font-semibold text-slate-700 mb-1">
                    Motivo de atención
                  </label>
                  <select
                    id="tipo-incidencia-select"
                    value={tipoIncidencia}
                    onChange={(e) => setTipoIncidencia(e.target.value as TipoIncidencia)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="RECUPERACION_ACCESO">No recuerdo o no puedo acceder a mi cuenta</option>
                    <option value="IDENTIDAD_NO_RECONOCIDA">Nunca creé una cuenta / No reconozco el registro</option>
                    <option value="DATOS_DESACTUALIZADOS">Mis datos o correo están desactualizados</option>
                    <option value="CONFLICTO_CONTACTO">Comparto correo o teléfono con un familiar</option>
                  </select>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                  <span className="font-semibold text-slate-800 block">Contacto para respuesta:</span>
                  <span>{identificacion.correo}</span>
                  {identificacion.telefono ? <span> · {identificacion.telefono}</span> : null}
                </div>
              </div>

              <div>
                <label htmlFor="descripcion-incidencia" className="block text-xs font-semibold text-slate-700 mb-1">
                  Detalle de tu solicitud de soporte
                </label>
                <textarea
                  id="descripcion-incidencia"
                  rows={2}
                  maxLength={1500}
                  value={descripcion}
                  onChange={(e) => setDescripcion(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#006EC7] focus:outline-none"
                  placeholder="Cuéntanos brevemente qué dificultad presentas..."
                />
              </div>

              {errorEnvio && (
                <p role="alert" className="text-xs font-semibold text-red-700">
                  {errorEnvio}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPanelSoporteAbierto(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={enviando}
                  className="rounded-lg bg-[#003B8B] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#002c6a] disabled:opacity-60 cursor-pointer"
                >
                  {enviando ? 'Enviando solicitud…' : 'Enviar solicitud de verificación'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
};

export default VerificacionIdentidadCard;
