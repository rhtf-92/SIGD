import type { PoolClient, Pool } from 'pg';
import { NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';

export interface DocumentoSubsanacionRef {
  documentoAdjuntoId: string;
  idRequisito?: string | null;
  nombreArchivo: string;
  sha256: string;
  tamanoBytes: number;
  folios?: number;
}

export interface DtoExpedienteObservacion {
  idObservacion: string;
  expedienteId: string;
  numeroObservacion: number;
  estadoObservacion: 'OBSERVADO' | 'SUBSANADO' | 'REVISADO' | 'ANULADO';
  estadoAnteriorExpediente: string;
  motivo: string;
  observadoPorPersonaId: string;
  observadoPorUsuarioId: string;
  areaObservacionId: string;
  areaObservacionNombre?: string | null;
  areaObservacionCodigo?: string | null;
  idMovimientoObservacion?: string | null;
  requisitosAfectados: string[];
  subsanadoEn?: string | null;
  subsanadoPorPersonaId?: string | null;
  subsanadoPorUsuarioId?: string | null;
  motivoSubsanacion?: string | null;
  idMovimientoSubsanacion?: string | null;
  numeroConstancia?: string | null;
  canalSubsanacion?: string | null;
  documentosSubsanacion?: DocumentoSubsanacionRef[];
  fechaLimiteSubsanacion?: string | null;
  creadoEn: string;
}

export interface RegistrarObservacionInput {
  expedienteId: string;
  motivo: string;
  requisitosAfectados?: string[];
  usuarioId: string;
  personaId: string;
  areaId: string;
  estadoAnterior: string;
  idMovimientoObservacion?: string;
  fechaLimiteSubsanacion?: Date | string | null;
}

export interface SubsanarObservacionInput {
  expedienteId: string;
  motivo: string;
  usuarioId?: string | null;
  personaId: string;
  idMovimientoSubsanacion?: string;
  numeroConstancia?: string | null;
  canalSubsanacion?: string | null;
  documentosSubsanacion?: DocumentoSubsanacionRef[];
}

export class ExpedienteObservacionService {
  constructor(private readonly pool: Pool) {}

  async registrarObservacion(
    input: RegistrarObservacionInput,
    clienteParam?: PoolClient | Pool,
  ): Promise<DtoExpedienteObservacion> {
    const db = clienteParam ?? this.pool;

    // 1. Obtener número de observación secuencial para este expediente
    const resCount = await db.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_rut.expediente_observacion WHERE expediente_id = $1::uuid`,
      [input.expedienteId],
    );
    const numeroObservacion = (parseInt(resCount.rows[0]?.total ?? '0', 10) || 0) + 1;

    // 2. Insertar observación estructurada
    const { rows } = await db.query<{
      id_observacion: string;
      expediente_id: string;
      numero_observacion: number;
      estado_observacion: string;
      estado_anterior_expediente: string;
      motivo: string;
      observado_por_persona_id: string;
      observado_por_usuario_id: string;
      area_observacion_id: string;
      id_movimiento_observacion: string | null;
      requisitos_afectados: any;
      fecha_limite_subsanacion?: Date | null;
      creado_en: Date;
    }>(
      `INSERT INTO sigd_rut.expediente_observacion (
        expediente_id, numero_observacion, estado_observacion, estado_anterior_expediente,
        motivo, observado_por_persona_id, observado_por_usuario_id, area_observacion_id,
        id_movimiento_observacion, requisitos_afectados, fecha_limite_subsanacion
      ) VALUES ($1::uuid, $2, 'OBSERVADO', $3, $4, $5::uuid, $6::uuid, $7::uuid, $8::uuid, $9::jsonb, $10::timestamptz)
      RETURNING id_observacion, expediente_id, numero_observacion, estado_observacion,
                estado_anterior_expediente, motivo, observado_por_persona_id, observado_por_usuario_id,
                area_observacion_id, id_movimiento_observacion, requisitos_afectados, fecha_limite_subsanacion, creado_en`,
      [
        input.expedienteId,
        numeroObservacion,
        input.estadoAnterior,
        input.motivo,
        input.personaId,
        input.usuarioId,
        input.areaId,
        input.idMovimientoObservacion ?? null,
        JSON.stringify(input.requisitosAfectados ?? []),
        input.fechaLimiteSubsanacion ? new Date(input.fechaLimiteSubsanacion) : null,
      ],
    );

    // 3. Si existen requisitos afectados, marcar las últimas evidencias como OBSERVADO en 5F
    if (input.requisitosAfectados && input.requisitosAfectados.length > 0) {
      await db.query(
        `UPDATE sigd_doc.expediente_evidencia_requisito
            SET estado_validacion = 'OBSERVADO',
                observacion = $2
          WHERE expediente_id = $1::uuid
            AND id_requisito = ANY($3::uuid[])`,
        [input.expedienteId, input.motivo, input.requisitosAfectados],
      );
    }

    const r = rows[0];
    return {
      idObservacion: r.id_observacion,
      expedienteId: r.expediente_id,
      numeroObservacion: r.numero_observacion,
      estadoObservacion: r.estado_observacion as any,
      estadoAnteriorExpediente: r.estado_anterior_expediente,
      motivo: r.motivo,
      observadoPorPersonaId: r.observado_por_persona_id,
      observadoPorUsuarioId: r.observado_por_usuario_id,
      areaObservacionId: r.area_observacion_id,
      idMovimientoObservacion: r.id_movimiento_observacion,
      requisitosAfectados: r.requisitos_afectados ?? [],
      subsanadoEn: null,
      subsanadoPorPersonaId: null,
      subsanadoPorUsuarioId: null,
      motivoSubsanacion: null,
      idMovimientoSubsanacion: null,
      numeroConstancia: null,
      canalSubsanacion: null,
      documentosSubsanacion: [],
      fechaLimiteSubsanacion: r.fecha_limite_subsanacion ? new Date(r.fecha_limite_subsanacion).toISOString() : null,
      creadoEn: r.creado_en.toISOString(),
    };
  }

  async subsanarObservacion(
    input: SubsanarObservacionInput,
    clienteParam?: PoolClient | Pool,
  ): Promise<DtoExpedienteObservacion> {
    const db = clienteParam ?? this.pool;

    // Buscar la última observación pendiente
    const { rows: ultRows } = await db.query<{ id_observacion: string }>(
      `SELECT id_observacion
         FROM sigd_rut.expediente_observacion
        WHERE expediente_id = $1::uuid
          AND estado_observacion = 'OBSERVADO'
        ORDER BY numero_observacion DESC
        LIMIT 1`,
      [input.expedienteId],
    );

    if (ultRows.length === 0) {
      throw new NotFoundError({
        message: 'No existe una observación activa en estado OBSERVADO para subsanar.',
      });
    }

    const idObservacion = ultRows[0].id_observacion;

    const { rows } = await db.query<{
      id_observacion: string;
      expediente_id: string;
      numero_observacion: number;
      estado_observacion: string;
      estado_anterior_expediente: string;
      motivo: string;
      observado_por_persona_id: string;
      observado_por_usuario_id: string;
      area_observacion_id: string;
      id_movimiento_observacion: string | null;
      requisitos_afectados: any;
      subsanado_en: Date;
      subsanado_por_persona_id: string | null;
      subsanado_por_usuario_id: string | null;
      motivo_subsanacion: string | null;
      id_movimiento_subsanacion: string | null;
      numero_constancia?: string | null;
      canal_subsanacion?: string | null;
      documentos_subsanacion?: DocumentoSubsanacionRef[];
      fecha_limite_subsanacion?: Date | null;
      creado_en: Date;
    }>(
      `UPDATE sigd_rut.expediente_observacion
          SET estado_observacion = 'SUBSANADO',
              subsanado_en = now(),
              subsanado_por_persona_id = $2::uuid,
              subsanado_por_usuario_id = $3::uuid,
              motivo_subsanacion = $4,
              id_movimiento_subsanacion = $5::uuid,
              numero_constancia = COALESCE($6, numero_constancia),
              canal_subsanacion = COALESCE($7, canal_subsanacion),
              documentos_subsanacion = COALESCE($8::jsonb, documentos_subsanacion)
        WHERE id_observacion = $1::uuid
        RETURNING *`,
      [
        idObservacion,
        input.personaId,
        input.usuarioId ?? null,
        input.motivo,
        input.idMovimientoSubsanacion ?? null,
        input.numeroConstancia ?? null,
        input.canalSubsanacion ?? null,
        input.documentosSubsanacion ? JSON.stringify(input.documentosSubsanacion) : null,
      ],
    );

    const r = rows[0];
    return {
      idObservacion: r.id_observacion,
      expedienteId: r.expediente_id,
      numeroObservacion: r.numero_observacion,
      estadoObservacion: r.estado_observacion as any,
      estadoAnteriorExpediente: r.estado_anterior_expediente,
      motivo: r.motivo,
      observadoPorPersonaId: r.observado_por_persona_id,
      observadoPorUsuarioId: r.observado_por_usuario_id,
      areaObservacionId: r.area_observacion_id,
      idMovimientoObservacion: r.id_movimiento_observacion,
      requisitosAfectados: r.requisitos_afectados ?? [],
      subsanadoEn: r.subsanado_en.toISOString(),
      subsanadoPorPersonaId: r.subsanado_por_persona_id,
      subsanadoPorUsuarioId: r.subsanado_por_usuario_id,
      motivoSubsanacion: r.motivo_subsanacion,
      idMovimientoSubsanacion: r.id_movimiento_subsanacion,
      numeroConstancia: r.numero_constancia ?? null,
      canalSubsanacion: r.canal_subsanacion ?? null,
      documentosSubsanacion: Array.isArray(r.documentos_subsanacion) ? r.documentos_subsanacion : [],
      fechaLimiteSubsanacion: r.fecha_limite_subsanacion ? new Date(r.fecha_limite_subsanacion).toISOString() : null,
      creadoEn: r.creado_en.toISOString(),
    };
  }

  async marcarEnRevisionPorExpediente(
    expedienteId: string,
    clienteParam?: PoolClient | Pool,
  ): Promise<void> {
    const db = clienteParam ?? this.pool;
    await db.query(
      `UPDATE sigd_rut.expediente_observacion
          SET estado_observacion = 'REVISADO'
        WHERE expediente_id = $1::uuid
          AND estado_observacion = 'SUBSANADO'`,
      [expedienteId],
    );
  }

  async listarObservacionesPorExpediente(
    expedienteId: string,
    clienteParam?: PoolClient | Pool,
  ): Promise<DtoExpedienteObservacion[]> {
    const db = clienteParam ?? this.pool;
    const { rows } = await db.query<{
      id_observacion: string;
      expediente_id: string;
      numero_observacion: number;
      estado_observacion: string;
      estado_anterior_expediente: string;
      motivo: string;
      observado_por_persona_id: string;
      observado_por_usuario_id: string;
      area_observacion_id: string;
      area_observacion_nombre?: string | null;
      area_observacion_codigo?: string | null;
      id_movimiento_observacion: string | null;
      requisitos_afectados: any;
      subsanado_en: Date | null;
      subsanado_por_persona_id: string | null;
      subsanado_por_usuario_id: string | null;
      motivo_subsanacion: string | null;
      id_movimiento_subsanacion: string | null;
      numero_constancia?: string | null;
      canal_subsanacion?: string | null;
      documentos_subsanacion?: DocumentoSubsanacionRef[];
      fecha_limite_subsanacion?: Date | null;
      creado_en: Date;
    }>(
      `SELECT eo.*,
              a.nombre AS area_observacion_nombre,
              a.codigo AS area_observacion_codigo
         FROM sigd_rut.expediente_observacion eo
    LEFT JOIN sigd_org.area a ON a.area_id = eo.area_observacion_id
        WHERE eo.expediente_id = $1::uuid
        ORDER BY eo.numero_observacion ASC`,
      [expedienteId],
    );

    return rows.map((r) => ({
      idObservacion: r.id_observacion,
      expedienteId: r.expediente_id,
      numeroObservacion: r.numero_observacion,
      estadoObservacion: r.estado_observacion as any,
      estadoAnteriorExpediente: r.estado_anterior_expediente,
      motivo: r.motivo,
      observadoPorPersonaId: r.observado_por_persona_id,
      observadoPorUsuarioId: r.observado_por_usuario_id,
      areaObservacionId: r.area_observacion_id,
      areaObservacionNombre: r.area_observacion_nombre ?? null,
      areaObservacionCodigo: r.area_observacion_codigo ?? null,
      idMovimientoObservacion: r.id_movimiento_observacion,
      requisitosAfectados: r.requisitos_afectados ?? [],
      subsanadoEn: r.subsanado_en ? r.subsanado_en.toISOString() : null,
      subsanadoPorPersonaId: r.subsanado_por_persona_id,
      subsanadoPorUsuarioId: r.subsanado_por_usuario_id,
      motivoSubsanacion: r.motivo_subsanacion,
      idMovimientoSubsanacion: r.id_movimiento_subsanacion,
      numeroConstancia: r.numero_constancia ?? null,
      canalSubsanacion: r.canal_subsanacion ?? null,
      documentosSubsanacion: Array.isArray(r.documentos_subsanacion) ? r.documentos_subsanacion : [],
      fechaLimiteSubsanacion: r.fecha_limite_subsanacion ? new Date(r.fecha_limite_subsanacion).toISOString() : null,
      creadoEn: r.creado_en.toISOString(),
    }));
  }
}
