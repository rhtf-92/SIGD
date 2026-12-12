import type { Request, Response, RequestHandler } from 'express';
import { z } from 'zod';
import { OrganigramaService } from './organigrama.service.js';
import { AppError } from '../../shared/domain/errors/index.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';

const crearUnidadSchema = z.object({
  sigla: z.string().min(1).max(20),
  nombre: z.string().min(1).max(255),
  padre_id: z.string().uuid().nullable(),
});

const actualizarUnidadSchema = z.object({
  nombre: z.string().min(1).max(255).optional(),
  padre_id: z.string().uuid().nullable().optional(),
  vigente: z.boolean().optional(),
});

export function crearControladorOrganigrama(servicio: OrganigramaService): {
  getOrganigrama: RequestHandler;
  getDetalleUnidad: RequestHandler;
  crearUnidad: RequestHandler;
  actualizarUnidad: RequestHandler;
  eliminarUnidad: RequestHandler;
} {
  return {
    getOrganigrama: async (req, res) => {
      const usuarioId = (req as any).usuarioId ?? getRequestContext()?.usuario_id ?? null;
      const incluirInactivas = req.query.incluir_inactivas === 'true';
      res.json(await servicio.obtenerOrganigrama(usuarioId, incluirInactivas));
    },

    getDetalleUnidad: async (req, res) => {
      const id = String(req.params.id);
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'ID de unidad inválido' });
        return;
      }
      const usuarioId = (req as any).usuarioId ?? getRequestContext()?.usuario_id ?? null;
      res.json({ data: await servicio.obtenerDetalleArea(id, usuarioId) });
    },

    crearUnidad: async (req, res) => {
      const usuarioId = (req as any).usuarioId ?? getRequestContext()?.usuario_id ?? null;
      const dto = crearUnidadSchema.parse(req.body);
      res.status(201).json(await servicio.crearUnidad(dto, usuarioId));
    },

    actualizarUnidad: async (req, res) => {
      const id = String(req.params.id);
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'ID de unidad inválido' });
        return;
      }
      const usuarioId = (req as any).usuarioId ?? getRequestContext()?.usuario_id ?? null;
      const dto = actualizarUnidadSchema.parse(req.body);
      res.json(await servicio.actualizarUnidad(id, dto, usuarioId));
    },

    eliminarUnidad: (_req, _res) => {
      throw new AppError({
        status: 405,
        code: 'METHOD_NOT_ALLOWED',
        message: 'No se permite eliminar físicamente áreas institucionales.',
        detail: 'Conserve el historial documentario utilizando la inactivación controlada (vigente = false).',
      });
    },
  };
}
