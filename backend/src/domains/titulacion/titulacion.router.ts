import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { z } from "zod";

import {
  aplicarTransicion,
  crearWorkflowServicio,
  importarWorkflowDesdeExpediente,
  listarWorkflowsServicio,
  obtenerWorkflowPorCutServicio,
  obtenerWorkflowServicio,
} from "./titulacion.service.js";
import type { CodigoProcedimientoAcademico, TransicionTitulacion } from "./titulacion.types.js";

const transiciones: [TransicionTitulacion, ...TransicionTitulacion[]] = [
  "tomar_revision",
  "aprobar_etapa",
  "derivar_etapa",
  "observar",
  "subsanar",
  "reanudar",
  "firmar",
  "anular",
  "marcar_requisito",
];

const procedimientos: [CodigoProcedimientoAcademico, ...CodigoProcedimientoAcademico[]] = [
  "PROC-ACA-01",
  "PROC-ACA-02",
  "PROC-ACA-03",
  "PROC-ACA-05",
  "PROC-ADM-04",
];

const transicionSchema = z.object({
  transicion: z.enum(transiciones),
  observacion: z.string().optional(),
  requisitoId: z.number().int().optional(),
  cumplido: z.boolean().optional(),
});

const crearSchema = z.object({
  cut: z.string().trim().optional(),
  codigoProcedimiento: z.enum(procedimientos),
  nombreTramite: z.string().trim().min(1),
  programa: z.string().trim().min(1),
  solicitante: z.object({
    numeroDocumento: z.string().trim().min(1),
    nombres: z.string().trim().min(1),
    apellidos: z.string().trim().min(1),
    correoElectronico: z.string().trim().optional(),
  }),
  slaDiasTotales: z.number().int().positive().optional(),
});

const importarSchema = z.object({
  cut: z.string().trim().min(1),
  codigoProcedimiento: z.enum(procedimientos).optional(),
  programa: z.string().trim().optional(),
});

function parsearId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function crearRouterTitulacion(pool?: Pool): Router {
  const router = Router();

  // ENT-M04-01: listado de workflows académicos (para buscador/bandeja del módulo).
  router.get("/flujos/titulacion", (_req: Request, res: Response) => {
    res.json(listarWorkflowsServicio());
  });

  // ENT-M04-01: creación de un expediente académico en el workflow.
  router.post("/flujos/titulacion", (req: Request, res: Response) => {
    const payload = crearSchema.parse(req.body);
    const workflow = crearWorkflowServicio(payload);
    res.status(201).json(workflow);
  });

  // Integración: importa/vincula un expediente existente del sistema (sigd_tra) por CUT.
  router.post("/flujos/titulacion/importar", async (req: Request, res: Response) => {
    const payload = importarSchema.parse(req.body);
    const workflow = await importarWorkflowDesdeExpediente(pool, payload);
    res.status(201).json(workflow);
  });

  // ENT-M04-01: carga directa por CUT (ruta específica antes de `/:id`).
  router.get("/flujos/titulacion/por-cut/:cut", (req: Request, res: Response) => {
    const cut = String(req.params.cut ?? "").trim();
    if (!cut) {
      res.status(400).json({ detail: "Debe indicar el CUT del expediente." });
      return;
    }
    const workflow = obtenerWorkflowPorCutServicio(cut);
    if (!workflow) {
      res
        .status(404)
        .json({ detail: `Expediente con CUT ${cut} no encontrado.` });
      return;
    }
    res.json(workflow);
  });

  // ENT-M04-01: lectura del workflow académico de 5 etapas (FSM 10 estados).
  router.get("/flujos/titulacion/:id", (req: Request, res: Response) => {
    const id = parsearId(String(req.params.id));
    if (id === null) {
      res.status(400).json({ detail: "Identificador de trámite inválido." });
      return;
    }
    const workflow = obtenerWorkflowServicio(id);
    if (!workflow) {
      res
        .status(404)
        .json({ detail: `Expediente académico ${id} no encontrado.` });
      return;
    }
    res.json(workflow);
  });

  // ENT-M04-01: transiciones de la FSM (aprobar, observar, subsanar, firmar, etc.).
  router.post(
    "/flujos/titulacion/:id/transiciones",
    (req: Request, res: Response) => {
      const id = parsearId(String(req.params.id));
      if (id === null) {
        res.status(400).json({ detail: "Identificador de trámite inválido." });
        return;
      }
      const payload = transicionSchema.parse(req.body);
      const workflow = aplicarTransicion(id, payload);
      res.json(workflow);
    },
  );

  return router;
}