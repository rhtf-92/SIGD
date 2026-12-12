// Hook del Visor Forense de Logs Inmutables WORM (ENT-M05-04) — Conectado a PostgreSQL
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiClient } from "../api/client";

import type {
  RegistroAuditoria,
  ResultadoAuditoria,
} from "../types/auditoriaForense";

interface BitacoraFilaApi {
  id_auditoria: number | string;
  correlation_id?: string | null;
  usuario_id?: string | null;
  usuario_login?: string | null;
  usuario_nombre?: string | null;
  ip_origen?: string | null;
  user_agent?: string | null;
  esquema: string;
  tabla: string;
  operacion: string;
  datos_antes?: Record<string, unknown> | null;
  datos_despues?: Record<string, unknown> | null;
  creado_en: string;
}

function mapearModulo(esquema: string): string {
  const norm = (esquema || "").toLowerCase();
  if (norm === "sigd_tra" || norm === "sigd_rut") return "Expedientes";
  if (norm === "sigd_doc") return "Documentos";
  if (norm === "sigd_tes") return "Tesorería";
  if (norm === "sigd_auth") return "Autenticación";
  if (norm === "sigd_audit") return "Seguridad";
  if (norm === "sigd_org") return "Administración";
  return esquema || "Sistema";
}

function mapearResultado(fila: BitacoraFilaApi): ResultadoAuditoria {
  const op = (fila.operacion || "").toUpperCase();
  const payload = fila.datos_despues ?? fila.datos_antes ?? {};
  const status = typeof payload?.status === "number" ? payload.status : undefined;
  if (status !== undefined && status >= 500) return "Error";
  if (status === 401 || status === 403 || op.includes("DENEG") || op.includes("BLOQ")) {
    return "Denegado";
  }
  if (op.includes("ERROR") || op.includes("FALLO")) return "Error";
  return "Exitoso";
}

function mapearIdentificadorRegistro(fila: BitacoraFilaApi): string {
  const fuente = fila.datos_despues ?? fila.datos_antes ?? {};
  const candidato =
    fuente.codigo_expediente ??
    fuente.cut ??
    fuente.numero_documento ??
    fuente.numero_resolucion ??
    fuente.numero_borrador ??
    fuente.codigo ??
    fuente.usuario ??
    fuente.id_expediente ??
    fuente.expediente_id;
  if (typeof candidato === "string" && candidato.trim()) {
    return candidato.trim();
  }
  return `${fila.esquema}.${fila.tabla}`;
}

function formatearFechaLima(iso: string): string {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return iso;
  return new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(fecha);
}

function mapearFila(fila: BitacoraFilaApi): RegistroAuditoria {
  const op = (fila.operacion || "").toUpperCase();
  const accionVerbo =
    op === "INSERT"
      ? "Registró"
      : op === "UPDATE"
      ? "Actualizó"
      : op === "DELETE"
      ? "Eliminó"
      : fila.operacion;

  return {
    id: `AUD-${String(fila.id_auditoria).padStart(6, "0")}`,
    fecha: formatearFechaLima(fila.creado_en),
    usuario: fila.usuario_nombre || fila.usuario_login || "Sistema / Proceso Automático",
    rol: fila.usuario_login ? `@${fila.usuario_login}` : "Proceso institucional",
    area: fila.esquema || "sigd",
    accion: `${accionVerbo} en ${fila.tabla}`,
    modulo: mapearModulo(fila.esquema),
    registro: mapearIdentificadorRegistro(fila),
    resultado: mapearResultado(fila),
    ip: fila.ip_origen || "Interna",
    correlationId: fila.correlation_id ?? undefined,
    detallesTecnicos: {
      tabla: `${fila.esquema}.${fila.tabla}`,
      operacion: fila.operacion,
      userAgent: fila.user_agent ?? undefined,
      anterior: fila.datos_antes ?? null,
      nuevo: fila.datos_despues ?? null,
    },
  };
}

// Envoltorio para JSON.stringify de tipos desconocidos en el diff
export function serializar(valor: unknown): Record<string, unknown> {
  if (valor === null || typeof valor !== "object") return { valor };
  return valor as Record<string, unknown>;
}

export function useAuditLogs() {
  const [registros, setRegistros] = useState<RegistroAuditoria[]>([]);
  const [totalServidor, setTotalServidor] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [modulo, setModulo] = useState("Todos");
  const [resultado, setResultado] = useState<ResultadoAuditoria | "Todos">(
    "Todos",
  );
  const [seleccionado, setSeleccionado] =
    useState<RegistroAuditoria | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setErrorCarga(null);
    try {
      const { data } = await apiClient.get<{
        total?: number;
        registros?: BitacoraFilaApi[];
      }>("/api/v1/admin/auditoria/bitacora", {
        params: { limite: 100, offset: 0 },
      });
      const lista = Array.isArray(data?.registros) ? data.registros.map(mapearFila) : [];
      setRegistros(lista);
      setTotalServidor(typeof data?.total === "number" ? data.total : lista.length);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "No se pudo consultar la bitácora WORM en PostgreSQL.";
      setErrorCarga(msg);
      setRegistros([]);
      setTotalServidor(0);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const filtrados = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();

    return registros.filter((registro) => {
      const coincideTexto =
        texto === "" ||
        registro.usuario.toLowerCase().includes(texto) ||
        registro.accion.toLowerCase().includes(texto) ||
        registro.registro.toLowerCase().includes(texto) ||
        registro.id.toLowerCase().includes(texto) ||
        (registro.correlationId !== undefined &&
          registro.correlationId.toLowerCase().includes(texto));

      const coincideModulo = modulo === "Todos" || registro.modulo === modulo;
      const coincideResultado =
        resultado === "Todos" || registro.resultado === resultado;

      return coincideTexto && coincideModulo && coincideResultado;
    });
  }, [busqueda, modulo, resultado, registros]);

  const resumen = useMemo(
    () => ({
      exitosos: filtrados.filter((r) => r.resultado === "Exitoso").length,
      denegados: filtrados.filter((r) => r.resultado === "Denegado").length,
      errores: filtrados.filter((r) => r.resultado === "Error").length,
    }),
    [filtrados],
  );

  function exportarCsv() {
    const cabecera = [
      "ID",
      "Fecha",
      "Usuario",
      "Rol",
      "Área",
      "Acción",
      "Módulo",
      "Registro",
      "Resultado",
      "IP",
      "X-Correlation-ID",
    ];

    const filas = filtrados.map((registro) => [
      registro.id,
      registro.fecha,
      registro.usuario,
      registro.rol,
      registro.area,
      registro.accion,
      registro.modulo,
      registro.registro,
      registro.resultado,
      registro.ip,
      registro.correlationId ?? "",
    ]);

    const escapar = (valor: string) => `"${valor.replaceAll('"', '""')}"`;
    const csv = [cabecera, ...filas]
      .map((fila) => fila.map(escapar).join(","))
      .join("\n");

    // BOM UTF-8 para evitar caracteres corruptos en MS Excel (D3 del módulo)
    const blob = new Blob(["\uFEFF" + csv], {
      type: "text/csv;charset=utf-8;",
    });
    const enlace = document.createElement("a");
    enlace.href = URL.createObjectURL(blob);
    enlace.download = "auditoria-sigd.csv";
    enlace.click();
    URL.revokeObjectURL(enlace.href);
  }

  return {
    filtrados,
    resumen,
    totalServidor,
    cargando,
    errorCarga,
    recargar: cargar,
    busqueda,
    setBusqueda,
    modulo,
    setModulo,
    resultado,
    setResultado,
    seleccionado,
    setSeleccionado,
    exportarCsv,
  };
}