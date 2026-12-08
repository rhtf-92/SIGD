import { Request, Response, Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { getRequestContext, setUsuarioId } from '../../shared/request-context/request-context.js';
import { NotFoundError } from '../../shared/domain/errors/index.js';
import {
  crearServicioResoluciones,
  TIPOS_RESOLUCION,
  generarActoResolutivoInstitucional,
  type ServicioResoluciones,
} from './resoluciones.service.js';
import {
  autenticarActorDocuCore,
  validarCustodiaYEstadoExpediente,
} from './docucore.auth.js';

// =============================================================================
// DocuCore · Controlador REST de Resoluciones Directorales (Protegido SEG-02)
// =============================================================================
// #32  POST   /api/v1/resoluciones/proyectar   (alta/actualización de borrador)
// #32  POST   /api/v1/resoluciones              (ruta alias frontend)
// #33  GET    /api/v1/resoluciones/proyectos/:id (consulta con render previo)
// #33  GET    /api/v1/resoluciones/:id          (ruta canónica del plan)
//      POST   /api/v1/resoluciones/generar-acto (emisión A4 institucional en EN_FIRMA)
// =============================================================================

const esquemaProyectar = z.object({
  expedienteId: z.string().uuid(),
  tipoResolucion: z.enum(TIPOS_RESOLUCION),
  visto: z.string().min(10, 'El Visto debe tener al menos 10 caracteres.'),
  considerandos: z.array(z.string().min(10, 'Cada considerando debe tener al menos 10 caracteres.')).min(1),
  articulos: z
    .array(
      z.object({
        numero: z.number().int().positive('El número de artículo debe ser positivo.'),
        texto: z.string().min(10, 'El texto del artículo debe tener al menos 10 caracteres.'),
      }),
    )
    .min(1),
  distribucion: z.array(z.string().min(1)).min(1).optional(),
});

export function crearRouterResoluciones(pool: Pool): Router {
  const router = Router();
  const servicio: ServicioResoluciones = crearServicioResoluciones(pool);

  async function proyectar(req: Request, res: Response): Promise<void> {
    const actor = await autenticarActorDocuCore(pool, req);
    setUsuarioId(actor.idUsuario);

    const datos = esquemaProyectar.parse(req.body);
    await validarCustodiaYEstadoExpediente(pool, actor, datos.expedienteId, {
      bloquearCerrados: true,
    });

    const contexto = getRequestContext();
    const proyecto = await servicio.proyectar({
      expedienteId: datos.expedienteId,
      tipoResolucion: datos.tipoResolucion,
      visto: datos.visto,
      considerandos: datos.considerandos,
      articulos: datos.articulos,
      distribucion: datos.distribucion,
      usuarioId: actor.idUsuario,
    });
    res.status(201).json({
      resolucionId: proyecto.id,
      numeroBorrador: proyecto.numero,
      correlation_id: contexto?.correlation_id,
    });
  }

  async function obtenerProyecto(req: Request, res: Response): Promise<void> {
    const actor = await autenticarActorDocuCore(pool, req);
    setUsuarioId(actor.idUsuario);

    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const contexto = getRequestContext();

    const hasProyectoTableRes = await pool
      .query<{ existe: string | null }>(`SELECT to_regclass('sigd_doc.proyecto_resolucion')::text AS existe`)
      .catch(() => ({ rows: [{ existe: null }] }));
    const tieneTablaProyecto = Boolean(hasProyectoTableRes.rows[0]?.existe) || actor.esMockUnitarioSinBd;

    if (tieneTablaProyecto) {
      try {
        const proyecto = await servicio.obtenerProyectoPorId(id);
        await validarCustodiaYEstadoExpediente(pool, actor, proyecto.expedienteId, {
          modoLectura: true,
        });
        res.status(200).json({
          resolucionId: proyecto.id,
          numero: proyecto.numero,
          tipoResolucion: proyecto.tipoResolucion,
          expedienteId: proyecto.expedienteId,
          estado: proyecto.estado,
          visto: proyecto.visto,
          considerandos: proyecto.considerandos,
          articulos: proyecto.articulos,
          distribucion: proyecto.distribucion,
          html: proyecto.html,
          creadoEn: proyecto.creadoEn,
          correlation_id: contexto?.correlation_id,
        });
        return;
      } catch (err: unknown) {
        const pgCode = (err as { code?: string } | null)?.code;
        if (!(err instanceof NotFoundError) && pgCode !== '42P01') {
          throw err;
        }
      }
    }

    // Fallback seguro hacia tabla vigente sigd_doc.resolucion cuando proyecto_resolucion no aplica
    const resDb = await pool.query<{
      resolucion_id: string;
      expediente_id: string;
      numero_borrador: string;
      numero_resolucion: string | null;
      tipo_resolucion: string;
      asunto: string;
      estado: string;
      fecha_proyeccion: Date | string;
      creado_en: Date | string;
    }>(
      `SELECT resolucion_id::text AS resolucion_id,
              COALESCE(expediente_tra_id, expediente_id)::text AS expediente_id,
              numero_borrador,
              numero_resolucion,
              tipo_resolucion,
              asunto,
              estado,
              fecha_proyeccion,
              creado_en
         FROM sigd_doc.resolucion
        WHERE resolucion_id = $1::uuid
        LIMIT 1`,
      [id],
    );

    if (!resDb.rows[0]) {
      throw new NotFoundError({ message: 'Proyecto o resolución no encontrada.' });
    }

    const row = resDb.rows[0];
    await validarCustodiaYEstadoExpediente(pool, actor, row.expediente_id, {
      modoLectura: true,
    });

    res.status(200).json({
      resolucionId: row.resolucion_id,
      numero: row.numero_resolucion ?? row.numero_borrador,
      tipoResolucion: row.tipo_resolucion,
      expedienteId: row.expediente_id,
      estado: row.estado,
      asunto: row.asunto,
      fechaProyeccion: row.fecha_proyeccion,
      creadoEn: row.creado_en,
      correlation_id: contexto?.correlation_id,
    });
  }

  const esquemaGenerarActo = z.object({
    expedienteId: z.string().uuid(),
    resultadoResumen: z.string().optional(),
    observacionInterna: z.string().optional(),
  });

  async function generarActo(req: Request, res: Response): Promise<void> {
    const actor = await autenticarActorDocuCore(pool, req, { requiereFacultadFirma: true });
    setUsuarioId(actor.idUsuario);

    const datos = esquemaGenerarActo.parse(req.body);
    await validarCustodiaYEstadoExpediente(pool, actor, datos.expedienteId, {
      exigirEstadoEnFirma: true,
    });

    const contexto = getRequestContext();
    const resultado = await generarActoResolutivoInstitucional(
      pool,
      datos.expedienteId,
      actor.idUsuario,
      {
        resultadoResumen: datos.resultadoResumen,
        observacionInterna: datos.observacionInterna,
      },
    );
    res.status(201).json({
      ok: true,
      ...resultado,
      correlation_id: contexto?.correlation_id,
    });
  }

  // Se registran primero las rutas específicas para no colisionar con /:id.
  router.post('/generar-acto', (req, res, next) => {
    generarActo(req, res).catch(next);
  });
  router.post('/proyectar', (req, res, next) => {
    proyectar(req, res).catch(next);
  });
  router.get('/proyectos/:id', (req, res, next) => {
    obtenerProyecto(req, res).catch(next);
  });

  // Rutas alias (interop frontend y ruta canónica #33 del plan).
  router.post('/', (req, res, next) => {
    proyectar(req, res).catch(next);
  });
  router.get('/:id', (req, res, next) => {
    obtenerProyecto(req, res).catch(next);
  });

  return router;
}
