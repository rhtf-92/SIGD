import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { AppError, ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import { obtenerAutorizacionCuenta, revocarSesionesYRotarTokenVersion } from '../../core/auth/auth.guard.js';
import { listarContextosDisponibles } from '../../core/auth/contexto.service.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import { resolverInstitucionUsuario } from './organigrama.service.js';
import { calcularEstadoEfectivo, type EstadoRegistroEfectivo } from './asignacionesResponsabilidades.service.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';

export const TIPOS_PARTICIPACION_TEMPORAL = [
  'EVALUADOR',
  'JURADO',
  'COMISION',
  'ASESOR',
  'SUPERVISOR',
  'OTRO',
] as const;

export type TipoParticipacionTemporal = (typeof TIPOS_PARTICIPACION_TEMPORAL)[number];

/**
 * Facultades expresamente NO delegables por seguridad institucional (IMP-03D):
 * - Administración técnica global, validación de vínculos de identidad, firma digital PKI y suscripción resolutiva exclusiva.
 */
export const FACULTADES_NO_DELEGABLES = new Set<string>([
  'ADMIN_USUARIOS',
  'IDENTIDAD_VINCULO_VALIDAR',
  'FIRMA_FIRMAR',
  'RESOLUCION_FIRMAR',
  'EXPEDIENTE_DESCARGAR',
]);

export const crearDelegacionSchema = z.object({
  autoridadDeleganteId: z.string().uuid('Debe indicar la autoridad delegante válida.'),
  usuarioDelegadoId: z.string().uuid('Debe indicar la persona delegada válida.'),
  areaId: z.string().uuid().nullable().optional(),
  codigoFacultad: z.string().trim().min(3).max(80).transform((v) => v.toUpperCase()),
  alcance: z.enum(['AREA', 'UNIDAD', 'EXPEDIENTE']).default('AREA'),
  expedienteId: z.string().uuid().nullable().optional(),
  documentoSustento: z.string().trim().min(4, 'El sustento documental es obligatorio.').max(160),
  motivo: z.string().trim().min(5, 'El motivo de la delegación es obligatorio.').max(500),
  vigenteDesde: z.string().datetime({ offset: true }).optional(),
  vigenteHasta: z.string().datetime({ offset: true }),
});

export const revocarDesignacionSchema = z.object({
  motivo: z.string().trim().min(5, 'Debe indicar el motivo de revocación o finalización.').max(500),
});

export const crearParticipanteTemporalSchema = z.object({
  expedienteId: z.string().uuid('Debe indicar el expediente o proceso asignado.'),
  areaId: z.string().uuid().nullable().optional(),
  usuarioId: z.string().uuid('Debe indicar la persona designada.'),
  tipoParticipacion: z.enum(TIPOS_PARTICIPACION_TEMPORAL),
  facultadAlcance: z.string().trim().min(3, 'Debe especificar la facultad o alcance asignado.').max(120),
  documentoSustento: z.string().trim().min(4, 'El sustento documental es obligatorio.').max(160),
  observaciones: z.string().trim().max(500).nullable().optional(),
  autoridadDesignanteId: z.string().uuid('Debe indicar la autoridad designante.'),
  vigenteDesde: z.string().datetime({ offset: true }).optional(),
  vigenteHasta: z.string().datetime({ offset: true }).nullable().optional(),
});

export interface FacultadEfectivaItem {
  codigo: string;
  origen: 'PROPIA' | 'ENCARGATURA' | 'DELEGADA' | 'TEMPORAL';
  ambito: 'GLOBAL' | 'AREA' | 'UNIDAD' | 'EXPEDIENTE';
  areaId: string | null;
  expedienteId?: string | null;
  vigenteDesde?: string | null;
  vigenteHasta?: string | null;
  documentoSustento?: string | null;
  noSubdelegable?: boolean;
}

export interface DelegacionFacultadDTO {
  delegacionId: string;
  institucionId: string;
  autoridadDeleganteId: string;
  autoridadDeleganteNombre: string;
  usuarioDelegadoId: string;
  usuarioDelegadoNombre: string;
  areaId: string | null;
  areaCodigo: string | null;
  areaNombre: string | null;
  codigoFacultad: string;
  alcance: 'AREA' | 'UNIDAD' | 'EXPEDIENTE';
  expedienteId: string | null;
  documentoSustento: string;
  motivo: string;
  noSubdelegable: boolean;
  vigenteDesde: string;
  vigenteHasta: string;
  revocadoEn: string | null;
  motivoRevocacion: string | null;
  estadoEfectivo: EstadoRegistroEfectivo;
  esVigente: boolean;
}

export interface ParticipanteTemporalDTO {
  participanteId: string;
  institucionId: string;
  expedienteId: string;
  areaId: string | null;
  areaCodigo: string | null;
  idUsuario: string;
  idPersona: string | null;
  nombreCompleto: string;
  tipoParticipacion: TipoParticipacionTemporal;
  facultadAlcance: string;
  documentoSustento: string;
  observaciones: string | null;
  autoridadDesignanteId: string;
  autoridadDesignanteNombre: string;
  vigenteDesde: string;
  vigenteHasta: string | null;
  revocadoEn: string | null;
  motivoRevocacion: string | null;
  estadoEfectivo: EstadoRegistroEfectivo;
  esVigente: boolean;
}

/**
 * Comprueba identidad por persona (y no solo por id_usuario) para impedir
 * autodelegaciones o conflictos de interés entre cuentas múltiples de una misma persona (IMP-03F).
 */
export async function verificarMismaPersona(
  db: Pick<Pool, 'query'> | PoolClient,
  usuarioA: string,
  usuarioB: string,
): Promise<boolean> {
  if (usuarioA === usuarioB) return true;
  const res = await db.query<{ id_usuario: string; id_persona: string | null }>(
    `SELECT id_usuario::text, id_persona::text
       FROM sigd_auth.cuenta_usuario
      WHERE id_usuario = ANY($1::uuid[])`,
    [[usuarioA, usuarioB]],
  );
  const pA = res.rows.find((r) => r.id_usuario === usuarioA)?.id_persona ?? null;
  const pB = res.rows.find((r) => r.id_usuario === usuarioB)?.id_persona ?? null;
  return Boolean(pA && pB && pA === pB);
}

export class AutoridadesDelegacionesService {
  constructor(private readonly pool: Pool) {}

  async verificarEsquemaM48(): Promise<{ delegaciones: boolean; participantes: boolean }> {
    const res = await this.pool.query<{ del: boolean; part: boolean }>(
      `SELECT to_regclass('sigd_org.delegacion_facultad') IS NOT NULL AS del,
              to_regclass('sigd_org.participante_temporal') IS NOT NULL AS part`,
    );
    return {
      delegaciones: res.rows[0]?.del === true,
      participantes: res.rows[0]?.part === true,
    };
  }

  private async exigirTablaM48(tabla: 'delegaciones' | 'participantes'): Promise<void> {
    const estado = await this.verificarEsquemaM48();
    if (!estado[tabla]) {
      throw new AppError({
        status: 503,
        code: 'MIGRACION_48_PENDIENTE',
        message: 'La migración 48 (delegaciones y participantes temporales) está preparada y pendiente de autorización de aplicación.',
      });
    }
  }

  /**
   * IMP-03B: Resuelve las facultades efectivas de un usuario diferenciando estrictamente
   * origen PROPIA, ENCARGATURA, DELEGADA y TEMPORAL. Solo incluye facultades vigentes al instante actual.
   */
  async resolverFacultadesEfectivasUsuario(
    actorAdminId: string,
    usuarioId: string,
    ahora = new Date(),
    contextoId?: string | null,
  ): Promise<{
    usuarioId: string;
    esquemaM48: { delegaciones: boolean; participantes: boolean };
    requiereSeleccionContexto: boolean;
    contextosConsolidados: Array<{
      idAsignacion: string;
      tipo: string;
      codigo: string;
      areaId: string | null;
      areaCodigo: string | null;
    }>;
    facultades: FacultadEfectivaItem[];
  }> {
    const institucionId = await resolverInstitucionUsuario(this.pool, actorAdminId);
    const esquemaM48 = await this.verificarEsquemaM48();
    const facultades: FacultadEfectivaItem[] = [];

    // 1. Facultades propias vigentes reutilizando consolidarAutoridadesEfectivas (listarContextosDisponibles).
    // - Si tras consolidación existe 1 contexto único (ej. DIRECTOR:GLOBAL + DIRECTOR:DG -> DIRECTOR:GLOBAL),
    //   se exponen exactamente sus permisos originales sin ampliar ámbitos.
    // - Si existen múltiples contextos realmente distintos y no se indicó contextoId, NO se concatenan
    //   indiscriminadamente sus permisos: se reporta requiereSeleccionContexto = true.
    const contextos = await listarContextosDisponibles(this.pool, usuarioId).catch(() => []);
    const contextosConsolidados = contextos.map((c) => ({
      idAsignacion: c.idAsignacion,
      tipo: c.tipo,
      codigo: c.codigo,
      areaId: c.areaId,
      areaCodigo: c.areaCodigo ?? null,
    }));
    let requiereSeleccionContexto = false;

    if (contextos.length > 0) {
      const ctxSeleccionado = contextoId
        ? contextos.find((c) => c.idAsignacion === contextoId)
        : contextos.length === 1
          ? contextos[0]
          : null;
      if (ctxSeleccionado) {
        for (const p of ctxSeleccionado.permisos) {
          facultades.push({
            codigo: p.codigo,
            origen: 'PROPIA',
            ambito: p.ambito,
            areaId: p.areaId,
          });
        }
      } else if (contextos.length > 1) {
        requiereSeleccionContexto = true;
      }
    } else {
      const auth = await obtenerAutorizacionCuenta(this.pool, usuarioId, contextoId ?? null).catch(() => null);
      if (auth && !auth.contextoRevocado && !auth.requiereSeleccionContexto) {
        for (const p of auth.permisos) {
          facultades.push({
            codigo: p.codigo,
            origen: 'PROPIA',
            ambito: p.ambito,
            areaId: p.areaId,
          });
        }
      } else if (auth?.requiereSeleccionContexto) {
        requiereSeleccionContexto = true;
      }
    }

    // 2. Facultades temporales por encargatura vigente (M46 unidad_encargatura)
    const encRes = await this.pool
      .query<{ area_id: string; fecha_inicio: Date; fecha_fin: Date; documento_sustento: string }>(
        `SELECT area_id::text, fecha_inicio, fecha_fin, documento_sustento
           FROM sigd_org.unidad_encargatura
          WHERE id_usuario_encargado = $1::uuid
            AND institucion_id = $2::uuid
            AND revocado_en IS NULL
            AND estado_registro IN ('PROGRAMADA', 'VIGENTE')
            AND fecha_inicio <= $3::timestamptz
            AND fecha_fin > $3::timestamptz`,
        [usuarioId, institucionId, ahora.toISOString()],
      )
      .catch(() => ({ rows: [] }));

    for (const e of encRes.rows) {
      facultades.push({
        codigo: 'ENCARGATURA_UNIDAD_ACTIVA',
        origen: 'ENCARGATURA',
        ambito: 'AREA',
        areaId: e.area_id,
        vigenteDesde: e.fecha_inicio.toISOString(),
        vigenteHasta: e.fecha_fin.toISOString(),
        documentoSustento: e.documento_sustento,
        noSubdelegable: true,
      });
    }

    // 3. Facultades delegadas vigentes (IMP-03D)
    if (esquemaM48.delegaciones) {
      const delRes = await this.pool.query<{
        codigo_facultad: string;
        alcance: 'AREA' | 'UNIDAD' | 'EXPEDIENTE';
        area_id: string | null;
        expediente_id: string | null;
        vigente_desde: Date;
        vigente_hasta: Date;
        documento_sustento: string;
        no_subdelegable: boolean;
      }>(
        `SELECT codigo_facultad, alcance, area_id::text, expediente_id::text,
                vigente_desde, vigente_hasta, documento_sustento, no_subdelegable
           FROM sigd_org.delegacion_facultad
          WHERE usuario_delegado_id = $1::uuid
            AND institucion_id = $2::uuid
            AND revocado_en IS NULL
            AND estado IN ('PROGRAMADA', 'VIGENTE')
            AND vigente_desde <= $3::timestamptz
            AND vigente_hasta > $3::timestamptz`,
        [usuarioId, institucionId, ahora.toISOString()],
      );
      for (const d of delRes.rows) {
        facultades.push({
          codigo: d.codigo_facultad,
          origen: 'DELEGADA',
          ambito: d.alcance,
          areaId: d.area_id,
          expedienteId: d.expediente_id,
          vigenteDesde: d.vigente_desde.toISOString(),
          vigenteHasta: d.vigente_hasta.toISOString(),
          documentoSustento: d.documento_sustento,
          noSubdelegable: d.no_subdelegable,
        });
      }
    }

    // 4. Participaciones temporales vigentes (IMP-03E)
    if (esquemaM48.participantes) {
      const partRes = await this.pool.query<{
        expediente_id: string;
        area_id: string | null;
        tipo_participacion: string;
        facultad_alcance: string;
        vigente_desde: Date;
        vigente_hasta: Date | null;
        documento_sustento: string;
      }>(
        `SELECT expediente_id::text, area_id::text, tipo_participacion, facultad_alcance,
                vigente_desde, vigente_hasta, documento_sustento
           FROM sigd_org.participante_temporal
          WHERE id_usuario = $1::uuid
            AND institucion_id = $2::uuid
            AND revocado_en IS NULL
            AND estado IN ('PROGRAMADA', 'VIGENTE')
            AND vigente_desde <= $3::timestamptz
            AND (vigente_hasta IS NULL OR vigente_hasta > $3::timestamptz)`,
        [usuarioId, institucionId, ahora.toISOString()],
      );
      for (const p of partRes.rows) {
        facultades.push({
          codigo: `${p.tipo_participacion}:${p.facultad_alcance}`,
          origen: 'TEMPORAL',
          ambito: 'EXPEDIENTE',
          areaId: p.area_id,
          expedienteId: p.expediente_id,
          vigenteDesde: p.vigente_desde.toISOString(),
          vigenteHasta: p.vigente_hasta ? p.vigente_hasta.toISOString() : null,
          documentoSustento: p.documento_sustento,
          noSubdelegable: true,
        });
      }
    }

    return { usuarioId, esquemaM48, requiereSeleccionContexto, contextosConsolidados, facultades };
  }

  async listarDelegaciones(actorId: string): Promise<{ esquemaDisponible: boolean; items: DelegacionFacultadDTO[] }> {
    const institucionId = await resolverInstitucionUsuario(this.pool, actorId);
    const esquema = await this.verificarEsquemaM48();
    if (!esquema.delegaciones) return { esquemaDisponible: false, items: [] };

    const { rows } = await this.pool.query<any>(
      `SELECT d.delegacion_id::text, d.institucion_id::text,
              d.autoridad_delegante_id::text, COALESCE(pn_a.nombre_completo, cu_a.usuario) AS autoridad_nombre,
              d.usuario_delegado_id::text, COALESCE(pn_d.nombre_completo, cu_d.usuario) AS delegado_nombre,
              d.area_id::text, a.codigo AS area_codigo, a.nombre AS area_nombre,
              d.codigo_facultad, d.alcance, d.expediente_id::text,
              d.documento_sustento, d.motivo, d.no_subdelegable,
              d.vigente_desde, d.vigente_hasta, d.revocado_en, d.motivo_revocacion
         FROM sigd_org.delegacion_facultad d
         JOIN sigd_auth.cuenta_usuario cu_a ON cu_a.id_usuario = d.autoridad_delegante_id
         LEFT JOIN sigd_auth.persona_natural pn_a ON pn_a.id_persona = cu_a.id_persona
         JOIN sigd_auth.cuenta_usuario cu_d ON cu_d.id_usuario = d.usuario_delegado_id
         LEFT JOIN sigd_auth.persona_natural pn_d ON pn_d.id_persona = cu_d.id_persona
         LEFT JOIN sigd_org.area a ON a.area_id = d.area_id
        WHERE d.institucion_id = $1::uuid
        ORDER BY d.creado_en DESC
        LIMIT 100`,
      [institucionId],
    );

    const ahora = new Date();
    return {
      esquemaDisponible: true,
      items: rows.map((r) => {
        const estadoEfectivo = calcularEstadoEfectivo({
          inicio: r.vigente_desde,
          fin: r.vigente_hasta,
          revocadoEn: r.revocado_en,
          ahora,
        });
        return {
          delegacionId: r.delegacion_id,
          institucionId: r.institucion_id,
          autoridadDeleganteId: r.autoridad_delegante_id,
          autoridadDeleganteNombre: r.autoridad_nombre,
          usuarioDelegadoId: r.usuario_delegado_id,
          usuarioDelegadoNombre: r.delegado_nombre,
          areaId: r.area_id,
          areaCodigo: r.area_codigo,
          areaNombre: r.area_nombre,
          codigoFacultad: r.codigo_facultad,
          alcance: r.alcance,
          expedienteId: r.expediente_id,
          documentoSustento: r.documento_sustento,
          motivo: r.motivo,
          noSubdelegable: r.no_subdelegable,
          vigenteDesde: new Date(r.vigente_desde).toISOString(),
          vigenteHasta: new Date(r.vigente_hasta).toISOString(),
          revocadoEn: r.revocado_en ? new Date(r.revocado_en).toISOString() : null,
          motivoRevocacion: r.motivo_revocacion,
          estadoEfectivo,
          esVigente: estadoEfectivo === 'VIGENTE',
        };
      }),
    };
  }

  /**
   * IMP-03D: Crea una delegación limitada verificando:
   * - Facultad existente y delegable (bloquea FACULTADES_NO_DELEGABLES).
   * - No autodelegación por identidad de persona (incluyendo cuentas múltiples).
   * - El delegante posee la facultad de forma PROPIA vigente (impide subdelegación y delegar facultades inexistentes).
   * - No amplía el alcance original (delegante de AREA no puede delegar fuera de su área).
   * - Si se delega sobre un expediente concreto, verifica conflicto de interés del delegado.
   */
  async crearDelegacion(actorId: string, payloadRaw: unknown): Promise<DelegacionFacultadDTO> {
    await this.exigirTablaM48('delegaciones');
    const dto = crearDelegacionSchema.parse(payloadRaw);
    const institucionId = await resolverInstitucionUsuario(this.pool, actorId);

    if (FACULTADES_NO_DELEGABLES.has(dto.codigoFacultad)) {
      throw new AppError({
        status: 403,
        code: 'FACULTAD_NO_DELEGABLE',
        message: `La facultad ${dto.codigoFacultad} no es delegable por política de seguridad institucional.`,
      });
    }

    const inicio = dto.vigenteDesde ? new Date(dto.vigenteDesde) : new Date();
    const fin = new Date(dto.vigenteHasta);
    if (fin <= inicio) {
      throw new AppError({
        status: 422,
        code: 'VIGENCIA_INVALIDA',
        message: 'La fecha de fin de la delegación debe ser posterior a la fecha de inicio.',
      });
    }

    // Impedir autodelegación por identidad de persona (cubre cuentas múltiples)
    if (await verificarMismaPersona(this.pool, dto.autoridadDeleganteId, dto.usuarioDelegadoId)) {
      throw new AppError({
        status: 403,
        code: 'AUTODELEGACION_PROHIBIDA',
        message: 'No está permitido autodelegarse facultades, incluso entre cuentas distintas de la misma persona.',
      });
    }

    // Verificar que la facultad existe en catálogo
    const permRes = await this.pool.query<{ codigo: string }>(
      `SELECT codigo FROM sigd_org.permiso_sistema WHERE codigo = $1 AND vigente = TRUE LIMIT 1`,
      [dto.codigoFacultad],
    );
    if (permRes.rows.length !== 1) {
      throw new AppError({
        status: 422,
        code: 'FACULTAD_INEXISTENTE',
        message: `La facultad "${dto.codigoFacultad}" no existe o no se encuentra vigente.`,
      });
    }

    // Verificar que el delegante posee la facultad de forma PROPIA vigente (y nunca por subdelegación)
    const propRes = await this.pool.query<{ ambito: string; area_id: string | null }>(
      `SELECT p.ambito, ur.area_id::text
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
         JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
         JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
        WHERE ur.id_usuario = $1::uuid
          AND p.codigo = $2
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
      [dto.autoridadDeleganteId, dto.codigoFacultad],
    );

    if (propRes.rows.length === 0) {
      // Comprobar si la tiene únicamente vía delegación (subdelegación prohibida)
      const esSubdel = await this.pool.query(
        `SELECT 1 FROM sigd_org.delegacion_facultad
          WHERE usuario_delegado_id = $1::uuid
            AND codigo_facultad = $2
            AND revocado_en IS NULL
            AND vigente_desde <= now()
            AND vigente_hasta > now()
          LIMIT 1`,
        [dto.autoridadDeleganteId, dto.codigoFacultad],
      );
      if (esSubdel.rows.length > 0) {
        throw new AppError({
          status: 403,
          code: 'SUBDELEGACION_PROHIBIDA',
          message: 'No se permite subdelegar una facultad recibida mediante delegación.',
        });
      }
      throw new AppError({
        status: 403,
        code: 'DELEGANTE_SIN_COMPETENCIA',
        message: `La autoridad delegante no posee la facultad propia vigente ${dto.codigoFacultad}.`,
      });
    }

    // Impedir ampliar el alcance original: si el delegante solo tiene alcance de área, el área delegada debe coincidir
    const tieneGlobal = propRes.rows.some((r) => r.ambito === 'GLOBAL' && r.area_id === null);
    if (!tieneGlobal) {
      const areasPropias = new Set(propRes.rows.map((r) => r.area_id).filter(Boolean));
      if (!dto.areaId || !areasPropias.has(dto.areaId)) {
        throw new AppError({
          status: 403,
          code: 'ALCANCE_DELEGACION_EXCEDIDO',
          message: 'La delegación no puede ampliar el alcance orgánico original de la autoridad delegante.',
        });
      }
    }

    // Si es sobre expediente específico, verificar conflicto de interés del delegado
    if (dto.expedienteId) {
      await exigirNoAutoActuacionSobreExpedientePropio(
        this.pool,
        dto.usuarioDelegadoId,
        dto.expedienteId,
        `ejercer facultad delegada ${dto.codigoFacultad}`,
      );
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query<{ delegacion_id: string }>(
        `INSERT INTO sigd_org.delegacion_facultad (
           institucion_id, autoridad_delegante_id, usuario_delegado_id, area_id,
           codigo_facultad, alcance, expediente_id, documento_sustento, motivo,
           no_subdelegable, vigente_desde, vigente_hasta, estado, registrado_por
         )
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7::uuid, $8, $9, TRUE, $10::timestamptz, $11::timestamptz, 'VIGENTE', $12::uuid)
         RETURNING delegacion_id::text`,
        [
          institucionId,
          dto.autoridadDeleganteId,
          dto.usuarioDelegadoId,
          dto.areaId ?? null,
          dto.codigoFacultad,
          dto.alcance,
          dto.expedienteId ?? null,
          dto.documentoSustento,
          dto.motivo,
          inicio.toISOString(),
          fin.toISOString(),
          actorId,
        ],
      );
      await registrarMutacion(client, {
        esquema: 'sigd_org',
        tabla: 'delegacion_facultad',
        operacion: 'INSERT',
        usuario_id: actorId,
        datos_despues: {
          delegacion_id: ins.rows[0].delegacion_id,
          evento: 'DELEGACION_FACULTAD_CREADA',
          codigoFacultad: dto.codigoFacultad,
          delegado: dto.usuarioDelegadoId,
          sustento: dto.documentoSustento,
        },
      }).catch(() => undefined);
      await client.query('COMMIT');
      const lista = await this.listarDelegaciones(actorId);
      const creada = lista.items.find((x) => x.delegacionId === ins.rows[0].delegacion_id);
      if (!creada) throw new NotFoundError({ message: 'Delegación no encontrada tras registrar.' });
      return creada;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async revocarDelegacion(actorId: string, delegacionId: string, payloadRaw: unknown): Promise<{ delegacionId: string; estado: 'REVOCADA' }> {
    await this.exigirTablaM48('delegaciones');
    const dto = revocarDesignacionSchema.parse(payloadRaw);
    const institucionId = await resolverInstitucionUsuario(this.pool, actorId);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const cur = await client.query<{ delegacion_id: string; usuario_delegado_id: string; revocado_en: Date | null }>(
        `SELECT delegacion_id::text, usuario_delegado_id::text, revocado_en
           FROM sigd_org.delegacion_facultad
          WHERE delegacion_id = $1::uuid AND institucion_id = $2::uuid
            FOR UPDATE`,
        [delegacionId, institucionId],
      );
      if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Delegación no encontrada.' });
      if (cur.rows[0].revocado_en) {
        throw new AppError({ status: 409, code: 'DELEGACION_YA_REVOCADA', message: 'La delegación ya fue revocada.' });
      }
      await client.query(
        `UPDATE sigd_org.delegacion_facultad
            SET estado = 'REVOCADA', revocado_en = now(), revocado_por = $2::uuid,
                motivo_revocacion = $3, actualizado_en = now()
          WHERE delegacion_id = $1::uuid`,
        [delegacionId, actorId, dto.motivo],
      );
      // M47: Revocación efectiva de sesiones del delegado
      await revocarSesionesYRotarTokenVersion(client, cur.rows[0].usuario_delegado_id);
      await client.query('COMMIT');
      return { delegacionId, estado: 'REVOCADA' };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async listarParticipantesTemporales(
    actorId: string,
    filtros?: { expedienteId?: string; usuarioId?: string },
  ): Promise<{ esquemaDisponible: boolean; items: ParticipanteTemporalDTO[] }> {
    const institucionId = await resolverInstitucionUsuario(this.pool, actorId);
    const esquema = await this.verificarEsquemaM48();
    if (!esquema.participantes) return { esquemaDisponible: false, items: [] };

    const { rows } = await this.pool.query<any>(
      `SELECT pt.participante_id::text, pt.institucion_id::text, pt.expediente_id::text,
              pt.area_id::text, a.codigo AS area_codigo,
              pt.id_usuario::text, pt.id_persona::text,
              COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
              pt.tipo_participacion, pt.facultad_alcance, pt.documento_sustento, pt.observaciones,
              pt.autoridad_designante_id::text,
              COALESCE(pn_a.nombre_completo, cu_a.usuario) AS autoridad_nombre,
              pt.vigente_desde, pt.vigente_hasta, pt.revocado_en, pt.motivo_revocacion
         FROM sigd_org.participante_temporal pt
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = pt.id_usuario
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
         JOIN sigd_auth.cuenta_usuario cu_a ON cu_a.id_usuario = pt.autoridad_designante_id
         LEFT JOIN sigd_auth.persona_natural pn_a ON pn_a.id_persona = cu_a.id_persona
         LEFT JOIN sigd_org.area a ON a.area_id = pt.area_id
        WHERE pt.institucion_id = $1::uuid
          AND ($2::uuid IS NULL OR pt.expediente_id = $2::uuid)
          AND ($3::uuid IS NULL OR pt.id_usuario = $3::uuid)
        ORDER BY pt.creado_en DESC
        LIMIT 100`,
      [institucionId, filtros?.expedienteId ?? null, filtros?.usuarioId ?? null],
    );

    const ahora = new Date();
    return {
      esquemaDisponible: true,
      items: rows.map((r) => {
        const estadoEfectivo = calcularEstadoEfectivo({
          inicio: r.vigente_desde,
          fin: r.vigente_hasta,
          revocadoEn: r.revocado_en,
          ahora,
        });
        return {
          participanteId: r.participante_id,
          institucionId: r.institucion_id,
          expedienteId: r.expediente_id,
          areaId: r.area_id,
          areaCodigo: r.area_codigo,
          idUsuario: r.id_usuario,
          idPersona: r.id_persona,
          nombreCompleto: r.nombre_completo,
          tipoParticipacion: r.tipo_participacion,
          facultadAlcance: r.facultad_alcance,
          documentoSustento: r.documento_sustento,
          observaciones: r.observaciones,
          autoridadDesignanteId: r.autoridad_designante_id,
          autoridadDesignanteNombre: r.autoridad_nombre,
          vigenteDesde: new Date(r.vigente_desde).toISOString(),
          vigenteHasta: r.vigente_hasta ? new Date(r.vigente_hasta).toISOString() : null,
          revocadoEn: r.revocado_en ? new Date(r.revocado_en).toISOString() : null,
          motivoRevocacion: r.motivo_revocacion,
          estadoEfectivo,
          esVigente: estadoEfectivo === 'VIGENTE',
        };
      }),
    };
  }

  /**
   * IMP-03E: Designa un participante temporal (Evaluador, Jurado, Comisión, Asesor, Supervisor)
   * vinculado estrictamente al expediente/proceso, sin crear usuarios ni roles globales,
   * permitiendo múltiples integrantes y bloqueando conflictos de interés por identidad de persona.
   */
  async designarParticipanteTemporal(actorId: string, payloadRaw: unknown): Promise<ParticipanteTemporalDTO> {
    await this.exigirTablaM48('participantes');
    const dto = crearParticipanteTemporalSchema.parse(payloadRaw);
    const institucionId = await resolverInstitucionUsuario(this.pool, actorId);

    const inicio = dto.vigenteDesde ? new Date(dto.vigenteDesde) : new Date();
    const fin = dto.vigenteHasta ? new Date(dto.vigenteHasta) : null;
    if (fin && fin <= inicio) {
      throw new AppError({
        status: 422,
        code: 'VIGENCIA_INVALIDA',
        message: 'La fecha de fin de la participación temporal debe ser posterior al inicio.',
      });
    }

    // Conflicto de interés por identidad de persona (bloquea participar sobre trámite propio, incluso con otra cuenta)
    await exigirNoAutoActuacionSobreExpedientePropio(
      this.pool,
      dto.usuarioId,
      dto.expedienteId,
      `participar como ${dto.tipoParticipacion}`,
    );

    const cta = await this.pool.query<{ id_persona: string | null; activo: boolean }>(
      `SELECT id_persona::text, activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
      [dto.usuarioId],
    );
    if (cta.rows.length !== 1 || !cta.rows[0].activo) {
      throw new AppError({ status: 422, code: 'USUARIO_INACTIVO', message: 'La persona seleccionada no cuenta con usuario activo.' });
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query<{ participante_id: string }>(
        `INSERT INTO sigd_org.participante_temporal (
           institucion_id, expediente_id, area_id, id_usuario, id_persona,
           tipo_participacion, facultad_alcance, documento_sustento, observaciones,
           autoridad_designante_id, vigente_desde, vigente_hasta, estado
         )
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, $7, $8, $9, $10::uuid, $11::timestamptz, $12::timestamptz, 'VIGENTE')
         RETURNING participante_id::text`,
        [
          institucionId,
          dto.expedienteId,
          dto.areaId ?? null,
          dto.usuarioId,
          cta.rows[0].id_persona,
          dto.tipoParticipacion,
          dto.facultadAlcance,
          dto.documentoSustento,
          dto.observaciones ?? null,
          dto.autoridadDesignanteId,
          inicio.toISOString(),
          fin ? fin.toISOString() : null,
        ],
      );
      await client.query('COMMIT');
      const lista = await this.listarParticipantesTemporales(actorId, { expedienteId: dto.expedienteId });
      const creada = lista.items.find((x) => x.participanteId === ins.rows[0].participante_id);
      if (!creada) throw new NotFoundError({ message: 'Participante temporal no encontrado tras registrar.' });
      return creada;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async revocarParticipanteTemporal(actorId: string, participanteId: string, payloadRaw: unknown): Promise<{ participanteId: string; estado: 'REVOCADA' }> {
    await this.exigirTablaM48('participantes');
    const dto = revocarDesignacionSchema.parse(payloadRaw);
    const institucionId = await resolverInstitucionUsuario(this.pool, actorId);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const cur = await client.query<{ participante_id: string; id_usuario: string; revocado_en: Date | null }>(
        `SELECT participante_id::text, id_usuario::text, revocado_en
           FROM sigd_org.participante_temporal
          WHERE participante_id = $1::uuid AND institucion_id = $2::uuid
            FOR UPDATE`,
        [participanteId, institucionId],
      );
      if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Designación de participante temporal no encontrada.' });
      if (cur.rows[0].revocado_en) {
        throw new AppError({ status: 409, code: 'PARTICIPANTE_YA_REVOCADO', message: 'La designación ya fue revocada.' });
      }
      await client.query(
        `UPDATE sigd_org.participante_temporal
            SET estado = 'REVOCADA', revocado_en = now(), revocado_por = $2::uuid,
                motivo_revocacion = $3, actualizado_en = now()
          WHERE participante_id = $1::uuid`,
        [participanteId, actorId, dto.motivo],
      );
      await revocarSesionesYRotarTokenVersion(client, cur.rows[0].id_usuario);
      await client.query('COMMIT');
      return { participanteId, estado: 'REVOCADA' };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /**
   * IMP-03E: Verifica si un usuario tiene participación temporal vigente sobre un expediente específico.
   * Bloquea automáticamente expedientes no asignados o designaciones vencidas/revocadas.
   */
  async verificarAccesoParticipanteExpediente(
    usuarioId: string,
    expedienteId: string,
    ahora = new Date(),
  ): Promise<{ autorizado: boolean; tipoParticipacion?: TipoParticipacionTemporal; facultadAlcance?: string }> {
    const esquema = await this.verificarEsquemaM48();
    if (!esquema.participantes) return { autorizado: false };

    const res = await this.pool.query<{ tipo_participacion: TipoParticipacionTemporal; facultad_alcance: string }>(
      `SELECT tipo_participacion, facultad_alcance
         FROM sigd_org.participante_temporal
        WHERE id_usuario = $1::uuid
          AND expediente_id = $2::uuid
          AND revocado_en IS NULL
          AND estado IN ('PROGRAMADA', 'VIGENTE')
          AND vigente_desde <= $3::timestamptz
          AND (vigente_hasta IS NULL OR vigente_hasta > $3::timestamptz)
        ORDER BY vigente_desde DESC
        LIMIT 1`,
      [usuarioId, expedienteId, ahora.toISOString()],
    );
    if (res.rows.length !== 1) return { autorizado: false };
    return {
      autorizado: true,
      tipoParticipacion: res.rows[0].tipo_participacion,
      facultadAlcance: res.rows[0].facultad_alcance,
    };
  }
}
