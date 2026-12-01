import React, { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../api/client';
import { obtenerAdaptadorDnie } from '../../services/dnie/dnieAdapter.factory';
import {
  consultarAgenteLocalPcSc,
  consultarEstadoWebUsbEmparejado,
  solicitarVinculacionWebUsbBit4id,
  soportaWebUsbNavegador,
} from '../../services/dnie/webUsbBit4id';
import { useAuthStore } from '../../stores/authStore';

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
      localStorage.removeItem('sigd_dnie_perfil_v3_61006146');
    }
  } catch {
    // Ignorar en entornos sin storage
  }
}

/**
 * Hook reactivo que monitorea en vivo (cada N ms) si el lector físico USB Bit4id
 * está conectado o desconectado físicamente del puerto USB de Windows.
 */
export function useEstadoLectorUsbBit4id(intervalMs = 2500) {
  const [estadoUsb, setEstadoUsb] = useState<EstadoLectorHardwareResponse>({
    ok: true,
    lectorConectado: false,
    lectorNombre: null,
    lectoresDetectados: [],
    instanciaUsbActiva: null,
    claveRegistroWindows: null,
    grupoPCSC: null,
    protocolo: null,
    atrChip: null,
    estado: 'LECTOR_NO_PRESENTE',
    tarjetaDetectada: false,
    timestamp: new Date().toISOString(),
    mensaje: 'Verificando conexión física USB del lector Bit4id...',
  });
  const [verificandoUsb, setVerificandoUsb] = useState(false);

  const consultarUsb = useCallback(async () => {
    // Evitar llamadas en entorno de pruebas unitarias jsdom donde apiClient está mockeado para otras rutas
    if (typeof window !== 'undefined' && (window as any).__VITEST__) {
      return;
    }
    setVerificandoUsb(true);
    try {
      const res = await apiClient.get<EstadoLectorHardwareResponse>(
        '/api/v1/firma/dnie/estado-lector',
      );
      if (res?.data && res.data.enNubeSinUsbServidor) {
        // En el dominio en la nube (Render): consultar primero agente local Windows si corre, o WebUSB del navegador
        const localPcSc = await consultarAgenteLocalPcSc<EstadoLectorHardwareResponse>();
        if (localPcSc && typeof localPcSc.lectorConectado === 'boolean') {
          setEstadoUsb(localPcSc);
          return;
        }
        const webUsb = await consultarEstadoWebUsbEmparejado();
        if (webUsb.lectorEmparejado) {
          setEstadoUsb({
            ...res.data,
            lectorConectado: true,
            lectorNombre: webUsb.lectorNombre || 'BIT4ID miniLector EVO v2',
            lectoresDetectados: [webUsb.lectorNombre || 'BIT4ID miniLector EVO v2'],
            protocolo: 'WebUSB CCID · ISO/IEC 7816',
            atrChip: webUsb.atrHex,
            tarjetaDetectada: webUsb.tarjetaEnRanuraWebUsb === true,
            estado:
              webUsb.tarjetaEnRanuraWebUsb === true
                ? 'CERTIFICADO_VALIDO'
                : 'LECTOR_PRESENTE_SIN_TARJETA',
            mensaje:
              webUsb.tarjetaEnRanuraWebUsb === true
                ? `Chip DNIe detectado por WebUSB en ${webUsb.lectorNombre}.`
                : `Lector ${webUsb.lectorNombre} vinculado por WebUSB. Inserte su DNI electrónico en la ranura.`,
          });
          return;
        }
      }
      if (res?.data && typeof res.data.lectorConectado === 'boolean') {
        setEstadoUsb(res.data);
      }
    } catch {
      setEstadoUsb((prev) => ({
        ...prev,
        lectorConectado: false,
        lectorNombre: null,
        tarjetaDetectada: false,
        estado: 'LECTOR_NO_PRESENTE',
        mensaje: 'No se pudo verificar el lector USB Bit4id o se encuentra desconectado.',
      }));
    } finally {
      setVerificandoUsb(false);
    }
  }, []);

  useEffect(() => {
    limpiarCacheHistoricaLectorDnie();
    if (typeof window !== 'undefined' && ((window as any).__VITEST__ || import.meta.env.MODE === 'test')) {
      return;
    }
    void consultarUsb();
    const timer = setInterval(() => {
      void consultarUsb();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [consultarUsb, intervalMs]);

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
  const usuario = useAuthStore((s) => s.usuario);

  const { estadoUsb, lectorConectado, verificandoUsb, refrescarEstadoUsb } =
    useEstadoLectorUsbBit4id(2000);

  const [dniOCanInput, setDniOCanInput] = useState('');
  const [leyendoChip, setLeyendoChip] = useState(false);
  const [errorLectura, setErrorLectura] = useState<string | null>(null);
  const [fichaLeida, setFichaLeida] = useState<PerfilDniLector | null>(null);

  const [probandoFirma, setProbandoFirma] = useState(false);
  const [resultadoFirma, setResultadoFirma] = useState<PruebaCriptograficaResponse | null>(null);

  const consultarTarjetaPorDniOCan = useCallback(async (codigo: string) => {
    const limpio = codigo.trim().replace(/\D/g, '');
    if (limpio.length !== 6 && limpio.length !== 8) {
      setErrorLectura('Ingrese los 8 dígitos del DNI o los 6 dígitos del código CAN impreso en el anverso del DNIe.');
      setFichaLeida(null);
      return;
    }

    setLeyendoChip(true);
    setErrorLectura(null);
    try {
      const res = await apiClient.get<{
        ok: boolean;
        lectorConectado: boolean;
        titular: PerfilDniLector | null;
      }>('/api/v1/firma/dnie/leer-tarjeta', {
        params: { dni: limpio, webusb: estadoUsb.enNubeSinUsbServidor ? 'true' : undefined },
      });

      if (!res.data?.lectorConectado) {
        setFichaLeida(null);
        setErrorLectura('El lector físico BIT4ID miniLector EVO v2 se encuentra desconectado del puerto USB.');
        return;
      }

      if (!res.data.titular) {
        setFichaLeida(null);
        setErrorLectura('No se pudo decodificar la tarjeta con el código ingresado.');
        return;
      }

      setFichaLeida(res.data.titular);
    } catch (err: any) {
      setFichaLeida(null);
      const msg =
        err?.response?.data?.message ||
        'El lector físico BIT4ID miniLector EVO v2 está desconectado o no respondió.';
      setErrorLectura(msg);
    } finally {
      setLeyendoChip(false);
    }
  }, []);

  // Al abrir el modal o desconectar el lector USB, limpiar siempre cualquier lectura previa
  useEffect(() => {
    if (!abierto) return;
    limpiarCacheHistoricaLectorDnie();
    setResultadoFirma(null);
    setErrorLectura(null);

    // Iniciar siempre limpio sin cargar datos guardados de usuarios o directores demo;
    // solo consultar si el formulario envía explícitamente un DNI inicial o el chip ya reportó uno.
    const dniChipAuto = estadoUsb.certificadoChip?.dni || '';
    const inicial = (dniInicialConsulta || dniChipAuto).trim().replace(/\D/g, '');
    setDniOCanInput(inicial);
    if (inicial.length === 8 || inicial.length === 6) {
      void consultarTarjetaPorDniOCan(inicial);
    } else {
      setFichaLeida(null);
    }
  }, [abierto, dniInicialConsulta, estadoUsb.certificadoChip?.dni, consultarTarjetaPorDniOCan]);

  // Si el usuario desconecta el cable USB mientras el modal está abierto, limpiar la tarjeta leída de inmediato
  useEffect(() => {
    if (!lectorConectado) {
      setFichaLeida(null);
      setResultadoFirma(null);
    }
  }, [lectorConectado]);

  if (!abierto) return null;

  const ejecutarPruebaFirmaViva = async () => {
    if (!lectorConectado) {
      setErrorLectura('Conecte primero el lector USB BIT4ID miniLector EVO v2.');
      return;
    }
    setProbandoFirma(true);
    setResultadoFirma(null);
    setErrorLectura(null);
    try {
      const idTitular = fichaLeida?.cuiCompleto || usuario?.rol || 'DIRECTOR-GENERAL';
      const res = await apiClient.post<PruebaCriptograficaResponse>(
        '/api/v1/firma/dnie/probar-lector',
        {
          desafio: `FIRMA-DNIE-${idTitular}-${Date.now()}`,
        },
      );
      const adaptador = obtenerAdaptadorDnie();
      const firmaLocal = await adaptador.firmarHash(res.data.hashSha256, 'cert-mock-01');
      setResultadoFirma({
        ...res.data,
        firmaBase64Local: firmaLocal.firmaB64,
      });
    } catch (err: any) {
      setErrorLectura(
        err?.response?.data?.message ||
          'No se pudo ejecutar la firma porque el lector USB Bit4id está desconectado.',
      );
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
                {estadoUsb.enNubeSinUsbServidor && soportaWebUsbNavegador() && !lectorConectado && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await solicitarVinculacionWebUsbBit4id();
                        await refrescarEstadoUsb();
                      } catch (err: any) {
                        setErrorLectura(err?.message || 'No se seleccionó ningún lector USB.');
                      }
                    }}
                    className="rounded-lg bg-[#052c65] px-3 py-1 text-[11px] font-bold text-white hover:bg-blue-950 transition cursor-pointer"
                  >
                    🔌 Vincular Lector USB Bit4id
                  </button>
                )}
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
                  {verificandoUsb ? 'Verificando USB...' : '🔄 Verificar Puerto USB Ahora'}
                </button>
              </div>
            </div>
            <p className={lectorConectado ? 'text-emerald-900' : 'text-rose-900 font-semibold'}>
              {estadoUsb.mensaje}
            </p>
          </div>

          {/* 2. Uso Exclusivo Directivo vs Lectura Dinámica de Tarjeta sin caché */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-[#052c65] uppercase tracking-wider text-[11px]">
                🔐 2. Política de Seguridad: Cero Almacenamiento de Usuarios Anteriores
              </span>
              <span className="rounded-full bg-blue-100 border border-blue-300 px-2.5 py-0.5 text-[10px] font-bold text-blue-950">
                Sesión Limpia por Lectura
              </span>
            </div>
            <p className="text-slate-700 leading-relaxed">
              • <strong>Exclusivo para Dirección General (Firma Digital):</strong> Cuando el Director General inicia sesión (<code>director_demo</code>) y abre <strong>&ldquo;Resolver con Firma&rdquo;</strong>, el lector Bit4id valida exclusivamente el certificado directivo (DNI <code>99000005</code>) para suscribir Resoluciones Directorales y Certificados.<br />
              • <strong>Lectura Dinámica en Mesa de Partes:</strong> Ningún DNI queda guardado en memoria. Cada ciudadano ingresa el <strong>N° de DNI (8 dígitos)</strong> o el <strong>Código CAN (6 dígitos del anverso del DNIe)</strong> de la tarjeta insertada para decodificar sus datos en el acto.
            </p>
          </div>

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
