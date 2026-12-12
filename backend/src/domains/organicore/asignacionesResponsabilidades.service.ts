import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { AppError, ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import { revocarSesionesYRotarTokenVersion } from '../../core/auth/auth.guard.js';
import { resolverInstitucionUsuario } from './organigrama.service.js';

export type DbLike = Pool | PoolClient;

export type EstadoAsignacionTemporal = 'PROGRAMADA' | 'VIGENTE' | 'FINALIZADA';
export type EstadoRegistroEfectivo = 'PROGRAMADA' | 'VIGENTE' | 'FINALIZADA' | 'REVOCADA';

export const TIPOS_ENCARGATURA = [
  'VACACIONES',
  'LICENCIA',
  'AUSENCIA_TEMPORAL',
  'VACANCIA',
  'SUSTITUCION_TEMPORAL',
] as const;

export const crearAsignacionSchema = z.object({
  usuarioId: z.string().uuid('El identificador de la persona/usuario debe ser un UUID válido.'),
  areaId: z.string().uuid('El identificador del área orgánica debe ser un UUID válido.'),
  cargoId: z.string().uuid('El identificador del cargo debe ser un UUID válido.'),
  vigenteDesde: z.string().datetime({ offset: true }).optional(),
  vigenteHasta: z.string().datetime({ offset: true }).nullable().optional(),
  documentoSustento: z.string().trim().max(160).nullable().optional(),
  observaciones: z.string().trim().max(500).nullable().optional(),
});

export const finalizarAsignacionSchema = z.object({
  fechaFin: z.string().datetime({ offset: true }).optional(),
  motivoFinalizacion: z
    .string()
    .trim()
    .min(5, 'El motivo de finalización debe tener al menos 5 caracteres.')
    .max(500),
});

export const designarResponsableSchema = z.object({
  areaId: z.string().uuid('El identificador del área orgánica debe ser un UUID válido.'),
  idAsignacion: z.string().uuid('Debe seleccionar una asignación institucional válida.'),
  tipoResponsabilidad: z.enum(['TITULAR']).default('TITULAR'),
  documentoSustento: z
    .string()
    .trim()
    .min(3, 'El documento de sustento es obligatorio (mínimo 3 caracteres).')
    .max(160),
  vigenteDesde: z.string().datetime({ offset: true }).optional(),
  vigenteHasta: z.string().datetime({ offset: true }).nullable().optional(),
  observaciones: z.string().trim().max(500).nullable().optional(),
});

export const cerrarResponsableSchema = z.object({
  accion: z.enum(['FINALIZAR', 'REVOCAR']).default('REVOCAR'),
  fechaFin: z.string().datetime({ offset: true }).optional(),
  motivo: z.string().trim().min(5, 'Debe indicar el motivo (mínimo 5 caracteres).').max(500),
});

export const crearEncargaturaUnidadSchema = z.object({
  areaId: z.string().uuid('El identificador de la unidad orgánica debe ser un UUID válido.'),
  idUsuarioEncargado: z.string().uuid('El identificador del personal encargado debe ser un UUID válido.'),
  cargoId: z.string().uuid('El identificador del cargo/responsabilidad encargada debe ser un UUID válido.'),
  idAsignacionEncargado: z.string().uuid().nullable().optional(),
  responsableTitularId: z.string().uuid().nullable().optional(),
  tipoEncargatura: z.enum(TIPOS_ENCARGATURA),
  motivoEncargatura: z
    .string()
    .trim()
    .min(5, 'El motivo de la encargatura es obligatorio (mínimo 5 caracteres).')
    .max(500),
  documentoSustento: z
    .string()
    .trim()
    .min(3, 'El documento o acto de sustento es obligatorio.')
    .max(160),
  autoridadAutorizaId: z.string().uuid('Debe indicar la autoridad institucional que autoriza la encargatura.'),
  fechaInicio: z.string().datetime({ offset: true }),
  fechaFin: z.string().datetime({ offset: true }),
});

export const cerrarEncargaturaUnidadSchema = z.object({
  accion: z.enum(['FINALIZAR', 'REVOCAR']).default('REVOCAR'),
  fechaFin: z.string().datetime({ offset: true }).optional(),
  motivo: z.string().trim().min(5, 'Debe indicar el motivo de cierre o revocación (mínimo 5 caracteres).').max(500),
});

export interface AsignacionInstitucionalDTO {
  idAsignacion: string;
  institucionId: string;
  idUsuario: string;
  nombreCompleto: string;
  username: string;
  dni: string;
  correo: string;
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  areaVigente: boolean;
  cargoId: string;
  cargoCodigo: string;
  cargoNombre: string;
  cargoVigente: boolean;
  vigenteDesde: string;
  vigenteHasta: string | null;
  documentoSustento: string | null;
  observaciones: string | null;
  motivoFinalizacion: string | null;
  finalizadoEn: string | null;
  estadoTemporal: EstadoAsignacionTemporal;
  esVigente: boolean;
  esResponsableFormalVigente: boolean;
}

export interface ResponsableUnidadFormalDTO {
  responsableId: string;
  institucionId: string;
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  idAsignacion: string;
  idUsuario: string;
  nombreCompleto: string;
  username: string;
  cargoId: string;
  cargoNombre: string;
  tipoResponsabilidad: 'TITULAR';
  documentoSustento: string;
  observaciones: string | null;
  vigenteDesde: string;
  vigenteHasta: string | null;
  revocadoEn: string | null;
  motivoRevocacion: string | null;
  registradoPor: string;
  registradoPorNombre: string;
  estadoEfectivo: EstadoRegistroEfectivo;
  esEfectivo: boolean;
}

export interface EncargaturaUnidadDTO {
  encargaturaUnidadId: string;
  institucionId: string;
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  responsableTitularId: string | null;
  titularNombre: string | null;
  idUsuarioEncargado: string;
  encargadoNombre: string;
  encargadoUsername: string;
  idAsignacionEncargado: string | null;
  cargoId: string;
  cargoCodigo: string;
  cargoNombre: string;
  tipoEncargatura: (typeof TIPOS_ENCARGATURA)[number];
  motivoEncargatura: string;
  documentoSustento: string;
  autoridadAutorizaId: string;
  autoridadNombre: string;
  registradoPor: string;
  registradoPorNombre: string;
  fechaInicio: string;
  fechaFin: string;
  revocadoEn: string | null;
  motivoFinalizacion: string | null;
  estadoRegistro: EstadoRegistroEfectivo;
  estadoEfectivo: EstadoRegistroEfectivo;
  esEfectiva: boolean;
}

export function calcularEstadoEfectivo(params: {
  inicio: Date | string;
  fin: Date | string | null;
  revocadoEn: Date | string | null;
  ahora?: Date;
}): EstadoRegistroEfectivo {
  const ahora = params.ahora ?? new Date();
  if (params.revocadoEn) return 'REVOCADA';
  const dInicio = params.inicio instanceof Date ? params.inicio : new Date(params.inicio);
  const dFin = params.fin ? (params.fin instanceof Date ? params.fin : new Date(params.fin)) : null;
  if (dFin && dFin.getTime() <= ahora.getTime()) return 'FINALIZADA';
  if (dInicio.getTime() > ahora.getTime()) return 'PROGRAMADA';
  return 'VIGENTE';
}

function esPool(db: DbLike): db is Pool {
  return !('release' in db);
}

async function ejecutarEnTransaccion<T>(
  poolOrClient: DbLike,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  if (!esPool(poolOrClient)) {
    return fn(poolOrClient);
  }
  const client = await poolOrClient.connect();
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export class AsignacionesResponsabilidadesService {
  constructor(private readonly pool: Pool) {}

  private async validarUsuarioInstitucional(
    db: DbLike,
    usuarioId: string,
    institucionId: string,
    etiqueta = 'La persona seleccionada'
  ): Promise<{ idUsuario: string; nombreCompleto: string }> {
    const { rows } = await db.query<{
      id_usuario: string;
      activo: boolean;
      nombre_completo: string;
      tiene_misma_inst: boolean;
      tiene_otra_inst: boolean;
    }>(
      `SELECT cu.id_usuario::text AS id_usuario,
              cu.activo,
              COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
              EXISTS (
                SELECT 1 FROM sigd_auth.usuario_institucion ui
                 WHERE ui.id_usuario = cu.id_usuario
                   AND ui.institucion_id = $2::uuid
                   AND ui.activo = TRUE
              ) AS tiene_misma_inst,
              EXISTS (
                SELECT 1 FROM sigd_auth.usuario_institucion ui
                 WHERE ui.id_usuario = cu.id_usuario
                   AND ui.institucion_id <> $2::uuid
                   AND ui.activo = TRUE
              ) AS tiene_otra_inst
         FROM sigd_auth.cuenta_usuario cu
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
        WHERE cu.id_usuario = $1::uuid`,
      [usuarioId, institucionId]
    );

    if (rows.length !== 1) {
      throw new AppError({
        status: 422,
        code: 'USUARIO_NO_ENCONTRADO',
        message: `${etiqueta} no existe en el directorio institucional.`,
      });
    }
    const row = rows[0];
    if (!row.activo) {
      throw new AppError({
        status: 422,
        code: 'USUARIO_INACTIVO',
        message: `${etiqueta} se encuentra inactiva y no puede recibir nuevas asignaciones ni responsabilidades.`,
      });
    }
    if (!row.tiene_misma_inst && row.tiene_otra_inst) {
      throw new ForbiddenError({
        detail: `${etiqueta} pertenece a una institución distinta y no puede asignarse a esta entidad.`,
      });
    }
    return { idUsuario: row.id_usuario, nombreCompleto: row.nombre_completo };
  }

  private async validarAreaActiva(db: DbLike, areaId: string, institucionId: string) {
    const { rows } = await db.query<{ area_id: string; institucion_id: string; vigente: boolean; codigo: string; nombre: string }>(
      `SELECT area_id::text AS area_id, institucion_id::text AS institucion_id, vigente, codigo, nombre
         FROM sigd_org.area
        WHERE area_id = $1::uuid`,
      [areaId]
    );
    if (rows.length !== 1) {
      throw new AppError({ status: 422, code: 'AREA_NO_ENCONTRADA', message: 'La unidad orgánica seleccionada no existe.' });
    }
    if (rows[0].institucion_id !== institucionId) {
      throw new ForbiddenError({ detail: 'La unidad orgánica pertenece a otra institución.' });
    }
    if (!rows[0].vigente) {
      throw new AppError({ status: 422, code: 'AREA_INACTIVA', message: 'La unidad orgánica seleccionada se encuentra inactiva.' });
    }
    return rows[0];
  }

  private async validarCargoActivo(db: DbLike, cargoId: string, institucionId: string) {
    const { rows } = await db.query<{ cargo_id: string; institucion_id: string; vigente: boolean; codigo: string; nombre: string }>(
      `SELECT cargo_id::text AS cargo_id, institucion_id::text AS institucion_id, vigente, codigo, nombre
         FROM sigd_org.cargo
        WHERE cargo_id = $1::uuid`,
      [cargoId]
    );
    if (rows.length !== 1) {
      throw new AppError({ status: 422, code: 'CARGO_NO_ENCONTRADO', message: 'El cargo institucional seleccionado no existe.' });
    }
    if (rows[0].institucion_id !== institucionId) {
      throw new ForbiddenError({ detail: 'El cargo institucional pertenece a otra institución.' });
    }
    if (!rows[0].vigente) {
      throw new AppError({ status: 422, code: 'CARGO_INACTIVO', message: 'El cargo institucional seleccionado se encuentra inactivo.' });
    }
    return rows[0];
  }

  async obtenerCatalogosOperativos(actorId: string, dbOverride?: DbLike) {
    const db = dbOverride ?? this.pool;
    const institucionId = await resolverInstitucionUsuario(db, actorId);

    const [personasRes, supervisoresRes, areasRes, cargosRes] = await Promise.all([
      db.query<{ id: string; nombreCompleto: string; username: string; correo: string; dni: string }>(
        `SELECT cu.id_usuario::text AS id,
                COALESCE(pn.nombre_completo, cu.usuario) AS "nombreCompleto",
                cu.usuario AS username,
                cu.correo,
                COALESCE((
                  SELECT pdh.id_documento
                    FROM sigd_auth.persona_documento_historial pdh
                   WHERE pdh.id_persona = cu.id_persona
                   ORDER BY pdh.id_persona
                   LIMIT 1
                ), '') AS dni
           FROM sigd_auth.cuenta_usuario cu
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          WHERE cu.activo = TRUE
            AND (
              EXISTS (
                SELECT 1 FROM sigd_auth.usuario_institucion ui
                 WHERE ui.id_usuario = cu.id_usuario
                   AND ui.institucion_id = $1::uuid
                   AND ui.activo = TRUE
              )
              OR NOT EXISTS (
                SELECT 1 FROM sigd_auth.usuario_institucion ui2
                 WHERE ui2.id_usuario = cu.id_usuario AND ui2.activo = TRUE
              )
            )
          ORDER BY COALESCE(pn.nombre_completo, cu.usuario) ASC`,
        [institucionId]
      ),
      db.query<{ id: string; nombreCompleto: string; username: string; correo: string; dni: string }>(
        `SELECT cu.id_usuario::text AS id,
                COALESCE(pn.nombre_completo, cu.usuario) AS "nombreCompleto",
                cu.usuario AS username,
                cu.correo,
                COALESCE((
                  SELECT pdh.id_documento
                    FROM sigd_auth.persona_documento_historial pdh
                   WHERE pdh.id_persona = cu.id_persona
                   ORDER BY pdh.id_persona
                   LIMIT 1
                ), '') AS dni
           FROM sigd_auth.cuenta_usuario cu
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          WHERE cu.activo = TRUE
            AND (
              EXISTS (
                SELECT 1 FROM sigd_auth.usuario_institucion ui
                 WHERE ui.id_usuario = cu.id_usuario
                   AND ui.institucion_id = $1::uuid
                   AND ui.activo = TRUE
              )
              OR NOT EXISTS (
                SELECT 1 FROM sigd_auth.usuario_institucion ui2
                 WHERE ui2.id_usuario = cu.id_usuario AND ui2.activo = TRUE
              )
            )
            AND (
              EXISTS (
                SELECT 1
                  FROM sigd_org.usuario_rol ur
                  JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
                 WHERE ur.id_usuario = cu.id_usuario
                   AND ur.vigente_desde <= now()
                   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                   AND r.codigo NOT IN ('CIUDADANO', 'ESTUDIANTE')
              )
              OR EXISTS (
                SELECT 1
                  FROM sigd_org.asignacion_personal ap
                  JOIN sigd_org.area ar ON ar.area_id = ap.area_id
                 WHERE ap.id_usuario = cu.id_usuario
                   AND ar.institucion_id = $1::uuid
                   AND ap.vigente_desde <= now()
                   AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
              )
            )
          ORDER BY COALESCE(pn.nombre_completo, cu.usuario) ASC`,
        [institucionId]
      ),
      db.query<{ id: string; codigo: string; nombre: string }>(
        `SELECT area_id::text AS id, codigo, nombre
           FROM sigd_org.area
          WHERE institucion_id = $1::uuid AND vigente = TRUE
          ORDER BY path ASC`,
        [institucionId]
      ),
      db.query<{ id: string; codigo: string; nombre: string }>(
        `SELECT cargo_id::text AS id, codigo, nombre
           FROM sigd_org.cargo
          WHERE institucion_id = $1::uuid AND vigente = TRUE
          ORDER BY nombre ASC`,
        [institucionId]
      ),
    ]);

    return {
      personas: personasRes.rows,
      supervisoresHabilitados: supervisoresRes.rows,
      areas: areasRes.rows,
      cargos: cargosRes.rows,
    };
  }

  async listarAsignaciones(
    actorId: string,
    filtros: { areaId?: string; usuarioId?: string; estado?: 'TODAS' | 'VIGENTES' | 'PROGRAMADAS' | 'FINALIZADAS' } = {},
    dbOverride?: DbLike
  ): Promise<AsignacionInstitucionalDTO[]> {
    const db = dbOverride ?? this.pool;
    const institucionId = await resolverInstitucionUsuario(db, actorId);
    const ahora = new Date();

    const { rows } = await db.query<{
      idAsignacion: string;
      institucionId: string;
      idUsuario: string;
      nombreCompleto: string;
      username: string;
      dni: string;
      correo: string;
      areaId: string;
      areaCodigo: string;
      areaNombre: string;
      areaVigente: boolean;
      cargoId: string;
      cargoCodigo: string;
      cargoNombre: string;
      cargoVigente: boolean;
      vigenteDesde: Date;
      vigenteHasta: Date | null;
      documentoSustento: string | null;
      observaciones: string | null;
      motivoFinalizacion: string | null;
      finalizadoEn: Date | null;
      esResponsableFormalVigente: boolean;
    }>(
      `SELECT ap.id_asignacion::text AS "idAsignacion",
              ap.institucion_id::text AS "institucionId",
              ap.id_usuario::text AS "idUsuario",
              COALESCE(pn.nombre_completo, cu.usuario) AS "nombreCompleto",
              cu.usuario AS username,
              COALESCE((
                SELECT pdh.id_documento
                  FROM sigd_auth.persona_documento_historial pdh
                 WHERE pdh.id_persona = cu.id_persona
                 LIMIT 1
              ), '') AS dni,
              cu.correo,
              ap.area_id::text AS "areaId",
              a.codigo AS "areaCodigo",
              a.nombre AS "areaNombre",
              a.vigente AS "areaVigente",
              ap.cargo_id::text AS "cargoId",
              c.codigo AS "cargoCodigo",
              c.nombre AS "cargoNombre",
              c.vigente AS "cargoVigente",
              ap.vigente_desde AS "vigenteDesde",
              ap.vigente_hasta AS "vigenteHasta",
              ap.documento_sustento AS "documentoSustento",
              ap.observaciones,
              ap.motivo_finalizacion AS "motivoFinalizacion",
              ap.finalizado_en AS "finalizadoEn",
              EXISTS (
                SELECT 1
                  FROM sigd_org.unidad_responsable ur
                 WHERE ur.id_asignacion = ap.id_asignacion
                   AND ur.institucion_id = ap.institucion_id
                   AND ur.revocado_en IS NULL
                   AND ur.vigente_desde <= now()
                   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
              ) AS "esResponsableFormalVigente"
         FROM sigd_org.asignacion_personal ap
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
         JOIN sigd_org.area a ON a.area_id = ap.area_id
         JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
        WHERE ap.institucion_id = $1::uuid
          AND ($2::uuid IS NULL OR ap.area_id = $2::uuid)
          AND ($3::uuid IS NULL OR ap.id_usuario = $3::uuid)
        ORDER BY ap.vigente_desde DESC, COALESCE(pn.nombre_completo, cu.usuario) ASC`,
      [institucionId, filtros.areaId ?? null, filtros.usuarioId ?? null]
    );

    const mapped = rows.map((row): AsignacionInstitucionalDTO => {
      const estadoEf = calcularEstadoEfectivo({
        inicio: row.vigenteDesde,
        fin: row.vigenteHasta,
        revocadoEn: null,
        ahora,
      });
      const estadoTemporal: EstadoAsignacionTemporal =
        estadoEf === 'PROGRAMADA' ? 'PROGRAMADA' : estadoEf === 'FINALIZADA' ? 'FINALIZADA' : 'VIGENTE';

      return {
        ...row,
        vigenteDesde: row.vigenteDesde.toISOString(),
        vigenteHasta: row.vigenteHasta ? row.vigenteHasta.toISOString() : null,
        finalizadoEn: row.finalizadoEn ? row.finalizadoEn.toISOString() : null,
        estadoTemporal,
        esVigente: estadoTemporal === 'VIGENTE',
      };
    });

    if (!filtros.estado || filtros.estado === 'TODAS') {
      return mapped;
    }
    const buscado =
      filtros.estado === 'VIGENTES'
        ? 'VIGENTE'
        : filtros.estado === 'PROGRAMADAS'
          ? 'PROGRAMADA'
          : 'FINALIZADA';
    return mapped.filter((item) => item.estadoTemporal === buscado);
  }

  async crearAsignacion(
    actorId: string,
    payload: z.infer<typeof crearAsignacionSchema>,
    dbOverride?: DbLike
  ): Promise<AsignacionInstitucionalDTO> {
    const dto = crearAsignacionSchema.parse(payload);
    const fechaDesde = dto.vigenteDesde ? new Date(dto.vigenteDesde) : new Date();
    const fechaHasta = dto.vigenteHasta ? new Date(dto.vigenteHasta) : null;

    if (fechaHasta && fechaHasta.getTime() <= fechaDesde.getTime()) {
      throw new AppError({
        status: 422,
        code: 'RANGO_FECHAS_INVALIDO',
        message: 'La fecha de término debe ser estrictamente posterior a la fecha de inicio.',
      });
    }

    return ejecutarEnTransaccion(dbOverride ?? this.pool, async (client) => {
      const institucionId = await resolverInstitucionUsuario(client, actorId);
      await this.validarUsuarioInstitucional(client, dto.usuarioId, institucionId, 'La persona seleccionada');
      await this.validarAreaActiva(client, dto.areaId, institucionId);
      await this.validarCargoActivo(client, dto.cargoId, institucionId);

      // Bloqueo preventivo de usuario para serializar altas concurrentes sobre la misma asignación
      await client.query('SELECT id_usuario FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid FOR UPDATE', [
        dto.usuarioId,
      ]);

      try {
        const { rows } = await client.query<{ id_asignacion: string }>(
          `INSERT INTO sigd_org.asignacion_personal (
             institucion_id, id_usuario, cargo_id, area_id,
             vigente_desde, vigente_hasta, documento_sustento, observaciones, registrado_por
           )
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::timestamptz, $6::timestamptz, $7, $8, $9::uuid)
           RETURNING id_asignacion::text AS id_asignacion`,
          [
            institucionId,
            dto.usuarioId,
            dto.cargoId,
            dto.areaId,
            fechaDesde.toISOString(),
            fechaHasta ? fechaHasta.toISOString() : null,
            dto.documentoSustento ?? null,
            dto.observaciones ?? null,
            actorId,
          ]
        );

        const creadaId = rows[0].id_asignacion;
        await registrarMutacion(client, {
          esquema: 'sigd_org',
          tabla: 'asignacion_personal',
          operacion: 'INSERT',
          usuario_id: actorId,
          datos_despues: {
            id_asignacion: creadaId,
            institucion_id: institucionId,
            id_usuario: dto.usuarioId,
            area_id: dto.areaId,
            cargo_id: dto.cargoId,
            vigente_desde: fechaDesde.toISOString(),
            vigente_hasta: fechaHasta ? fechaHasta.toISOString() : null,
            documento_sustento: dto.documentoSustento ?? null,
            actor_id: actorId,
          },
        });

        const lista = await this.listarAsignaciones(actorId, { usuarioId: dto.usuarioId }, client);
        const encontrada = lista.find((item) => item.idAsignacion === creadaId);
        if (!encontrada) {
          throw new Error('No se pudo recuperar la asignación recién registrada.');
        }
        return encontrada;
      } catch (error: any) {
        if (error?.code === '23P01' || error?.constraint === 'ex_asignacion_personal_vigencia') {
          throw new AppError({
            status: 409,
            code: 'ASIGNACION_SOLAPADA',
            message:
              'Conflicto de asignación: la persona ya tiene registrada la misma asignación (área y cargo) con vigencia superpuesta.',
          });
        }
        throw error;
      }
    });
  }

  async finalizarAsignacion(
    actorId: string,
    idAsignacion: string,
    payload: z.infer<typeof finalizarAsignacionSchema>,
    dbOverride?: DbLike
  ): Promise<AsignacionInstitucionalDTO> {
    const dto = finalizarAsignacionSchema.parse(payload);
    const fechaFin = dto.fechaFin ? new Date(dto.fechaFin) : new Date();

    return ejecutarEnTransaccion(dbOverride ?? this.pool, async (client) => {
      const institucionId = await resolverInstitucionUsuario(client, actorId);
      const { rows } = await client.query<{
        id_asignacion: string;
        institucion_id: string;
        id_usuario: string;
        area_id: string;
        cargo_id: string;
        vigente_desde: Date;
        vigente_hasta: Date | null;
      }>(
        `SELECT id_asignacion::text AS id_asignacion,
                institucion_id::text AS institucion_id,
                id_usuario::text AS id_usuario,
                area_id::text AS area_id,
                cargo_id::text AS cargo_id,
                vigente_desde,
                vigente_hasta
           FROM sigd_org.asignacion_personal
          WHERE id_asignacion = $1::uuid
          FOR UPDATE`,
        [idAsignacion]
      );

      if (rows.length !== 1) {
        throw new NotFoundError({ message: 'La asignación institucional solicitada no existe.' });
      }
      const actual = rows[0];
      if (actual.institucion_id !== institucionId) {
        throw new ForbiddenError({ detail: 'No está autorizado para finalizar asignaciones de otra institución.' });
      }
      if (fechaFin.getTime() <= actual.vigente_desde.getTime()) {
        throw new AppError({
          status: 422,
          code: 'RANGO_FECHAS_INVALIDO',
          message: 'La fecha de finalización debe ser posterior al inicio de vigencia de la asignación.',
        });
      }

      await client.query(
        `UPDATE sigd_org.asignacion_personal
            SET vigente_hasta = $2::timestamptz,
                finalizado_por = $3::uuid,
                finalizado_en = now(),
                motivo_finalizacion = $4
          WHERE id_asignacion = $1::uuid`,
        [idAsignacion, fechaFin.toISOString(), actorId, dto.motivoFinalizacion]
      );

      await registrarMutacion(client, {
        esquema: 'sigd_org',
        tabla: 'asignacion_personal',
        operacion: 'UPDATE',
        usuario_id: actorId,
        datos_antes: {
          id_asignacion: actual.id_asignacion,
          vigente_hasta: actual.vigente_hasta ? actual.vigente_hasta.toISOString() : null,
        },
        datos_despues: {
          id_asignacion: actual.id_asignacion,
          vigente_hasta: fechaFin.toISOString(),
          motivo_finalizacion: dto.motivoFinalizacion,
          actor_id: actorId,
        },
      });

      await revocarSesionesYRotarTokenVersion(client, actual.id_usuario);

      const lista = await this.listarAsignaciones(actorId, { usuarioId: actual.id_usuario }, client);
      const encontrada = lista.find((item) => item.idAsignacion === idAsignacion);
      if (!encontrada) {
        throw new NotFoundError({ message: 'Asignación no localizada tras su actualización.' });
      }
      return encontrada;
    });
  }

  async listarResponsables(
    actorId: string,
    filtros: { areaId?: string; incluirHistorial?: boolean } = {},
    dbOverride?: DbLike
  ): Promise<ResponsableUnidadFormalDTO[]> {
    const db = dbOverride ?? this.pool;
    const institucionId = await resolverInstitucionUsuario(db, actorId);
    const ahora = new Date();

    const { rows } = await db.query<{
      responsableId: string;
      institucionId: string;
      areaId: string;
      areaCodigo: string;
      areaNombre: string;
      idAsignacion: string;
      idUsuario: string;
      nombreCompleto: string;
      username: string;
      cargoId: string;
      cargoNombre: string;
      tipoResponsabilidad: 'TITULAR';
      documentoSustento: string;
      observaciones: string | null;
      vigenteDesde: Date;
      vigenteHasta: Date | null;
      revocadoEn: Date | null;
      motivoRevocacion: string | null;
      registradoPor: string;
      registradoPorNombre: string;
    }>(
      `SELECT ur.responsable_id::text AS "responsableId",
              ur.institucion_id::text AS "institucionId",
              ur.area_id::text AS "areaId",
              a.codigo AS "areaCodigo",
              a.nombre AS "areaNombre",
              ur.id_asignacion::text AS "idAsignacion",
              ur.id_usuario::text AS "idUsuario",
              COALESCE(pn.nombre_completo, cu.usuario) AS "nombreCompleto",
              cu.usuario AS username,
              ap.cargo_id::text AS "cargoId",
              c.nombre AS "cargoNombre",
              ur.tipo_responsabilidad AS "tipoResponsabilidad",
              ur.documento_sustento AS "documentoSustento",
              ur.observaciones,
              ur.vigente_desde AS "vigenteDesde",
              ur.vigente_hasta AS "vigenteHasta",
              ur.revocado_en AS "revocadoEn",
              ur.motivo_revocacion AS "motivoRevocacion",
              ur.registrado_por::text AS "registradoPor",
              COALESCE(pn_reg.nombre_completo, cu_reg.usuario) AS "registradoPorNombre"
         FROM sigd_org.unidad_responsable ur
         JOIN sigd_org.area a ON a.area_id = ur.area_id
         JOIN sigd_org.asignacion_personal ap ON ap.id_asignacion = ur.id_asignacion
         JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
         JOIN sigd_auth.cuenta_usuario cu_reg ON cu_reg.id_usuario = ur.registrado_por
         LEFT JOIN sigd_auth.persona_natural pn_reg ON pn_reg.id_persona = cu_reg.id_persona
        WHERE ur.institucion_id = $1::uuid
          AND ($2::uuid IS NULL OR ur.area_id = $2::uuid)
        ORDER BY ur.vigente_desde DESC, ur.creado_en DESC`,
      [institucionId, filtros.areaId ?? null]
    );

    const mapped = rows.map((row): ResponsableUnidadFormalDTO => {
      const estadoEfectivo = calcularEstadoEfectivo({
        inicio: row.vigenteDesde,
        fin: row.vigenteHasta,
        revocadoEn: row.revocadoEn,
        ahora,
      });
      return {
        ...row,
        vigenteDesde: row.vigenteDesde.toISOString(),
        vigenteHasta: row.vigenteHasta ? row.vigenteHasta.toISOString() : null,
        revocadoEn: row.revocadoEn ? row.revocadoEn.toISOString() : null,
        estadoEfectivo,
        esEfectivo: estadoEfectivo === 'VIGENTE',
      };
    });

    if (filtros.incluirHistorial === false) {
      return mapped.filter((r) => r.esEfectivo);
    }
    return mapped;
  }

  async designarResponsable(
    actorId: string,
    payload: z.infer<typeof designarResponsableSchema>,
    dbOverride?: DbLike
  ): Promise<ResponsableUnidadFormalDTO> {
    const dto = designarResponsableSchema.parse(payload);
    const fechaDesde = dto.vigenteDesde ? new Date(dto.vigenteDesde) : new Date();
    const fechaHasta = dto.vigenteHasta ? new Date(dto.vigenteHasta) : null;

    if (fechaHasta && fechaHasta.getTime() <= fechaDesde.getTime()) {
      throw new AppError({
        status: 422,
        code: 'RANGO_FECHAS_INVALIDO',
        message: 'La fecha de término de la designación debe ser posterior a la fecha de inicio.',
      });
    }

    return ejecutarEnTransaccion(dbOverride ?? this.pool, async (client) => {
      const institucionId = await resolverInstitucionUsuario(client, actorId);
      await this.validarAreaActiva(client, dto.areaId, institucionId);

      // Bloquear unidad orgánica para serializar designaciones concurrentes
      await client.query('SELECT area_id FROM sigd_org.area WHERE area_id = $1::uuid FOR UPDATE', [dto.areaId]);

      const asigRes = await client.query<{
        id_asignacion: string;
        institucion_id: string;
        area_id: string;
        id_usuario: string;
        vigente_desde: Date;
        vigente_hasta: Date | null;
      }>(
        `SELECT id_asignacion::text AS id_asignacion,
                institucion_id::text AS institucion_id,
                area_id::text AS area_id,
                id_usuario::text AS id_usuario,
                vigente_desde,
                vigente_hasta
           FROM sigd_org.asignacion_personal
          WHERE id_asignacion = $1::uuid
          FOR SHARE`,
        [dto.idAsignacion]
      );

      if (asigRes.rows.length !== 1) {
        throw new AppError({
          status: 422,
          code: 'ASIGNACION_NO_ENCONTRADA',
          message: 'La asignación de personal seleccionada no existe.',
        });
      }
      const asig = asigRes.rows[0];
      if (asig.institucion_id !== institucionId) {
        throw new ForbiddenError({ detail: 'La asignación seleccionada pertenece a otra institución.' });
      }
      if (asig.area_id !== dto.areaId) {
        throw new AppError({
          status: 422,
          code: 'ASIGNACION_AREA_INCOMPATIBLE',
          message: 'La asignación de personal seleccionada no corresponde a la unidad orgánica designada.',
        });
      }
      if (asig.vigente_hasta && asig.vigente_hasta.getTime() <= fechaDesde.getTime()) {
        throw new AppError({
          status: 422,
          code: 'ASIGNACION_FINALIZADA',
          message: 'La asignación seleccionada ya finalizó y no puede sustentar una designación vigente.',
        });
      }

      await this.validarUsuarioInstitucional(client, asig.id_usuario, institucionId, 'La persona designada');

      // Subbloque D: Impedir autodesignación directa o por cuentas múltiples de la misma persona natural
      if (asig.id_usuario === actorId) {
        throw new AppError({
          status: 422,
          code: 'AUTODESIGNACION_PROHIBIDA',
          message: 'Una autoridad o funcionario no puede designarse a sí mismo como responsable formal de unidad orgánica.',
        });
      }
      const personasRespRes = await client.query<{ misma_persona: boolean }>(
        `SELECT EXISTS (
           SELECT 1
             FROM sigd_auth.cuenta_usuario cu_actor
             JOIN sigd_auth.cuenta_usuario cu_desig ON cu_desig.id_usuario = $2::uuid
            WHERE cu_actor.id_usuario = $1::uuid
              AND cu_actor.id_persona IS NOT NULL
              AND cu_actor.id_persona = cu_desig.id_persona
         ) AS misma_persona`,
        [actorId, asig.id_usuario],
      );
      if (personasRespRes.rows[0]?.misma_persona === true) {
        throw new AppError({
          status: 422,
          code: 'AUTODESIGNACION_PROHIBIDA',
          message: 'Una persona natural no puede designarse a sí misma como responsable formal mediante cuentas distintas.',
        });
      }

      try {
        const { rows } = await client.query<{ responsable_id: string }>(
          `INSERT INTO sigd_org.unidad_responsable (
             institucion_id, area_id, id_asignacion, id_usuario, tipo_responsabilidad,
             documento_sustento, observaciones, vigente_desde, vigente_hasta, registrado_por
           )
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8::timestamptz, $9::timestamptz, $10::uuid)
           RETURNING responsable_id::text AS responsable_id`,
          [
            institucionId,
            dto.areaId,
            dto.idAsignacion,
            asig.id_usuario,
            dto.tipoResponsabilidad,
            dto.documentoSustento,
            dto.observaciones ?? null,
            fechaDesde.toISOString(),
            fechaHasta ? fechaHasta.toISOString() : null,
            actorId,
          ]
        );

        const respId = rows[0].responsable_id;
        await registrarMutacion(client, {
          esquema: 'sigd_org',
          tabla: 'unidad_responsable',
          operacion: 'INSERT',
          usuario_id: actorId,
          datos_despues: {
            responsable_id: respId,
            area_id: dto.areaId,
            id_asignacion: dto.idAsignacion,
            id_usuario: asig.id_usuario,
            tipo_responsabilidad: dto.tipoResponsabilidad,
            documento_sustento: dto.documentoSustento,
            vigente_desde: fechaDesde.toISOString(),
            vigente_hasta: fechaHasta ? fechaHasta.toISOString() : null,
            actor_id: actorId,
          },
        });

        const lista = await this.listarResponsables(actorId, { areaId: dto.areaId, incluirHistorial: true }, client);
        const encontrado = lista.find((r) => r.responsableId === respId);
        if (!encontrado) throw new Error('No se pudo recuperar la designación creada.');
        return encontrado;
      } catch (error: any) {
        if (error?.code === '23P01' || error?.constraint === 'ex_unidad_responsable_vigencia') {
          throw new AppError({
            status: 409,
            code: 'RESPONSABLE_TITULAR_SOLAPADO',
            message:
              'La unidad orgánica ya cuenta con un responsable titular vigente o programado en el período indicado. Revoque o finalice primero la designación previa.',
          });
        }
        throw error;
      }
    });
  }

  async cerrarResponsable(
    actorId: string,
    responsableId: string,
    payload: z.infer<typeof cerrarResponsableSchema>,
    dbOverride?: DbLike
  ): Promise<ResponsableUnidadFormalDTO> {
    const dto = cerrarResponsableSchema.parse(payload);
    const fechaFin = dto.fechaFin ? new Date(dto.fechaFin) : new Date();

    return ejecutarEnTransaccion(dbOverride ?? this.pool, async (client) => {
      const institucionId = await resolverInstitucionUsuario(client, actorId);
      const { rows } = await client.query<{
        responsable_id: string;
        institucion_id: string;
        area_id: string;
        id_usuario: string;
        vigente_desde: Date;
        vigente_hasta: Date | null;
        revocado_en: Date | null;
      }>(
        `SELECT responsable_id::text AS responsable_id,
                institucion_id::text AS institucion_id,
                area_id::text AS area_id,
                id_usuario::text AS id_usuario,
                vigente_desde,
                vigente_hasta,
                revocado_en
           FROM sigd_org.unidad_responsable
          WHERE responsable_id = $1::uuid
          FOR UPDATE`,
        [responsableId]
      );

      if (rows.length !== 1) {
        throw new NotFoundError({ message: 'La designación de responsable indicada no existe.' });
      }
      const actual = rows[0];
      if (actual.institucion_id !== institucionId) {
        throw new ForbiddenError({ detail: 'No está autorizado para revocar responsables de otra institución.' });
      }
      if (actual.revocado_en) {
        throw new AppError({
          status: 409,
          code: 'RESPONSABLE_YA_REVOCADO',
          message: 'La designación formal ya se encuentra revocada.',
        });
      }

      if (dto.accion === 'REVOCAR') {
        await client.query(
          `UPDATE sigd_org.unidad_responsable
              SET revocado_en = now(),
                  revocado_por = $2::uuid,
                  motivo_revocacion = $3,
                  actualizado_en = now()
            WHERE responsable_id = $1::uuid`,
          [responsableId, actorId, dto.motivo]
        );
      } else {
        if (fechaFin.getTime() <= actual.vigente_desde.getTime()) {
          throw new AppError({
            status: 422,
            code: 'RANGO_FECHAS_INVALIDO',
            message: 'La fecha de finalización debe ser posterior al inicio de la designación.',
          });
        }
        await client.query(
          `UPDATE sigd_org.unidad_responsable
              SET vigente_hasta = $2::timestamptz,
                  motivo_revocacion = $3,
                  actualizado_en = now()
            WHERE responsable_id = $1::uuid`,
          [responsableId, fechaFin.toISOString(), dto.motivo]
        );
      }

      await registrarMutacion(client, {
        esquema: 'sigd_org',
        tabla: 'unidad_responsable',
        operacion: 'UPDATE',
        usuario_id: actorId,
        datos_antes: { responsable_id: responsableId, vigente_hasta: actual.vigente_hasta?.toISOString() ?? null },
        datos_despues: { responsable_id: responsableId, accion: dto.accion, motivo: dto.motivo, actor_id: actorId },
      });

      await revocarSesionesYRotarTokenVersion(client, actual.id_usuario);

      const lista = await this.listarResponsables(actorId, { areaId: actual.area_id, incluirHistorial: true }, client);
      const encontrado = lista.find((r) => r.responsableId === responsableId);
      if (!encontrado) throw new NotFoundError({ message: 'Responsable no localizado tras actualización.' });
      return encontrado;
    });
  }

  async listarEncargaturas(
    actorId: string,
    filtros: { areaId?: string; incluirHistorial?: boolean } = {},
    dbOverride?: DbLike
  ): Promise<EncargaturaUnidadDTO[]> {
    const db = dbOverride ?? this.pool;
    const institucionId = await resolverInstitucionUsuario(db, actorId);
    const ahora = new Date();

    const { rows } = await db.query<{
      encargaturaUnidadId: string;
      institucionId: string;
      areaId: string;
      areaCodigo: string;
      areaNombre: string;
      responsableTitularId: string | null;
      titularNombre: string | null;
      idUsuarioEncargado: string;
      encargadoNombre: string;
      encargadoUsername: string;
      idAsignacionEncargado: string | null;
      cargoId: string;
      cargoCodigo: string;
      cargoNombre: string;
      tipoEncargatura: (typeof TIPOS_ENCARGATURA)[number];
      motivoEncargatura: string;
      documentoSustento: string;
      autoridadAutorizaId: string;
      autoridadNombre: string;
      registradoPor: string;
      registradoPorNombre: string;
      fechaInicio: Date;
      fechaFin: Date;
      revocadoEn: Date | null;
      motivoFinalizacion: string | null;
      estadoRegistro: EstadoRegistroEfectivo;
    }>(
      `SELECT ue.encargatura_unidad_id::text AS "encargaturaUnidadId",
              ue.institucion_id::text AS "institucionId",
              ue.area_id::text AS "areaId",
              a.codigo AS "areaCodigo",
              a.nombre AS "areaNombre",
              ue.responsable_titular_id::text AS "responsableTitularId",
              COALESCE(pn_tit.nombre_completo, cu_tit.usuario) AS "titularNombre",
              ue.id_usuario_encargado::text AS "idUsuarioEncargado",
              COALESCE(pn_enc.nombre_completo, cu_enc.usuario) AS "encargadoNombre",
              cu_enc.usuario AS "encargadoUsername",
              ue.id_asignacion_encargado::text AS "idAsignacionEncargado",
              ue.cargo_id::text AS "cargoId",
              c.codigo AS "cargoCodigo",
              c.nombre AS "cargoNombre",
              ue.tipo_encargatura AS "tipoEncargatura",
              ue.motivo_encargatura AS "motivoEncargatura",
              ue.documento_sustento AS "documentoSustento",
              ue.autoridad_autoriza_id::text AS "autoridadAutorizaId",
              COALESCE(pn_aut.nombre_completo, cu_aut.usuario) AS "autoridadNombre",
              ue.registrado_por::text AS "registradoPor",
              COALESCE(pn_reg.nombre_completo, cu_reg.usuario) AS "registradoPorNombre",
              ue.fecha_inicio AS "fechaInicio",
              ue.fecha_fin AS "fechaFin",
              ue.revocado_en AS "revocadoEn",
              ue.motivo_finalizacion AS "motivoFinalizacion",
              ue.estado_registro AS "estadoRegistro"
         FROM sigd_org.unidad_encargatura ue
         JOIN sigd_org.area a ON a.area_id = ue.area_id
         JOIN sigd_org.cargo c ON c.cargo_id = ue.cargo_id
         JOIN sigd_auth.cuenta_usuario cu_enc ON cu_enc.id_usuario = ue.id_usuario_encargado
         LEFT JOIN sigd_auth.persona_natural pn_enc ON pn_enc.id_persona = cu_enc.id_persona
         JOIN sigd_auth.cuenta_usuario cu_aut ON cu_aut.id_usuario = ue.autoridad_autoriza_id
         LEFT JOIN sigd_auth.persona_natural pn_aut ON pn_aut.id_persona = cu_aut.id_persona
         JOIN sigd_auth.cuenta_usuario cu_reg ON cu_reg.id_usuario = ue.registrado_por
         LEFT JOIN sigd_auth.persona_natural pn_reg ON pn_reg.id_persona = cu_reg.id_persona
         LEFT JOIN sigd_org.unidad_responsable ur ON ur.responsable_id = ue.responsable_titular_id
         LEFT JOIN sigd_auth.cuenta_usuario cu_tit ON cu_tit.id_usuario = ur.id_usuario
         LEFT JOIN sigd_auth.persona_natural pn_tit ON pn_tit.id_persona = cu_tit.id_persona
        WHERE ue.institucion_id = $1::uuid
          AND ($2::uuid IS NULL OR ue.area_id = $2::uuid)
        ORDER BY ue.fecha_inicio DESC, ue.creado_en DESC`,
      [institucionId, filtros.areaId ?? null]
    );

    const mapped = rows.map((row): EncargaturaUnidadDTO => {
      const estadoEfectivo = calcularEstadoEfectivo({
        inicio: row.fechaInicio,
        fin: row.fechaFin,
        revocadoEn: row.revocadoEn,
        ahora,
      });
      return {
        ...row,
        fechaInicio: row.fechaInicio.toISOString(),
        fechaFin: row.fechaFin.toISOString(),
        revocadoEn: row.revocadoEn ? row.revocadoEn.toISOString() : null,
        estadoEfectivo,
        esEfectiva: estadoEfectivo === 'VIGENTE',
      };
    });

    if (filtros.incluirHistorial === false) {
      return mapped.filter((e) => e.esEfectiva || e.estadoEfectivo === 'PROGRAMADA');
    }
    return mapped;
  }

  async crearEncargatura(
    actorId: string,
    payload: z.infer<typeof crearEncargaturaUnidadSchema>,
    dbOverride?: DbLike
  ): Promise<EncargaturaUnidadDTO> {
    const dto = crearEncargaturaUnidadSchema.parse(payload);
    const fechaInicio = new Date(dto.fechaInicio);
    const fechaFin = new Date(dto.fechaFin);

    if (fechaFin.getTime() <= fechaInicio.getTime()) {
      throw new AppError({
        status: 422,
        code: 'RANGO_FECHAS_INVALIDO',
        message: 'La fecha de término de la encargatura es obligatoria y debe ser posterior a la fecha de inicio.',
      });
    }

    return ejecutarEnTransaccion(dbOverride ?? this.pool, async (client) => {
      const institucionId = await resolverInstitucionUsuario(client, actorId);
      await this.validarAreaActiva(client, dto.areaId, institucionId);
      await this.validarCargoActivo(client, dto.cargoId, institucionId);
      await this.validarUsuarioInstitucional(client, dto.idUsuarioEncargado, institucionId, 'La persona encargada');
      await this.validarUsuarioInstitucional(client, dto.autoridadAutorizaId, institucionId, 'La autoridad que autoriza');

      await client.query('SELECT area_id FROM sigd_org.area WHERE area_id = $1::uuid FOR UPDATE', [dto.areaId]);

      if (dto.responsableTitularId) {
        const titRes = await client.query<{
          responsable_id: string;
          institucion_id: string;
          area_id: string;
          id_usuario: string;
        }>(
          `SELECT responsable_id::text AS responsable_id,
                  institucion_id::text AS institucion_id,
                  area_id::text AS area_id,
                  id_usuario::text AS id_usuario
             FROM sigd_org.unidad_responsable
            WHERE responsable_id = $1::uuid
            FOR SHARE`,
          [dto.responsableTitularId]
        );
        if (titRes.rows.length !== 1) {
          throw new AppError({
            status: 422,
            code: 'TITULAR_NO_ENCONTRADO',
            message: 'El responsable titular referenciado no existe.',
          });
        }
        const titular = titRes.rows[0];
        if (titular.institucion_id !== institucionId || titular.area_id !== dto.areaId) {
          throw new AppError({
            status: 422,
            code: 'TITULAR_AREA_INCOMPATIBLE',
            message: 'El responsable titular referenciado no pertenece a la unidad orgánica indicada.',
          });
        }
        if (titular.id_usuario === dto.idUsuarioEncargado) {
          throw new AppError({
            status: 422,
            code: 'AUTO_ENCARGATURA_INVALIDA',
            message: 'La persona encargada no puede ser la misma persona que el responsable titular sustituido.',
          });
        }
        const mismaPersonaTitEncRes = await client.query<{ misma_persona: boolean }>(
          `SELECT EXISTS (
             SELECT 1
               FROM sigd_auth.cuenta_usuario cu_tit
               JOIN sigd_auth.cuenta_usuario cu_enc ON cu_enc.id_usuario = $2::uuid
              WHERE cu_tit.id_usuario = $1::uuid
                AND cu_tit.id_persona IS NOT NULL
                AND cu_tit.id_persona = cu_enc.id_persona
           ) AS misma_persona`,
          [titular.id_usuario, dto.idUsuarioEncargado],
        );
        if (mismaPersonaTitEncRes.rows[0]?.misma_persona === true) {
          throw new AppError({
            status: 422,
            code: 'AUTO_ENCARGATURA_INVALIDA',
            message: 'La persona natural encargada no puede coincidir con el responsable titular sustituido.',
          });
        }
      }

      if (dto.idUsuarioEncargado === actorId || dto.idUsuarioEncargado === dto.autoridadAutorizaId) {
        throw new AppError({
          status: 422,
          code: 'AUTO_ENCARGATURA_INVALIDA',
          message: 'Un funcionario o autoridad no puede autoasignarse una encargatura temporal.',
        });
      }
      const mismaPersonaActorEncRes = await client.query<{ misma_persona: boolean }>(
        `SELECT EXISTS (
           SELECT 1
             FROM sigd_auth.cuenta_usuario cu_enc
             JOIN sigd_auth.cuenta_usuario cu_act
               ON cu_act.id_usuario = ANY($2::uuid[])
            WHERE cu_enc.id_usuario = $1::uuid
              AND cu_enc.id_persona IS NOT NULL
              AND cu_enc.id_persona = cu_act.id_persona
         ) AS misma_persona`,
        [dto.idUsuarioEncargado, [actorId, dto.autoridadAutorizaId]],
      );
      if (mismaPersonaActorEncRes.rows[0]?.misma_persona === true) {
        throw new AppError({
          status: 422,
          code: 'AUTO_ENCARGATURA_INVALIDA',
          message: 'No es válido autoasignarse una encargatura temporal entre cuentas de la misma persona natural.',
        });
      }

      if (dto.idAsignacionEncargado) {
        const asigRes = await client.query<{ institucion_id: string; id_usuario: string }>(
          `SELECT institucion_id::text AS institucion_id, id_usuario::text AS id_usuario
             FROM sigd_org.asignacion_personal
            WHERE id_asignacion = $1::uuid`,
          [dto.idAsignacionEncargado]
        );
        if (
          asigRes.rows.length !== 1 ||
          asigRes.rows[0].institucion_id !== institucionId ||
          asigRes.rows[0].id_usuario !== dto.idUsuarioEncargado
        ) {
          throw new AppError({
            status: 422,
            code: 'ASIGNACION_ENCARGADO_INVALIDA',
            message: 'La asignación referenciada no corresponde al encargado dentro de la institución.',
          });
        }
      }

      const estadoInicial = calcularEstadoEfectivo({
        inicio: fechaInicio,
        fin: fechaFin,
        revocadoEn: null,
      });

      try {
        const { rows } = await client.query<{ encargatura_unidad_id: string }>(
          `INSERT INTO sigd_org.unidad_encargatura (
             institucion_id, area_id, responsable_titular_id, id_usuario_encargado,
             id_asignacion_encargado, cargo_id, tipo_encargatura, motivo_encargatura,
             documento_sustento, autoridad_autoriza_id, registrado_por,
             fecha_inicio, fecha_fin, estado_registro
           )
           VALUES (
             $1::uuid, $2::uuid, $3::uuid, $4::uuid,
             $5::uuid, $6::uuid, $7, $8,
             $9, $10::uuid, $11::uuid,
             $12::timestamptz, $13::timestamptz, $14
           )
           RETURNING encargatura_unidad_id::text AS encargatura_unidad_id`,
          [
            institucionId,
            dto.areaId,
            dto.responsableTitularId ?? null,
            dto.idUsuarioEncargado,
            dto.idAsignacionEncargado ?? null,
            dto.cargoId,
            dto.tipoEncargatura,
            dto.motivoEncargatura,
            dto.documentoSustento,
            dto.autoridadAutorizaId,
            actorId,
            fechaInicio.toISOString(),
            fechaFin.toISOString(),
            estadoInicial,
          ]
        );

        const creadaId = rows[0].encargatura_unidad_id;
        await registrarMutacion(client, {
          esquema: 'sigd_org',
          tabla: 'unidad_encargatura',
          operacion: 'INSERT',
          usuario_id: actorId,
          datos_despues: {
            encargatura_unidad_id: creadaId,
            area_id: dto.areaId,
            id_usuario_encargado: dto.idUsuarioEncargado,
            cargo_id: dto.cargoId,
            tipo_encargatura: dto.tipoEncargatura,
            autoridad_autoriza_id: dto.autoridadAutorizaId,
            registrado_por: actorId,
            fecha_inicio: fechaInicio.toISOString(),
            fecha_fin: fechaFin.toISOString(),
            estado_registro: estadoInicial,
          },
        });

        const lista = await this.listarEncargaturas(actorId, { areaId: dto.areaId, incluirHistorial: true }, client);
        const encontrada = lista.find((e) => e.encargaturaUnidadId === creadaId);
        if (!encontrada) throw new Error('No se pudo recuperar la encargatura registrada.');
        return encontrada;
      } catch (error: any) {
        if (error?.code === '23P01' || error?.constraint === 'ex_unidad_encargatura_vigencia') {
          throw new AppError({
            status: 409,
            code: 'ENCARGATURA_SOLAPADA',
            message:
              'Conflicto temporal: la unidad orgánica ya tiene una encargatura vigente o programada que se solapa con el rango de fechas indicado.',
          });
        }
        throw error;
      }
    });
  }

  async cerrarEncargatura(
    actorId: string,
    encargaturaUnidadId: string,
    payload: z.infer<typeof cerrarEncargaturaUnidadSchema>,
    dbOverride?: DbLike
  ): Promise<EncargaturaUnidadDTO> {
    const dto = cerrarEncargaturaUnidadSchema.parse(payload);
    const fechaFin = dto.fechaFin ? new Date(dto.fechaFin) : new Date();

    return ejecutarEnTransaccion(dbOverride ?? this.pool, async (client) => {
      const institucionId = await resolverInstitucionUsuario(client, actorId);
      const { rows } = await client.query<{
        encargatura_unidad_id: string;
        institucion_id: string;
        area_id: string;
        id_usuario_encargado: string | null;
        fecha_inicio: Date;
        fecha_fin: Date;
        revocado_en: Date | null;
      }>(
        `SELECT encargatura_unidad_id::text AS encargatura_unidad_id,
                institucion_id::text AS institucion_id,
                area_id::text AS area_id,
                id_usuario_encargado::text AS id_usuario_encargado,
                fecha_inicio,
                fecha_fin,
                revocado_en
           FROM sigd_org.unidad_encargatura
          WHERE encargatura_unidad_id = $1::uuid
          FOR UPDATE`,
        [encargaturaUnidadId]
      );

      if (rows.length !== 1) {
        throw new NotFoundError({ message: 'La encargatura temporal indicada no existe.' });
      }
      const actual = rows[0];
      if (actual.institucion_id !== institucionId) {
        throw new ForbiddenError({ detail: 'No está autorizado para modificar encargaturas de otra institución.' });
      }
      if (actual.revocado_en) {
        throw new AppError({
          status: 409,
          code: 'ENCARGATURA_YA_REVOCADA',
          message: 'La encargatura temporal ya fue revocada previamente.',
        });
      }

      if (dto.accion === 'REVOCAR') {
        await client.query(
          `UPDATE sigd_org.unidad_encargatura
              SET estado_registro = 'REVOCADA',
                  revocado_en = now(),
                  revocado_por = $2::uuid,
                  motivo_finalizacion = $3,
                  actualizado_en = now()
            WHERE encargatura_unidad_id = $1::uuid`,
          [encargaturaUnidadId, actorId, dto.motivo]
        );
      } else {
        if (fechaFin.getTime() <= actual.fecha_inicio.getTime()) {
          throw new AppError({
            status: 422,
            code: 'RANGO_FECHAS_INVALIDO',
            message: 'La fecha de finalización debe ser posterior al inicio de la encargatura.',
          });
        }
        await client.query(
          `UPDATE sigd_org.unidad_encargatura
              SET estado_registro = 'FINALIZADA',
                  fecha_fin = $2::timestamptz,
                  motivo_finalizacion = $3,
                  actualizado_en = now()
            WHERE encargatura_unidad_id = $1::uuid`,
          [encargaturaUnidadId, fechaFin.toISOString(), dto.motivo]
        );
      }

      await registrarMutacion(client, {
        esquema: 'sigd_org',
        tabla: 'unidad_encargatura',
        operacion: 'UPDATE',
        usuario_id: actorId,
        datos_antes: {
          encargatura_unidad_id: encargaturaUnidadId,
          fecha_fin: actual.fecha_fin.toISOString(),
        },
        datos_despues: {
          encargatura_unidad_id: encargaturaUnidadId,
          accion: dto.accion,
          motivo: dto.motivo,
        },
      });

      if (actual.id_usuario_encargado) {
        await revocarSesionesYRotarTokenVersion(client, actual.id_usuario_encargado);
      }

      const lista = await this.listarEncargaturas(actorId, { areaId: actual.area_id, incluirHistorial: true }, client);
      const encontrada = lista.find((e) => e.encargaturaUnidadId === encargaturaUnidadId);
      if (!encontrada) throw new NotFoundError({ message: 'Encargatura no localizada tras actualización.' });
      return encontrada;
    });
  }
}
