import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { ActorProviderRutaDoc } from './rutadoc.actor-provider.js';
import { UnauthorizedError, ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';

export function crearRouterMesaPartes(pool: Pool, proveedorActor?: ActorProviderRutaDoc): Router {
  const router = Router();

  async function resolverActor(req: Request) {
    if (proveedorActor) {
      const actor = await proveedorActor.obtenerActor(req);
      if (actor) return actor;
    }
    const u = (req as any).user;
    if (u && u.id) return u;
    return null;
  }

  // Middleware de autorización estricta para las 12 bandejas especializadas de Mesa de Partes (LPAG).
  // Solo el rol operativo MESA_PARTES puede consultar los contadores globales, el listado con datos
  // de solicitantes y los cargos de recepción. La facultad aislada TRAMICORE_DEVOLUCION_EVALUAR no
  // concede acceso general a las bandejas de recepción documentaria.
  router.use(async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const actor = await resolverActor(req);
      if (!actor) throw new UnauthorizedError();
      const roles = (Array.isArray(actor.roles) ? actor.roles : [actor.rol]).filter(Boolean);
      const permisos = Array.isArray(actor.permisos) ? actor.permisos : [];
      const esContextoPersonal = roles.includes('PERSONAL');
      const tieneRolMesaPartes =
        roles.includes('MESA_PARTES') ||
        permisos.some((p: any) => p && (p.codigo === 'EXPEDIENTE_REGISTRAR' || p.codigo === 'EXPEDIENTE_RECEPCIONAR'));
      if (esContextoPersonal || !tieneRolMesaPartes) {
        throw new ForbiddenError({
          detail: 'Acceso restringido a Mesa de Partes: su rol o contexto activo no posee facultad operativa sobre las bandejas especializadas de recepción LPAG.',
        });
      }
      (req as Request & { actorMesaPartes?: typeof actor }).actorMesaPartes = actor;
      next();
    } catch (err) {
      next(err);
    }
  });

  const excluirLimpiezaAcademica = process.env.SIGD_ENTORNO_OFICIAL !== 'true';
  const filtroTestCleanupSql = excluirLimpiezaAcademica
    ? `AND NOT EXISTS (
         SELECT 1 FROM sigd_tra.asiento_registro ar_tc
          WHERE ar_tc.expediente_id = e.expediente_id
            AND ar_tc.anulado = TRUE
            AND ar_tc.motivo_anulacion = 'TEST_CLEANUP'
       )`
    : '';

  // GET /api/v1/mesa-partes/contadores - 12 Bandejas especializadas
  router.get('/contadores', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const sql = `
        SELECT
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'REGISTRADO')::int AS pendientes_recepcion,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'RECEPCIONADO')::int AS recepcionados,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) IN ('RECEPCIONADO', 'EN_CALIFICACION'))::int AS pendientes_calificacion,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'OBSERVADO')::int AS observados,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'OBSERVADO')::int AS pendientes_subsanacion,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'SUBSANADO')::int AS subsanados,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'EN_CALIFICACION')::int AS conformes,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'CERRADO' OR doc.estado = 'ANULADO')::int AS rechazados,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) IN ('RECEPCIONADO', 'EN_CALIFICACION', 'SUBSANADO'))::int AS pendientes_derivacion,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'DERIVADO')::int AS derivados,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'DERIVADO')::int AS pendientes_recepcion_destino,
          COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) IN ('ATENDIDO', 'RESUELTO', 'ARCHIVADO'))::int AS atendidos
        FROM sigd_tra.expediente e
        LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
        LEFT JOIN sigd_doc.expediente doc ON doc.expediente_id = e.expediente_id
        WHERE 1=1
          ${filtroTestCleanupSql}
      `;
      const { rows } = await pool.query(sql);
      res.json({
        ok: true,
        fechaHora: new Date().toISOString(),
        contadores: rows[0],
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/v1/mesa-partes/expedientes?bandeja=...
  router.get('/expedientes', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const bandeja = String(req.query.bandeja || 'pendientes_recepcion').toLowerCase();
      const limite = Math.min(Number(req.query.limite || 50), 100);
      const pagina = Math.max(Number(req.query.pagina || 1), 1);
      const offset = (pagina - 1) * limite;
      const busqueda = req.query.busqueda ? `%${String(req.query.busqueda).trim()}%` : null;

      let filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) = 'REGISTRADO'";
      switch (bandeja) {
        case 'recepcionados':
          filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) = 'RECEPCIONADO'";
          break;
        case 'pendientes_calificacion':
          filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) IN ('RECEPCIONADO', 'EN_CALIFICACION')";
          break;
        case 'observados':
        case 'pendientes_subsanacion':
          filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) = 'OBSERVADO'";
          break;
        case 'subsanados':
          filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) = 'SUBSANADO'";
          break;
        case 'conformes':
          filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) = 'EN_CALIFICACION'";
          break;
        case 'rechazados':
          filtroBandejaSql = "(COALESCE(ultimo.estado_nuevo, e.estado) = 'CERRADO' OR doc.estado = 'ANULADO')";
          break;
        case 'pendientes_derivacion':
          filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) IN ('RECEPCIONADO', 'EN_CALIFICACION', 'SUBSANADO')";
          break;
        case 'derivados':
        case 'pendientes_recepcion_destino':
          filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) = 'DERIVADO'";
          break;
        case 'atendidos':
          filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) IN ('ATENDIDO', 'RESUELTO', 'ARCHIVADO')";
          break;
        default:
          filtroBandejaSql = "COALESCE(ultimo.estado_nuevo, e.estado) = 'REGISTRADO'";
      }

      const params: any[] = [limite, offset];
      let filtroBusquedaSql = '';
      let filtroBusquedaCountSql = '';
      if (busqueda) {
        params.push(busqueda);
        filtroBusquedaSql = `AND (e.codigo_expediente ILIKE $3::text OR COALESCE(doc.asunto, ar.asunto) ILIKE $3::text OR pn.nombre_completo ILIKE $3::text OR e.dni_solicitante ILIKE $3::text)`;
        filtroBusquedaCountSql = `AND (e.codigo_expediente ILIKE $1::text OR COALESCE(doc.asunto, ar.asunto) ILIKE $1::text OR pn.nombre_completo ILIKE $1::text OR e.dni_solicitante ILIKE $1::text)`;
      }

      const querySql = `
        SELECT
          e.expediente_id AS "idExpediente",
          e.codigo_expediente AS cut,
          COALESCE(doc.asunto, ar.asunto, 'Trámite Institucional') AS asunto,
          COALESCE(ultimo.estado_nuevo, e.estado) AS "estadoActual",
          e.fecha_radicacion AS "fechaRadicacion",
          COALESCE(ar.canal_ingreso, 'MESA_VIRTUAL') AS "canalIngreso",
          COALESCE(tt.denominacion, 'Trámite TUPA') AS "procedimientoTupa",
          tt.codigo AS "codigoTupa",
          a.nombre AS "areaDestino",
          COALESCE(pn.nombre_completo, CONCAT(pn.nombres, ' ', pn.apellidos), 'Ciudadano') AS "solicitanteNombre",
          COALESCE(e.dni_solicitante, '—') AS "solicitanteDni",
          m.datos->'cargo' AS cargo,
          COALESCE(hab.requiere_pago, op.importe > 0, FALSE) AS "requierePago",
          CASE
            WHEN COALESCE(hab.requiere_pago, op.importe > 0, FALSE) IS FALSE THEN 'NO_REQUIERE'
            WHEN (ult_pago.pago_id IS NOT NULL AND ult_pago.estado = 'VERIFICADO' AND ult_pago.devolucion_activa IS FALSE) OR hab.estado_pago = 'PAGADO' THEN 'PAGADO'
            ELSE 'PAGO_PENDIENTE'
          END AS "estadoEconomico",
          CASE
            WHEN (ult_pago.pago_id IS NOT NULL AND ult_pago.estado = 'VERIFICADO' AND ult_pago.devolucion_activa IS FALSE) OR hab.estado_pago = 'PAGADO' THEN TRUE
            ELSE FALSE
          END AS "pagoVerificado",
          COALESCE(ult_pago.importe_aplicado, op.importe, 0)::float AS importe,
          ult_pago.numero_recibo::text AS "numeroRecibo",
          ult_pago.fecha_operacion AS "fechaPago",
          CASE
            WHEN (ult_pago.pago_id IS NOT NULL AND ult_pago.estado = 'VERIFICADO' AND ult_pago.devolucion_activa IS FALSE) OR hab.estado_pago = 'PAGADO'
            THEN CONCAT('/api/v1/tesoreria/pasarela/expedientes/', e.codigo_expediente, '/comprobante/pdf')
            ELSE NULL
          END AS "comprobantePdfUrl"
        FROM sigd_tra.expediente e
        LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
        LEFT JOIN sigd_rut.movimiento_tramite m ON m.id_movimiento = ultimo.id_movimiento
        LEFT JOIN sigd_doc.expediente doc ON doc.expediente_id = e.expediente_id
        LEFT JOIN (
          SELECT DISTINCT ON (expediente_id) expediente_id, canal_ingreso, asunto
          FROM sigd_tra.asiento_registro
          WHERE anulado = FALSE
          ORDER BY expediente_id, numero_registro ASC
        ) ar ON ar.expediente_id = e.expediente_id
        LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = doc.tipo_tramite_id
        LEFT JOIN sigd_org.area a ON a.area_id = e.area_destino_id
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
        LEFT JOIN sigd_tra.expediente_habilitacion hab ON hab.expediente_id = e.expediente_id
        LEFT JOIN sigd_tes.aplicacion_pago ap ON ap.expediente_id = e.expediente_id
        LEFT JOIN sigd_tes.orden_pago op ON op.id = ap.orden_id
        LEFT JOIN LATERAL (
          SELECT
            p.id AS pago_id,
            p.numero_recibo,
            p.importe_aplicado,
            p.fecha_operacion,
            p.documento_id,
            p.estado,
            EXISTS (SELECT 1 FROM sigd_tes.devolucion d WHERE d.pago_id = p.id AND d.estado <> 'RECHAZADA') AS devolucion_activa
          FROM sigd_tes.pago p
          WHERE p.orden_id = op.id
          ORDER BY (p.estado = 'VERIFICADO') DESC, p.fecha_operacion DESC
          LIMIT 1
        ) ult_pago ON TRUE
        WHERE ${filtroBandejaSql}
          ${filtroTestCleanupSql}
          ${filtroBusquedaSql}
        ORDER BY e.fecha_radicacion DESC
        LIMIT $1 OFFSET $2
      `;

      const { rows } = await pool.query(querySql, params);

      const countSql = `
        SELECT COUNT(*)::int AS total
        FROM sigd_tra.expediente e
        LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
        LEFT JOIN sigd_doc.expediente doc ON doc.expediente_id = e.expediente_id
        LEFT JOIN (
          SELECT DISTINCT ON (expediente_id) expediente_id, canal_ingreso, asunto
          FROM sigd_tra.asiento_registro
          WHERE anulado = FALSE
          ORDER BY expediente_id, numero_registro ASC
        ) ar ON ar.expediente_id = e.expediente_id
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
        WHERE ${filtroBandejaSql}
          ${filtroTestCleanupSql}
          ${filtroBusquedaCountSql}
      `;
      const countRes = await pool.query(countSql, busqueda ? [busqueda] : []);
      const total = countRes.rows[0]?.total || 0;

      res.json({
        ok: true,
        bandeja,
        pagina,
        limite,
        total,
        totalPaginas: Math.ceil(total / limite),
        items: rows,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/v1/mesa-partes/expedientes/:id/cargo
  router.get('/expedientes/:id/cargo', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const query = `
        SELECT
          e.codigo_expediente AS cut,
          COALESCE(doc.asunto, ar.asunto, 'Trámite Institucional') AS asunto,
          e.fecha_radicacion,
          COALESCE(pn.nombre_completo, CONCAT(pn.nombres, ' ', pn.apellidos), 'Ciudadano') AS solicitante,
          COALESCE(e.dni_solicitante, '—') AS dni,
          m.fecha_hora AS "fechaRecepcion",
          m.datos->'cargo' AS cargo,
          m.datos->>'observaciones' AS observaciones
        FROM sigd_tra.expediente e
        JOIN sigd_rut.movimiento_tramite m ON m.expediente_id = e.expediente_id AND m.evento = 'RECEPCION'
        LEFT JOIN sigd_doc.expediente doc ON doc.expediente_id = e.expediente_id
        LEFT JOIN (
          SELECT DISTINCT ON (expediente_id) expediente_id, asunto
          FROM sigd_tra.asiento_registro
          WHERE anulado = FALSE
          ORDER BY expediente_id, numero_registro ASC
        ) ar ON ar.expediente_id = e.expediente_id
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
        WHERE e.expediente_id = $1::uuid
        ORDER BY m.secuencia DESC
        LIMIT 1
      `;
      const { rows } = await pool.query(query, [id]);
      if (rows.length === 0) {
        throw new NotFoundError({ detail: 'No se encontró cargo de recepción oficial para este expediente.' });
      }
      res.json({ ok: true, cargoData: rows[0] });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
