import type { Pool } from 'pg';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../shared/domain/errors/index.js';
import { resolverInstitucionUsuario } from './organigrama.service.js';

export interface DenominacionHistoricaItem {
  denominacionHistoricaId: string;
  codigoHistorico: string | null;
  nombreHistorico: string;
  observaciones: string | null;
  vigente: boolean;
  creadoEn: string;
}

export interface ProgramaEstudioAdmin {
  programaId: string;
  institucionId: string;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  vigente: boolean;
  vinculosAsociados: number;
  areaCoordinacion?: {
    areaId: string;
    codigo: string;
    nombre: string;
    vigente: boolean;
  } | null;
  responsableVigente?: {
    idUsuario: string;
    nombreCompleto: string;
    cargo: string;
    documentoSustento: string | null;
  } | null;
  personalAsignadoCount?: number;
  personalAsignado?: Array<{
    idUsuario: string;
    nombreCompleto: string;
    cargo: string;
  }>;
  creadoEn: string;
  actualizadoEn: string;
  denominacionesHistoricas: DenominacionHistoricaItem[];
}

export const crearProgramaSchema = z.object({
  codigo: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_]{2,20}$/, 'El código técnico debe tener 2 a 20 caracteres alfanuméricos o "_".'),
  nombre: z.string().trim().min(3, 'La denominación debe tener al menos 3 caracteres.').max(160),
  descripcion: z.string().trim().max(500).nullable().optional(),
  denominacionesHistoricas: z
    .array(
      z.object({
        codigoHistorico: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9_]{2,20}$/)
          .nullable()
          .optional(),
        nombreHistorico: z.string().trim().min(3).max(160),
        observaciones: z.string().trim().max(250).nullable().optional(),
      })
    )
    .optional(),
});

export const actualizarProgramaSchema = z.object({
  nombre: z.string().trim().min(3).max(160).optional(),
  descripcion: z.string().trim().max(500).nullable().optional(),
  vigente: z.boolean().optional(),
});

export const crearAliasHistoricoSchema = z.object({
  codigoHistorico: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_]{2,20}$/)
    .nullable()
    .optional(),
  nombreHistorico: z.string().trim().min(3, 'El nombre histórico debe tener al menos 3 caracteres.').max(160),
  observaciones: z.string().trim().max(250).nullable().optional(),
});

export class ProgramasEstudioService {
  constructor(private readonly pool: Pool) {}

  async listarProgramas(usuarioId: string, soloVigentes = false): Promise<ProgramaEstudioAdmin[]> {
    const institucionId = await resolverInstitucionUsuario(this.pool, usuarioId);
    const { rows } = await this.pool.query<ProgramaEstudioAdmin>(
      `SELECT pe.programa_id::text AS "programaId",
              pe.institucion_id::text AS "institucionId",
              pe.codigo,
              pe.nombre,
              pe.descripcion,
              pe.vigente,
              COALESCE((
                SELECT COUNT(*)::int
                  FROM sigd_auth.vinculo_institucional vi
                 WHERE vi.institucion_id = pe.institucion_id
                   AND vi.programa_codigo = pe.codigo
              ), 0) AS "vinculosAsociados",
              CASE
                WHEN a.area_id IS NOT NULL THEN jsonb_build_object(
                  'areaId', a.area_id::text,
                  'codigo', a.codigo,
                  'nombre', a.nombre,
                  'vigente', a.vigente
                )
                ELSE NULL
              END AS "areaCoordinacion",
              (
                SELECT jsonb_build_object(
                  'idUsuario', cu.id_usuario::text,
                  'nombreCompleto', COALESCE(pn.nombre_completo, cu.usuario),
                  'cargo', c.nombre,
                  'documentoSustento', ur.documento_sustento
                )
                  FROM sigd_org.unidad_responsable ur
                  JOIN sigd_org.asignacion_personal ap ON ap.id_asignacion = ur.id_asignacion
                  JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                  JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario AND cu.activo = TRUE
                  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
                 WHERE ur.area_id = a.area_id
                   AND ur.institucion_id = pe.institucion_id
                   AND ur.revocado_en IS NULL
                   AND ur.vigente_desde <= now()
                   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                 ORDER BY ur.vigente_desde DESC
                 LIMIT 1
              ) AS "responsableVigente",
              COALESCE((
                SELECT COUNT(*)::int
                  FROM sigd_org.asignacion_personal ap_c
                 WHERE a.area_id IS NOT NULL
                   AND ap_c.area_id = a.area_id
                   AND ap_c.vigente_desde <= now()
                   AND (ap_c.vigente_hasta IS NULL OR ap_c.vigente_hasta > now())
              ), 0) AS "personalAsignadoCount",
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'idUsuario', cu_p.id_usuario::text,
                  'nombreCompleto', COALESCE(pn_p.nombre_completo, cu_p.usuario),
                  'cargo', c_p.nombre
                ) ORDER BY COALESCE(pn_p.nombre_completo, cu_p.usuario))
                  FROM sigd_org.asignacion_personal ap_p
                  JOIN sigd_org.cargo c_p ON c_p.cargo_id = ap_p.cargo_id
                  JOIN sigd_auth.cuenta_usuario cu_p ON cu_p.id_usuario = ap_p.id_usuario AND cu_p.activo = TRUE
                  LEFT JOIN sigd_auth.persona_natural pn_p ON pn_p.id_persona = cu_p.id_persona
                 WHERE a.area_id IS NOT NULL
                   AND ap_p.area_id = a.area_id
                   AND ap_p.vigente_desde <= now()
                   AND (ap_p.vigente_hasta IS NULL OR ap_p.vigente_hasta > now())
              ), '[]'::jsonb) AS "personalAsignado",
              pe.creado_en AS "creadoEn",
              pe.actualizado_en AS "actualizadoEn",
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'denominacionHistoricaId', pdh.denominacion_historica_id::text,
                  'codigoHistorico', pdh.codigo_historico,
                  'nombreHistorico', pdh.nombre_historico,
                  'observaciones', pdh.observaciones,
                  'vigente', pdh.vigente,
                  'creadoEn', pdh.creado_en
                ) ORDER BY pdh.nombre_historico ASC)
                  FROM sigd_org.programa_denominacion_historica pdh
                 WHERE pdh.programa_id = pe.programa_id
              ), '[]'::jsonb) AS "denominacionesHistoricas"
         FROM sigd_org.programa_estudio pe
         LEFT JOIN sigd_org.area a
           ON a.programa_id = pe.programa_id
          AND a.institucion_id = pe.institucion_id
        WHERE pe.institucion_id = $1::uuid
          AND ($2::boolean = FALSE OR pe.vigente = TRUE)
        ORDER BY pe.vigente DESC, pe.nombre ASC`,
      [institucionId, soloVigentes]
    );
    return rows;
  }

  async crearPrograma(usuarioId: string, input: z.infer<typeof crearProgramaSchema>): Promise<ProgramaEstudioAdmin> {
    const institucionId = await resolverInstitucionUsuario(this.pool, usuarioId);
    const dto = crearProgramaSchema.parse(input);
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ programaId: string }>(
        `INSERT INTO sigd_org.programa_estudio (
           institucion_id, codigo, nombre, descripcion, vigente, creado_por, actualizado_por
         )
         VALUES ($1::uuid, $2, $3, $4, TRUE, $5::uuid, $5::uuid)
         RETURNING programa_id::text AS "programaId"`,
        [institucionId, dto.codigo, dto.nombre, dto.descripcion ?? null, usuarioId]
      );
      const programaId = rows[0].programaId;

      if (dto.denominacionesHistoricas && dto.denominacionesHistoricas.length > 0) {
        for (const alias of dto.denominacionesHistoricas) {
          await client.query(
            `INSERT INTO sigd_org.programa_denominacion_historica (
               programa_id, institucion_id, codigo_historico, nombre_historico, observaciones, creado_por, actualizado_por
             )
             VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $6::uuid)`,
            [
              programaId,
              institucionId,
              alias.codigoHistorico ?? null,
              alias.nombreHistorico,
              alias.observaciones ?? null,
              usuarioId,
            ]
          );
        }
      }

      await client.query('COMMIT');
      const listado = await this.listarProgramas(usuarioId, false);
      const creado = listado.find((p) => p.programaId === programaId);
      if (!creado) throw new NotFoundError({ message: 'No se pudo recuperar el programa recién registrado.' });
      return creado;
    } catch (error: any) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error?.code === '23505') {
        throw new AppError({
          status: 409,
          code: 'PROGRAMA_DUPLICADO',
          message: 'Ya existe un programa o denominación histórica duplicada en la institución.',
        });
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async actualizarPrograma(
    usuarioId: string,
    programaId: string,
    input: z.infer<typeof actualizarProgramaSchema>
  ): Promise<ProgramaEstudioAdmin> {
    const institucionId = await resolverInstitucionUsuario(this.pool, usuarioId);
    const dto = actualizarProgramaSchema.parse(input);

    const sets: string[] = [];
    const params: unknown[] = [];

    if (dto.nombre !== undefined) {
      params.push(dto.nombre);
      sets.push(`nombre = $${params.length}`);
    }
    if (dto.descripcion !== undefined) {
      params.push(dto.descripcion);
      sets.push(`descripcion = $${params.length}`);
    }
    if (dto.vigente !== undefined) {
      params.push(dto.vigente);
      sets.push(`vigente = $${params.length}`);
    }
    if (sets.length === 0) {
      throw new AppError({ status: 400, code: 'SIN_CAMBIOS', message: 'Debe indicar al menos un campo a actualizar.' });
    }

    params.push(usuarioId);
    sets.push(`actualizado_por = $${params.length}::uuid`, `actualizado_en = now()`);
    params.push(programaId, institucionId);

    try {
      const res = await this.pool.query(
        `UPDATE sigd_org.programa_estudio
            SET ${sets.join(', ')}
          WHERE programa_id = $${params.length - 1}::uuid
            AND institucion_id = $${params.length}::uuid
          RETURNING programa_id`,
        params
      );
      if (res.rowCount !== 1) {
        throw new NotFoundError({ message: 'Programa de estudio no encontrado para la institución autorizada.' });
      }
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new AppError({
          status: 409,
          code: 'PROGRAMA_DUPLICADO',
          message: 'Ya existe otro programa con la misma denominación en la institución.',
        });
      }
      throw error;
    }

    const listado = await this.listarProgramas(usuarioId, false);
    const actualizado = listado.find((p) => p.programaId === programaId);
    if (!actualizado) throw new NotFoundError({ message: 'Programa no encontrado tras actualizar.' });
    return actualizado;
  }

  async agregarDenominacionHistorica(
    usuarioId: string,
    programaId: string,
    input: z.infer<typeof crearAliasHistoricoSchema>
  ): Promise<ProgramaEstudioAdmin> {
    const institucionId = await resolverInstitucionUsuario(this.pool, usuarioId);
    const dto = crearAliasHistoricoSchema.parse(input);

    const prog = await this.pool.query(
      `SELECT 1 FROM sigd_org.programa_estudio WHERE programa_id = $1::uuid AND institucion_id = $2::uuid`,
      [programaId, institucionId]
    );
    if (prog.rowCount !== 1) {
      throw new NotFoundError({ message: 'Programa de estudio no encontrado para la institución autorizada.' });
    }

    try {
      await this.pool.query(
        `INSERT INTO sigd_org.programa_denominacion_historica (
           programa_id, institucion_id, codigo_historico, nombre_historico, observaciones, creado_por, actualizado_por
         )
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $6::uuid)`,
        [programaId, institucionId, dto.codigoHistorico ?? null, dto.nombreHistorico, dto.observaciones ?? null, usuarioId]
      );
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new AppError({
          status: 409,
          code: 'DENOMINACION_HISTORICA_DUPLICADA',
          message: 'La denominación histórica o código histórico ya está registrado en la institución.',
        });
      }
      throw error;
    }

    const listado = await this.listarProgramas(usuarioId, false);
    const actualizado = listado.find((p) => p.programaId === programaId);
    if (!actualizado) throw new NotFoundError({ message: 'Programa no encontrado tras registrar alias.' });
    return actualizado;
  }

  async vincularCoordinacion(
    usuarioId: string,
    programaId: string,
    areaId: string | null,
  ): Promise<ProgramaEstudioAdmin> {
    const institucionId = await resolverInstitucionUsuario(this.pool, usuarioId);
    const prog = await this.pool.query(
      `SELECT 1 FROM sigd_org.programa_estudio WHERE programa_id = $1::uuid AND institucion_id = $2::uuid`,
      [programaId, institucionId],
    );
    if (prog.rowCount !== 1) {
      throw new NotFoundError({ message: 'Programa de estudio no encontrado para la institución autorizada.' });
    }

    if (areaId) {
      const areaRes = await this.pool.query<{ area_id: string; vigente: boolean; programa_id: string | null }>(
        `SELECT area_id::text AS area_id, vigente, programa_id::text AS programa_id
           FROM sigd_org.area
          WHERE area_id = $1::uuid AND institucion_id = $2::uuid`,
        [areaId, institucionId],
      );
      if (areaRes.rows.length !== 1) {
        throw new AppError({ status: 422, code: 'AREA_NO_ENCONTRADA', message: 'El área de coordinación seleccionada no existe en la institución.' });
      }
      if (!areaRes.rows[0].vigente) {
        throw new AppError({ status: 422, code: 'AREA_INACTIVA', message: 'No se puede vincular un programa a un área inactiva.' });
      }
      if (areaRes.rows[0].programa_id && areaRes.rows[0].programa_id !== programaId) {
        throw new AppError({ status: 409, code: 'AREA_YA_VINCULADA_PROGRAMA', message: 'El área seleccionada ya se encuentra vinculada a otro programa de estudios.' });
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE sigd_org.area SET programa_id = NULL WHERE programa_id = $1::uuid AND institucion_id = $2::uuid`,
        [programaId, institucionId],
      );
      if (areaId) {
        await client.query(
          `UPDATE sigd_org.area SET programa_id = $1::uuid WHERE area_id = $2::uuid AND institucion_id = $3::uuid`,
          [programaId, areaId, institucionId],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    const listado = await this.listarProgramas(usuarioId, false);
    const actualizado = listado.find((p) => p.programaId === programaId);
    if (!actualizado) throw new NotFoundError({ message: 'Programa no encontrado tras vincular coordinación.' });
    return actualizado;
  }
}
