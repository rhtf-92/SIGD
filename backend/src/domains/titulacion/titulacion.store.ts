import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import type { WorkflowAcademico } from "./titulacion.types.js";

/**
 * Almacenamiento local del módulo de titulación.
 *
 * Mientras el módulo no se persista en PostgreSQL, los workflows creados desde
 * la UI deben sobrevivir a un reinicio del backend (algo habitual con
 * `tsx watch` durante el desarrollo). Si no, el buscador queda vacío y el CUT
 * recién creado "desaparece".
 */
const ARCHIVO_PERSISTENCIA =
  process.env.SIGD_TITULACION_STORE ??
  resolve(process.cwd(), ".data", "titulacion-workflows.json");

function clonar<T>(valor: T): T {
  return JSON.parse(JSON.stringify(valor)) as T;
}

function esWorkflowValido(item: unknown): item is WorkflowAcademico {
  if (!item || typeof item !== "object") return false;
  const workflow = item as Partial<WorkflowAcademico>;
  return (
    typeof workflow.idTramite === "number" &&
    Number.isInteger(workflow.idTramite) &&
    typeof workflow.cut === "string" &&
    typeof workflow.estado === "string" &&
    typeof workflow.fechaRegistro === "string" &&
    typeof workflow.nombreTramite === "string" &&
    typeof workflow.programa === "string" &&
    Boolean(workflow.solicitante) &&
    Array.isArray(workflow.etapas)
  );
}

function cargarDesdeDisco(): Map<number, WorkflowAcademico> {
  const mapa = new Map<number, WorkflowAcademico>();
  try {
    if (!existsSync(ARCHIVO_PERSISTENCIA)) return mapa;
    const contenido = readFileSync(ARCHIVO_PERSISTENCIA, "utf8").trim();
    if (!contenido) return mapa;
    const datos: unknown = JSON.parse(contenido);
    if (!Array.isArray(datos)) return mapa;
    for (const item of datos) {
      if (esWorkflowValido(item)) {
        mapa.set(item.idTramite, item);
      }
    }
  } catch (error) {
    console.warn(
      "[titulación] No se pudo cargar el almacenamiento local de workflows:",
      error,
    );
  }
  return mapa;
}

const expedientes = cargarDesdeDisco();

function persistir(): void {
  try {
    mkdirSync(dirname(ARCHIVO_PERSISTENCIA), { recursive: true });
    writeFileSync(
      ARCHIVO_PERSISTENCIA,
      JSON.stringify(Array.from(expedientes.values()), null, 2),
      "utf8",
    );
  } catch (error) {
    console.warn(
      "[titulación] No se pudo persistir el almacenamiento local de workflows:",
      error,
    );
  }
}

export function listarWorkflows(): WorkflowAcademico[] {
  return Array.from(expedientes.values())
    .sort((a, b) => b.idTramite - a.idTramite)
    .map((workflow) => clonar(workflow));
}

export function obtenerWorkflow(idTramite: number): WorkflowAcademico | null {
  const expediente = expedientes.get(idTramite);
  return expediente ? clonar(expediente) : null;
}

export function obtenerWorkflowPorCut(cut: string): WorkflowAcademico | null {
  const normalizado = cut.trim().toUpperCase();
  const encontrado = Array.from(expedientes.values()).find(
    (workflow) => workflow.cut.trim().toUpperCase() === normalizado,
  );
  return encontrado ? clonar(encontrado) : null;
}

export function guardarWorkflow(workflow: WorkflowAcademico): WorkflowAcademico {
  expedientes.set(workflow.idTramite, clonar(workflow));
  persistir();
  return clonar(workflow);
}

export function siguienteIdTramite(): number {
  let maximo = 0;
  for (const id of expedientes.keys()) {
    if (id > maximo) maximo = id;
  }
  return maximo + 1;
}
