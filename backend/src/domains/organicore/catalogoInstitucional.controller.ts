import type { Request, Response } from 'express';
import { ValidationError } from '../../shared/domain/errors/index.js';
import type { CatalogoInstitucionalService } from './catalogoInstitucional.service.js';
import {
  agregarConceptoBorradorSchema,
  borradorIdParamsSchema,
  cambiarEstadoBorradorSchema,
  cambiarEstadoSchema,
  catalogoIdParamsSchema,
  compararCatalogosQuerySchema,
  consultaCatalogoPublicoSchema,
  consultaAuditoriaQuerySchema,
  consultaPublicacionesQuerySchema,
  crearCatalogoSchema,
  crearEdicionAnualSchema,
  crearNuevaVersionSchema,
  crearVersionSchema,
  descartarBorradorSchema,
  editarCatalogoSchema,
  editarConceptoBorradorSchema,
  exportarCatalogoQuerySchema,
  prepararPublicacionQuerySchema,
  publicarCatalogoCompletoSchema,
  publicarConResolucionSchema,
} from './dto/catalogoInstitucional.dto.js';

const actor = (r: Request) => (r.res?.locals.identidad as { idUsuario?: string } | undefined)?.idUsuario ?? '';

export const listarCatalogoPublico = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) =>
  res.json({ catalogos: await s.listarPublico(consultaCatalogoPublicoSchema.parse(r.query)) });

export const listarCatalogoAdministrativo = (s: CatalogoInstitucionalService) => async (_r: Request, res: Response) => {
  const registros = await s.listarAdministrativo();
  res.json({ total: registros.length, registros });
};

export const listarVersionesCatalogo = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const versiones = await s.listarVersiones(catalogoIdParamsSchema.parse(r.params).id);
  res.json({ total: versiones.length, versiones });
};

export const crearCatalogo = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) =>
  res.status(201).json({ catalogo: await s.crear(crearCatalogoSchema.parse(r.body), actor(r)) });

export const editarCatalogo = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) =>
  res.json({
    catalogo: await s.editar(
      catalogoIdParamsSchema.parse(r.params).id,
      editarCatalogoSchema.parse(r.body),
      actor(r),
    ),
  });

export const crearVersion = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) =>
  res.status(201).json({
    version: await s.crearVersion(
      catalogoIdParamsSchema.parse(r.params).id,
      crearVersionSchema.parse(r.body),
      actor(r),
    ),
  });

export const cambiarEstado = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) =>
  res.json({
    catalogo: await s.cambiarEstado(
      catalogoIdParamsSchema.parse(r.params).id,
      cambiarEstadoSchema.parse(r.body),
      actor(r),
    ),
  });

export const listarPublicacionesCatalogo = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const query = consultaPublicacionesQuerySchema.parse(r.query);
  const publicaciones = await s.listarPublicaciones(query.catalogo);
  res.json({ total: publicaciones.length, publicaciones });
};

export const obtenerPublicacionVigente = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const query = consultaPublicacionesQuerySchema.parse(r.query);
  res.json({ publicacion: await s.obtenerPublicacionVigente(query.catalogo) });
};

export const obtenerPublicacionDetalle = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) =>
  res.json(await s.obtenerPublicacionDetalle(catalogoIdParamsSchema.parse(r.params).id));

export const prepararPublicacion = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const query = prepararPublicacionQuerySchema.parse(r.query);
  if (!query.catalogo) {
    throw new ValidationError({
      invalidParams: [{ name: 'catalogo', reason: 'El parámetro catalogo (TUPA o SUIZA-BSP) es obligatorio.' }],
    });
  }
  res.json({ preparacion: await s.prepararPublicacion(query.anio, query.catalogo) });
};

export const publicarCatalogoCompleto = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const body = publicarCatalogoCompletoSchema.parse(r.body);
  if (!body.codigo_catalogo) {
    throw new ValidationError({
      invalidParams: [{ name: 'codigo_catalogo', reason: 'El campo codigo_catalogo (TUPA o SUIZA-BSP) es obligatorio.' }],
    });
  }
  res
    .status(201)
    .json({ publicacion: await s.publicarCatalogoCompleto(body, actor(r)) });
};

export const compararPublicaciones = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const query = compararCatalogosQuerySchema.parse(r.query);
  res.json({ comparacion: await s.compararPublicaciones(query.versionA, query.versionB) });
};

export const listarAuditoriaCatalogo = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const query = consultaAuditoriaQuerySchema.parse(r.query);
  const resultado = await s.listarAuditoriaPaginada(query);
  res.json(resultado);
};

export const exportarCatalogoPdf = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const query = exportarCatalogoQuerySchema.parse(r.query);
  const identidad = (r.res?.locals.identidad as { usuario?: string } | undefined)?.usuario || 'Dirección General';
  const { buffer, filename, contentType, operacionExportacionId } = await s.exportarCatalogo(
    query.catalogo,
    'PDF',
    identidad,
    query.publicacion_id,
    query.borrador_id,
  );
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  if (operacionExportacionId) {
    res.setHeader('X-Operacion-Exportacion-Id', operacionExportacionId);
  }
  res.send(buffer);
};

export const exportarCatalogoExcel = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const query = exportarCatalogoQuerySchema.parse(r.query);
  const identidad = (r.res?.locals.identidad as { usuario?: string } | undefined)?.usuario || 'Dirección General';
  const { buffer, filename, contentType, operacionExportacionId } = await s.exportarCatalogo(
    query.catalogo,
    'EXCEL',
    identidad,
    query.publicacion_id,
    query.borrador_id,
  );
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  if (operacionExportacionId) {
    res.setHeader('X-Operacion-Exportacion-Id', operacionExportacionId);
  }
  res.send(buffer);
};

// =========================================================================
// CONTROLADORES DE VERSIONADO ANUAL, REVISIONES Y BORRADORES INSTITUCIONALES
// =========================================================================

export const listarEdicionesYVersiones = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const catalogo = (r.query.catalogo as 'TUPA' | 'SUIZA-BSP') || 'TUPA';
  res.json(await s.listarEdicionesYVersiones(catalogo));
};

export const crearEdicionAnual = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const body = crearEdicionAnualSchema.parse(r.body);
  const nombre = (r.res?.locals.identidad as { usuario?: string } | undefined)?.usuario || 'Administrador General';
  res.status(201).json({ borrador: await s.crearEdicionAnual(body, actor(r), nombre) });
};

export const crearNuevaVersion = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const body = crearNuevaVersionSchema.parse(r.body);
  const nombre = (r.res?.locals.identidad as { usuario?: string } | undefined)?.usuario || 'Administrador General';
  res.status(201).json({ borrador: await s.crearNuevaVersion(body, actor(r), nombre) });
};

export const obtenerBorrador = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const borradorId = String(r.params.borradorId);
  res.json({ borrador: await s.obtenerBorrador(borradorId) });
};

export const agregarConceptoBorrador = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const borradorId = String(r.params.borradorId);
  const body = agregarConceptoBorradorSchema.parse(r.body);
  res.status(201).json({ item: await s.agregarConceptoBorrador(borradorId, body, actor(r)) });
};

export const editarConceptoBorrador = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const borradorId = String(r.params.borradorId);
  const itemId = String(r.params.itemId);
  const body = editarConceptoBorradorSchema.parse(r.body);
  res.json({ item: await s.editarConceptoBorrador(borradorId, itemId, body, actor(r)) });
};

export const retirarConceptoBorrador = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const borradorId = String(r.params.borradorId);
  const itemId = String(r.params.itemId);
  const motivo = typeof r.body?.motivo === 'string' ? r.body.motivo : 'Retiro administrativo en revisión';
  res.json({ item: await s.retirarConceptoBorrador(borradorId, itemId, motivo, actor(r)) });
};

export const restaurarConceptoBorrador = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const borradorId = String(r.params.borradorId);
  const itemId = String(r.params.itemId);
  res.json({ item: await s.restaurarConceptoBorrador(borradorId, itemId, actor(r)) });
};

export const cambiarEstadoBorrador = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const { borradorId } = borradorIdParamsSchema.parse(r.params);
  const body = cambiarEstadoBorradorSchema.parse(r.body);
  const nombre = (r.res?.locals.identidad as { usuario?: string } | undefined)?.usuario || 'Administrador General';
  res.json({ borrador: await s.cambiarEstadoBorrador(borradorId, body, actor(r), nombre) });
};

export const descartarBorrador = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const { borradorId } = borradorIdParamsSchema.parse(r.params);
  const body = descartarBorradorSchema.parse(r.body);
  const nombre = (r.res?.locals.identidad as { usuario?: string } | undefined)?.usuario || 'Administrador General';
  res.json({ borrador: await s.descartarBorrador(borradorId, body.motivo, actor(r), nombre) });
};

export const prepararPublicacionBorrador = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const borradorId = String(r.params.borradorId);
  const nombre = (r.res?.locals.identidad as { usuario?: string } | undefined)?.usuario || 'Administrador General';
  res.json({ preparacion: await s.prepararPublicacionBorrador(borradorId, actor(r), nombre) });
};

export const publicarConResolucion = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const body = publicarConResolucionSchema.parse(r.body);
  const nombre = (r.res?.locals.identidad as { usuario?: string } | undefined)?.usuario || 'Administrador General';
  res.status(201).json({ publicacion: await s.publicarConResolucion(body, actor(r), nombre) });
};

export const compararCualquiera = (s: CatalogoInstitucionalService) => async (r: Request, res: Response) => {
  const { versionA, versionB } = r.query;
  if (!versionA || !versionB || typeof versionA !== 'string' || typeof versionB !== 'string') {
    throw new ValidationError({
      invalidParams: [{ name: 'versionA / versionB', reason: 'Debe especificar versionA y versionB para la comparación.' }],
    });
  }
  res.json({ comparacion: await s.compararCualquiera(versionA, versionB) });
};
