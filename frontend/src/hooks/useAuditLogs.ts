// Hook del Visor Forense de Logs Inmutables WORM (ENT-M05-04)
import { useCallback, useEffect, useMemo, useState } from "react";

import { apiClient } from "../api/client";
import type {
  RegistroAuditoria,
  ResultadoAuditoria,
} from "../types/auditoriaForense";

interface RegistroBitacoraApi {
  id_auditoria: string;
  correlation_id?: string | null;
  usuario_id?: string | null;
  nombre_usuario?: string | null;
  usuario?: string | null;
  rol?: string | null;
  area?: string | null;
  ip_origen?: string | null;
  user_agent?: string | null;
  esquema: string;
  tabla: string;
  operacion: string;
  datos_antes?: Record<string, unknown> | null;
  datos_despues?: Record<string, unknown> | null;
  creado_en: string;
}

interface RespuestaBitacoraApi {
  total: number;
  registros: RegistroBitacoraApi[];
}

// Envoltorio para JSON.stringify de tipos desconocidos en el diff
export function serializar(valor: unknown): Record<string, unknown> {
  if (valor === null || typeof valor !== "object") return { valor };
  return valor as Record<string, unknown>;
}

function mapearModulo(esquema: string, tabla: string): string {
  switch (esquema) {
    case "sigd_tra":
    case "sigd_rut":
      return "Expedientes";
    case "sigd_doc":
      return "Documentos";
    case "sigd_tes":
      return "Tesorería";
    case "sigd_auth":
      return tabla === "bloqueo_cuenta" || tabla === "politica_seguridad"
        ? "Seguridad"
        : "Autenticación";
    case "sigd_org":
    case "sigd_tupa":
      return "Administración";
    default:
      return "Administración";
  }
}

function mapearAccion(fila: RegistroBitacoraApi): string {
  const verbo =
    fila.operacion === "INSERT"
      ? "Creó"
      : fila.operacion === "UPDATE"
        ? "Actualizó"
        : "Eliminó";
  return `${verbo} registro en ${fila.esquema}.${fila.tabla}`;
}

function mapearRegistroRecurso(fila: RegistroBitacoraApi): string {
  const d = fila.datos_despues ?? {};
  const candidato =
    d["codigoOrden"] ??
    d["codigo_orden"] ??
    d["cut"] ??
    d["codigo"] ??
    d["usuario"] ??
    d["clave"] ??
    d["expedienteId"] ??
    d["idUsuario"] ??
    d["rolId"];
  return typeof candidato === "string" && candidato.trim()
    ? candidato
    : `${fila.tabla}:${fila.id_auditoria.slice(0, 8)}`;
}

function formatearFecha(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("es-PE", { timeZone: "America/Lima" });
}

function convertirRegistro(fila: RegistroBitacoraApi): RegistroAuditoria {
  return {
    id: fila.id_auditoria,
    fecha: formatearFecha(fila.creado_en),
    usuario: fila.nombre_usuario || fila.usuario || "Sistema",
    rol: fila.rol || "Sistema",
    area: fila.area || "Administración",
    accion: mapearAccion(fila),
    modulo: mapearModulo(fila.esquema, fila.tabla),
    registro: mapearRegistroRecurso(fila),
    resultado: "Exitoso",
    ip: fila.ip_origen || "—",
    correlationId: fila.correlation_id ?? undefined,
    detallesTecnicos: {
      esquema: fila.esquema,
      tabla: fila.tabla,
      operacion: fila.operacion,
      anterior: fila.datos_antes ?? null,
      nuevo: fila.datos_despues ?? null,
    },
  };
}

export function useAuditLogs() {
  const [registros, setRegistros] = useState<RegistroAuditoria[]>([]);
  const [totalEnBase, setTotalEnBase] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [modulo, setModulo] = useState("Todos");
  const [resultado, setResultado] = useState<ResultadoAuditoria | "Todos">(
    "Todos",
  );
  const [seleccionado, setSeleccionado] =
    useState<RegistroAuditoria | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError("");
    try {
      const { data } = await apiClient.get<RespuestaBitacoraApi>(
        "/api/v1/admin/auditoria/bitacora?limite=150",
      );
      const lista = Array.isArray(data?.registros) ? data.registros : [];
      setRegistros(lista.map(convertirRegistro));
      setTotalEnBase(typeof data?.total === "number" ? data.total : lista.length);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudieron cargar los registros de auditoría.",
      );
      setRegistros([]);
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
    totalEnBase,
    cargando,
    error,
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
