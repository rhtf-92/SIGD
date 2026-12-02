import { Router, type Request } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { autorizarPermisos } from '../../core/auth/auth.guard.js';
import { ValidationError } from '../../shared/domain/errors/index.js';
import { TesoreriaService, type EstadoPagoTesoreria } from './tesoreria.service.js';

const ESTADOS_PAGO = ['PENDIENTE_VALIDACION', 'VERIFICADO', 'RECHAZADO', 'ANULADO'] as const;
const PERMISOS_TESORERIA = {
  LEER: 'tesoreria:leer',
  REGISTRAR: 'tesoreria:registrar',
  VALIDAR: 'tesoreria:validar',
} as const;

const fechaIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((valor) => {
  const [anio, mes, dia] = valor.split("-").map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}, "Indique una fecha real con formato AAAA-MM-DD.");
const filtrosPagosSchema = z.object({
  estado: z.enum(ESTADOS_PAGO).optional(),
  busqueda: z.string().trim().max(160).optional(),
  desde: fechaIso.optional(),
  hasta: fechaIso.optional(),
  limite: z.coerce.number().int().min(1).max(100).default(25),
  pagina: z.coerce.number().int().min(1).max(100000).default(1),
}).strict();

const nuevoPagoSchema = z.object({
  tarifaId: z.string().uuid(),
  documentoPagador: z.string().trim().min(5).max(20).regex(/^[A-Za-z0-9-]+$/),
  nombrePagador: z.string().trim().min(3).max(180),
  referenciaExpediente: z.string().trim().min(1).max(80).optional(),
  cantidad: z.number().finite().positive().max(100000).refine((value) => Number(value.toFixed(3)) === value, {
    message: 'Use hasta tres decimales.',
  }).default(1),
  importeUnitario: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/).optional(),
  referenciaContrato: z.string().trim().min(3).max(120).optional(),
  medioPago: z.enum(['BANCO_NACION', 'TRANSFERENCIA', 'CAJA', 'OTRO']),
  referenciaPago: z.string().trim().min(1).max(100),
  fechaPago: fechaIso,
}).strict();

const cambioEstadoSchema = z.object({
  estado: z.enum(['VERIFICADO', 'RECHAZADO', 'ANULADO']),
  motivo: z.string().trim().max(500).optional(),
}).strict();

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
      recaudadoMes: resumen.recaudado_mes,
    } });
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

  router.post('/pagos', autorizarPermisos(pool, PERMISOS_TESORERIA.REGISTRAR), async (req, res) => {
    const entrada = nuevoPagoSchema.parse(req.body);
    const pago = await servicio.registrarPago(entrada, idCuenta(req));
    res.status(201).json({ pago: presentarPago(pago) });
  });

  router.patch('/pagos/:id/estado', autorizarPermisos(pool, PERMISOS_TESORERIA.VALIDAR), async (req, res) => {
    const pagoId = z.string().uuid().parse(req.params.id);
    const cambio = cambioEstadoSchema.parse(req.body);
    const pago = await servicio.cambiarEstadoPago(pagoId, cambio, idCuenta(req));
    res.json({ pago: presentarPago(pago) });
  });

  return router;
}
