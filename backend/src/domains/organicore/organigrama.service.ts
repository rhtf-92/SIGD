import type { Pool, PoolClient } from 'pg';
import { AppError, DomainError, ForbiddenError, NotFoundError, UnauthorizedError } from '../../shared/domain/errors/index.js';

export type TipoUnidadOrganica =
  | 'DIRECCION'
  | 'COORDINACION_PROGRAMA'
  | 'UNIDAD_ORGANICA'
  | 'UNIDAD_OPERATIVA';

export type TipoComposicionFlexible =
  | 'SIN_PERSONAL'
  | 'UNIPERSONAL'
  | 'RESPONSABLE_Y_APOYO'
  | 'EQUIPO_OPERATIVO';

/**
 * Unidades cuyas dependencias jerárquicas permanecen identificadas como pendientes de confirmación
 * oficial del IESTP Suiza (DEC-SIGD-001). No se asumen ni inventan normas externas.
 */
const CODIGOS_DEPENDENCIA_PENDIENTE = new Set([
  'MP',
  'BIB',
  'IDIOMAS',
  'CI',
  'CEPRETEC',
  'SUBDIR',
  'ABAST',
  'PATRIM',
]);

export function inferirTipoUnidadOrganica(
  codigo: string,
  nivel: number,
  programaId?: string | null,
): TipoUnidadOrganica {
  const cod = (codigo || '').trim().toUpperCase();
  if (nivel <= 1 || cod === 'DG') return 'DIRECCION';
  if (programaId || cod.startsWith('COORD_')) return 'COORDINACION_PROGRAMA';
  if (nivel === 2) return 'UNIDAD_ORGANICA';
  return 'UNIDAD_OPERATIVA';
}

export function clasificarComposicionFlexible(params: {
  personalAsignadoCount: number;
  tieneResponsableVigente: boolean;
}): TipoComposicionFlexible {
  if (params.personalAsignadoCount <= 0) return 'SIN_PERSONAL';
  if (params.personalAsignadoCount === 1) return 'UNIPERSONAL';
  if (params.tieneResponsableVigente) return 'RESPONSABLE_Y_APOYO';
  return 'EQUIPO_OPERATIVO';
}

export interface DetalleAreaOrganica {
  id: string;
  codigo: string;
  nombre: string;
  path: string;
  nivel: number;
  vigente: boolean;
  tipoUnidad: TipoUnidadOrganica;
  pendienteConfirmacionInstitucional: boolean;
  creadoEn: string | null;
  unidadSuperior: { id: string; codigo: string; nombre: string; vigente: boolean } | null;
  unidadesDependientes: Array<{ id: string; codigo: string; nombre: string; vigente: boolean; personalAsignadoCount: number }>;
  programaRelacionado: {
    programaId: string;
    codigo: string;
    nombre: string;
    vigente: boolean;
    denominacionesHistoricas: Array<{ codigoHistorico: string | null; nombreHistorico: string }>;
  } | null;
  responsablesVigentes: ResponsableUnidad[];
  sinResponsableDesignado: boolean;
  etiquetaResponsable: string;
  composicionFlexible: TipoComposicionFlexible;
  personalAsignado: Array<{
    idAsignacion: string;
    idUsuario: string;
    nombreCompleto: string;
    cargoCodigo: string;
    cargoNombre: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    documentoSustento: string | null;
    esResponsable: boolean;
  }>;
  cargosPresentes: Array<{ cargoCodigo: string; cargoNombre: string; cantidad: number }>;
  historialAsignaciones: Array<{
    idAsignacion: string;
    nombreCompleto: string;
    cargoNombre: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    finalizadoEn: string | null;
    motivoFinalizacion: string | null;
    esVigente: boolean;
  }>;
  historialResponsables: Array<{
    responsableId: string;
    nombreCompleto: string;
    cargoNombre: string;
    documentoSustento: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    revocadoEn: string | null;
    motivoRevocacion: string | null;
    esVigente: boolean;
  }>;
}

export interface ResponsableUnidad {
  idUsuario: string;
  nombreCompleto: string;
  cargo: string;
  tipoResponsabilidad?: 'TITULAR' | 'ENCARGADO';
  documentoSustento?: string;
}

export interface UnidadOrganica {
  id: string;
  sigla: string;
  codigo: string;
  nombre: string;
  padre_id: string | null;
  path: string;
  nivel: number;
  vigente: boolean;
  estado: boolean;
  institucion_id: string;
  programa_id?: string | null;
  programa_codigo?: string | null;
  programa_nombre?: string | null;
  personalAsignadoCount?: number;
  responsables?: ResponsableUnidad[];
}

export interface UnidadOrganicaAnidada extends UnidadOrganica {
  children: UnidadOrganicaAnidada[];
}

export interface CrearUnidadDTO {
  sigla: string;
  nombre: string;
  padre_id: string | null;
}

export interface ActualizarUnidadDTO {
  nombre?: string;
  padre_id?: string | null;
  vigente?: boolean;
}

export async function resolverInstitucionUsuario(db: Pick<Pool, 'query'> | PoolClient, usuarioId?: string | null): Promise<string> {
  if (!usuarioId) {
    throw new UnauthorizedError({ message: 'No se identificó el usuario autenticado para resolver la institución.' });
  }
  const { rows } = await db.query<{ institucion_id: string }>(
    `SELECT ui.institucion_id::text AS institucion_id
       FROM sigd_auth.usuario_institucion ui
       JOIN sigd_org.institucion i
         ON i.institucion_id = ui.institucion_id
        AND i.activo = TRUE
      WHERE ui.id_usuario = $1::uuid
        AND ui.activo = TRUE
      LIMIT 2`,
    [usuarioId]
  );

  if (rows.length !== 1) {
    throw new ForbiddenError({
      detail: 'La cuenta autenticada no posee un contexto institucional único y activo para administrar catálogos orgánicos.',
    });
  }
  return rows[0].institucion_id;
}

export class OrganigramaService {
  constructor(private readonly pool: Pool) {}

  async obtenerOrganigrama(usuarioId?: string | null, incluirInactivas = false): Promise<UnidadOrganicaAnidada[]> {
    const institucionId = usuarioId ? await resolverInstitucionUsuario(this.pool, usuarioId) : null;
    const { rows } = await this.pool.query(
      `SELECT a.area_id::text AS id,
              a.codigo AS sigla,
              a.codigo,
              a.nombre,
              a.area_padre_id::text AS padre_id,
              a.path::text AS path,
              a.nivel,
              a.vigente,
              a.vigente AS estado,
              a.institucion_id::text AS institucion_id,
              a.programa_id::text AS programa_id,
              pe.codigo AS programa_codigo,
              pe.nombre AS programa_nombre,
              COALESCE((
                SELECT COUNT(*)::int
                  FROM sigd_org.asignacion_personal ap_cnt
                 WHERE ap_cnt.area_id = a.area_id
                   AND ap_cnt.vigente_desde <= now()
                   AND (ap_cnt.vigente_hasta IS NULL OR ap_cnt.vigente_hasta > now())
              ), 0) AS "personalAsignadoCount",
              CASE
                WHEN $1::uuid IS NULL THEN '[]'::jsonb
                ELSE COALESCE(resp.items, '[]'::jsonb)
              END AS responsables
         FROM sigd_org.area a
         LEFT JOIN sigd_org.programa_estudio pe
           ON pe.programa_id = a.programa_id
          AND pe.institucion_id = a.institucion_id
         LEFT JOIN LATERAL (
           SELECT jsonb_agg(item ORDER BY orden, "nombreCompleto") AS items
             FROM (
               SELECT 1 AS orden,
                      COALESCE(pn_t.nombre_completo, cu_t.usuario) AS "nombreCompleto",
                      jsonb_build_object(
                        'idUsuario', cu_t.id_usuario::text,
                        'nombreCompleto', COALESCE(pn_t.nombre_completo, cu_t.usuario),
                        'cargo', c_t.nombre,
                        'tipoResponsabilidad', 'TITULAR',
                        'documentoSustento', ur.documento_sustento
                      ) AS item
                 FROM sigd_org.unidad_responsable ur
                 JOIN sigd_org.asignacion_personal ap_t ON ap_t.id_asignacion = ur.id_asignacion
                 JOIN sigd_org.cargo c_t ON c_t.cargo_id = ap_t.cargo_id
                 JOIN sigd_auth.cuenta_usuario cu_t ON cu_t.id_usuario = ur.id_usuario AND cu_t.activo = TRUE
                 LEFT JOIN sigd_auth.persona_natural pn_t ON pn_t.id_persona = cu_t.id_persona
                WHERE ur.area_id = a.area_id
                  AND ur.institucion_id = a.institucion_id
                  AND ur.revocado_en IS NULL
                  AND ur.vigente_desde <= now()
                  AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
               UNION ALL
               SELECT 2 AS orden,
                      COALESCE(pn_e.nombre_completo, cu_e.usuario) AS "nombreCompleto",
                      jsonb_build_object(
                        'idUsuario', cu_e.id_usuario::text,
                        'nombreCompleto', COALESCE(pn_e.nombre_completo, cu_e.usuario),
                        'cargo', c_e.nombre || ' (Encargado)',
                        'tipoResponsabilidad', 'ENCARGADO',
                        'documentoSustento', ue.documento_sustento
                      ) AS item
                 FROM sigd_org.unidad_encargatura ue
                 JOIN sigd_org.cargo c_e ON c_e.cargo_id = ue.cargo_id
                 JOIN sigd_auth.cuenta_usuario cu_e ON cu_e.id_usuario = ue.id_usuario_encargado AND cu_e.activo = TRUE
                 LEFT JOIN sigd_auth.persona_natural pn_e ON pn_e.id_persona = cu_e.id_persona
                WHERE ue.area_id = a.area_id
                  AND ue.institucion_id = a.institucion_id
                  AND ue.revocado_en IS NULL
                  AND ue.fecha_inicio <= now()
                  AND ue.fecha_fin > now()
             ) unioned
         ) resp ON TRUE
        WHERE ($1::uuid IS NULL OR a.institucion_id = $1::uuid)
          AND ($2::boolean = TRUE OR a.vigente = TRUE)
        ORDER BY a.path ASC`,
      [institucionId, incluirInactivas]
    );

    const planas = rows as UnidadOrganica[];
    const mapa = new Map<string, UnidadOrganicaAnidada>();
    const raices: UnidadOrganicaAnidada[] = [];

    for (const nodo of planas) {
      mapa.set(nodo.id, { ...nodo, children: [] });
    }

    for (const nodo of planas) {
      const nodoAnidado = mapa.get(nodo.id)!;
      if (nodo.padre_id && mapa.has(nodo.padre_id)) {
        mapa.get(nodo.padre_id)!.children.push(nodoAnidado);
      } else {
        raices.push(nodoAnidado);
      }
    }

    return raices;
  }

  async crearUnidad(dto: CrearUnidadDTO, usuarioId?: string | null): Promise<UnidadOrganica> {
    const sigla = dto.sigla.trim().toUpperCase();
    const nombre = dto.nombre.trim();
    const padreId = dto.padre_id ?? null;
    const institucionId = await resolverInstitucionUsuario(this.pool, usuarioId);

    if (padreId) {
      const padreRes = await this.pool.query<{ area_id: string; institucion_id: string; vigente: boolean }>(
        `SELECT area_id::text AS area_id, institucion_id::text AS institucion_id, vigente
           FROM sigd_org.area
          WHERE area_id = $1::uuid`,
        [padreId]
      );
      if (padreRes.rows.length !== 1) {
        throw new AppError({
          status: 422,
          code: 'AREA_PADRE_NO_ENCONTRADA',
          message: 'El área padre especificada no existe.',
        });
      }
      if (padreRes.rows[0].institucion_id !== institucionId) {
        throw new ForbiddenError({
          detail: 'El área padre pertenece a una institución distinta a la del usuario autorizado.',
        });
      }
      if (!padreRes.rows[0].vigente) {
        throw new AppError({
          status: 422,
          code: 'AREA_PADRE_INACTIVA',
          message: 'El área padre seleccionada se encuentra inactiva.',
        });
      }
    }

    const query = `
      INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id)
      VALUES ($1, $2, $3, $4::uuid)
      RETURNING area_id::text AS id,
                codigo AS sigla,
                codigo,
                nombre,
                area_padre_id::text AS padre_id,
                path::text AS path,
                nivel,
                vigente,
                vigente AS estado,
                institucion_id::text AS institucion_id
    `;
    try {
      const { rows } = await this.pool.query(query, [sigla, nombre, padreId, institucionId]);
      return rows[0];
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new AppError({
          status: 409,
          code: 'AREA_DUPLICADA',
          message: `Ya existe una unidad orgánica con código "${sigla}".`,
        });
      }
      throw error;
    }
  }

  async actualizarUnidad(id: string, dto: ActualizarUnidadDTO, usuarioId?: string | null): Promise<UnidadOrganica> {
    const { nombre, padre_id, vigente } = dto;
    const institucionId = await resolverInstitucionUsuario(this.pool, usuarioId);

    const actualRes = await this.pool.query<{ area_id: string; institucion_id: string; path: string; vigente: boolean }>(
      `SELECT area_id::text AS area_id, institucion_id::text AS institucion_id, path::text AS path, vigente
         FROM sigd_org.area
        WHERE area_id = $1::uuid`,
      [id]
    );
    if (actualRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'Unidad orgánica no encontrada.' });
    }
    if (actualRes.rows[0].institucion_id !== institucionId) {
      throw new ForbiddenError({ detail: 'No está autorizado para modificar un área de otra institución.' });
    }

    if (vigente === false && actualRes.rows[0].vigente) {
      const hijasActivas = await this.pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n
           FROM sigd_org.area
          WHERE area_padre_id = $1::uuid
            AND institucion_id = $2::uuid
            AND vigente = TRUE`,
        [id, institucionId],
      );
      if ((hijasActivas.rows[0]?.n ?? 0) > 0) {
        throw new AppError({
          status: 409,
          code: 'AREA_CON_HIJAS_ACTIVAS',
          message: 'No se puede inactivar un área mientras mantenga unidades dependientes activas.',
        });
      }
    }

    if (padre_id !== undefined && padre_id !== null) {
      if (padre_id === id) {
        throw new DomainError({
          code: 'JERARQUIA_CICLO_INVALIDO',
          message: 'Operación rechazada: un área no puede ser padre de sí misma.',
          detail: 'Una unidad no puede ser asignada como hija de sí misma.',
        });
      }
      const padreRes = await this.pool.query<{ area_id: string; institucion_id: string; vigente: boolean; es_descendiente: boolean }>(
        `SELECT area_id::text AS area_id,
                institucion_id::text AS institucion_id,
                vigente,
                (path <@ $2::ltree) AS es_descendiente
           FROM sigd_org.area
          WHERE area_id = $1::uuid`,
        [padre_id, actualRes.rows[0].path]
      );
      if (padreRes.rows.length !== 1) {
        throw new AppError({
          status: 422,
          code: 'AREA_PADRE_NO_ENCONTRADA',
          message: 'El área padre especificada no existe.',
        });
      }
      if (padreRes.rows[0].institucion_id !== institucionId) {
        throw new ForbiddenError({
          detail: 'El área padre pertenece a una institución distinta a la del usuario autorizado.',
        });
      }
      if (!padreRes.rows[0].vigente) {
        throw new AppError({
          status: 422,
          code: 'AREA_PADRE_INACTIVA',
          message: 'No se puede mover una unidad bajo un área padre inactiva.',
        });
      }
      if (padreRes.rows[0].es_descendiente) {
        throw new DomainError({
          code: 'JERARQUIA_CICLO_INVALIDO',
          message: 'Operación rechazada: no se permite crear jerarquías circulares.',
          detail: 'El área padre seleccionada depende jerárquicamente de la propia unidad.',
        });
      }
    }

    const setClauses: string[] = [];
    const values: any[] = [];

    if (nombre !== undefined) {
      values.push(nombre.trim());
      setClauses.push(`nombre = $${values.length}`);
    }
    if (padre_id !== undefined) {
      values.push(padre_id);
      setClauses.push(`area_padre_id = $${values.length}`);
    }
    if (vigente !== undefined) {
      values.push(vigente);
      setClauses.push(`vigente = $${values.length}`);
    }

    if (setClauses.length === 0) {
      throw new AppError({
        status: 400,
        code: 'SIN_CAMBIOS',
        message: 'No se proporcionaron datos para actualizar.',
      });
    }

    values.push(id);
    values.push(institucionId);
    const query = `
      UPDATE sigd_org.area
      SET ${setClauses.join(', ')}
      WHERE area_id = $${values.length - 1}::uuid
        AND institucion_id = $${values.length}::uuid
      RETURNING area_id::text AS id,
                codigo AS sigla,
                codigo,
                nombre,
                area_padre_id::text AS padre_id,
                path::text AS path,
                nivel,
                vigente,
                vigente AS estado,
                institucion_id::text AS institucion_id
    `;

    try {
      const { rows } = await this.pool.query(query, values);
      if (rows.length === 0) throw new NotFoundError({ message: 'Unidad orgánica no encontrada.' });
      return rows[0];
    } catch (error: any) {
      if (error.message?.includes('JERARQUIA_CICLO_INVALIDO') || error.code === '23503') {
        throw new DomainError({
          code: 'JERARQUIA_CICLO_INVALIDO',
          message: 'Operación rechazada: se ha detectado un ciclo jerárquico en la reubicación de la unidad orgánica.',
          detail: 'Una unidad no puede ser asignada como hija de uno de sus propios descendientes.',
        });
      }
      throw error;
    }
  }

  async obtenerDetalleArea(id: string, usuarioId?: string | null): Promise<DetalleAreaOrganica> {
    const institucionId = await resolverInstitucionUsuario(this.pool, usuarioId);

    const areaRes = await this.pool.query<{
      id: string;
      codigo: string;
      nombre: string;
      path: string;
      nivel: number;
      vigente: boolean;
      creado_en: Date | string | null;
      padre_id: string | null;
      padre_codigo: string | null;
      padre_nombre: string | null;
      padre_vigente: boolean | null;
      programa_id: string | null;
      programa_codigo: string | null;
      programa_nombre: string | null;
      programa_vigente: boolean | null;
    }>(
      `SELECT a.area_id::text AS id,
              a.codigo,
              a.nombre,
              a.path::text AS path,
              a.nivel,
              a.vigente,
              a.creado_en,
              p.area_id::text AS padre_id,
              p.codigo AS padre_codigo,
              p.nombre AS padre_nombre,
              p.vigente AS padre_vigente,
              pe.programa_id::text AS programa_id,
              pe.codigo AS programa_codigo,
              pe.nombre AS programa_nombre,
              pe.vigente AS programa_vigente
         FROM sigd_org.area a
         LEFT JOIN sigd_org.area p ON p.area_id = a.area_padre_id
         LEFT JOIN sigd_org.programa_estudio pe ON pe.programa_id = a.programa_id
        WHERE a.area_id = $1::uuid
          AND a.institucion_id = $2::uuid`,
      [id, institucionId],
    );

    if (areaRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'Unidad orgánica no encontrada en la institución autorizada.' });
    }
    const row = areaRes.rows[0];

    const [depRes, asigRes, respRes, histProgRes] = await Promise.all([
      this.pool.query<{ id: string; codigo: string; nombre: string; vigente: boolean; personalAsignadoCount: number }>(
        `SELECT h.area_id::text AS id,
                h.codigo,
                h.nombre,
                h.vigente,
                COALESCE((
                  SELECT COUNT(*)::int FROM sigd_org.asignacion_personal ap
                   WHERE ap.area_id = h.area_id
                     AND ap.vigente_desde <= now()
                     AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
                ), 0) AS "personalAsignadoCount"
           FROM sigd_org.area h
          WHERE h.area_padre_id = $1::uuid
            AND h.institucion_id = $2::uuid
          ORDER BY h.vigente DESC, h.nombre ASC`,
        [id, institucionId],
      ),
      this.pool.query<{
        idAsignacion: string;
        idUsuario: string;
        nombreCompleto: string;
        cargoCodigo: string;
        cargoNombre: string;
        vigenteDesde: Date | string;
        vigenteHasta: Date | string | null;
        documentoSustento: string | null;
        finalizadoEn: Date | string | null;
        motivoFinalizacion: string | null;
        esVigente: boolean;
        esResponsable: boolean;
      }>(
        `SELECT ap.id_asignacion::text AS "idAsignacion",
                ap.id_usuario::text AS "idUsuario",
                COALESCE(pn.nombre_completo, cu.usuario) AS "nombreCompleto",
                c.codigo AS "cargoCodigo",
                c.nombre AS "cargoNombre",
                ap.vigente_desde AS "vigenteDesde",
                ap.vigente_hasta AS "vigenteHasta",
                ap.documento_sustento AS "documentoSustento",
                ap.finalizado_en AS "finalizadoEn",
                ap.motivo_finalizacion AS "motivoFinalizacion",
                (ap.vigente_desde <= now() AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())) AS "esVigente",
                EXISTS (
                  SELECT 1 FROM sigd_org.unidad_responsable ur
                   WHERE ur.id_asignacion = ap.id_asignacion
                     AND ur.revocado_en IS NULL
                     AND ur.vigente_desde <= now()
                     AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                ) AS "esResponsable"
           FROM sigd_org.asignacion_personal ap
           JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          WHERE ap.area_id = $1::uuid
            AND ap.institucion_id = $2::uuid
          ORDER BY "esVigente" DESC, ap.vigente_desde DESC
          LIMIT 30`,
        [id, institucionId],
      ),
      this.pool.query<{
        responsableId: string;
        idUsuario: string;
        nombreCompleto: string;
        cargoNombre: string;
        documentoSustento: string;
        vigenteDesde: Date | string;
        vigenteHasta: Date | string | null;
        revocadoEn: Date | string | null;
        motivoRevocacion: string | null;
        esVigente: boolean;
      }>(
        `SELECT ur.responsable_id::text AS "responsableId",
                ur.id_usuario::text AS "idUsuario",
                COALESCE(pn.nombre_completo, cu.usuario) AS "nombreCompleto",
                c.nombre AS "cargoNombre",
                ur.documento_sustento AS "documentoSustento",
                ur.vigente_desde AS "vigenteDesde",
                ur.vigente_hasta AS "vigenteHasta",
                ur.revocado_en AS "revocadoEn",
                ur.motivo_revocacion AS "motivoRevocacion",
                (ur.revocado_en IS NULL AND ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())) AS "esVigente"
           FROM sigd_org.unidad_responsable ur
           JOIN sigd_org.asignacion_personal ap ON ap.id_asignacion = ur.id_asignacion
           JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          WHERE ur.area_id = $1::uuid
            AND ur.institucion_id = $2::uuid
          ORDER BY "esVigente" DESC, ur.vigente_desde DESC
          LIMIT 20`,
        [id, institucionId],
      ),
      row.programa_id
        ? this.pool.query<{ codigoHistorico: string | null; nombreHistorico: string }>(
            `SELECT codigo_historico AS "codigoHistorico", nombre_historico AS "nombreHistorico"
               FROM sigd_org.programa_denominacion_historica
              WHERE programa_id = $1::uuid
              ORDER BY nombre_historico ASC`,
            [row.programa_id],
          )
        : Promise.resolve({ rows: [] as Array<{ codigoHistorico: string | null; nombreHistorico: string }> }),
    ]);

    const personalAsignado = asigRes.rows
      .filter((a) => a.esVigente)
      .map((a) => ({
        idAsignacion: a.idAsignacion,
        idUsuario: a.idUsuario,
        nombreCompleto: a.nombreCompleto,
        cargoCodigo: a.cargoCodigo,
        cargoNombre: a.cargoNombre,
        vigenteDesde: new Date(a.vigenteDesde).toISOString(),
        vigenteHasta: a.vigenteHasta ? new Date(a.vigenteHasta).toISOString() : null,
        documentoSustento: a.documentoSustento,
        esResponsable: a.esResponsable,
      }));

    const cargosMap = new Map<string, { cargoCodigo: string; cargoNombre: string; cantidad: number }>();
    for (const p of personalAsignado) {
      const prev = cargosMap.get(p.cargoCodigo);
      if (prev) prev.cantidad += 1;
      else cargosMap.set(p.cargoCodigo, { cargoCodigo: p.cargoCodigo, cargoNombre: p.cargoNombre, cantidad: 1 });
    }

    const responsablesVigentes: ResponsableUnidad[] = respRes.rows
      .filter((r) => r.esVigente)
      .map((r) => ({
        idUsuario: r.idUsuario,
        nombreCompleto: r.nombreCompleto,
        cargo: r.cargoNombre,
        tipoResponsabilidad: 'TITULAR' as const,
        documentoSustento: r.documentoSustento,
      }));

    const sinResponsableDesignado = responsablesVigentes.length === 0;
    const etiquetaResponsable = sinResponsableDesignado
      ? 'Área sin responsable designado'
      : responsablesVigentes.map((r) => `${r.nombreCompleto} (${r.cargo})`).join(', ');

    return {
      id: row.id,
      codigo: row.codigo,
      nombre: row.nombre,
      path: row.path,
      nivel: row.nivel,
      vigente: row.vigente,
      tipoUnidad: inferirTipoUnidadOrganica(row.codigo, row.nivel, row.programa_id),
      pendienteConfirmacionInstitucional: CODIGOS_DEPENDENCIA_PENDIENTE.has(row.codigo.trim().toUpperCase()),
      creadoEn: row.creado_en ? new Date(row.creado_en).toISOString() : null,
      unidadSuperior: row.padre_id
        ? {
            id: row.padre_id,
            codigo: row.padre_codigo ?? '',
            nombre: row.padre_nombre ?? '',
            vigente: Boolean(row.padre_vigente),
          }
        : null,
      unidadesDependientes: depRes.rows,
      programaRelacionado: row.programa_id
        ? {
            programaId: row.programa_id,
            codigo: row.programa_codigo ?? '',
            nombre: row.programa_nombre ?? '',
            vigente: Boolean(row.programa_vigente),
            denominacionesHistoricas: histProgRes.rows,
          }
        : null,
      responsablesVigentes,
      sinResponsableDesignado,
      etiquetaResponsable,
      composicionFlexible: clasificarComposicionFlexible({
        personalAsignadoCount: personalAsignado.length,
        tieneResponsableVigente: !sinResponsableDesignado,
      }),
      personalAsignado,
      cargosPresentes: Array.from(cargosMap.values()),
      historialAsignaciones: asigRes.rows.map((a) => ({
        idAsignacion: a.idAsignacion,
        nombreCompleto: a.nombreCompleto,
        cargoNombre: a.cargoNombre,
        vigenteDesde: new Date(a.vigenteDesde).toISOString(),
        vigenteHasta: a.vigenteHasta ? new Date(a.vigenteHasta).toISOString() : null,
        finalizadoEn: a.finalizadoEn ? new Date(a.finalizadoEn).toISOString() : null,
        motivoFinalizacion: a.motivoFinalizacion,
        esVigente: a.esVigente,
      })),
      historialResponsables: respRes.rows.map((r) => ({
        responsableId: r.responsableId,
        nombreCompleto: r.nombreCompleto,
        cargoNombre: r.cargoNombre,
        documentoSustento: r.documentoSustento,
        vigenteDesde: new Date(r.vigenteDesde).toISOString(),
        vigenteHasta: r.vigenteHasta ? new Date(r.vigenteHasta).toISOString() : null,
        revocadoEn: r.revocadoEn ? new Date(r.revocadoEn).toISOString() : null,
        motivoRevocacion: r.motivoRevocacion,
        esVigente: r.esVigente,
      })),
    };
  }
}
