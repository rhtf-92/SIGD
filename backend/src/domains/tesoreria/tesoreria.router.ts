import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { exigirRoles } from '../../core/auth/exigirRol.js';
import {
  actualizarMedioPagoSchema,
  anularOrdenSchema,
  codigoMedioPagoSchema,
  configurarSubdireccionSchema,
  configurarTarifaSchema,
  cutParamSchema,
  listarOrdenesQuerySchema,
  rechazarPagoSchema,
  registrarComprobantePublicoSchema,
  uuidParamSchema,
  validarPagoSchema,
} from './tesoreria.schemas.js';
import { TesoreriaService } from './tesoreria.service.js';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

function manejar(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };
}

export function crearRouterTesoreria(pool: Pool): Router {
  const router = Router();
  const service = new TesoreriaService(pool);

  // Medios de pago activos para instrucciones públicas / paso final
  router.get(
    '/medios-pago/activos',
    manejar(async (_req, res) => {
      const items = await service.listarMediosPago(true);
      res.status(200).json({ items });
    }),
  );

  // Liquidación puntual del trámite (pública para consulta previa al finalizar el wizard)
  router.get(
    '/tramites/:tramiteVersionId/liquidacion',
    manejar(async (req, res) => {
      const tramiteVersionId = uuidParamSchema.parse(req.params['tramiteVersionId']);
      const liquidacion = await service.obtenerLiquidacionTramite(tramiteVersionId);
      res.status(200).json(liquidacion);
    }),
  );

  // Registro público del comprobante / N° de operación por código CUT (pasa a EN_VERIFICACION)
  router.post(
    '/consulta/:cut/comprobante',
    manejar(async (req, res) => {
      const cut = cutParamSchema.parse(req.params['cut']);
      const datos = registrarComprobantePublicoSchema.parse(req.body);
      const pago = await service.registrarComprobantePublicoPorCut(cut, datos);
      res.status(200).json({ pago });
    }),
  );

  // Administración de medios de pago configurables (solo Tesorero y Administrador)
  router.get(
    '/admin/medios-pago',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (_req, res) => {
      const items = await service.listarMediosPago(false);
      res.status(200).json({ items });
    }),
  );

  router.put(
    '/admin/medios-pago/:codigo',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (req, res) => {
      const codigo = codigoMedioPagoSchema.parse(req.params['codigo']);
      const datos = actualizarMedioPagoSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');
      const actualizado = await service.actualizarMedioPago(codigo, datos, actorId);
      res.status(200).json(actualizado);
    }),
  );

  // Administración de tarifas por trámite del TUPA vigente
  router.get(
    '/admin/tarifas',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (_req, res) => {
      const items = await service.listarTarifasTupaVigente();
      res.status(200).json({ items });
    }),
  );

  router.put(
    '/admin/tarifas/:tramiteVersionId',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (req, res) => {
      const tramiteVersionId = uuidParamSchema.parse(req.params['tramiteVersionId']);
      const datos = configurarTarifaSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');
      const tarifa = await service.configurarTarifaTramite(tramiteVersionId, datos, actorId);
      res.status(200).json(tarifa);
    }),
  );

  // Administración del enlace orgánico con Subdirección
  router.get(
    '/admin/flujo',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (_req, res) => {
      const flujo = await service.obtenerConfiguracionFlujo();
      res.status(200).json(flujo);
    }),
  );

  router.put(
    '/admin/flujo/subdireccion',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (req, res) => {
      const { areaId } = configurarSubdireccionSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');
      const flujo = await service.configurarAreaSubdireccion(areaId, actorId);
      res.status(200).json(flujo);
    }),
  );

  // Operación de Caja / Validación de pagos (exclusivo Tesorero y Administrador)
  router.get(
    '/ordenes',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (req, res) => {
      const filtros = listarOrdenesQuerySchema.parse(req.query);
      const resultado = await service.listarOrdenes(filtros);
      res.status(200).json(resultado);
    }),
  );

  router.get(
    '/ordenes/expediente/:expedienteId',
    exigirRoles('ADMINISTRADOR', 'TESORERO', 'DIRECTOR', 'MESA_PARTES', 'SECRETARIO', 'ESPECIALISTA'),
    manejar(async (req, res) => {
      const expedienteId = uuidParamSchema.parse(req.params['expedienteId']);
      const orden = await service.obtenerOrdenPorExpediente(expedienteId);
      res.status(200).json({ orden });
    }),
  );

  router.post(
    '/ordenes/:ordenPagoId/validar',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (req, res) => {
      const ordenPagoId = uuidParamSchema.parse(req.params['ordenPagoId']);
      const datos = validarPagoSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');
      const orden = await service.validarPago(ordenPagoId, datos, actorId);
      res.status(200).json(orden);
    }),
  );

  router.post(
    '/ordenes/:ordenPagoId/rechazar',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (req, res) => {
      const ordenPagoId = uuidParamSchema.parse(req.params['ordenPagoId']);
      const { motivo } = rechazarPagoSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');
      const orden = await service.rechazarPago(ordenPagoId, motivo, actorId);
      res.status(200).json(orden);
    }),
  );

  router.post(
    '/ordenes/:ordenPagoId/anular',
    exigirRoles('ADMINISTRADOR', 'TESORERO'),
    manejar(async (req, res) => {
      const ordenPagoId = uuidParamSchema.parse(req.params['ordenPagoId']);
      const { motivo } = anularOrdenSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');
      const orden = await service.anularOrden(ordenPagoId, motivo, actorId);
      res.status(200).json(orden);
    }),
  );

  return router;
}

export default crearRouterTesoreria;
