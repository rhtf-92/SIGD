import { useEffect, useState } from "react";
import { apiClient } from "../api/client";
import type { UnidadDestino } from "../types/expedienteActions";

export const UNIDADES_DESTINO_OFICIALES: readonly UnidadDestino[] = [
  // Órganos de Dirección
  { id: "24987bfe-5378-40ba-9c80-a7015e3a6c02", nombre: "Dirección General (ARE_DIR)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900001", nombre: "Sub Dirección (ARE_SUBDIR)", habilitada: true },
  // Órgano de Recepción
  { id: "2720dcef-cc8b-440a-a43e-ff83a93266f1", nombre: "Mesa de Partes y Ventanilla (ARE_MPV)", habilitada: true },
  // Órganos de Apoyo y Asesoría
  { id: "f1e2d3c4-b5a6-4789-9012-345678900002", nombre: "Abastecimiento Administrativo (ARE_ABA)", habilitada: true },
  { id: "97f7e7b8-b519-4c0b-b880-a6246cf95e12", nombre: "Secretaría Académica (ARE_SEC)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900005", nombre: "Calidad (ARE_CAL)", habilitada: true },
  { id: "79360374-edaa-4c3b-8f6e-e591711b0083", nombre: "Administración y Finanzas (ARE_ADM)", habilitada: true },
  { id: "50329bbd-6cbd-4506-affb-d6ed0d2b2dd1", nombre: "Archivo Central y Acervo Documentario (ARE_ARC)", habilitada: true },
  { id: "4fc2a68f-9eb2-496d-9c59-66a57b7d1118", nombre: "Coordinación de Sistemas e Informática (ARE_DSI)", habilitada: true },
  // Coordinaciones Generales
  { id: "f1e2d3c4-b5a6-4789-9012-345678900003", nombre: "Coordinación Académica (ARE_ACAD)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900004", nombre: "Bienestar (ARE_BIE)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900006", nombre: "Investigación (ARE_INV)", habilitada: true },
  // Coordinaciones de Programas de Estudio (Carreras)
  { id: "f1e2d3c4-b5a6-4789-9012-345678900011", nombre: "Coordinación de Administración de Empresas (ARE_CADM)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900012", nombre: "Coordinación de Administración en Operaciones Turísticas (ARE_CTUR)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900013", nombre: "Coordinación de Enfermería Técnica (ARE_CENF)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900014", nombre: "Coordinación de Construcción Civil (ARE_CCON)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900015", nombre: "Coordinación de Asistencia Administrativa (ARE_CASS)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900016", nombre: "Coordinación de Manejo Forestal (ARE_CFOR)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900017", nombre: "Coordinación de Producción Agropecuaria (ARE_CAGR)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900018", nombre: "Coordinación de Electricidad Industrial (ARE_CELE)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900019", nombre: "Coordinación de Contabilidad (ARE_CCONTA)", habilitada: true },
  { id: "f1e2d3c4-b5a6-4789-9012-345678900020", nombre: "Coordinación de Mecatrónica Automotriz (ARE_CAUT)", habilitada: true },
];

export interface ProveidoRapido {
  etiqueta: string;
  texto: string;
}

export const PROVEIDOS_RAPIDOS: readonly ProveidoRapido[] = [
  {
    etiqueta: "Evaluación y trámite",
    texto: "Pase para evaluación y trámite correspondiente.",
  },
  {
    etiqueta: "Sub Dirección (asignación)",
    texto: "Pase a Sub Dirección para evaluación pedagógica y derivación a la coordinación correspondiente.",
  },
  {
    etiqueta: "Informe técnico",
    texto: "Pase para atención y emisión de informe técnico.",
  },
  {
    etiqueta: "Visto bueno y firma",
    texto: "Pase para conocimiento, visto bueno y firma correspondiente.",
  },
  {
    etiqueta: "Emisión documental",
    texto: "Pase para revisión, registro y emisión de constancia o certificado.",
  },
  {
    etiqueta: "Archivo y custodia",
    texto: "Pase a Archivo Central para custodia e incorporación al acervo documentario.",
  },
];

export function obtenerProveidoSugerido(nombreUnidad: string): string {
  const n = nombreUnidad.toUpperCase();
  if (n.includes("ARE_SUBDIR") || n.includes("SUB DIRECCIÓN") || n.includes("SUBDIRECCIÓN")) {
    return "Pase a Sub Dirección para evaluación pedagógica y derivación a la coordinación correspondiente.";
  }
  if (n.includes("ARE_SEC") || n.includes("SECRETARÍA")) {
    return "Pase a Secretaría Académica para revisión, registro y emisión de respuesta o constancia.";
  }
  if (n.includes("ARE_DIR") || n.includes("DIRECCIÓN GENERAL")) {
    return "Pase a Dirección General para conocimiento, visto bueno y resolución correspondiente.";
  }
  if (n.includes("ARE_ARC") || n.includes("ARCHIVO")) {
    return "Pase a Archivo Central para custodia e incorporación al acervo documentario.";
  }
  if (n.includes("COORDINACIÓN") || n.includes("ARE_C") || n.includes("ARE_ACAD")) {
    return "Pase a la Coordinación para evaluación académica y emisión de informe técnico.";
  }
  return "Pase para evaluación y trámite correspondiente.";
}

const PRIORIDAD_SIGLAS = ["ARE_SUBDIR", "ARE_SEC", "ARE_DIR", "ARE_ADM", "ARE_ACAD", "ARE_ARC"] as const;

export function obtenerDestinosFrecuentes(
  unidades: readonly UnidadDestino[],
  unidadOrigenId?: string,
): UnidadDestino[] {
  const elegibles = unidades.filter((u) => u.habilitada && u.id !== unidadOrigenId);
  const seleccionados: UnidadDestino[] = [];
  const idsUsados = new Set<string>();

  for (const sigla of PRIORIDAD_SIGLAS) {
    const encontrado = elegibles.find(
      (u) => !idsUsados.has(u.id) && u.nombre.toUpperCase().includes(sigla),
    );
    if (encontrado) {
      seleccionados.push(encontrado);
      idsUsados.add(encontrado.id);
    }
    if (seleccionados.length >= 5) return seleccionados;
  }

  for (const u of elegibles) {
    if (!idsUsados.has(u.id)) {
      seleccionados.push(u);
      idsUsados.add(u.id);
    }
    if (seleccionados.length >= 5) break;
  }

  return seleccionados;
}

export function extraerSiglaUnidad(nombre: string): { titulo: string; sigla: string | null } {
  const match = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(nombre.trim());
  if (!match) {
    return { titulo: nombre.trim(), sigla: null };
  }
  return {
    titulo: match[1]?.trim() || nombre.trim(),
    sigla: match[2]?.trim() || null,
  };
}

interface OrganigramaNodo {
  id: string;
  nombre: string;
  sigla?: string;
  estado?: boolean;
  children?: OrganigramaNodo[];
}

function aplanarOrganigrama(nodos: OrganigramaNodo[]): UnidadDestino[] {
  const resultado: UnidadDestino[] = [];
  for (const nodo of nodos) {
    if (nodo.id && nodo.nombre) {
      resultado.push({
        id: String(nodo.id),
        nombre: nodo.sigla ? `${nodo.nombre} (${nodo.sigla})` : nodo.nombre,
        habilitada: nodo.estado !== false,
      });
    }
    if (Array.isArray(nodo.children) && nodo.children.length > 0) {
      resultado.push(...aplanarOrganigrama(nodo.children));
    }
  }
  return resultado;
}

export function useUnidadesDestino(): { unidades: readonly UnidadDestino[] } {
  const [unidades, setUnidades] = useState<readonly UnidadDestino[]>(UNIDADES_DESTINO_OFICIALES);

  useEffect(() => {
    let activo = true;
    apiClient
      .get<OrganigramaNodo[]>("/api/v1/admin/organigrama")
      .then((res) => {
        if (!activo || !Array.isArray(res.data) || res.data.length === 0) return;
        const aplanadas = aplanarOrganigrama(res.data);
        if (aplanadas.length > 0) {
          setUnidades(aplanadas);
        }
      })
      .catch(() => undefined);
    return () => {
      activo = false;
    };
  }, []);

  return { unidades };
}
