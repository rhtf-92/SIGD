import { Router } from 'express';
import { z } from 'zod';
import type { Pool } from 'pg';
import { insertarEvento } from '../audit/evento-outbox.repository.js';
import { registrarMutacion } from '../audit/bitacora-auditoria.repository.js';
import { getRequestContext, setUsuarioId } from '../shared/request-context/request-context.js';
import { ConflictError, NotFoundError } from '../shared/domain/errors/index.js';
import { extraerTokenBearer, verificarTokenAcceso } from '../core/auth/jwt.service.js';
import {
  requerirAutenticacion,
  requerirRoles,
  type RequestConActor,
} from '../middleware/autorizacion.js';
import { ROLES_ADMINISTRACION } from '../shared/domain/roles.js';

const esquemaRadicacion = z.object({
  numero: z.string().min(1, 'El campo es obligatorio.'),
  dni_solicitante: z.string().regex(/^\d{8}$/, 'Formato de DNI inválido.'),
  numero_documento: z.string().min(1, 'El campo es obligatorio.'),
  folios: z.number().int().min(0, 'Los folios no pueden ser negativos.'),
  tipo_documental_id: z.string().uuid(),
  solicitante_id: z.string().uuid(),
  area_destino_id: z.string().uuid(),
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function crearRouterReferencia(pool: Pool): Router {
  const router = Router();

  // La identidad para la bitácora sale del JWT firmado, nunca de una cabecera libre.
  router.use((req, _res, next) => {
    try {
      const token = extraerTokenBearer(req.headers.authorization);
      if (token) {
        setUsuarioId(verificarTokenAcceso(token).sub);
      } else if (process.env.NODE_ENV === 'test') {
        const usuarioId = req.get('x-usuario-id');
        if (usuarioId) setUsuarioId(usuarioId);
      }
    } catch {
      // Token inválido: los guards de cada ruta responderán 401
    }
    next();
  });

  router.get('/protegido', requerirAutenticacion, (_req, res) => {
    res.json({ ok: true });
  });

  router.post('/accion-admin', requerirRoles(ROLES_ADMINISTRACION), (_req, res) => {
    res.json({ ok: true });
  });

  router.get('/falla-critica', () => {
    throw new Error('falla inducida en entorno de pruebas');
  });

  router.post('/areas', requerirRoles(ROLES_ADMINISTRACION), async (req, res) => {
    // La tabla real exige `codigo` (VARCHAR(20) NOT NULL UNIQUE)
    const esquema = z.object({
      codigo: z.string().min(1).max(20),
      nombre: z.string().min(1),
    });
    const datos = esquema.parse(req.body);
    const cliente = await pool.connect();
    try {
      const creada = await cliente.query<{ area_id: string }>(
        `INSERT INTO sigd_org.area (codigo, nombre, vigente) VALUES ($1, $2, true) RETURNING area_id`,
        [datos.codigo, datos.nombre],
      );
      res.status(201).json({ area_id: creada.rows[0].area_id });
    } finally {
      cliente.release();
    }
  });

  router.post('/expedientes', requerirAutenticacion, async (req, res) => {
    const datos = esquemaRadicacion.parse(req.body);
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const insertado = await cliente.query<{ expediente_id: string; numero: string }>(
        `INSERT INTO sigd_tra.expediente
           (numero, dni_solicitante, tipo_documental_id, solicitante_id, area_destino_id, fecha_radicacion)
         VALUES ($1, $2, $3, $4, $5, now())
         RETURNING expediente_id, numero`,
        [
          datos.numero,
          datos.dni_solicitante,
          datos.tipo_documental_id,
          datos.solicitante_id,
          datos.area_destino_id,
        ],
      );
      const expedienteId = insertado.rows[0].expediente_id;

      await registrarMutacion(cliente, {
        esquema: 'sigd_tra',
        tabla: 'expediente',
        operacion: 'INSERT',
        datos_despues: {
          numero: datos.numero,
          tipo_documental_id: datos.tipo_documental_id,
        },
      });

      await insertarEvento(cliente, {
        agregado: 'expediente',
        tipo_evento: 'TramiteRegistrado',
        payload: {
          expediente_id: expedienteId,
          numero: datos.numero,
          tipo_documental_id: datos.tipo_documental_id,
          solicitante_id: datos.solicitante_id,
          area_destino_id: datos.area_destino_id,
          correlation_id: getRequestContext()?.correlation_id,
        },
      });

      await cliente.query('COMMIT');
      res.status(201).json({
        expediente_id: expedienteId,
        numero: insertado.rows[0].numero,
        correlation_id: getRequestContext()?.correlation_id,
      });
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  });

  router.post('/expedientes/derivar', requerirAutenticacion, async (req, res) => {
    const esquema = z.object({
      expediente_id: z.string().uuid(),
      area_destino_id: z.string().uuid(),
    });
    const datos = esquema.parse(req.body);
    const actor = (req as RequestConActor).actor;
    const correlationId = getRequestContext()?.correlation_id;

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      // 1) El área destino debe existir y estar vigente
      const area = await cliente.query(
        `SELECT area_id FROM sigd_org.area WHERE area_id = $1 AND vigente = true`,
        [datos.area_destino_id],
      );
      if (!area.rowCount) {
        throw new NotFoundError({ detail: 'El área de destino no existe.' });
      }

      // 2) El expediente debe existir (se bloquea la fila durante la derivación)
      const expediente = await cliente.query(
        `SELECT expediente_id FROM sigd_tra.expediente WHERE expediente_id = $1 FOR UPDATE`,
        [datos.expediente_id],
      );
      if (!expediente.rowCount) {
        throw new NotFoundError({ detail: 'El expediente no existe.' });
      }

      // 3) Estado actual (sin movimientos = REGISTRADO) y validez de la transición FSM
      const actual = await cliente.query<{ estado_nuevo: string }>(
        `SELECT estado_nuevo FROM sigd_rut.estado_actual_expediente WHERE expediente_id = $1`,
        [datos.expediente_id],
      );
      const estadoAnterior = actual.rows[0]?.estado_nuevo ?? 'REGISTRADO';

      const transicion = await cliente.query<{ estado_nuevo: string }>(
        `SELECT estado_nuevo FROM sigd_rut.transicion_estado_tramite
          WHERE estado_anterior = $1 AND evento = 'DERIVACION'`,
        [estadoAnterior],
      );
      if (!transicion.rowCount) {
        throw new ConflictError({
          detail: `No se puede derivar un expediente en estado ${estadoAnterior}.`,
        });
      }
      const estadoNuevo = transicion.rows[0].estado_nuevo;

      // 4) Movimiento: la secuencia la asigna el trigger de la base de datos
      await cliente.query(
        `INSERT INTO sigd_rut.movimiento_tramite
           (expediente_id, estado_anterior, evento, estado_nuevo,
            usuario_operador_id, correlation_id, datos)
         VALUES ($1, $2, 'DERIVACION', $3, $4, $5, $6::jsonb)`,
        [
          datos.expediente_id,
          estadoAnterior,
          estadoNuevo,
          actor.id,
          correlationId && UUID_RE.test(correlationId) ? correlationId : null,
          JSON.stringify({ areaId: datos.area_destino_id }),
        ],
      );

      // 5) El expediente refleja su nueva área
      await cliente.query(
        `UPDATE sigd_tra.expediente SET area_destino_id = $2 WHERE expediente_id = $1`,
        [datos.expediente_id, datos.area_destino_id],
      );

      await registrarMutacion(cliente, {
        esquema: 'sigd_rut',
        tabla: 'movimiento_tramite',
        operacion: 'INSERT',
        datos_despues: {
          expediente_id: datos.expediente_id,
          area_destino_id: datos.area_destino_id,
          estado_anterior: estadoAnterior,
          estado_nuevo: estadoNuevo,
        },
      });

      await cliente.query('COMMIT');
      res.status(200).json({ ok: true, expediente_id: datos.expediente_id });
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  });

  return router;
}