// Hook de Políticas de Seguridad de Acceso (ENT-M05-06)
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiClient } from "../api/client";

export interface CuentaBloqueada {
  id: string;
  idUsuario?: string;
  usuario: string;
  correo: string;
  motivo: string;
  fecha: string;
  bloqueadoHasta?: string;
}

export interface IntentoAcceso {
  id: number;
  fecha: string;
  usuario: string;
  ip: string;
  resultado: "Correcto" | "Fallido";
  motivo?: string | null;
}

export interface PoliticasSeguridad {
  maxIntentosFallidos: number;
  minutosBloqueo: number;
  minutosSesion: number;
}

interface RespuestaSeguridadApi {
  politicas: PoliticasSeguridad;
  cuentasBloqueadas: CuentaBloqueada[];
  intentosRecientes: IntentoAcceso[];
}

export const MAX_INTENTOS_DEFECTO = 5;
export const MINUTOS_BLOQUEO_DEFECTO = 30;
export const MINUTOS_SESION_DEFECTO = 60;

function formatearFecha(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("es-PE", { timeZone: "America/Lima" });
}

export function useSeguridadPolicies() {
  const [maxIntentos, setMaxIntentos] = useState(MAX_INTENTOS_DEFECTO);
  const [minutosBloqueo, setMinutosBloqueo] = useState(MINUTOS_BLOQUEO_DEFECTO);
  const [minutosSesion, setMinutosSesion] = useState(MINUTOS_SESION_DEFECTO);
  const [cuentasBloqueadas, setCuentasBloqueadas] = useState<CuentaBloqueada[]>([]);
  const [intentosRecientes, setIntentosRecientes] = useState<IntentoAcceso[]>([]);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");

  const cargar = useCallback(async () => {
    setCargando(true);
    setError("");
    try {
      const { data } = await apiClient.get<RespuestaSeguridadApi>("/api/v1/admin/seguridad");
      if (data?.politicas) {
        setMaxIntentos(data.politicas.maxIntentosFallidos);
        setMinutosBloqueo(data.politicas.minutosBloqueo);
        setMinutosSesion(data.politicas.minutosSesion);
      }
      setCuentasBloqueadas(
        (data?.cuentasBloqueadas ?? []).map((c) => ({
          ...c,
          fecha: formatearFecha(c.fecha),
        })),
      );
      setIntentosRecientes(
        (data?.intentosRecientes ?? []).map((i) => ({
          ...i,
          fecha: formatearFecha(i.fecha),
        })),
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudieron cargar las políticas y eventos de seguridad.",
      );
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const intentosFallidos = useMemo(
    () => intentosRecientes.filter((intento) => intento.resultado === "Fallido").length,
    [intentosRecientes],
  );

  async function guardarPoliticas(): Promise<PoliticasSeguridad | null> {
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      const { data } = await apiClient.put<PoliticasSeguridad>(
        "/api/v1/admin/seguridad/politicas",
        {
          maxIntentosFallidos: maxIntentos,
          minutosBloqueo,
          minutosSesion,
        },
      );
      setMaxIntentos(data.maxIntentosFallidos);
      setMinutosBloqueo(data.minutosBloqueo);
      setMinutosSesion(data.minutosSesion);
      setMensaje(
        `Políticas guardadas en base de datos: ${data.maxIntentosFallidos} intentos fallidos máximo, ${data.minutosBloqueo} min de bloqueo y ${data.minutosSesion} min de sesión.`,
      );
      return data;
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "No se pudieron guardar las políticas de seguridad.",
      );
      return null;
    } finally {
      setGuardando(false);
    }
  }

  async function desbloquearCuenta(id: string, justificacion: string) {
    const justificacionOk = justificacion.trim();
    if (justificacionOk.length < 5) {
      setError("Desbloqueo rechazado: la justificación forense debe tener al menos 5 caracteres.");
      return;
    }

    const cuenta = cuentasBloqueadas.find((item) => item.id === id);
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      await apiClient.post(`/api/v1/admin/seguridad/desbloquear/${encodeURIComponent(id)}`, {
        justificacion: justificacionOk,
      });
      setCuentasBloqueadas((actuales) => actuales.filter((item) => item.id !== id));
      setMensaje(
        `Cuenta de ${cuenta?.usuario ?? "usuario"} desbloqueada con justificación: "${justificacionOk}". Evento registrado en auditoría WORM.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No se pudo desbloquear la cuenta.");
    } finally {
      setGuardando(false);
    }
  }

  return {
    maxIntentos,
    setMaxIntentos,
    minutosBloqueo,
    setMinutosBloqueo,
    minutosSesion,
    setMinutosSesion,
    cuentasBloqueadas,
    desbloquearCuenta,
    intentosFallidos,
    intentosIniciales: intentosRecientes,
    cargando,
    guardando,
    error,
    recargar: cargar,
    guardarPoliticas,
    mensaje,
    setMensaje,
  };
}
