import { Router, type Request } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { autorizarPermisos } from '../../core/auth/auth.guard.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import { ValidationError } from '../../shared/domain/errors/index.js';
import { TesoreriaService, type EstadoPagoTesoreria } from './tesoreria.service.js';

const ESTADOS_PAGO = ['PENDIENTE_VALIDACION', 'VERIFICADO', 'RECHAZADO', 'ANULADO'] as const;
const PERMISOS_TESORERIA = {
  LEER: 'tesoreria:leer',
  REGISTRAR: 'tesoreria:registrar',
  VALIDAR: 'tesoreria:validar',
  RESULTADO: 'tesoreria:resultado',
  CONFIGURAR_RUTAS: 'tesoreria:rutas:configurar',
  APROBAR_RUTAS: 'tesoreria:rutas:aprobar',
} as const;

const CUT_PATTERN = /^EXP-\d{4}-\d{6}$/;

const fechaIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((valor) => {
  const [anio, mes, dia] = valor.split("-").map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}, "Indique una fecha real con formato AAAA-MM-DD.");
const filtrosPagosSchema = z.object({
  estado: z.enum(ESTADOS_PAGO).optional(),
  codigo: z.string().trim().regex(/^(ACA|PRO|BIE)-\d{2}$/i).optional(),
  busqueda: z.string().trim().max(160).optional(),
  desde: fechaIso.optional(),
  hasta: fechaIso.optional(),
  limite: z.coerce.number().int().min(1).max(100).default(25),
  pagina: z.coerce.number().int().min(1).max(100000).default(1),
}).strict();
const filtrosBandejaSchema = z.object({
  busqueda: z.string().trim().max(160).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(50),
  pagina: z.coerce.number().int().min(1).max(100000).default(1),
}).strict();

const nuevoPagoSchema = z.object({
  tarifaId: z.string().uuid(),
  documentoPagador: z.string().trim().min(5).max(20).regex(/^[A-Za-z0-9-]+$/),
  nombrePagador: z.string().trim().min(3).max(180),
  referenciaExpediente: z.string().trim().regex(CUT_PATTERN).optional(),
  documentoAdjuntoId: z.string().uuid().optional(),
  cantidadDesglose: z.object({
    horas: z.number().finite().positive().max(100000),
    equipos: z.number().finite().positive().max(100000),
  }).strict().optional(),
  adeudosVerificados: z.boolean().optional(),
  contratoVerificado: z.boolean().optional(),
  cantidad: z.number().finite().positive().max(100000).refine((value) => Number(value.toFixed(3)) === value, {
    message: 'Use hasta tres decimales.',
  }).default(1),
  importeUnitario: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/).optional(),
  referenciaContrato: z.string().trim().min(3).max(120).optional(),
  medioPago: z.enum(['BANCO_NACION', 'TRANSFERENCIA', 'CAJA', 'OTRO']),
  referenciaPago: z.string().trim().min(1).max(100),
  fechaPago: fechaIso,
}).strict();

const subsanarPagoSchema = z.object({
  medioPago: z.enum(['BANCO_NACION', 'TRANSFERENCIA', 'CAJA', 'OTRO']),
  referenciaPago: z.string().trim().min(1).max(100),
  documentoAdjuntoId: z.string().uuid().optional(),
}).strict();

const ETAPAS_RUTA = [
  'DIRECCION',
  'MESA_PARTES',
  'TESORERIA',
  'SECRETARIA_ACADEMICA',
  'UNIDAD_ADMINISTRATIVA',
  'AREA_ACADEMICA',
  'PROYECTOS_PRODUCTIVOS',
  'ENTREGA',
] as const;
const borradorRutaSchema = z.object({
  etapas: z.array(z.object({
    area: z.enum(ETAPAS_RUTA),
    orden: z.number().int().min(1).max(8),
  }).strict()).min(1).max(8),
  observacion: z.string().trim().max(500).optional(),
}).strict().superRefine((value, ctx) => {
  const ordenes = value.etapas.map((etapa) => etapa.orden).sort((a, b) => a - b);
  if (new Set(ordenes).size !== ordenes.length || ordenes.some((orden, index) => orden !== index + 1)) {
    ctx.addIssue({ code: 'custom', path: ['etapas'], message: 'Numere las etapas en orden consecutivo desde 1.' });
  }
  if (value.etapas.some((etapa, index) => index > 0 && etapa.orden <= value.etapas[index - 1]!.orden)) {
    ctx.addIssue({ code: 'custom', path: ['etapas'], message: 'Ordene las etapas de menor a mayor.' });
  }
  const tesoreria = value.etapas.filter((etapa) => etapa.area === 'TESORERIA');
  if (tesoreria.length !== 1) {
    ctx.addIssue({ code: 'custom', path: ['etapas'], message: 'La ruta debe incluir Tesorería exactamente una vez.' });
  } else {
    const siguiente = value.etapas.find((etapa) => etapa.orden === tesoreria[0]!.orden + 1);
    if (!siguiente || siguiente.area === 'ENTREGA' || siguiente.area === 'TESORERIA') {
      ctx.addIssue({ code: 'custom', path: ['etapas'], message: 'Defina un área institucional después de Tesorería para continuar el expediente.' });
    }
  }
  if (new Set(value.etapas.map((etapa) => etapa.area)).size !== value.etapas.length) {
    ctx.addIssue({ code: 'custom', path: ['etapas'], message: 'No repita la misma área dentro de una ruta.' });
  }
});

const cambioEstadoSchema = z.object({
  estado: z.enum(['VERIFICADO', 'RECHAZADO', 'ANULADO']),
  motivo: z.string().trim().max(500).optional(),
  registroOficialReferencia: z.string().trim().min(3).max(160).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.estado === 'VERIFICADO' && !value.registroOficialReferencia) {
    ctx.addIssue({ code: 'custom', path: ['registroOficialReferencia'], message: 'La conciliación requiere la referencia del registro oficial consultado.' });
  }
  if (value.estado !== 'VERIFICADO' && value.registroOficialReferencia) {
    ctx.addIssue({ code: 'custom', path: ['registroOficialReferencia'], message: 'La referencia oficial solo aplica al verificar un pago.' });
  }
});

function idCuenta(req: Request): string {
  const actorId = req.cuentaActual?.idUsuario;
  if (!actorId) throw new Error('La identidad autenticada es requerida.');
  return actorId;
}

export function crearRouterTarifarioPublico(pool: Pool): Router {
  const router = Router();
  const servicio = new TesoreriaService(pool);

  router.get('/tarifario', async (_req, res) => {
    const tarifas = await servicio.listarTarifario(true);
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
    res.json({
      version: 'TUPA-2026',
      fuente: 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf',
      tarifas: tarifas.map((tarifa) => ({
        id: tarifa.tarifa_id,
        codigo: tarifa.codigo_interno,
        variante: tarifa.variante,
        seccion: tarifa.seccion,
        concepto: tarifa.concepto,
        unidad: tarifa.unidad,
        montoUnitario: tarifa.modo_importe === 'FIJO' ? tarifa.monto_unitario : null,
        modoImporte: tarifa.modo_importe,
        observacion: tarifa.observacion,
      })),
    });
  });

  router.get('/resultado/:cut', async (req, res) => {
    const cut = z.string().regex(CUT_PATTERN).parse(req.params.cut);
    const pagos = await servicio.listarResultadosPorCut(cut);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      cut,
      pagos: pagos.map(({ codigo, concepto, estado, actualizadoEn }) => ({ codigo, concepto, estado, actualizadoEn })),
    });
  });

  return router;
}

export function crearRouterAdminTesoreria(pool: Pool): Router {
  const router = Router();
  const servicio = new TesoreriaService(pool);
  const presentarTarifa = (tarifa: Awaited<ReturnType<TesoreriaService['listarTarifario']>>[number]) => ({
    id: tarifa.tarifa_id,
    version: tarifa.version_tupa,
    codigo: tarifa.codigo_interno,
    variante: tarifa.variante,
    seccion: tarifa.seccion,
    concepto: tarifa.concepto,
    unidad: tarifa.unidad,
    montoUnitario: tarifa.monto_unitario,
    modoImporte: tarifa.modo_importe,
    vigenteDesde: tarifa.vigente_desde,
    vigenteHasta: tarifa.vigente_hasta,
    fuente: tarifa.fuente_documental,
    observacion: tarifa.observacion,
  });
  const presentarPago = (pago: Awaited<ReturnType<TesoreriaService['registrarPago']>>) => ({
    id: pago.pago_id,
    codigo: pago.codigo_concepto,
    variante: pago.variante_concepto,
    versionTupa: pago.version_tupa,
    concepto: pago.concepto_snapshot,
    unidad: pago.unidad_snapshot,
    documentoPagador: pago.documento_pagador,
    nombrePagador: pago.nombre_pagador,
    referenciaExpediente: pago.referencia_expediente,
    cantidad: pago.cantidad,
    importeUnitario: pago.importe_unitario,
    importeTotal: pago.importe_total,
    referenciaContrato: pago.referencia_contrato,
    medioPago: pago.medio_pago,
    referenciaPago: pago.referencia_pago,
    fechaPago: pago.fecha_pago,
    estado: pago.estado,
    notaRevision: pago.nota_revision,
    registradoEn: pago.registrado_en,
    revisadoEn: pago.revisado_en,
    pagoReemplazadoId: pago.pago_reemplazado_id,
    documentoAdjuntoId: pago.documento_adjunto_id,
    cantidadDesglose: pago.cantidad_desglose,
    adeudosVerificados: pago.adeudos_verificados,
    contratoVerificado: pago.contrato_verificado,
    contratoVerificadoPor: pago.contrato_verificado_por,
    contratoVerificadoEn: pago.contrato_verificado_en,
  });

  router.get('/tarifario', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (_req, res) => {
    res.json({ tarifas: (await servicio.listarTarifario(false)).map(presentarTarifa) });
  });

  router.get('/resumen', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (_req, res) => {
    const resumen = await servicio.obtenerResumen();
    res.json({ resumen: {
      pendientes: resumen.pendientes,
      verificados: resumen.verificados,
      rechazados: resumen.rechazados,
      anulados: resumen.anulados,
      recaudadoHoy: resumen.recaudado_hoy,
      recaudadoSemana: resumen.recaudado_semana,
      recaudadoMes: resumen.recaudado_mes,
    } });
  });

  router.get('/bandeja', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (req, res) => {
    const filtros = filtrosBandejaSchema.parse(req.query);
    const resultado = await servicio.listarBandeja(filtros);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(resultado);
  });

  router.get('/expedientes/:id/trazabilidad', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (req, res) => {
    const expedienteId = z.string().uuid().parse(req.params.id);
    const roles = req.cuentaActual?.roles ?? [];
    const historial = await servicio.obtenerTrazabilidadExpediente(expedienteId, idCuenta(req), roles);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(historial);
  });

  router.get('/pagos', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (req, res) => {
    const filtros = filtrosPagosSchema.parse(req.query);
    if (filtros.desde && filtros.hasta && filtros.desde > filtros.hasta) {
      throw new ValidationError({
        message: 'El rango de fechas no es válido.',
        invalidParams: [{ name: 'desde', reason: 'La fecha inicial no puede ser posterior a la fecha final.' }],
      });
    }
    const resultado = await servicio.listarPagos({ ...filtros, estado: filtros.estado as EstadoPagoTesoreria | undefined });
    res.json({ ...resultado, items: resultado.items.map((pago) => presentarPago(pago)) });
  });

  router.get('/resultado/:cut', autorizarPermisos(pool, PERMISOS_TESORERIA.RESULTADO), async (req, res) => {
    const cut = z.string().regex(CUT_PATTERN).parse(req.params.cut);
    const pagos = await servicio.listarResultadosPorCut(cut);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ cut, pagos });
  });

  router.get('/pagos/:id/eventos', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (req, res) => {
    const pagoId = z.string().uuid().parse(req.params.id);
    const eventos = await servicio.listarEventosPago(pagoId);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ eventos: eventos.map((evento) => ({
      estadoAnterior: evento.estado_anterior,
      estadoNuevo: evento.estado_nuevo,
      motivo: evento.motivo,
      registroOficialReferencia: evento.registro_oficial_referencia,
      ocurridoEn: evento.ocurrido_en,
    })) });
  });

  router.get('/pagos/:id/comprobante', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (req, res) => {
    const pagoId = z.string().uuid().parse(req.params.id);
    const adjunto = await servicio.obtenerComprobantePago(pagoId);
    if (!adjunto) {
      res.status(404).json({ detail: 'El pago no tiene un comprobante adjunto al expediente.' });
      return;
    }
    const config = obtenerConfiguracionS3();
    const downloadUrl = generarUrlPresigned(adjunto.key, { ...config, endpoint: config.publicEndpoint, bucket: adjunto.bucket }, { metodo: 'GET' });
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ nombreArchivo: adjunto.nombreArchivo, downloadUrl, expiraEnSegundos: config.presignExpirationSegundos });
  });

  router.get('/documentos', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (req, res) => {
    const cut = z.string().regex(CUT_PATTERN).parse(req.query.cut);
    const documentos = await servicio.listarAdjuntosExpediente(cut);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ documentos });
  });

  router.get('/documentos/:documentoId/descarga', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (req, res) => {
    const documentoId = z.string().uuid().parse(req.params.documentoId);
    const cut = z.string().regex(CUT_PATTERN).parse(req.query.cut);
    const adjunto = await servicio.obtenerAdjuntoExpediente(cut, documentoId);
    if (!adjunto) {
      res.status(404).json({ detail: 'El documento no pertenece al expediente consultado.' });
      return;
    }
    const config = obtenerConfiguracionS3();
    const downloadUrl = generarUrlPresigned(adjunto.key, { ...config, endpoint: config.publicEndpoint, bucket: adjunto.bucket }, { metodo: 'GET' });
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ nombreArchivo: adjunto.nombreArchivo, downloadUrl, expiraEnSegundos: config.presignExpirationSegundos });
  });

  router.post('/expedientes/:id/recepcion', autorizarPermisos(pool, PERMISOS_TESORERIA.REGISTRAR), async (req, res) => {
    const expedienteId = z.string().uuid().parse(req.params.id);
    await servicio.recibirExpediente(expedienteId, idCuenta(req));
    res.status(204).end();
  });

  router.get('/reportes/conceptos', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (req, res) => {
    const filtros = z.object({ desde: fechaIso.optional(), hasta: fechaIso.optional() }).strict().parse(req.query);
    if (filtros.desde && filtros.hasta && filtros.desde > filtros.hasta) {
      throw new ValidationError({
        message: 'El rango de fechas no es válido.',
        invalidParams: [{ name: 'desde', reason: 'La fecha inicial no puede ser posterior a la fecha final.' }],
      });
    }
    const items = await servicio.obtenerReporteConceptos(filtros.desde, filtros.hasta);
    res.json({ desde: filtros.desde ?? null, hasta: filtros.hasta ?? null, items });
  });

  router.get('/rutas-tupa', autorizarPermisos(pool, PERMISOS_TESORERIA.LEER), async (_req, res) => {
    const rutas = await servicio.listarRutasTupa();
    res.json({ rutas: rutas.map((ruta) => ({
      id: ruta.tarifa_id,
      version: ruta.version_tupa,
      codigo: ruta.codigo_interno,
      variante: ruta.variante,
      seccion: ruta.seccion,
      concepto: ruta.concepto,
      unidad: ruta.unidad,
      montoUnitario: ruta.monto_unitario,
      modoImporte: ruta.modo_importe,
      estado: ruta.estado,
      etapas: ruta.etapas,
      observacion: ruta.observacion,
      actualizadoEn: ruta.actualizado_en,
      aprobadoEn: ruta.aprobado_en,
    })) });
  });

  router.put('/rutas-tupa/:tarifaId', autorizarPermisos(pool, PERMISOS_TESORERIA.CONFIGURAR_RUTAS), async (req, res) => {
    const tarifaId = z.string().uuid().parse(req.params.tarifaId);
    const entrada = borradorRutaSchema.parse(req.body);
    await servicio.guardarBorradorRuta(tarifaId, entrada.etapas, entrada.observacion, idCuenta(req));
    res.status(204).end();
  });

  router.patch('/rutas-tupa/:tarifaId/aprobacion', autorizarPermisos(pool, PERMISOS_TESORERIA.APROBAR_RUTAS), async (req, res) => {
    const tarifaId = z.string().uuid().parse(req.params.tarifaId);
    await servicio.aprobarRutaTupa(tarifaId, idCuenta(req));
    res.status(204).end();
  });

  router.post('/pagos', autorizarPermisos(pool, PERMISOS_TESORERIA.REGISTRAR), async (req, res) => {
    const entrada = nuevoPagoSchema.parse(req.body);
    const clave = req.get('Idempotency-Key');
    const claveIdempotencia = clave ? z.string().uuid().parse(clave) : undefined;
    const pago = await servicio.registrarPago(entrada, idCuenta(req), claveIdempotencia);
    res.status(201).json({ pago: presentarPago(pago) });
  });

  router.post('/pagos/:id/subsanaciones', autorizarPermisos(pool, PERMISOS_TESORERIA.REGISTRAR), async (req, res) => {
    const pagoId = z.string().uuid().parse(req.params.id);
    const entrada = subsanarPagoSchema.parse(req.body);
    const clave = req.get('Idempotency-Key');
    const claveIdempotencia = clave ? z.string().uuid().parse(clave) : undefined;
    const pago = await servicio.subsanarPago(pagoId, entrada, idCuenta(req), claveIdempotencia);
    res.status(201).json({ pago: presentarPago(pago) });
  });

  router.patch('/pagos/:id/estado', autorizarPermisos(pool, PERMISOS_TESORERIA.VALIDAR), async (req, res) => {
    const pagoId = z.string().uuid().parse(req.params.id);
    const cambio = cambioEstadoSchema.parse(req.body);
    const resultado = await servicio.cambiarEstadoPago(pagoId, cambio, idCuenta(req));
    res.json({ pago: presentarPago(resultado.pago), continuacion: resultado.continuacion });
  });

  return router;
}
