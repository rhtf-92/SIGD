import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Pool, PoolClient } from 'pg';
import { DerivarExpedienteSchema } from './dto/derivarExpediente.dto.js';
import { AtenderExpedienteSchema } from './dto/atenderExpediente.dto.js';
import { ArchivarExpedienteSchema } from './dto/archivarExpediente.dto.js';
import { derivarExpediente, atenderExpediente, archivarExpediente } from './derivaciones.service.js';
import { exigirPagoValidadoParaAvanzar } from '../tesoreria/tesoreria.service.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { NotFoundError, UnauthorizedError, ValidationError } from '../../shared/domain/errors/index.js';
import { emitirNotificacionCasillaPorExpediente } from '../identicore/casillaNotificacion.service.js';

async function exigirPagoConSavepoint(cliente: PoolClient, expedienteId: string): Promise<void> {
  try {
    await cliente.query('SAVEPOINT sp_tes_pago');
    await exigirPagoValidadoParaAvanzar(cliente, expedienteId);
    await cliente.query('RELEASE SAVEPOINT sp_tes_pago');
  } catch (error) {
    await cliente.query('ROLLBACK TO SAVEPOINT sp_tes_pago').catch(() => undefined);
    if ((error as { code?: string } | null)?.code !== '42P01') {
      throw error;
    }
  }
}

export function crearRouterDerivaciones(pool: Pool): Router {
  const router = Router();

  // Endpoint #24 (T-BE-RD-06) - Derivación Documentaria
  // Prefijo esperado en app.ts: /api/v1/expedientes
  const handlerDerivar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      // 1. Validación del contrato de entrada mediante Zod
      const datos = DerivarExpedienteSchema.parse(req.body);

      // 2. Obtener conexión del pool para garantizar atomicidad
      const cliente = await pool.connect();

      try {
        await cliente.query('BEGIN');

        // 3. Ejecución de la lógica de negocio
        await derivarExpediente(cliente, expedienteId, datos);

        // 4. Confirmar transacción
        await cliente.query('COMMIT');

        // 5. Notificar en Casilla Electrónica del administrado (no bloqueante)
        const destinoPrincipal = datos.destinos.find((d) => !d.es_copia) ?? datos.destinos[0];
        if (destinoPrincipal) {
          pool
            .query<{ nombre: string }>(`SELECT nombre FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`, [
              destinoPrincipal.area_destino_id,
            ])
            .then((r) => r.rows[0]?.nombre ?? 'Unidad Orgánica competente')
            .catch(() => 'Unidad Orgánica competente')
            .then((nombreArea) =>
              emitirNotificacionCasillaPorExpediente(pool, {
                expedienteId,
                tipoCategoria: 'OFICIO',
                tipoActo: 'Derivación de Trámite',
                prioridad: 'NORMAL',
                asunto: `Su expediente fue derivado a ${nombreArea}`,
                unidadEmisora: nombreArea,
                resumenLegal: `El expediente ha sido derivado a ${nombreArea} para su evaluación. Proveído: ${datos.proveido}`,
              }),
            )
            .catch(() => undefined);
        }

        res.status(200).json({
          ok: true,
          mensaje: 'Derivación procesada y registrada exitosamente.',
          expediente_id: expedienteId,
          derivacionId: expedienteId,
          nuevoEstado: 'DERIVADO',
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/derivar', handlerDerivar);
  router.post('/:id/movimientos/derivar', handlerDerivar);

  // Endpoint #25 (T-BE-RD-07) - Atención Resolutiva
  router.post('/:id/atender', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const datos = AtenderExpedienteSchema.parse(req.body);
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await exigirPagoConSavepoint(cliente, expedienteId);
        await atenderExpediente(cliente, expedienteId, datos);
        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          mensaje: 'Atención resolutiva registrada exitosamente.',
          expediente_id: expedienteId,
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  // Endpoint (T-BE-RD-08) - Archivado Formal
  router.post('/:id/archivar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const datos = ArchivarExpedienteSchema.parse(req.body);
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await exigirPagoConSavepoint(cliente, expedienteId);
        await archivarExpediente(cliente, expedienteId, datos);
        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          mensaje: 'Archivado fisico registrado exitosamente.',
          expediente_id: expedienteId,
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  // Endpoints #29-acum (T-BE-RD-11) — Acumulación de Expedientes (Art. 160 LPAG)
  const handlerAcumular = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedientePrincipalId = String(req.params.id);
      const conexosLista: string[] = Array.isArray(req.body.expedientesConexos)
        ? req.body.expedientesConexos
            .map((c: unknown) =>
              typeof c === 'string'
                ? c
                : c && typeof c === 'object' && 'id' in c
                  ? String((c as { id: unknown }).id)
                  : '',
            )
            .filter(Boolean)
        : [];
      const accesorioUnico = req.body.expedienteAccesorioId || req.body.accesorioId;
      const accesorios =
        conexosLista.length > 0 ? conexosLista : accesorioUnico ? [String(accesorioUnico)] : [];
      const actoResolutivo =
        req.body.actoResolutivo ||
        req.body.motivo ||
        'Acumulación de expedientes conexos conforme al Art. 160 LPAG';

      if (accesorios.length === 0) {
        throw new ValidationError({
          message: 'Parámetros inválidos para acumulación.',
          invalidParams: [
            { name: 'expedienteAccesorioId', reason: 'Se requiere el identificador del expediente accesorio a acumular.' },
          ],
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await exigirPagoConSavepoint(cliente, expedientePrincipalId);
        let idAcumulacion: string | undefined;
        for (const accId of accesorios) {
          if (accId !== expedientePrincipalId) {
            await exigirPagoConSavepoint(cliente, accId);
          }
          const resultado = await cliente.query<{ id_acumulacion: string }>(
            'SELECT sigd_tra.acumular_expediente($1::uuid, $2::uuid, $3::text) AS id_acumulacion',
            [expedientePrincipalId, accId, actoResolutivo],
          );
          idAcumulacion = resultado.rows[0]?.id_acumulacion ?? idAcumulacion;
        }
        await cliente.query('COMMIT');

        res.status(200).json({
          ok: true,
          mensaje: 'Expediente acumulado formalmente según Art. 160 LPAG.',
          idAcumulacion,
          expedientePrincipalId,
          expedienteAccesorioId: accesorios[0],
        });
      } catch (error: any) {
        await cliente.query('ROLLBACK').catch(() => {});
        if (error?.code === '02000') {
          throw new NotFoundError({ detail: error.message || 'Expediente principal o accesorio no encontrado.' });
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/acumular', handlerAcumular);
  router.post('/:id/movimientos/acumular', handlerAcumular);

  // Endpoints #25-obs — Observación de Expediente
  const handlerObservar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const motivo = req.body.motivo || req.body.observacion || 'Expediente observado por requisitos pendientes';
      const usuarioActorId = getRequestContext()?.usuario_id;
      if (!usuarioActorId) {
        throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para observar.' });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await exigirPagoConSavepoint(cliente, expedienteId);

        const resEstado = await cliente.query<{ estado_nuevo: string; area_actual_id: string | null }>(
          `SELECT estado_nuevo, area_actual_id FROM sigd_rut.estado_actual_expediente WHERE expediente_id = $1::uuid`,
          [expedienteId],
        );
        let estadoActual: string;
        let areaActualId: string | null;
        if (resEstado.rowCount && resEstado.rows[0]) {
          estadoActual = resEstado.rows[0].estado_nuevo;
          areaActualId = resEstado.rows[0].area_actual_id;
        } else {
          const resExp = await cliente.query<{ estado: string; area_destino_id: string | null }>(
            `SELECT estado, area_destino_id FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
            [expedienteId],
          );
          if (!resExp.rowCount || !resExp.rows[0]) {
            throw new NotFoundError({ detail: `El expediente con ID ${expedienteId} no existe.` });
          }
          estadoActual = resExp.rows[0].estado || 'REGISTRADO';
          areaActualId = resExp.rows[0].area_destino_id;
        }

        if (estadoActual === 'REGISTRADO') {
          await cliente.query(
            `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
             VALUES ($1::uuid, 'REGISTRADO', 'RECEPCION', 'RECEPCIONADO', $2::uuid, $3::jsonb)`,
            [expedienteId, usuarioActorId, JSON.stringify({ areaId: areaActualId, resumen: 'Recepción previa a observación' })],
          );
          estadoActual = 'RECEPCIONADO';
        }
        if (estadoActual === 'RECEPCIONADO') {
          await cliente.query(
            `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
             VALUES ($1::uuid, 'RECEPCIONADO', 'INICIAR_CALIFICACION', 'EN_CALIFICACION', $2::uuid, $3::jsonb)`,
            [expedienteId, usuarioActorId, JSON.stringify({ areaId: areaActualId, resumen: 'Calificación previa a observación' })],
          );
          estadoActual = 'EN_CALIFICACION';
        }
        if (estadoActual === 'DERIVADO') {
          await cliente.query(
            `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
             VALUES ($1::uuid, 'DERIVADO', 'RECEPCION', 'EN_REVISION', $2::uuid, $3::jsonb)`,
            [expedienteId, usuarioActorId, JSON.stringify({ areaId: areaActualId, resumen: 'Recepción en área previa a observación' })],
          );
          estadoActual = 'EN_REVISION';
        }
        if (estadoActual === 'SUBSANADO') {
          await cliente.query(
            `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
             VALUES ($1::uuid, 'SUBSANADO', 'INICIAR_REVISION', 'EN_REVISION', $2::uuid, $3::jsonb)`,
            [expedienteId, usuarioActorId, JSON.stringify({ areaId: areaActualId, resumen: 'Revisión previa a nueva observación' })],
          );
          estadoActual = 'EN_REVISION';
        }

        if (estadoActual !== 'OBSERVADO') {
          await cliente.query(
            `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
             VALUES ($1::uuid, $2, 'OBSERVACION', 'OBSERVADO', $3::uuid, $4::jsonb)`,
            [expedienteId, estadoActual, usuarioActorId, JSON.stringify({ areaId: areaActualId, resumen: motivo })],
          );
        }

        await cliente.query(
          `UPDATE sigd_tra.expediente SET estado = 'OBSERVADO' WHERE expediente_id = $1::uuid`,
          [expedienteId],
        );

        await cliente.query('COMMIT');

        void emitirNotificacionCasillaPorExpediente(pool, {
          expedienteId,
          tipoCategoria: 'NOTIFICACION_OBSERVACION',
          tipoActo: 'Notificación de Observación',
          prioridad: 'ALTA',
          asunto: 'Expediente observado — Requiere subsanación de requisitos',
          unidadEmisora: 'Mesa de Partes / Área Evaluadora',
          resumenLegal: motivo,
          plazoImpugnacionDiasHabiles: 2,
        }).catch(() => undefined);

        res.status(200).json({
          ok: true,
          mensaje: 'Observación registrada exitosamente.',
          expedienteId,
          motivo,
          estado: 'OBSERVADO',
          slaPaused: true,
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/observar', handlerObservar);
  router.post('/:id/movimientos/observar', handlerObservar);

  // Endpoints #26-sub — Subsanación de Expediente
  const handlerSubsanar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const motivo = req.body.motivo || req.body.detalle || 'Subsanación de observaciones presentada por el administrado';
      const usuarioActorId = getRequestContext()?.usuario_id;
      if (!usuarioActorId) {
        throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para subsanar.' });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await exigirPagoConSavepoint(cliente, expedienteId);

        const resEstado = await cliente.query<{ estado_nuevo: string; area_actual_id: string | null }>(
          `SELECT estado_nuevo, area_actual_id FROM sigd_rut.estado_actual_expediente WHERE expediente_id = $1::uuid`,
          [expedienteId],
        );
        let estadoActual: string;
        let areaActualId: string | null;
        if (resEstado.rowCount && resEstado.rows[0]) {
          estadoActual = resEstado.rows[0].estado_nuevo;
          areaActualId = resEstado.rows[0].area_actual_id;
        } else {
          const resExp = await cliente.query<{ estado: string; area_destino_id: string | null }>(
            `SELECT estado, area_destino_id FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
            [expedienteId],
          );
          if (!resExp.rowCount || !resExp.rows[0]) {
            throw new NotFoundError({ detail: `El expediente con ID ${expedienteId} no existe.` });
          }
          estadoActual = resExp.rows[0].estado || 'REGISTRADO';
          areaActualId = resExp.rows[0].area_destino_id;
        }

        if (estadoActual === 'OBSERVADO') {
          await cliente.query(
            `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
             VALUES ($1::uuid, 'OBSERVADO', 'CORRECCION', 'SUBSANADO', $2::uuid, $3::jsonb)`,
            [expedienteId, usuarioActorId, JSON.stringify({ areaId: areaActualId, resumen: motivo })],
          );
          estadoActual = 'SUBSANADO';
        }
        if (estadoActual === 'SUBSANADO') {
          await cliente.query(
            `INSERT INTO sigd_rut.movimiento_tramite (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos)
             VALUES ($1::uuid, 'SUBSANADO', 'INICIAR_REVISION', 'EN_REVISION', $2::uuid, $3::jsonb)`,
            [expedienteId, usuarioActorId, JSON.stringify({ areaId: areaActualId, resumen: 'Revisión tras subsanación' })],
          );
        }

        await cliente.query(
          `UPDATE sigd_tra.expediente SET estado = 'EN_REVISION' WHERE expediente_id = $1::uuid`,
          [expedienteId],
        );

        await cliente.query('COMMIT');

        void emitirNotificacionCasillaPorExpediente(pool, {
          expedienteId,
          tipoCategoria: 'CONSTANCIA',
          tipoActo: 'Constancia de Subsanación',
          prioridad: 'NORMAL',
          asunto: 'Subsanación de observaciones registrada',
          unidadEmisora: 'Mesa de Partes Digital — IESTP Suiza',
          resumenLegal: motivo,
        }).catch(() => undefined);

        res.status(200).json({
          ok: true,
          mensaje: 'Subsanación registrada exitosamente.',
          expedienteId,
          motivo,
          estado: 'EN_REVISION',
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/subsanar', handlerSubsanar);
  router.post('/:id/movimientos/subsanar', handlerSubsanar);

  return router;
}

