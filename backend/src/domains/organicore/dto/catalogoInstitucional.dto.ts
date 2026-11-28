import { z } from 'zod';
const tipo = z.enum(['PROCEDIMIENTO_ADMINISTRATIVO', 'BIEN_SERVICIO_PRODUCTIVO', 'BIEN_SERVICIO']).transform((val) =>
  val === 'BIEN_SERVICIO' ? 'BIEN_SERVICIO_PRODUCTIVO' : val
);
const texto = z.string().trim().max(5000).optional().nullable();
export const consultaCatalogoPublicoSchema = z.object({ tipo_catalogo: z.enum(['PROCEDIMIENTO_ADMINISTRATIVO', 'BIEN_SERVICIO_PRODUCTIVO']).optional(), q: z.string().trim().min(1).max(300).optional() });
export const crearCatalogoSchema = z.object({ codigo: z.string().trim().min(1).max(40), nombre: z.string().trim().min(1).max(300), tipo_catalogo: tipo, rubro: texto, sub_rubro: texto, dependencia: texto, autoridad: texto, pagina_origen: z.coerce.number().int().min(1).max(5).optional().nullable(), motivo: z.string().trim().min(1).max(5000) });
export const editarCatalogoSchema = z.object({ nombre: z.string().trim().min(1).max(300).optional(), rubro: texto, sub_rubro: texto, dependencia: texto, autoridad: texto, pagina_origen: z.coerce.number().int().min(1).max(5).optional().nullable(), motivo: z.string().trim().min(1).max(5000) }).refine(v => Object.keys(v).some(k => k !== 'motivo'));
export const crearVersionSchema = z.object({ requisitos: z.array(z.unknown()).default([]), tarifas: z.array(z.unknown()).default([]), monto_texto: texto, base_legal: texto, fuente: texto, motivo: z.string().trim().min(1).max(5000), vigente_desde: z.string().date(), vigente_hasta: z.string().date().optional().nullable() }).refine(v => !v.vigente_hasta || v.vigente_hasta >= v.vigente_desde);
export const cambiarEstadoSchema = z.object({ vigente: z.boolean().optional(), version_publicada_id: z.string().uuid().nullable().optional(), motivo: z.string().trim().min(1).max(5000) }).refine(v => v.vigente !== undefined || v.version_publicada_id !== undefined);
export const catalogoIdParamsSchema = z.object({ id: z.string().uuid() });
export const consultaPublicacionesQuerySchema = z.object({ catalogo: z.enum(['TUPA', 'SUIZA-BSP']).optional() });
export const prepararPublicacionQuerySchema = z.object({
  anio: z.coerce.number().int().min(2000).max(2100).optional(),
  catalogo: z.enum(['TUPA', 'SUIZA-BSP']).optional(),
});
export const publicarCatalogoCompletoSchema = z.object({
  codigo_catalogo: z.enum(['TUPA', 'SUIZA-BSP']).optional(),
  anio: z.coerce.number().int().min(2000).max(2100).optional(),
  denominacion: z.string().trim().min(1).max(255).optional(),
  motivo: z.string().trim().min(1).max(5000),
  resolucion: z.string().trim().max(255).optional().nullable(),
  es_historico: z.boolean().optional(),
});
export const compararCatalogosQuerySchema = z.object({
  versionA: z.string().uuid(),
  versionB: z.string().uuid(),
});

export type CrearCatalogoInput=z.infer<typeof crearCatalogoSchema>;
export type EditarCatalogoInput=z.infer<typeof editarCatalogoSchema>;
export type CrearVersionInput=z.infer<typeof crearVersionSchema>;
export type CambiarEstadoInput=z.infer<typeof cambiarEstadoSchema>;
export type PrepararPublicacionQuery=z.infer<typeof prepararPublicacionQuerySchema>;
export type PublicarCatalogoCompletoInput=z.infer<typeof publicarCatalogoCompletoSchema>;
export type CompararCatalogosQuery=z.infer<typeof compararCatalogosQuerySchema>;
export const consultaAuditoriaQuerySchema = z.object({
  catalogo: z.enum(['TUPA', 'SUIZA-BSP']).optional(),
  pagina: z.coerce.number().int().min(1).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limite: z.coerce.number().int().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  fecha_desde: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato fecha_desde inválido (YYYY-MM-DD)').optional().nullable(),
  fecha_hasta: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato fecha_hasta inválido (YYYY-MM-DD)').optional().nullable(),
  operacion: z.string().trim().max(50).optional().nullable(),
  busqueda: z.string().trim().max(100).optional().nullable(),
});

export type ConsultaAuditoriaQuery = z.infer<typeof consultaAuditoriaQuerySchema>;

export const exportarCatalogoQuerySchema = z.object({
  catalogo: z.enum(['TUPA', 'SUIZA-BSP']),
  publicacion_id: z.string().uuid().optional(),
  borrador_id: z.string().uuid().optional(),
});

export type ExportarCatalogoQuery = z.infer<typeof exportarCatalogoQuerySchema>;

// --- DTOs PARA EDICIONES ANUALES Y REVISIONES CONTINUAS ---

export const crearEdicionAnualSchema = z.object({
  codigo_catalogo: z.enum(['TUPA', 'SUIZA-BSP']),
  anio: z.coerce.number().int().min(2020).max(2100),
  origen_publicacion_id: z.string().uuid().optional().nullable(),
  copiar_conceptos: z.boolean().default(true),
  valor_uit: z.coerce.number().positive().optional().nullable(),
  motivo: z.string().trim().min(1).max(5000),
  observaciones: texto,
});

export const crearNuevaVersionSchema = z.object({
  codigo_catalogo: z.enum(['TUPA', 'SUIZA-BSP']),
  anio: z.coerce.number().int().min(2020).max(2100),
  origen_publicacion_id: z.string().uuid().optional().nullable(),
  motivo: z.string().trim().min(1).max(5000),
  observaciones: texto,
});

export const agregarConceptoBorradorSchema = z.object({
  codigo: z.string().trim().min(1).max(40),
  nombre: z.string().trim().min(1).max(300),
  tipo_catalogo: tipo,
  rubro: texto,
  sub_rubro: texto,
  dependencia: texto,
  autoridad: texto,
  plazo: texto,
  unidad_cobro: texto,
  tarifas: z.array(z.unknown()).default([]),
  monto_texto: texto,
  requisitos: z.array(z.unknown()).default([]),
  base_legal: texto,
  fuente: texto,
  pagina_origen: z.coerce.number().int().min(1).max(5).optional().nullable(),
  observaciones: texto,
});

export const editarConceptoBorradorSchema = z.object({
  codigo: z.string().trim().min(1).max(40).optional(),
  nombre: z.string().trim().min(1).max(300).optional(),
  tipo_catalogo: tipo.optional(),
  rubro: texto,
  sub_rubro: texto,
  dependencia: texto,
  autoridad: texto,
  plazo: texto,
  unidad_cobro: texto,
  tarifas: z.array(z.unknown()).optional(),
  monto_texto: texto,
  requisitos: z.array(z.unknown()).optional(),
  base_legal: texto,
  fuente: texto,
  pagina_origen: z.coerce.number().int().min(1).max(5).optional().nullable(),
  observaciones: texto,
  version_concepto: z.coerce.number().int().min(1).optional().nullable(),
  numero_version_concepto: z.coerce.number().int().min(1).optional().nullable(),
});

export const cambiarEstadoBorradorSchema = z.object({
  estado: z.enum(['BORRADOR', 'EN_REVISION', 'PENDIENTE_APROBACION', 'DESCARTADO']),
  motivo: z.string().trim().min(1).max(5000),
});

export const borradorIdParamsSchema = z.object({
  borradorId: z.string().uuid(),
});

export const descartarBorradorSchema = z.object({
  motivo: z.string().trim().min(3, 'El motivo del descarte es obligatorio (mínimo 3 caracteres).').max(5000),
});

export const publicarConResolucionSchema = z.object({
  codigo_catalogo: z.enum(['TUPA', 'SUIZA-BSP']),
  anio: z.coerce.number().int().min(2000).max(2100),
  numero_version: z.coerce.number().int().min(1),
  denominacion: z.string().trim().min(1).max(255).optional(),
  motivo: z.string().trim().min(1).max(5000),
  resolucion: z.string().trim().min(3).max(255),
  fecha_resolucion: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato fecha_resolucion inválido (YYYY-MM-DD)').optional().nullable(),
  autoridad_emisora: z.string().trim().min(1).max(200).optional().nullable(),
  verificado_por: z.string().trim().min(1).max(200).optional().nullable(),
  fecha_verificacion: z.string().optional().nullable(),
  preparacion_id: z.string().uuid().optional().nullable(),
  hash_integridad: z.string().trim().optional().nullable(),
  vigente_desde: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  vigente_hasta: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

export type CrearEdicionAnualInput = z.infer<typeof crearEdicionAnualSchema>;
export type CrearNuevaVersionInput = z.infer<typeof crearNuevaVersionSchema>;
export type AgregarConceptoBorradorInput = z.infer<typeof agregarConceptoBorradorSchema>;
export type EditarConceptoBorradorInput = z.infer<typeof editarConceptoBorradorSchema>;
export type CambiarEstadoBorradorInput = z.infer<typeof cambiarEstadoBorradorSchema>;
export type DescartarBorradorInput = z.infer<typeof descartarBorradorSchema>;
export type PublicarConResolucionInput = z.infer<typeof publicarConResolucionSchema>;
