import React, { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../api/client';

export interface PerfilDniLector {
  dni: string;
  digitoVerificador: string;
  cuiCompleto: string;
  nombres: string;
  apellidoPaterno: string;
  apellidoMaterno: string;
  fechaNacimiento: string;
  sexo: string;
  estadoCivil: string;
  nacionalidad: string;
  fechaEmision: string;
  fechaCaducidad: string;
  numeroTarjeta: string;
  can: string;
  ubigeoNacimiento: string;
  departamento: string;
  provincia: string;
  distrito: string;
  direccion: string;
  direccionCompleta: string;
  grupoVotacion: string;
  mrzLinea1: string;
  mrzLinea2: string;
  mrzLinea3: string;
  correo: string;
  celular: string;
  rolInstitucional?: string;
  encontradoEnPadron?: boolean;
}

export interface EstadoLectorHardwareResponse {
  ok: boolean;
  enNubeSinUsbServidor?: boolean;
  integracionPendiente?: boolean;
  lectorConectado: boolean;
  lectorNombre: string | null;
  lectoresDetectados: string[];
  instanciaUsbActiva?: string | null;
  claveRegistroWindows: string | null;
  grupoPCSC: string | null;
  protocolo: string | null;
  atrChip: string | null;
  estado: string;
  estadoRanura?: string;
  tarjetaDetectada: boolean;
  tarjetaMalInsertada?: boolean;
  escritorioWindows?: string | null;
  escritorioInteractivoVisible?: boolean;
  certificadoChip?: {
    dni: string;
    nombreCompleto: string;
    issuer: string;
    serialNumber: string;
    thumbprint: string;
    validFrom: string;
    validTo: string;
    esVigente: boolean;
  } | null;
  datosTarjetaDnie?: PerfilDniLector;
  timestamp: string;
  mensaje: string;
}

interface PruebaCriptograficaResponse {
  ok: boolean;
  lectorNombre: string;
  instanciaUsbActiva?: string | null;
  desafio: string;
  hashSha256: string;
  algoritmo: string;
  autoridadCertificadora: string;
  thumbprintCa: string;
  estadoVerificacion: string;
  fechaPrueba: string;
  firmaBase64Local?: string;
}

/**
 * Limpia cualquier caché histórica de localStorage para garantizar que NUNCA
 * quede almacenado un usuario anterior entre lecturas.
 */
export function limpiarCacheHistoricaLectorDnie(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('sigd_dnie_perfil_activo');
      for (const clave of Object.keys(localStorage)) {
        if (clave.startsWith('sigd_dnie_perfil_')) {
          localStorage.removeItem(clave);
        }
      }
    }
  } catch {
    // Ignorar en entornos sin storage
  }
}

/**
 * Hook reactivo que consulta el estado del lector DNIe únicamente para personal institucional autenticado.
 */
export function useEstadoLectorUsbBit4id(intervalMs = 2500, enabled = true) {
  const [estadoUsb, setEstadoUsb] = useState<EstadoLectorHardwareResponse>({
    ok: true,
    integracionPendiente: true,
    lectorConectado: false,
    lectorNombre: null,
    lectoresDetectados: [],
    instanciaUsbActiva: null,
    claveRegistroWindows: null,
    grupoPCSC: null,
    protocolo: null,
    atrChip: null,
    estado: 'INTEGRACION_PENDIENTE',
    tarjetaDetectada: false,
    timestamp: new Date().toISOString(),
    mensaje: 'Verificando controlador nativo PC/SC de Windows y lector USB...',
  });
  const [verificandoUsb, setVerificandoUsb] = useState(false);

  const consultarUsb = useCallback(async () => {
    if (!enabled) return;
    // Evitar llamadas en entorno de pruebas unitarias jsdom donde apiClient está mockeado para otras rutas
    if (typeof window !== 'undefined' && ((window as any).__VITEST__ || import.meta.env.MODE === 'test')) {
      return;
    }
    setVerificandoUsb(true);
    try {
      const res = await apiClient.get<EstadoLectorHardwareResponse>(
        '/api/v1/firma/dnie/estado-lector',
      );
      if (res?.data && typeof res.data.lectorConectado === 'boolean') {
        setEstadoUsb(res.data);
      }
    } catch {
      setEstadoUsb((prev) => ({
        ...prev,
        integracionPendiente: true,
        lectorConectado: false,
        lectorNombre: null,
        tarjetaDetectada: false,
        estado: 'INTEGRACION_PENDIENTE',
        mensaje: 'No se pudo consultar el servicio local PC/SC del lector DNIe.',
      }));
    } finally {
      setVerificandoUsb(false);
    }
  }, [enabled]);

  useEffect(() => {
    limpiarCacheHistoricaLectorDnie();
    if (!enabled) return;
    if (typeof window !== 'undefined' && ((window as any).__VITEST__ || import.meta.env.MODE === 'test')) {
      return;
    }
    void consultarUsb();
    const timer = setInterval(() => {
      void consultarUsb();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [consultarUsb, intervalMs, enabled]);

  return {
    estadoUsb,
    lectorConectado: estadoUsb.lectorConectado,
    verificandoUsb,
    refrescarEstadoUsb: consultarUsb,
  };
}

interface LectorDnieBit4idModalProps {
  abierto: boolean;
  onCerrar: () => void;
  dniInicialConsulta?: string;
  onAplicarDatosEnFormulario?: (perfil: PerfilDniLector) => void;
}

export const LectorDnieBit4idModal: React.FC<LectorDnieBit4idModalProps> = ({
  abierto,
  onCerrar,
  dniInicialConsulta = '',
  onAplicarDatosEnFormulario,
}) => {
  const { estadoUsb, lectorConectado, verificandoUsb, refrescarEstadoUsb } =
    useEstadoLectorUsbBit4id(2000, abierto);

  const [dniOCanInput, setDniOCanInput] = useState('');
  const [leyendoChip, setLeyendoChip] = useState(false);
  const [errorLectura, setErrorLectura] = useState<string | null>(null);
  const [fichaLeida, setFichaLeida] = useState<PerfilDniLector | null>(null);

  const [probandoFirma, setProbandoFirma] = useState(false);
  const [resultadoFirma, setResultadoFirma] = useState<PruebaCriptograficaResponse | null>(null);

  const consultarTarjetaPorDniOCan = useCallback(async (codigo: string) => {
    const limpio = codigo.trim().replace(/\D/g, '');
    if (limpio.length > 0 && limpio.length !== 6 && limpio.length !== 8) {
      setErrorLectura('Si ingresa un filtro opcional, debe tener 8 dígitos (DNI) o 6 dígitos (CAN).');
      setFichaLeida(null);
      return;
    }

    setLeyendoChip(true);
    setErrorLectura(null);
    try {
      const res = await apiClient.get<{
        ok: boolean;
        lectorConectado: boolean;
        tarjetaDetectada?: boolean;
        titular: PerfilDniLector | null;
        mensaje?: string;
      }>('/api/v1/firma/dnie/leer-tarjeta', {
        params: limpio ? { dni: limpio } : undefined,
      });

      if (!res.data?.lectorConectado) {
        setFichaLeida(null);
        setErrorLectura(res.data?.mensaje || 'No se detectó el lector USB físico en esta estación Windows.');
        return;
      }

      if (!res.data.titular) {
        setFichaLeida(null);
        setErrorLectura(
          res.data?.mensaje ||
            'No se encontró un certificado DNIe legible en la ranura del lector. Verifique que la tarjeta esté bien insertada.',
        );
        return;
      }

      setFichaLeida(res.data.titular);
    } catch (err: any) {
      setFichaLeida(null);
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'No se pudo leer el certificado del chip DNIe mediante PC/SC Windows.';
      setErrorLectura(msg);
    } finally {
      setLeyendoChip(false);
    }
  }, []);

  // Al abrir el modal, limpiar cualquier lectura previa
  useEffect(() => {
    if (!abierto) return;
    limpiarCacheHistoricaLectorDnie();
    setResultadoFirma(null);
    setErrorLectura(null);
    const inicial = dniInicialConsulta.trim().replace(/\D/g, '');
    setDniOCanInput(inicial);
    setFichaLeida(null);
  }, [abierto, dniInicialConsulta]);

  // Si el lector no está conectado, limpiar ficha
  useEffect(() => {
    if (!lectorConectado) {
      setFichaLeida(null);
      setResultadoFirma(null);
    }
  }, [lectorConectado]);

  if (!abierto) return null;

  const ejecutarPruebaFirmaViva = async () => {
    setProbandoFirma(true);
    setErrorLectura(null);
    setResultadoFirma(null);
    try {
      const res = await apiClient.post<PruebaCriptograficaResponse>(
        '/api/v1/firma/dnie/prueba-criptografica',
        {
          thumbprint: estadoUsb.certificadoChip?.thumbprint || undefined,
        },
        { timeout: 120000 },
      );

      if (res.data?.ok) {
        setResultadoFirma(res.data);
      } else {
        setErrorLectura('El chip DNIe no devolvió una firma criptográfica válida.');
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'No se pudo completar la prueba criptográfica con Windows SmartCard KSP.';
      setErrorLectura(msg);
    } finally {
      setProbandoFirma(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Centro de Control en Vivo del Lector DNIe Bit4id"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/70 backdrop-blur-xs p-3 sm:p-4"
    >
      <div className="w-full max-w-3xl rounded-2xl border-2 border-[#052c65] bg-white shadow-2xl overflow-hidden text-slate-900">
        {/* Cinta Tricolor Superior */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#052c65] via-[#d60d70] to-[#eab308]" />

        {/* Cabecera Dinámica según estado físico real del cable USB */}
        <div
          className={`px-5 py-4 text-white flex items-center justify-between gap-3 ${
            lectorConectado
              ? 'bg-gradient-to-r from-[#042454] to-[#00559e]'
              : 'bg-gradient-to-r from-slate-800 to-rose-950'
          }`}
        >
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 border border-white/25 text-2xl">
              {lectorConectado ? '💳' : '🔌'}
            </span>
            <div>
              <div className="flex items-center gap-2">
                {lectorConectado ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/20 border border-emerald-300/40 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-200">
                    <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                    Conectado en Puerto USB ({estadoUsb.instanciaUsbActiva || 'VID_25DD&PID_3111'})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/30 border border-rose-300/50 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-rose-200">
                    <span className="h-2 w-2 rounded-full bg-rose-400" />
                    Lector USB Desconectado Físicamente
                  </span>
                )}
              </div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight mt-0.5">
                {lectorConectado
                  ? `Lector Físico Activo: ${estadoUsb.lectorNombre || 'BIT4ID miniLector EVO v2 0'}`
                  : 'Lector DNIe No Detectado en Puerto USB'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20 transition cursor-pointer"
          >
            ✕ Cerrar
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[84vh] overflow-y-auto text-xs">
          {/* 1. Estado Físico Real del Bus USB (Se actualiza automáticamente cada 2 segundos) */}
          <div
            className={`rounded-xl border p-3.5 space-y-2 ${
              lectorConectado
                ? 'border-emerald-300 bg-emerald-50/70'
                : 'border-rose-300 bg-rose-50/80'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`font-extrabold uppercase tracking-wider text-[11px] ${
                  lectorConectado ? 'text-emerald-950' : 'text-rose-950'
                }`}
              >
                {lectorConectado
                  ? '✓ 1. Hardware USB Conectado (Monitoreo PnP en Tiempo Real)'
                  : '⚠️ 1. Lector USB Desconectado — Conecte el cable USB de su Bit4id miniLECTOR'}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={verificandoUsb}
                  onClick={() => void refrescarEstadoUsb()}
                  className={`rounded-lg px-3 py-1 text-[11px] font-bold text-white transition cursor-pointer disabled:opacity-50 ${
                    lectorConectado
                      ? 'bg-emerald-700 hover:bg-emerald-800'
                      : 'bg-rose-700 hover:bg-rose-800'
                  }`}
                >
                  {verificandoUsb ? 'Verificando estado...' : '🔄 Consultar Estado Integración'}
                </button>
              </div>
            </div>
            <p className={lectorConectado ? 'text-emerald-900' : 'text-rose-900 font-semibold'}>
              {estadoUsb.mensaje}
            </p>
          </div>

          {/* 2. Estado de integración del lector DNIe */}
          {estadoUsb.integracionPendiente ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-amber-950 uppercase tracking-wider text-[11px]">
                  Integración Física DNIe Pendiente
                </span>
                <span className="rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 text-[10px] font-bold text-amber-950">
                  Hardware no integrado
                </span>
              </div>
              <p className="text-amber-900 leading-relaxed">
                No se pudo enlazar con el lector PC/SC de Windows. Verifique que el servicio backend local esté activo en Windows.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-emerald-950 uppercase tracking-wider text-[11px]">
                  Motor Nativo Windows PC/SC + SmartCard KSP Activo
                </span>
                <span className="rounded-full bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 text-[10px] font-bold text-emerald-950">
                  Sin intermediarios externos
                </span>
              </div>
              <p className="text-emerald-950 leading-relaxed">
                SIGD se conecta directamente a través de WinSCard (`winscard.dll`) y{' '}
                <strong>Microsoft Smart Card Key Storage Provider</strong>. El PIN se solicita únicamente en el diálogo nativo seguro de Windows.
              </p>
              {estadoUsb.escritorioInteractivoVisible === false && (
                <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-950">
                  <strong>Atención:</strong> El servidor SIGD actual corre en un escritorio aislado (
                  <code>{estadoUsb.escritorioWindows ?? 'no-interactivo'}</code>) y no podrá mostrar la ventana de PIN en pantalla.
                  Inícielo desde su propia ventana PowerShell con <code>npm --prefix backend run lab:start</code>.
                </div>
              )}
            </div>
          )}

          {/* 3. Lectura Dinámica de Tarjeta DNIe en Ranura */}
          <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 space-y-3">
            <label className="block font-extrabold text-slate-900 uppercase tracking-wider text-[11px]">
              🪪 3. Leer Tarjeta DNIe Insertada en el Lector (Por N° de DNI o Código CAN de 6 dígitos)
            </label>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={8}
                disabled={!lectorConectado}
                value={dniOCanInput}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, '').slice(0, 8);
                  setDniOCanInput(val);
                  // Al cambiar un solo dígito, limpiar inmediatamente el titular anterior
                  setFichaLeida(null);
                  setErrorLectura(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void consultarTarjetaPorDniOCan(dniOCanInput);
                  }
                }}
                placeholder={
                  lectorConectado
                    ? 'Ingrese el DNI (8 dígitos) o CAN (6 dígitos, ej. 227434) de la tarjeta...'
                    : 'Conecte primero el lector USB Bit4id para habilitar la lectura...'
                }
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm font-bold text-slate-900 disabled:bg-slate-200 disabled:cursor-not-allowed"
              />
              <button
                type="button"
                disabled={!lectorConectado || leyendoChip}
                onClick={() => void consultarTarjetaPorDniOCan(dniOCanInput)}
                className="rounded-xl bg-[#052c65] px-4 py-2 text-xs font-extrabold text-white hover:bg-blue-950 transition cursor-pointer disabled:opacity-50 shrink-0"
              >
                {leyendoChip ? 'Leyendo chip...' : '💳 Leer Chip en Lector Bit4id'}
              </button>
              {fichaLeida && (
                <button
                  type="button"
                  onClick={() => {
                    setDniOCanInput('');
                    setFichaLeida(null);
                    setErrorLectura(null);
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer shrink-0"
                >
                  Limpiar
                </button>
              )}
            </div>

            {errorLectura && (
              <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-rose-900 font-bold">
                ⚠️ {errorLectura}
              </div>
            )}

            {/* Ficha del Chip Leído */}
            {lectorConectado && fichaLeida && (
              <div className="rounded-2xl border-2 border-[#052c65] bg-white p-4 space-y-3 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                  <div>
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 block">
                      ✓ TARJETA DNIe LEÍDA DESDE {estadoUsb.lectorNombre || 'BIT4ID miniLector EVO v2 0'}
                    </span>
                    <h4 className="text-sm font-black text-[#052c65]">
                      {fichaLeida.encontradoEnPadron
                        ? `${fichaLeida.apellidoPaterno} ${fichaLeida.apellidoMaterno}, ${fichaLeida.nombres}`
                        : `DNI ${fichaLeida.dni} (CUI Verificado ${fichaLeida.cuiCompleto} — Nuevo Titular)`}
                    </h4>
                  </div>
                  <span className="font-mono text-sm font-black text-[#052c65] bg-amber-100 border border-amber-300 px-2.5 py-0.5 rounded-lg">
                    CUI: {fichaLeida.cuiCompleto}
                  </span>
                </div>

                {fichaLeida.encontradoEnPadron ? (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="rounded-lg bg-slate-50 p-2 border border-slate-200">
                        <span className="text-[9.5px] font-bold uppercase text-slate-400 block">Primer Apellido</span>
                        <span className="font-black text-slate-900">{fichaLeida.apellidoPaterno}</span>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2 border border-slate-200">
                        <span className="text-[9.5px] font-bold uppercase text-slate-400 block">Segundo Apellido</span>
                        <span className="font-black text-slate-900">{fichaLeida.apellidoMaterno}</span>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2 border border-slate-200 sm:col-span-2">
                        <span className="text-[9.5px] font-bold uppercase text-slate-400 block">Prenombres</span>
                        <span className="font-black text-[#052c65]">{fichaLeida.nombres}</span>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2 border border-slate-200">
                        <span className="text-[9.5px] font-bold uppercase text-slate-400 block">N° Tarjeta / CAN</span>
                        <span className="font-mono font-bold text-emerald-800">
                          {fichaLeida.numeroTarjeta} · CAN {fichaLeida.can}
                        </span>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2 border border-slate-200">
                        <span className="text-[9.5px] font-bold uppercase text-slate-400 block">Nacimiento / Sexo</span>
                        <span className="font-mono font-bold text-slate-800">
                          {fichaLeida.fechaNacimiento} · {fichaLeida.sexo} ({fichaLeida.estadoCivil})
                        </span>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2 border border-slate-200 sm:col-span-2">
                        <span className="text-[9.5px] font-bold uppercase text-slate-400 block">Dirección Registrada</span>
                        <span className="font-bold text-slate-800">{fichaLeida.direccionCompleta}</span>
                      </div>
                    </div>

                    <div className="rounded-xl bg-slate-900 text-emerald-300 p-2.5 font-mono text-[11px] tracking-widest leading-snug">
                      <div>{fichaLeida.mrzLinea1}</div>
                      <div>{fichaLeida.mrzLinea2}</div>
                      <div>{fichaLeida.mrzLinea3}</div>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
                    ✓ Se verificó el CUI oficial <strong>{fichaLeida.cuiCompleto}</strong> en el lector Bit4id. Como este DNI aún no registra trámites previos en el padrón del instituto, al cargarlo en el formulario se mantendrán los campos de Nombres y Apellidos limpios para que ingrese los datos exactos del nuevo solicitante sin mezclar con usuarios anteriores.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 4. Prueba de Firma Criptográfica Exclusiva (Director General / Lector Activo) */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-extrabold text-indigo-950 uppercase tracking-wider text-[11px] block">
                  ✍️ 4. Prueba de Firma Criptográfica X.509 (RSA-2048 + SHA-256)
                </span>
                <span className="text-[11px] text-indigo-800">
                  Exige que el lector físico BIT4ID miniLector EVO v2 esté conectado al puerto USB.
                </span>
              </div>
              <button
                type="button"
                disabled={!lectorConectado || probandoFirma}
                onClick={() => void ejecutarPruebaFirmaViva()}
                className="rounded-xl bg-indigo-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-800 transition shadow-xs cursor-pointer disabled:opacity-50"
              >
                {probandoFirma ? 'Firmando en chip...' : '✍️ Probar Firma Criptográfica Ahora'}
              </button>
            </div>

            {resultadoFirma && lectorConectado && (
              <div className="rounded-lg bg-white border border-indigo-200 p-2.5 font-mono text-[10.5px] space-y-1 text-slate-800">
                <div className="flex items-center justify-between text-emerald-800 font-bold border-b border-slate-100 pb-1">
                  <span>✓ {resultadoFirma.estadoVerificacion}</span>
                  <span>{resultadoFirma.algoritmo}</span>
                </div>
                <div>
                  <span className="text-slate-400">Hardware USB:</span>{' '}
                  <strong>{resultadoFirma.lectorNombre} ({resultadoFirma.instanciaUsbActiva})</strong>
                </div>
                <div className="truncate">
                  <span className="text-slate-400">Hash SHA-256 Firmado:</span>{' '}
                  <span className="text-indigo-900">{resultadoFirma.hashSha256}</span>
                </div>
              </div>
            )}
          </div>

          {/* Botones de Acción */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onCerrar}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
            >
              Cerrar
            </button>
            {onAplicarDatosEnFormulario && fichaLeida && lectorConectado && (
              <button
                type="button"
                onClick={() => {
                  onAplicarDatosEnFormulario(fichaLeida);
                  onCerrar();
                }}
                className="rounded-xl bg-[#052c65] px-5 py-2 text-xs font-extrabold text-white hover:bg-blue-950 transition shadow-sm cursor-pointer"
              >
                💳 Usar DNI {fichaLeida.cuiCompleto} en el Formulario
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default LectorDnieBit4idModal;
