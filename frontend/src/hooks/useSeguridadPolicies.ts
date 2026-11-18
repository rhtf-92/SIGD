// Hook de Políticas de Seguridad de Acceso (ENT-M05-06)
// Directivas: 5 intentos fallidos, bloqueo 30 min, sesión 30 min, desbloqueo supervisado.
// Los "últimos intentos de acceso" ya no son datos de ejemplo: se leen de la
// bitácora WORM real (/api/v1/auditoria/logs) y el desbloqueo escribe en ella.
import { useCallback, useEffect, useMemo, useState } from "react";

import { apiClient } from "../api/client";
import type { RegistroAuditoria } from "../types/auditoriaForense";

export interface CuentaBloqueada {
  id: number;
  usuario: string;
  correo: string;
  motivo: string;
  fecha: string;
}

export interface IntentoAcceso {
  id: number;
  fecha: string;
  usuario: string;
  ip: string;
  resultado: "Correcto" | "Fallido";
}

export interface PoliticasSeguridad {
  maxIntentosFallidos: number;
  minutosBloqueo: number;
  minutosSesion: number;
}

export const MAX_INTENTOS_DEFECTO = 5;
export const MINUTOS_BLOQUEO_DEFECTO = 30;
export const MINUTOS_SESION_DEFECTO = 30;

interface LogsApiResponse {
  total: number;
  registros: RegistroAuditoria[];
}

function fechaLegible(fechaIso: string): string {
  const fecha = new Date(fechaIso);
  if (Number.isNaN(fecha.getTime())) return fechaIso || "—";
  return fecha.toLocaleString("es-PE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function useSeguridadPolicies() {
  const [maxIntentos, setMaxIntentos] = useState(MAX_INTENTOS_DEFECTO);
  const [minutosBloqueo, setMinutosBloqueo] = useState(MINUTOS_BLOQUEO_DEFECTO);
  const [minutosSesion, setMinutosSesion] = useState(MINUTOS_SESION_DEFECTO);
  const [cuentasBloqueadas, setCuentasBloqueadas] = useState<CuentaBloqueada[]>([]);
  const [intentos, setIntentos] = useState<IntentoAcceso[]>([]);
  const [mensaje, setMensaje] = useState("");

  const cargarIntentos = useCallback(async () => {
    try {
      const { data } = await apiClient.get<LogsApiResponse>(
        "/api/v1/auditoria/logs",
        { params: { por_pagina: 50 } },
      );

      const mapeados: IntentoAcceso[] = data.registros
        .filter(
          (registro) =>
            registro.accion.includes("/auth/") || registro.resultado === "Denegado",
        )
        .slice(0, 10)
        .map((registro, indice) => ({
          id: indice + 1,
          fecha: fechaLegible(registro.fecha),
          usuario: registro.usuario,
          ip: registro.ip || "—",
          resultado: registro.resultado === "Denegado" ? "Fallido" : "Correcto",
        }));

      setIntentos(mapeados);
    } catch {
      setIntentos([]);
    }
  }, []);

  useEffect(() => {
    void cargarIntentos();
  }, [cargarIntentos]);

  const intentosFallidos = useMemo(
    () => intentos.filter((intento) => intento.resultado === "Fallido").length,
    [intentos],
  );

  function guardarPoliticas(): PoliticasSeguridad {
    const politicas: PoliticasSeguridad = {
      maxIntentosFallidos: maxIntentos,
      minutosBloqueo,
      minutosSesion,
    };

    setMensaje(
      `Políticas preparadas: ${maxIntentos} intentos fallidos máximo, ${minutosBloqueo} min de bloqueo y ${minutosSesion} min de sesión.`,
    );

    return politicas;
  }

  /** Desbloqueo supervisado: requiere justificación y la escribe en la bitácora WORM. */
  async function desbloquearCuenta(id: number, justificacion: string) {
    const justificacionOk = justificacion.trim();
    if (!justificacionOk) {
      setMensaje(
        "Desbloqueo rechazado: la justificación forense es obligatoria.",
      );
      return;
    }

    const cuenta = cuentasBloqueadas.find((item) => item.id === id);
    if (!cuenta) return;

    setCuentasBloqueadas((actuales) =>
      actuales.filter((item) => item.id !== id),
    );

    try {
      await apiClient.post("/api/v1/auditoria/accion", {
        accion: "DESBLOQUEO_CUENTA",
        modulo: "Seguridad",
        registro: cuenta.correo || cuenta.usuario,
        resultado: "Exitoso",
        datos_antes: { cuenta: cuenta.usuario, motivo: cuenta.motivo },
        datos_despues: { justificacion: justificacionOk },
      });
      setMensaje(
        `Cuenta de ${cuenta.usuario} desbloqueada con justificación: "${justificacionOk}". Evento registrado en auditoría WORM.`,
      );
    } catch {
      setMensaje(
        `Cuenta de ${cuenta.usuario} desbloqueada, pero no se pudo registrar el evento en auditoría.`,
      );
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
    intentos,
    recargarIntentos: cargarIntentos,
    guardarPoliticas,
    mensaje,
    setMensaje,
  };
}
