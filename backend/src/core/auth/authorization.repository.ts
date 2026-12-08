/**
-- =============================================================================
-- Repositorio de Persistencia para Autorización Contextual (Fase 5D)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Autor     : Geric (B_GERIC)
-- Marco     : Modelo Canónico de Autorización Contextual, Scopes y Segregación SIGD 2026
-- =============================================================================
*/

import type { Pool, PoolClient } from 'pg';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import type {
  AsignacionPerfilOperativo,
  AuditoriaRbacEvento,
  EstadoAsignacionPerfil,
  PerfilOperativoCatalogo,
  PerfilOperativoDetalle,
  PermisoCatalogoDetalle,
  ResultadoComparacionAutorizacion,
  ScopeOperativo,
  UnidadOrganicaDetalle,
  UsuarioAsociadoPerfil,
} from './authorization.types.js';

export class AuthorizationRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * Obtiene la cuenta de usuario activa/inactiva de la BD física.
   */
  async obtenerCuentaPorId(idUsuario: string): Promise<{
    idUsuario: string;
    usuario: string;
    correo: string;
    activo: boolean;
  } | null> {
    const { rows } = await this.pool.query<{
      id_usuario: string;
      usuario: string;
      correo: string;
      activo: boolean;
    }>(
      `SELECT id_usuario, usuario, correo, activo
         FROM sigd_auth.cuenta_usuario
        WHERE id_usuario = $1::uuid
        LIMIT 1`,
      [idUsuario],
    );
    if (rows.length === 0) return null;
    return {
      idUsuario: rows[0].id_usuario,
      usuario: rows[0].usuario,
      correo: rows[0].correo,
      activo: rows[0].activo,
    };
  }

  /**
   * Obtiene los datos de la persona asociada a la cuenta.
   */
  async obtenerPersonaPorCuenta(idUsuario: string): Promise<{
    idPersona: string;
    nombres: string;
    primerApellido: string;
    segundoApellido: string | null;
    tipoDocumento: number | null;
    numeroDocumento: string | null;
  } | null> {
    const { rows } = await this.pool.query<{
      id_persona: string;
      nombres: string;
      primer_apellido: string;
      segundo_apellido: string | null;
      id_tipo_documento: number | null;
      numero_documento: string | null;
    }>(
      `SELECT p.id_persona,
              COALESCE(pn.nombres, pj.razon_social, '') AS nombres,
              COALESCE(pn.apellidos, '') AS primer_apellido,
              NULL::text AS segundo_apellido,
              NULL::int AS id_tipo_documento,
              p.id_documento AS numero_documento
         FROM sigd_auth.cuenta_usuario c
         JOIN sigd_auth.persona p ON p.id_persona = c.id_persona
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
    LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
        WHERE c.id_usuario = $1::uuid
        LIMIT 1`,
      [idUsuario],
    );
    if (rows.length === 0) return null;
    return {
      idPersona: rows[0].id_persona,
      nombres: rows[0].nombres,
      primerApellido: rows[0].primer_apellido,
      segundoApellido: rows[0].segundo_apellido,
      tipoDocumento: rows[0].id_tipo_documento,
      numeroDocumento: rows[0].numero_documento,
    };
  }

  /**
   * Lista vínculos institucionales vigentes a la fecha de corte.
   */
  async listarVinculosUsuario(
    idUsuario: string,
    fechaCorte: Date,
  ): Promise<
    Array<{
      idVinculo: string;
      codigoTipo: string;
      nombreTipo: string;
      categoria: string;
      estado: string;
      vigenteDesde: string;
      vigenteHasta: string | null;
    }>
  > {
    const { rows } = await this.pool.query<{
      id_vinculo: string;
      codigo: string;
      nombre: string;
      categoria_actor: string;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
    }>(
      `SELECT v.id_vinculo, t.codigo, t.nombre, t.categoria_actor, v.estado,
              v.vigente_desde::text, v.vigente_hasta::text
         FROM sigd_auth.cuenta_usuario c
         JOIN sigd_auth.vinculo_institucional v ON v.id_persona = c.id_persona
         JOIN sigd_auth.tipo_vinculo_institucional t ON t.id_tipo_vinculo = v.id_tipo_vinculo
        WHERE c.id_usuario = $1::uuid
          AND v.estado = 'ACTIVO'
          AND v.vigente_desde <= $2::timestamptz
          AND (v.vigente_hasta IS NULL OR v.vigente_hasta > $2::timestamptz)
        ORDER BY v.vigente_desde DESC`,
      [idUsuario, fechaCorte.toISOString()],
    );
    return rows.map((r) => ({
      idVinculo: r.id_vinculo,
      codigoTipo: r.codigo,
      nombreTipo: r.nombre,
      categoria: r.categoria_actor,
      estado: r.estado,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
    }));
  }

  /**
   * Lista asignaciones ordinarias de personal vigentes a la fecha.
   */
  async listarAsignacionesUsuario(
    idUsuario: string,
    fechaCorte: Date,
  ): Promise<
    Array<{
      idAsignacion: string;
      cargoId: string;
      cargoCodigo: string;
      cargoNombre: string;
      areaId: string;
      areaCodigo: string;
      areaNombre: string;
      areaJerarquia: string | null;
      estado: string;
      vigenteDesde: string;
      vigenteHasta: string | null;
    }>
  > {
    const { rows } = await this.pool.query<{
      id_asignacion: string;
      cargo_id: string;
      cargo_codigo: string;
      cargo_nombre: string;
      area_id: string;
      area_codigo: string;
      area_nombre: string;
      jerarquia: string | null;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
    }>(
      `SELECT a.id_asignacion, a.cargo_id, c.codigo AS cargo_codigo, c.nombre AS cargo_nombre,
              a.area_id, ar.codigo AS area_codigo, ar.nombre AS area_nombre, ar.path::text AS jerarquia,
              a.estado, a.vigente_desde::text, a.vigente_hasta::text
         FROM sigd_org.asignacion_personal a
         JOIN sigd_org.cargo c ON c.cargo_id = a.cargo_id
         JOIN sigd_org.area ar ON ar.area_id = a.area_id
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = $1::uuid
        WHERE (a.id_usuario = $1::uuid OR a.id_persona = cu.id_persona)
          AND a.estado = 'ACTIVO'
          AND a.vigente_desde <= $2::timestamptz
          AND (a.vigente_hasta IS NULL OR a.vigente_hasta > $2::timestamptz)
        ORDER BY a.vigente_desde DESC`,
      [idUsuario, fechaCorte.toISOString()],
    );
    return rows.map((r) => ({
      idAsignacion: r.id_asignacion,
      cargoId: r.cargo_id,
      cargoCodigo: r.cargo_codigo,
      cargoNombre: r.cargo_nombre,
      areaId: r.area_id,
      areaCodigo: r.area_codigo,
      areaNombre: r.area_nombre,
      areaJerarquia: r.jerarquia,
      estado: r.estado,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
    }));
  }

  /**
   * Lista responsabilidades temporales vigentes (encargaturas, suplencias, delegaciones).
   */
  async listarResponsabilidadesUsuario(
    idUsuario: string,
    fechaCorte: Date,
  ): Promise<
    Array<{
      idResponsabilidad: string;
      tipo: 'ENCARGATURA' | 'SUPLENCIA' | 'DELEGACION' | 'DESIGNACION_ESPECIFICA';
      titularUsuarioId: string | null;
      cargoId: string;
      areaId: string;
      estado: string;
      vigenteDesde: string;
      vigenteHasta: string | null;
      alcance: Record<string, unknown> | null;
    }>
  > {
    const { rows } = await this.pool.query<{
      id_responsabilidad: string;
      tipo_responsabilidad: string;
      titular_usuario_id: string | null;
      cargo_id: string;
      area_id: string;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
      alcance: Record<string, unknown> | null;
    }>(
      `SELECT r.id_responsabilidad, r.tipo_responsabilidad, r.titular_usuario_id, r.cargo_id, r.area_id,
              r.estado, r.vigente_desde::text, r.vigente_hasta::text, r.alcance
         FROM sigd_org.responsabilidad_temporal r
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = $1::uuid
        WHERE (r.id_usuario = $1::uuid OR r.id_persona = cu.id_persona)
          AND r.estado = 'ACTIVO'
          AND r.vigente_desde <= $2::timestamptz
          AND (r.vigente_hasta IS NULL OR r.vigente_hasta > $2::timestamptz)
        ORDER BY r.vigente_desde DESC`,
      [idUsuario, fechaCorte.toISOString()],
    );
    return rows.map((r) => ({
      idResponsabilidad: r.id_responsabilidad,
      tipo: r.tipo_responsabilidad as
        | 'ENCARGATURA'
        | 'SUPLENCIA'
        | 'DELEGACION'
        | 'DESIGNACION_ESPECIFICA',
      titularUsuarioId: r.titular_usuario_id,
      cargoId: r.cargo_id,
      areaId: r.area_id,
      estado: r.estado,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
      alcance: r.alcance,
    }));
  }

  /**
   * Lista asignaciones ordinarias de personal directamente por idPersona (sin requerir cuenta).
   */
  async listarAsignacionesPorPersona(
    idPersona: string,
    fechaCorte: Date,
  ): Promise<
    Array<{
      idAsignacion: string;
      cargoId: string;
      cargoCodigo: string;
      cargoNombre: string;
      areaId: string;
      areaCodigo: string;
      areaNombre: string;
      areaJerarquia: string | null;
      estado: string;
      vigenteDesde: string;
      vigenteHasta: string | null;
    }>
  > {
    const { rows } = await this.pool.query<{
      id_asignacion: string;
      cargo_id: string;
      cargo_codigo: string;
      cargo_nombre: string;
      area_id: string;
      area_codigo: string;
      area_nombre: string;
      jerarquia: string | null;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
    }>(
      `SELECT a.id_asignacion, a.cargo_id, c.codigo AS cargo_codigo, c.nombre AS cargo_nombre,
              a.area_id, ar.codigo AS area_codigo, ar.nombre AS area_nombre, ar.path::text AS jerarquia,
              a.estado, a.vigente_desde::text, a.vigente_hasta::text
         FROM sigd_org.asignacion_personal a
         JOIN sigd_org.cargo c ON c.cargo_id = a.cargo_id
         JOIN sigd_org.area ar ON ar.area_id = a.area_id
        WHERE a.id_persona = $1::uuid
          AND a.estado = 'ACTIVO'
          AND a.vigente_desde <= $2::timestamptz
          AND (a.vigente_hasta IS NULL OR a.vigente_hasta > $2::timestamptz)
        ORDER BY a.vigente_desde DESC`,
      [idPersona, fechaCorte.toISOString()],
    );
    return rows.map((r) => ({
      idAsignacion: r.id_asignacion,
      cargoId: r.cargo_id,
      cargoCodigo: r.cargo_codigo,
      cargoNombre: r.cargo_nombre,
      areaId: r.area_id,
      areaCodigo: r.area_codigo,
      areaNombre: r.area_nombre,
      areaJerarquia: r.jerarquia,
      estado: r.estado,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
    }));
  }

  /**
   * Lista responsabilidades temporales directamente por idPersona.
   */
  async listarResponsabilidadesPorPersona(
    idPersona: string,
    fechaCorte: Date,
  ): Promise<
    Array<{
      idResponsabilidad: string;
      tipo: 'ENCARGATURA' | 'SUPLENCIA' | 'DELEGACION' | 'DESIGNACION_ESPECIFICA';
      titularUsuarioId: string | null;
      cargoId: string;
      areaId: string;
      estado: string;
      vigenteDesde: string;
      vigenteHasta: string | null;
      alcance: Record<string, unknown> | null;
    }>
  > {
    const { rows } = await this.pool.query<{
      id_responsabilidad: string;
      tipo_responsabilidad: string;
      titular_usuario_id: string | null;
      cargo_id: string;
      area_id: string;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
      alcance: Record<string, unknown> | null;
    }>(
      `SELECT r.id_responsabilidad, r.tipo_responsabilidad, r.titular_usuario_id, r.cargo_id, r.area_id,
              r.estado, r.vigente_desde::text, r.vigente_hasta::text, r.alcance
         FROM sigd_org.responsabilidad_temporal r
        WHERE r.id_persona = $1::uuid
          AND r.estado = 'ACTIVO'
          AND r.vigente_desde <= $2::timestamptz
          AND (r.vigente_hasta IS NULL OR r.vigente_hasta > $2::timestamptz)
        ORDER BY r.vigente_desde DESC`,
      [idPersona, fechaCorte.toISOString()],
    );
    return rows.map((r) => ({
      idResponsabilidad: r.id_responsabilidad,
      tipo: r.tipo_responsabilidad as
        | 'ENCARGATURA'
        | 'SUPLENCIA'
        | 'DELEGACION'
        | 'DESIGNACION_ESPECIFICA',
      titularUsuarioId: r.titular_usuario_id,
      cargoId: r.cargo_id,
      areaId: r.area_id,
      estado: r.estado,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
      alcance: r.alcance,
    }));
  }

  /**
   * Lista perfiles operativos asignados a la cuenta con sus permisos asociados.
   */
  async listarPerfilesAsignadosUsuario(
    idUsuario: string,
    fechaCorte: Date,
  ): Promise<
    Array<{
      idAsignacionPerfil: string;
      perfilId: number;
      perfilCodigo: string;
      perfilNombre: string;
      areaId: string | null;
      scope: ScopeOperativo;
      idResponsabilidad: string | null;
      estado: string;
      vigenteDesde: string;
      vigenteHasta: string | null;
      permisos: string[];
      alcance: Record<string, unknown> | null;
    }>
  > {
    const { rows } = await this.pool.query<{
      id_asignacion_perfil: string;
      perfil_id: number;
      perfil_codigo: string;
      perfil_nombre: string;
      area_id: string | null;
      scope: string;
      id_responsabilidad: string | null;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
      permisos: string[];
      alcance: Record<string, unknown> | null;
    }>(
      `SELECT ap.id_asignacion_perfil, ap.perfil_id, p.codigo AS perfil_codigo,
              p.nombre AS perfil_nombre, ap.area_id, ap.scope, ap.id_responsabilidad,
              ap.estado, ap.vigente_desde::text, ap.vigente_hasta::text,
              COALESCE(
                array_agg(ps.codigo) FILTER (WHERE ps.codigo IS NOT NULL),
                '{}'::text[]
              ) AS permisos,
              ap.alcance
         FROM sigd_org.asignacion_perfil_operativo ap
         JOIN sigd_org.perfil_operativo p ON p.perfil_id = ap.perfil_id
         LEFT JOIN sigd_org.perfil_permiso pp ON pp.perfil_id = p.perfil_id
         LEFT JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = pp.permiso_id
        WHERE ap.id_usuario = $1::uuid
          AND ap.estado = 'ACTIVO'
          AND p.vigente = TRUE
          AND ap.vigente_desde <= $2::timestamptz
          AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > $2::timestamptz)
        GROUP BY ap.id_asignacion_perfil, ap.perfil_id, p.codigo, p.nombre,
                 ap.area_id, ap.scope, ap.id_responsabilidad, ap.estado,
                 ap.vigente_desde, ap.vigente_hasta, ap.alcance
        ORDER BY ap.vigente_desde DESC`,
      [idUsuario, fechaCorte.toISOString()],
    );
    return rows.map((r) => ({
      idAsignacionPerfil: r.id_asignacion_perfil,
      perfilId: r.perfil_id,
      perfilCodigo: r.perfil_codigo,
      perfilNombre: r.perfil_nombre,
      areaId: r.area_id,
      scope: r.scope as ScopeOperativo,
      idResponsabilidad: r.id_responsabilidad,
      estado: r.estado,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
      permisos: r.permisos,
      alcance: r.alcance,
    }));
  }

  /**
   * Catálogo de perfiles operativos.
   */
  async listarCatalogoPerfiles(soloVigentes = true): Promise<PerfilOperativoCatalogo[]> {
    const { rows } = await this.pool.query<{
      perfil_id: number;
      codigo: string;
      nombre: string;
      descripcion: string | null;
      vigente: boolean;
      creado_en: string;
    }>(
      `SELECT perfil_id, codigo, nombre, descripcion, vigente, creado_en::text
         FROM sigd_org.perfil_operativo
        WHERE ($1::boolean = FALSE OR vigente = TRUE)
        ORDER BY perfil_id ASC`,
      [soloVigentes],
    );
    return rows.map((r) => ({
      perfilId: r.perfil_id,
      codigo: r.codigo,
      nombre: r.nombre,
      descripcion: r.descripcion,
      vigente: r.vigente,
      creadoEn: r.creado_en,
    }));
  }

  async obtenerPerfilPorCodigo(codigo: string): Promise<PerfilOperativoCatalogo | null> {
    const { rows } = await this.pool.query<{
      perfil_id: number;
      codigo: string;
      nombre: string;
      descripcion: string | null;
      vigente: boolean;
      creado_en: string;
    }>(
      `SELECT perfil_id, codigo, nombre, descripcion, vigente, creado_en::text
         FROM sigd_org.perfil_operativo
        WHERE codigo = $1
        LIMIT 1`,
      [codigo],
    );
    if (rows.length === 0) return null;
    return {
      perfilId: rows[0].perfil_id,
      codigo: rows[0].codigo,
      nombre: rows[0].nombre,
      descripcion: rows[0].descripcion,
      vigente: rows[0].vigente,
      creadoEn: rows[0].creado_en,
    };
  }

  /**
   * Obtiene una asignación de perfil por su ID (opcionalmente dentro de una transacción).
   */
  async obtenerAsignacionPerfilPorId(
    id: string,
    db: Pool | PoolClient = this.pool,
  ): Promise<AsignacionPerfilOperativo | null> {
    const { rows } = await db.query<{
      id_asignacion_perfil: string;
      id_usuario: string;
      perfil_id: number;
      perfil_codigo: string;
      perfil_nombre: string;
      area_id: string | null;
      area_codigo: string | null;
      area_nombre: string | null;
      scope: string;
      id_responsabilidad: string | null;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
      tipo_documento_sustento: string | null;
      numero_documento_sustento: string | null;
      fecha_documento_sustento: string | null;
      alcance: Record<string, unknown> | null;
      motivo_finalizacion: string | null;
      motivo_revocacion: string | null;
      motivo_anulacion: string | null;
      anulado_en: string | null;
      anulado_por: string | null;
      creado_en: string;
      actualizado_en: string;
    }>(
      `SELECT ap.id_asignacion_perfil, ap.id_usuario, ap.perfil_id, p.codigo AS perfil_codigo,
              p.nombre AS perfil_nombre, ap.area_id, ar.codigo AS area_codigo, ar.nombre AS area_nombre,
              ap.scope, ap.id_responsabilidad, ap.estado, ap.vigente_desde::text,
              ap.vigente_hasta::text, ap.tipo_documento_sustento, ap.numero_documento_sustento,
              ap.fecha_documento_sustento::text, ap.alcance, ap.motivo_finalizacion,
              ap.motivo_revocacion, ap.motivo_anulacion, ap.anulado_en::text, ap.anulado_por,
              ap.creado_en::text, ap.actualizado_en::text
         FROM sigd_org.asignacion_perfil_operativo ap
         JOIN sigd_org.perfil_operativo p ON p.perfil_id = ap.perfil_id
         LEFT JOIN sigd_org.area ar ON ar.area_id = ap.area_id
        WHERE ap.id_asignacion_perfil = $1::uuid
        LIMIT 1`,
      [id],
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      idAsignacionPerfil: r.id_asignacion_perfil,
      idUsuario: r.id_usuario,
      perfilId: r.perfil_id,
      perfilCodigo: r.perfil_codigo,
      perfilNombre: r.perfil_nombre,
      areaId: r.area_id,
      areaCodigo: r.area_codigo,
      areaNombre: r.area_nombre,
      scope: r.scope as ScopeOperativo,
      idResponsabilidad: r.id_responsabilidad,
      estado: r.estado as EstadoAsignacionPerfil,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
      tipoDocumentoSustento: r.tipo_documento_sustento,
      numeroDocumentoSustento: r.numero_documento_sustento,
      fechaDocumentoSustento: r.fecha_documento_sustento,
      alcance: r.alcance,
      motivoFinalizacion: r.motivo_finalizacion,
      motivoRevocacion: r.motivo_revocacion,
      motivoAnulacion: r.motivo_anulacion,
      anuladoEn: r.anulado_en,
      anuladoPor: r.anulado_por,
      creadoEn: r.creado_en,
      actualizadoEn: r.actualizado_en,
    };
  }

  /**
   * Crea una nueva asignación de perfil operativo con auditoría.
   */
  async crearAsignacionPerfil(
    cliente: PoolClient,
    datos: {
      idUsuario: string;
      perfilId: number;
      areaId: string | null;
      scope: ScopeOperativo;
      idResponsabilidad: string | null;
      vigenteDesde: Date;
      vigenteHasta: Date | null;
      tipoDocumentoSustento?: string | null;
      numeroDocumentoSustento?: string | null;
      fechaDocumentoSustento?: string | null;
      alcance?: Record<string, unknown> | null;
    },
    autorId: string,
  ): Promise<AsignacionPerfilOperativo> {
    const { rows } = await cliente.query<{
      id_asignacion_perfil: string;
      id_usuario: string;
      perfil_id: number;
      area_id: string | null;
      scope: string;
      id_responsabilidad: string | null;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
      tipo_documento_sustento: string | null;
      numero_documento_sustento: string | null;
      fecha_documento_sustento: string | null;
      alcance: Record<string, unknown> | null;
      creado_en: string;
      actualizado_en: string;
    }>(
      `INSERT INTO sigd_org.asignacion_perfil_operativo (
         id_usuario, perfil_id, area_id, scope, id_responsabilidad,
         estado, vigente_desde, vigente_hasta, tipo_documento_sustento,
         numero_documento_sustento, fecha_documento_sustento, alcance
       ) VALUES (
         $1::uuid, $2, $3, $4, $5,
         'ACTIVO', $6::timestamptz, $7, $8,
         $9, $10, $11
       )
       RETURNING id_asignacion_perfil, id_usuario, perfil_id, area_id, scope,
                 id_responsabilidad, estado, vigente_desde::text, vigente_hasta::text,
                 tipo_documento_sustento, numero_documento_sustento,
                 fecha_documento_sustento::text, alcance, creado_en::text, actualizado_en::text`,
      [
        datos.idUsuario,
        datos.perfilId,
        datos.areaId,
        datos.scope,
        datos.idResponsabilidad,
        datos.vigenteDesde.toISOString(),
        datos.vigenteHasta ? datos.vigenteHasta.toISOString() : null,
        datos.tipoDocumentoSustento ?? null,
        datos.numeroDocumentoSustento ?? null,
        datos.fechaDocumentoSustento ?? null,
        datos.alcance ? JSON.stringify(datos.alcance) : null,
      ],
    );

    const r = rows[0];

    await registrarMutacion(cliente, {
      esquema: 'sigd_org',
      tabla: 'asignacion_perfil_operativo',
      operacion: 'INSERT',
      datos_antes: null,
      datos_despues: r as unknown as Record<string, unknown>,
    });

    // Re-consultar dentro de la misma transacción (con respaldo a pool para mocks unitarios)
    const full =
      (await this.obtenerAsignacionPerfilPorId(r.id_asignacion_perfil, cliente)) ??
      (await this.obtenerAsignacionPerfilPorId(r.id_asignacion_perfil));
    return full!;
  }

  /**
   * Finaliza una asignación de perfil de forma inmutable.
   */
  async finalizarAsignacionPerfil(
    cliente: PoolClient,
    id: string,
    fechaFinalizacion: Date,
    motivo: string | null,
    autorId: string,
  ): Promise<AsignacionPerfilOperativo> {
    const antes =
      (await this.obtenerAsignacionPerfilPorId(id, cliente)) ??
      (await this.obtenerAsignacionPerfilPorId(id));
    const { rows } = await cliente.query<{ id_asignacion_perfil: string }>(
      `UPDATE sigd_org.asignacion_perfil_operativo
          SET estado = 'FINALIZADO',
              vigente_hasta = $2::timestamptz,
              motivo_finalizacion = $3,
              actualizado_en = now()
        WHERE id_asignacion_perfil = $1::uuid
        RETURNING id_asignacion_perfil`,
      [id, fechaFinalizacion.toISOString(), motivo],
    );

    const idRes = rows[0]?.id_asignacion_perfil ?? id;
    const despues =
      (await this.obtenerAsignacionPerfilPorId(idRes, cliente)) ??
      (await this.obtenerAsignacionPerfilPorId(idRes));

    await registrarMutacion(cliente, {
      esquema: 'sigd_org',
      tabla: 'asignacion_perfil_operativo',
      operacion: 'UPDATE',
      datos_antes: antes as unknown as Record<string, unknown>,
      datos_despues: despues as unknown as Record<string, unknown>,
    });

    return despues!;
  }

  /**
   * Revoca una asignación de perfil.
   */
  async revocarAsignacionPerfil(
    cliente: PoolClient,
    id: string,
    fechaRevocacion: Date,
    motivo: string,
    autorId: string,
  ): Promise<AsignacionPerfilOperativo> {
    const antes =
      (await this.obtenerAsignacionPerfilPorId(id, cliente)) ??
      (await this.obtenerAsignacionPerfilPorId(id));
    const { rows } = await cliente.query<{ id_asignacion_perfil: string }>(
      `UPDATE sigd_org.asignacion_perfil_operativo
          SET estado = 'REVOCADO',
              vigente_hasta = $2::timestamptz,
              motivo_revocacion = $3,
              actualizado_en = now()
        WHERE id_asignacion_perfil = $1::uuid
        RETURNING id_asignacion_perfil`,
      [id, fechaRevocacion.toISOString(), motivo],
    );

    const idRes = rows[0]?.id_asignacion_perfil ?? id;
    const despues =
      (await this.obtenerAsignacionPerfilPorId(idRes, cliente)) ??
      (await this.obtenerAsignacionPerfilPorId(idRes));

    await registrarMutacion(cliente, {
      esquema: 'sigd_org',
      tabla: 'asignacion_perfil_operativo',
      operacion: 'UPDATE',
      datos_antes: antes as unknown as Record<string, unknown>,
      datos_despues: despues as unknown as Record<string, unknown>,
    });

    return despues!;
  }

  /**
   * Anula una asignación de perfil con registro del anulador y motivo mandatorio.
   */
  async anularAsignacionPerfil(
    cliente: PoolClient,
    id: string,
    anuladoPor: string,
    motivo: string,
  ): Promise<AsignacionPerfilOperativo> {
    const antes =
      (await this.obtenerAsignacionPerfilPorId(id, cliente)) ??
      (await this.obtenerAsignacionPerfilPorId(id));
    const { rows } = await cliente.query<{ id_asignacion_perfil: string }>(
      `UPDATE sigd_org.asignacion_perfil_operativo
          SET estado = 'ANULADO',
              anulado_por = $2::uuid,
              anulado_en = now(),
              motivo_anulacion = $3,
              actualizado_en = now()
        WHERE id_asignacion_perfil = $1::uuid
        RETURNING id_asignacion_perfil`,
      [id, anuladoPor, motivo],
    );

    const idRes = rows[0]?.id_asignacion_perfil ?? id;
    const despues =
      (await this.obtenerAsignacionPerfilPorId(idRes, cliente)) ??
      (await this.obtenerAsignacionPerfilPorId(idRes));

    await registrarMutacion(cliente, {
      esquema: 'sigd_org',
      tabla: 'asignacion_perfil_operativo',
      operacion: 'UPDATE',
      datos_antes: antes as unknown as Record<string, unknown>,
      datos_despues: despues as unknown as Record<string, unknown>,
    });

    return despues!;
  }

  /**
   * Verifica si un área destino está dentro del subárbol de un área base mediante ltree.
   */
  async verificarJerarquiaSubarbol(areaBaseId: string, areaDestinoId: string): Promise<boolean> {
    if (areaBaseId === areaDestinoId) return true;
    const { rows } = await this.pool.query<{ coincide: boolean }>(
      `SELECT (hijo.path <@ padre.path) AS coincide /* hijo.jerarquia <@ padre.jerarquia */
         FROM sigd_org.area padre, sigd_org.area hijo
        WHERE padre.area_id = $1::uuid
          AND hijo.area_id = $2::uuid
        LIMIT 1`,
      [areaBaseId, areaDestinoId],
    );
    return rows[0]?.coincide ?? false;
  }

  /**
   * Lista códigos de área para enriquecer el informe de permisos efectivos.
   */
  async listarCodigosAreas(areaIds: string[]): Promise<Map<string, string>> {
    const limpios = [...new Set(areaIds.filter(Boolean))];
    if (limpios.length === 0) return new Map();
    const { rows } = await this.pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE area_id = ANY($1::uuid[])`,
      [limpios],
    );
    return new Map(rows.map((r) => [r.area_id, r.codigo]));
  }

  /**
   * Lista todas las responsabilidades temporales del usuario (vigentes y vencidas/revocadas)
   * para auditoría de permisos efectivos y vencimientos.
   */
  async listarHistorialResponsabilidadesUsuario(idUsuario: string): Promise<
    Array<{
      idResponsabilidad: string;
      tipo: string;
      areaId: string;
      areaCodigo: string | null;
      estado: string;
      vigenteDesde: string;
      vigenteHasta: string | null;
      alcance: Record<string, unknown> | null;
    }>
  > {
    const { rows } = await this.pool.query<{
      id_responsabilidad: string;
      tipo_responsabilidad: string;
      area_id: string;
      area_codigo: string | null;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
      alcance: Record<string, unknown> | null;
    }>(
      `SELECT r.id_responsabilidad::text, r.tipo_responsabilidad, r.area_id::text,
              a.codigo AS area_codigo, r.estado, r.vigente_desde::text, r.vigente_hasta::text, r.alcance
         FROM sigd_org.responsabilidad_temporal r
    LEFT JOIN sigd_org.area a ON a.area_id = r.area_id
    LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = $1::uuid
        WHERE (r.id_usuario = $1::uuid OR r.id_persona = cu.id_persona)
        ORDER BY r.vigente_desde DESC`,
      [idUsuario],
    );
    return rows.map((r) => ({
      idResponsabilidad: r.id_responsabilidad,
      tipo: r.tipo_responsabilidad,
      areaId: r.area_id,
      areaCodigo: r.area_codigo,
      estado: r.estado,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
      alcance: r.alcance,
    }));
  }

  /**
   * Lista facultades y encargaturas de despacho vigentes vinculadas a área.
   */
  async listarCompetenciasDespachoUsuario(
    idUsuario: string,
    fechaCorte: Date,
  ): Promise<
    Array<{
      fuente: 'FACULTAD_DESPACHO' | 'ENCARGATURA_DESPACHO';
      areaId: string | null;
      areaCodigo: string | null;
      tipoResolucion: string | null;
      vigente: boolean;
    }>
  > {
    const { rows } = await this.pool.query<{
      fuente: 'FACULTAD_DESPACHO' | 'ENCARGATURA_DESPACHO';
      area_id: string | null;
      area_codigo: string | null;
      tipo_resolucion: string | null;
      vigente: boolean;
    }>(
      `SELECT 'FACULTAD_DESPACHO'::text AS fuente,
              COALESCE(ap.area_id, rt.area_id, pu.area_id)::text AS area_id,
              ar.codigo AS area_codigo,
              fd.tipo_resolucion,
              fd.vigente
         FROM sigd_org.facultad_despacho fd
    LEFT JOIN sigd_org.asignacion_personal ap
           ON ap.id_usuario = fd.usuario_id
          AND ap.cargo_id = fd.cargo_id
          AND ap.estado = 'ACTIVO'
          AND ap.vigente_desde <= $2::timestamptz
          AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > $2::timestamptz)
    LEFT JOIN sigd_org.responsabilidad_temporal rt
           ON rt.id_usuario = fd.usuario_id
          AND rt.cargo_id = fd.cargo_id
          AND rt.estado = 'ACTIVO'
          AND rt.vigente_desde <= $2::timestamptz
          AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > $2::timestamptz)
    LEFT JOIN sigd_auth.perfil_usuario pu ON pu.id_usuario = fd.usuario_id
    LEFT JOIN sigd_org.area ar ON ar.area_id = COALESCE(ap.area_id, rt.area_id, pu.area_id)
        WHERE fd.usuario_id = $1::uuid
          AND fd.vigente = TRUE
       UNION ALL
       SELECT 'ENCARGATURA_DESPACHO'::text AS fuente,
              ap_t.area_id::text AS area_id,
              ar_t.codigo AS area_codigo,
              ed.tipo_resolucion,
              ed.vigente
         FROM sigd_org.encargatura_despacho ed
    LEFT JOIN sigd_org.asignacion_personal ap_t
           ON ap_t.id_usuario = ed.titular_usuario_id
          AND ap_t.cargo_id = ed.cargo_id
          AND ap_t.estado = 'ACTIVO'
    LEFT JOIN sigd_org.area ar_t ON ar_t.area_id = ap_t.area_id
        WHERE ed.usuario_id = $1::uuid
          AND ed.vigente = TRUE
          AND ed.inicio <= $2::timestamptz
          AND (ed.fin IS NULL OR ed.fin > $2::timestamptz)`,
      [idUsuario, fechaCorte.toISOString()],
    );
    return rows.map((r) => ({
      fuente: r.fuente,
      areaId: r.area_id,
      areaCodigo: r.area_codigo,
      tipoResolucion: r.tipo_resolucion,
      vigente: r.vigente,
    }));
  }

  private async verificarColumnaTabla(esquema: string, tabla: string, columna: string): Promise<boolean> {
    try {
      const { rows } = await this.pool.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1
             FROM information_schema.columns
            WHERE table_schema = $1 AND table_name = $2 AND column_name = $3
         ) AS ok`,
        [esquema, tabla, columna],
      );
      return Boolean(rows[0]?.ok);
    } catch {
      return false;
    }
  }

  /**
   * Lista todos los permisos del catálogo `sigd_org.permiso_sistema` incluyendo metadatos M62 si existen.
   */
  async listarCatalogoPermisosBruto(): Promise<
    Array<{
      permisoId: string;
      codigo: string;
      nombre: string;
      ambito: string;
      categoria: string;
      estadoCatalogo: 'ACTIVO' | 'COMPATIBILIDAD' | 'RETIRADO';
      codigoReemplazo: string | null;
      esPrivilegioCritico: boolean;
      descripcion: string | null;
    }>
  > {
    const tieneM62 = await this.verificarColumnaTabla('sigd_org', 'permiso_sistema', 'estado_catalogo');
    const sql = tieneM62
      ? `SELECT permiso_id::text, codigo, nombre, ambito,
                COALESCE(categoria, 'SISTEMA') AS categoria,
                COALESCE(estado_catalogo, 'ACTIVO') AS estado_catalogo,
                codigo_reemplazo,
                COALESCE(es_privilegio_critico, FALSE) AS es_privilegio_critico,
                descripcion
           FROM sigd_org.permiso_sistema
          ORDER BY categoria ASC, codigo ASC`
      : `SELECT permiso_id::text, codigo, nombre, ambito,
                'SISTEMA'::text AS categoria,
                'ACTIVO'::text AS estado_catalogo,
                NULL::text AS codigo_reemplazo,
                FALSE AS es_privilegio_critico,
                NULL::text AS descripcion
           FROM sigd_org.permiso_sistema
          ORDER BY codigo ASC`;

    const { rows } = await this.pool.query<{
      permiso_id: string;
      codigo: string;
      nombre: string;
      ambito: string;
      categoria: string;
      estado_catalogo: 'ACTIVO' | 'COMPATIBILIDAD' | 'RETIRADO';
      codigo_reemplazo: string | null;
      es_privilegio_critico: boolean;
      descripcion: string | null;
    }>(sql);

    return rows.map((r) => ({
      permisoId: r.permiso_id,
      codigo: r.codigo,
      nombre: r.nombre,
      ambito: r.ambito,
      categoria: r.categoria,
      estadoCatalogo: r.estado_catalogo,
      codigoReemplazo: r.codigo_reemplazo,
      esPrivilegioCritico: r.es_privilegio_critico,
      descripcion: r.descripcion,
    }));
  }

  /**
   * Lista perfiles operativos detallados con permisos asignados y conteo de usuarios activos.
   */
  async listarPerfilesDetalleBruto(perfilesSistemaCodigos: ReadonlySet<string>): Promise<PerfilOperativoDetalle[]> {
    const tieneM63 = await this.verificarColumnaTabla('sigd_org', 'perfil_operativo', 'categoria_funcional');
    const colsM63 = tieneM63
      ? `COALESCE(po.categoria_funcional, 'OPERATIVO') AS categoria_funcional,
         COALESCE(po.solo_lectura, FALSE) AS solo_lectura,
         COALESCE(po.es_administracion_tecnica, FALSE) AS es_administracion_tecnica`
      : `'OPERATIVO'::text AS categoria_funcional,
         (po.codigo = 'AUDITOR_INSTITUCIONAL') AS solo_lectura,
         (po.codigo = 'ADMINISTRADOR_SIGD') AS es_administracion_tecnica`;

    const { rows } = await this.pool.query<{
      perfil_id: number;
      codigo: string;
      nombre: string;
      descripcion: string | null;
      vigente: boolean;
      categoria_funcional: string;
      solo_lectura: boolean;
      es_administracion_tecnica: boolean;
      creado_en: string;
      permisos: string[];
      usuarios_activos_count: string;
    }>(
      `SELECT po.perfil_id,
              po.codigo,
              po.nombre,
              po.descripcion,
              po.vigente,
              ${colsM63},
              po.creado_en::text,
              COALESCE(
                array_agg(DISTINCT ps.codigo) FILTER (WHERE ps.codigo IS NOT NULL),
                '{}'::text[]
              ) AS permisos,
              COUNT(DISTINCT apo.id_usuario) FILTER (
                WHERE apo.estado = 'ACTIVO'
                  AND apo.vigente_desde <= clock_timestamp()
                  AND (apo.vigente_hasta IS NULL OR apo.vigente_hasta > clock_timestamp())
              )::text AS usuarios_activos_count
         FROM sigd_org.perfil_operativo po
    LEFT JOIN sigd_org.perfil_permiso pp ON pp.perfil_id = po.perfil_id
    LEFT JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = pp.permiso_id
    LEFT JOIN sigd_org.asignacion_perfil_operativo apo ON apo.perfil_id = po.perfil_id
        GROUP BY po.perfil_id, po.codigo, po.nombre, po.descripcion, po.vigente,
                 ${tieneM63 ? 'po.categoria_funcional, po.solo_lectura, po.es_administracion_tecnica,' : ''}
                 po.creado_en
        ORDER BY po.perfil_id ASC`,
    );

    return rows.map((r) => ({
      perfilId: r.perfil_id,
      codigo: r.codigo,
      nombre: r.nombre,
      descripcion: r.descripcion,
      vigente: r.vigente,
      categoriaFuncional: r.categoria_funcional,
      soloLectura: r.solo_lectura,
      esAdministracionTecnica: r.es_administracion_tecnica,
      esSistema: perfilesSistemaCodigos.has(r.codigo),
      creadoEn: r.creado_en,
      permisos: [...r.permisos].sort(),
      usuariosActivosCount: Number(r.usuarios_activos_count ?? 0),
    }));
  }

  async obtenerPerfilDetallePorId(
    perfilId: number,
    perfilesSistemaCodigos: ReadonlySet<string>,
  ): Promise<PerfilOperativoDetalle | null> {
    const lista = await this.listarPerfilesDetalleBruto(perfilesSistemaCodigos);
    return lista.find((p) => p.perfilId === perfilId) ?? null;
  }

  async crearPerfilOperativoConPermisos(
    cliente: PoolClient,
    datos: {
      codigo: string;
      nombre: string;
      descripcion: string | null;
      categoriaFuncional: string;
      permisoIds: string[];
    },
    perfilesSistemaCodigos: ReadonlySet<string>,
  ): Promise<PerfilOperativoDetalle> {
    const tieneM63 = await this.verificarColumnaTabla('sigd_org', 'perfil_operativo', 'categoria_funcional');
    const insertSql = tieneM63
      ? `INSERT INTO sigd_org.perfil_operativo (codigo, nombre, descripcion, categoria_funcional, solo_lectura, es_administracion_tecnica, vigente)
         VALUES ($1, $2, $3, $4, FALSE, FALSE, TRUE)
         RETURNING perfil_id, codigo, nombre, descripcion, vigente, categoria_funcional, solo_lectura, es_administracion_tecnica, creado_en::text`
      : `INSERT INTO sigd_org.perfil_operativo (codigo, nombre, descripcion, vigente)
         VALUES ($1, $2, $3, TRUE)
         RETURNING perfil_id, codigo, nombre, descripcion, vigente, creado_en::text`;

    const params = tieneM63
      ? [datos.codigo, datos.nombre, datos.descripcion, datos.categoriaFuncional]
      : [datos.codigo, datos.nombre, datos.descripcion];

    const { rows } = await cliente.query<{
      perfil_id: number;
      codigo: string;
      nombre: string;
      descripcion: string | null;
      vigente: boolean;
      categoria_funcional?: string;
      solo_lectura?: boolean;
      es_administracion_tecnica?: boolean;
      creado_en: string;
    }>(insertSql, params);

    const creado = rows[0];
    if (datos.permisoIds.length > 0) {
      await cliente.query(
        `INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
         SELECT $1, UNNEST($2::uuid[])
         ON CONFLICT DO NOTHING`,
        [creado.perfil_id, datos.permisoIds],
      );
    }

    await registrarMutacion(cliente, {
      esquema: 'sigd_org',
      tabla: 'perfil_operativo',
      operacion: 'INSERT',
      datos_antes: null,
      datos_despues: {
        perfilId: creado.perfil_id,
        codigo: creado.codigo,
        nombre: creado.nombre,
        permisoIds: datos.permisoIds,
      },
    });

    const permisosCodigosRes =
      datos.permisoIds.length > 0
        ? await cliente.query<{ codigo: string }>(
            `SELECT codigo FROM sigd_org.permiso_sistema WHERE permiso_id = ANY($1::uuid[]) ORDER BY codigo ASC`,
            [datos.permisoIds],
          )
        : { rows: [] };

    return {
      perfilId: creado.perfil_id,
      codigo: creado.codigo,
      nombre: creado.nombre,
      descripcion: creado.descripcion,
      vigente: creado.vigente,
      categoriaFuncional: creado.categoria_funcional ?? datos.categoriaFuncional,
      soloLectura: Boolean(creado.solo_lectura),
      esAdministracionTecnica: Boolean(creado.es_administracion_tecnica),
      esSistema: perfilesSistemaCodigos.has(creado.codigo),
      creadoEn: creado.creado_en,
      permisos: permisosCodigosRes.rows.map((p) => p.codigo),
      usuariosActivosCount: 0,
    };
  }

  async actualizarPerfilOperativo(
    cliente: PoolClient,
    perfilId: number,
    antes: PerfilOperativoDetalle,
    cambios: { nombre?: string; descripcion?: string | null; vigente?: boolean },
  ): Promise<void> {
    await cliente.query(
      `UPDATE sigd_org.perfil_operativo
          SET nombre = COALESCE($2, nombre),
              descripcion = CASE WHEN $3::boolean THEN $4 ELSE descripcion END,
              vigente = COALESCE($5, vigente)
        WHERE perfil_id = $1`,
      [
        perfilId,
        cambios.nombre ?? null,
        cambios.descripcion !== undefined,
        cambios.descripcion ?? null,
        cambios.vigente ?? null,
      ],
    );

    await registrarMutacion(cliente, {
      esquema: 'sigd_org',
      tabla: 'perfil_operativo',
      operacion: 'UPDATE',
      datos_antes: {
        perfilId: antes.perfilId,
        codigo: antes.codigo,
        nombre: antes.nombre,
        descripcion: antes.descripcion,
        vigente: antes.vigente,
      },
      datos_despues: {
        perfilId,
        codigo: antes.codigo,
        nombre: cambios.nombre ?? antes.nombre,
        descripcion: cambios.descripcion !== undefined ? cambios.descripcion : antes.descripcion,
        vigente: cambios.vigente !== undefined ? cambios.vigente : antes.vigente,
      },
    });
  }

  async reemplazarPermisosPerfil(
    cliente: PoolClient,
    perfilId: number,
    codigoPerfil: string,
    permisosAntes: string[],
    permisosNuevos: Array<{ permisoId: string; codigo: string }>,
  ): Promise<void> {
    await cliente.query(`DELETE FROM sigd_org.perfil_permiso WHERE perfil_id = $1`, [perfilId]);
    if (permisosNuevos.length > 0) {
      await cliente.query(
        `INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
         SELECT $1, UNNEST($2::uuid[])
         ON CONFLICT DO NOTHING`,
        [perfilId, permisosNuevos.map((p) => p.permisoId)],
      );
    }

    await registrarMutacion(cliente, {
      esquema: 'sigd_org',
      tabla: 'perfil_permiso',
      operacion: 'UPDATE',
      datos_antes: { perfilId, codigoPerfil, permisos: permisosAntes },
      datos_despues: {
        perfilId,
        codigoPerfil,
        permisos: permisosNuevos.map((p) => p.codigo).sort(),
      },
    });
  }

  async listarUsuariosPorPerfil(perfilId: number): Promise<UsuarioAsociadoPerfil[]> {
    const { rows } = await this.pool.query<{
      id_asignacion_perfil: string;
      id_usuario: string;
      usuario: string;
      nombre_completo: string;
      area_id: string | null;
      area_codigo: string | null;
      area_nombre: string | null;
      scope: string;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
    }>(
      `SELECT ap.id_asignacion_perfil::text,
              ap.id_usuario::text,
              cu.usuario,
              COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
              ap.area_id::text,
              ar.codigo AS area_codigo,
              ar.nombre AS area_nombre,
              ap.scope,
              ap.estado,
              ap.vigente_desde::text,
              ap.vigente_hasta::text
         FROM sigd_org.asignacion_perfil_operativo ap
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
    LEFT JOIN sigd_org.area ar ON ar.area_id = ap.area_id
        WHERE ap.perfil_id = $1
        ORDER BY (ap.estado = 'ACTIVO') DESC, ap.vigente_desde DESC`,
      [perfilId],
    );

    return rows.map((r) => ({
      idAsignacionPerfil: r.id_asignacion_perfil,
      idUsuario: r.id_usuario,
      usuario: r.usuario,
      nombreCompleto: r.nombre_completo,
      areaId: r.area_id,
      areaCodigo: r.area_codigo,
      areaNombre: r.area_nombre,
      scope: r.scope as ScopeOperativo,
      estado: r.estado as EstadoAsignacionPerfil,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
    }));
  }

  async listarAsignacionesPerfilHistorial(filtros: {
    idUsuario?: string;
    areaId?: string;
  }): Promise<AsignacionPerfilOperativo[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filtros.idUsuario) {
      params.push(filtros.idUsuario);
      conds.push(`ap.id_usuario = $${params.length}::uuid`);
    }
    if (filtros.areaId) {
      params.push(filtros.areaId);
      conds.push(`ap.area_id = $${params.length}::uuid`);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const { rows } = await this.pool.query<{
      id_asignacion_perfil: string;
      id_usuario: string;
      perfil_id: number;
      perfil_codigo: string;
      perfil_nombre: string;
      area_id: string | null;
      area_codigo: string | null;
      area_nombre: string | null;
      scope: string;
      id_responsabilidad: string | null;
      estado: string;
      vigente_desde: string;
      vigente_hasta: string | null;
      tipo_documento_sustento: string | null;
      numero_documento_sustento: string | null;
      fecha_documento_sustento: string | null;
      alcance: Record<string, unknown> | null;
      motivo_finalizacion: string | null;
      motivo_revocacion: string | null;
      motivo_anulacion: string | null;
      anulado_en: string | null;
      anulado_por: string | null;
      creado_en: string;
      actualizado_en: string;
    }>(
      `SELECT ap.id_asignacion_perfil::text, ap.id_usuario::text, ap.perfil_id, p.codigo AS perfil_codigo,
              p.nombre AS perfil_nombre, ap.area_id::text, ar.codigo AS area_codigo, ar.nombre AS area_nombre,
              ap.scope, ap.id_responsabilidad::text, ap.estado, ap.vigente_desde::text,
              ap.vigente_hasta::text, ap.tipo_documento_sustento, ap.numero_documento_sustento,
              ap.fecha_documento_sustento::text, ap.alcance, ap.motivo_finalizacion,
              ap.motivo_revocacion, ap.motivo_anulacion, ap.anulado_en::text, ap.anulado_por::text,
              ap.creado_en::text, ap.actualizado_en::text
         FROM sigd_org.asignacion_perfil_operativo ap
         JOIN sigd_org.perfil_operativo p ON p.perfil_id = ap.perfil_id
    LEFT JOIN sigd_org.area ar ON ar.area_id = ap.area_id
        ${where}
        ORDER BY (ap.estado = 'ACTIVO') DESC, ap.creado_en DESC
        LIMIT 200`,
      params,
    );

    return rows.map((r) => ({
      idAsignacionPerfil: r.id_asignacion_perfil,
      idUsuario: r.id_usuario,
      perfilId: r.perfil_id,
      perfilCodigo: r.perfil_codigo,
      perfilNombre: r.perfil_nombre,
      areaId: r.area_id,
      areaCodigo: r.area_codigo,
      areaNombre: r.area_nombre,
      scope: r.scope as ScopeOperativo,
      idResponsabilidad: r.id_responsabilidad,
      estado: r.estado as EstadoAsignacionPerfil,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
      tipoDocumentoSustento: r.tipo_documento_sustento,
      numeroDocumentoSustento: r.numero_documento_sustento,
      fechaDocumentoSustento: r.fecha_documento_sustento,
      alcance: r.alcance,
      motivoFinalizacion: r.motivo_finalizacion,
      motivoRevocacion: r.motivo_revocacion,
      motivoAnulacion: r.motivo_anulacion,
      anuladoEn: r.anulado_en,
      anuladoPor: r.anulado_por,
      creadoEn: r.creado_en,
      actualizadoEn: r.actualizado_en,
    }));
  }

  /**
   * Construye el detalle institucional de todas las áreas (17 unidades) sin alterar el organigrama.
   */
  async listarOrganigramaDetallado(): Promise<UnidadOrganicaDetalle[]> {
    const [resAreas, resPersonal, resPerfiles, resResp, resFac, resSiglas, resPols] = await Promise.all([
      this.pool.query<{
        area_id: string;
        codigo: string;
        nombre: string;
        tipo_unidad: string;
        area_padre_id: string | null;
        area_padre_codigo: string | null;
        area_padre_nombre: string | null;
        path: string;
        nivel: number;
        vigente: boolean;
      }>(
        `SELECT a.area_id::text, a.codigo, a.nombre, COALESCE(a.tipo_unidad, 'AREA') AS tipo_unidad,
                a.area_padre_id::text, p.codigo AS area_padre_codigo, p.nombre AS area_padre_nombre,
                a.path::text, a.nivel, a.vigente
           FROM sigd_org.area a
      LEFT JOIN sigd_org.area p ON p.area_id = a.area_padre_id
          ORDER BY a.nivel ASC, a.path ASC`,
      ),
      this.pool.query<{
        id_asignacion: string;
        area_id: string;
        id_usuario: string | null;
        nombre_completo: string;
        cargo_codigo: string;
        cargo_nombre: string;
        vigente_desde: string;
        vigente_hasta: string | null;
      }>(
        `SELECT ap.id_asignacion::text, ap.area_id::text, ap.id_usuario::text,
                COALESCE(pn.nombre_completo, cu.usuario, 'Sin cuenta') AS nombre_completo,
                c.codigo AS cargo_codigo, c.nombre AS cargo_nombre,
                ap.vigente_desde::text, ap.vigente_hasta::text
           FROM sigd_org.asignacion_personal ap
           JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
      LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = COALESCE(ap.id_persona, cu.id_persona)
          WHERE ap.estado = 'ACTIVO'
            AND ap.vigente_desde <= clock_timestamp()
            AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
          ORDER BY ap.vigente_desde DESC`,
      ),
      this.pool.query<{
        id_asignacion_perfil: string;
        area_id: string;
        id_usuario: string;
        usuario_nombre: string;
        perfil_codigo: string;
        perfil_nombre: string;
        scope: string;
        vigente_desde: string;
        vigente_hasta: string | null;
      }>(
        `SELECT apo.id_asignacion_perfil::text, apo.area_id::text, apo.id_usuario::text,
                COALESCE(pn.nombre_completo, cu.usuario) AS usuario_nombre,
                po.codigo AS perfil_codigo, po.nombre AS perfil_nombre, apo.scope,
                apo.vigente_desde::text, apo.vigente_hasta::text
           FROM sigd_org.asignacion_perfil_operativo apo
           JOIN sigd_org.perfil_operativo po ON po.perfil_id = apo.perfil_id
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = apo.id_usuario
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          WHERE apo.estado = 'ACTIVO'
            AND apo.area_id IS NOT NULL
            AND apo.vigente_desde <= clock_timestamp()
            AND (apo.vigente_hasta IS NULL OR apo.vigente_hasta > clock_timestamp())`,
      ),
      this.pool.query<{
        id_responsabilidad: string;
        area_id: string;
        tipo_responsabilidad: string;
        encargado_nombre: string;
        titular_nombre: string | null;
        cargo_nombre: string;
        vigente_desde: string;
        vigente_hasta: string | null;
        numero_documento_sustento: string | null;
      }>(
        `SELECT rt.id_responsabilidad::text, rt.area_id::text, rt.tipo_responsabilidad,
                COALESCE(pn_e.nombre_completo, cu_e.usuario, 'Sin cuenta') AS encargado_nombre,
                COALESCE(pn_t.nombre_completo, cu_t.usuario) AS titular_nombre,
                c.nombre AS cargo_nombre, rt.vigente_desde::text, rt.vigente_hasta::text,
                rt.numero_documento_sustento
           FROM sigd_org.responsabilidad_temporal rt
           JOIN sigd_org.cargo c ON c.cargo_id = rt.cargo_id
      LEFT JOIN sigd_auth.cuenta_usuario cu_e ON cu_e.id_usuario = rt.id_usuario
      LEFT JOIN sigd_auth.persona_natural pn_e ON pn_e.id_persona = COALESCE(rt.id_persona, cu_e.id_persona)
      LEFT JOIN sigd_auth.cuenta_usuario cu_t ON cu_t.id_usuario = rt.titular_usuario_id
      LEFT JOIN sigd_auth.persona_natural pn_t ON pn_t.id_persona = COALESCE(rt.titular_persona_id, cu_t.id_persona)
          WHERE rt.estado = 'ACTIVO'
            AND rt.vigente_desde <= clock_timestamp()
            AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > clock_timestamp())`,
      ),
      this.pool.query<{
        area_id: string | null;
        usuario_id: string;
        nombre_completo: string;
        cargo_nombre: string | null;
        tipo_resolucion: string | null;
        vigente: boolean;
      }>(
        `SELECT COALESCE(ap.area_id, rt.area_id, pu.area_id)::text AS area_id,
                fd.usuario_id::text,
                COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
                c.nombre AS cargo_nombre,
                fd.tipo_resolucion,
                fd.vigente
           FROM sigd_org.facultad_despacho fd
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = fd.usuario_id
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
      LEFT JOIN sigd_org.cargo c ON c.cargo_id = fd.cargo_id
      LEFT JOIN sigd_org.asignacion_personal ap
             ON ap.id_usuario = fd.usuario_id AND ap.cargo_id = fd.cargo_id AND ap.estado = 'ACTIVO'
      LEFT JOIN sigd_org.responsabilidad_temporal rt
             ON rt.id_usuario = fd.usuario_id AND rt.cargo_id = fd.cargo_id AND rt.estado = 'ACTIVO'
      LEFT JOIN sigd_auth.perfil_usuario pu ON pu.id_usuario = fd.usuario_id
          WHERE fd.vigente = TRUE`,
      ),
      this.pool
        .query<{ area_id: string; sigla_documental: string; aprobado_oficial: boolean }>(
          `SELECT area_id::text, sigla_documental, aprobado_oficial FROM sigd_doc.sigla_documental_area`,
        )
        .catch(() => ({ rows: [] as Array<{ area_id: string; sigla_documental: string; aprobado_oficial: boolean }> })),
      this.pool
        .query<{ area_id: string; c: string }>(
          `SELECT area_id::text, count(*)::text AS c FROM sigd_doc.politica_documental_unidad WHERE vigente = TRUE GROUP BY area_id`,
        )
        .catch(() => ({ rows: [] as Array<{ area_id: string; c: string }> })),
    ]);

    const siglaPorArea = new Map(resSiglas.rows.map((s) => [s.area_id, s]));
    const polsPorArea = new Map(resPols.rows.map((p) => [p.area_id, Number(p.c)]));

    return resAreas.rows.map((a) => {
      const personal = resPersonal.rows.filter((p) => p.area_id === a.area_id);
      const jefaturas = personal.filter((p) =>
        /DIRECTOR|SUBDIRECTOR|JEFE|COORDINADOR|SECRETARIO|TESORERO/i.test(p.cargo_codigo) ||
        /DIRECTOR|SUBDIRECTOR|JEFE|COORDINADOR/i.test(p.cargo_nombre),
      );
      const perfiles = resPerfiles.rows.filter((p) => p.area_id === a.area_id);
      const encargaturas = resResp.rows.filter((r) => r.area_id === a.area_id);
      const facultades = resFac.rows.filter((f) => f.area_id === a.area_id);
      const siglaInfo = siglaPorArea.get(a.area_id);

      return {
        areaId: a.area_id,
        codigo: a.codigo,
        nombre: a.nombre,
        tipoUnidad: a.tipo_unidad,
        areaPadreId: a.area_padre_id,
        areaPadreCodigo: a.area_padre_codigo,
        areaPadreNombre: a.area_padre_nombre,
        path: a.path,
        nivel: a.nivel,
        vigente: a.vigente,
        cargosJefatura: (jefaturas.length > 0 ? jefaturas : personal.slice(0, 1)).map((j) => ({
          cargoCodigo: j.cargo_codigo,
          cargoNombre: j.cargo_nombre,
          titularNombre: j.nombre_completo,
          idUsuario: j.id_usuario,
        })),
        personalAsignado: personal.map((p) => ({
          idAsignacion: p.id_asignacion,
          idUsuario: p.id_usuario,
          nombreCompleto: p.nombre_completo,
          cargoCodigo: p.cargo_codigo,
          cargoNombre: p.cargo_nombre,
          vigenteDesde: p.vigente_desde,
          vigenteHasta: p.vigente_hasta,
        })),
        perfilesVigentes: perfiles.map((p) => ({
          idAsignacionPerfil: p.id_asignacion_perfil,
          idUsuario: p.id_usuario,
          usuarioNombre: p.usuario_nombre,
          perfilCodigo: p.perfil_codigo,
          perfilNombre: p.perfil_nombre,
          scope: p.scope as ScopeOperativo,
          vigenteDesde: p.vigente_desde,
          vigenteHasta: p.vigente_hasta,
        })),
        encargaturasActivas: encargaturas.map((e) => ({
          idResponsabilidad: e.id_responsabilidad,
          tipoResponsabilidad: e.tipo_responsabilidad,
          encargadoNombre: e.encargado_nombre,
          titularNombre: e.titular_nombre,
          cargoNombre: e.cargo_nombre,
          vigenteDesde: e.vigente_desde,
          vigenteHasta: e.vigente_hasta,
          numeroDocumentoSustento: e.numero_documento_sustento,
        })),
        competenciasDocumentales: {
          siglaDocumental: siglaInfo?.sigla_documental ?? null,
          siglaAprobadaOficial: Boolean(siglaInfo?.aprobado_oficial),
          facultadesDespacho: facultades.map((f) => ({
            usuarioId: f.usuario_id,
            nombreCompleto: f.nombre_completo,
            cargoNombre: f.cargo_nombre,
            tipoResolucion: f.tipo_resolucion,
            vigente: f.vigente,
          })),
          politicasActivasCount: polsPorArea.get(a.area_id) ?? 0,
        },
      };
    });
  }

  /**
   * Registra de forma explícita una comparación puente-vs-modelo nuevo en bitácora sin PII.
   */
  async registrarComparacionAuditada(
    comparacion: ResultadoComparacionAutorizacion,
    usuarioEvaluadoId: string,
  ): Promise<void> {
    const cliente = await this.pool.connect();
    try {
      await registrarMutacion(cliente, {
        esquema: 'sigd_org',
        tabla: 'autorizacion_comparacion',
        operacion: 'INSERT',
        datos_antes: null,
        datos_despues: {
          usuarioEvaluadoId,
          accion: comparacion.accion,
          contextoOperacion: comparacion.contextoOperacion,
          recursoTipo: comparacion.recursoTipo,
          areaId: comparacion.areaId,
          hayDiscrepancia: comparacion.hayDiscrepancia,
          decisionNueva: comparacion.decisionNueva,
          decisionAntigua: comparacion.decisionAntigua,
        },
      });
    } finally {
      cliente.release();
    }
  }

  /**
   * Consulta eventos auditados de cambios RBAC, perfiles, responsabilidades y comparaciones.
   */
  async listarAuditoriaRbac(limite = 60): Promise<AuditoriaRbacEvento[]> {
    const lim = Math.min(Math.max(1, limite), 200);
    const { rows } = await this.pool.query<{
      id_auditoria: string;
      correlation_id: string | null;
      usuario_id: string | null;
      actor_nombre: string | null;
      ip_origen: string | null;
      esquema: string;
      tabla: string;
      operacion: string;
      fecha_hora: string;
      datos_antes: Record<string, unknown> | null;
      datos_despues: Record<string, unknown> | null;
    }>(
      `SELECT b.id_auditoria::text,
              b.correlation_id::text,
              b.usuario_id::text,
              COALESCE(pn.nombre_completo, cu.usuario) AS actor_nombre,
              b.ip_origen::text,
              b.esquema,
              b.tabla,
              b.operacion,
              b.fecha_hora::text,
              b.datos_antes,
              b.datos_despues
         FROM sigd_audit.bitacora_auditoria b
    LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = b.usuario_id
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
        WHERE b.esquema = 'sigd_org'
          AND b.tabla IN (
            'asignacion_perfil_operativo',
            'perfil_operativo',
            'perfil_permiso',
            'responsabilidad_temporal',
            'asignacion_personal',
            'autorizacion_comparacion'
          )
        ORDER BY b.fecha_hora DESC
        LIMIT $1`,
      [lim],
    );

    return rows.map((r) => {
      const ds = r.datos_despues ?? {};
      const da = r.datos_antes ?? {};
      const codigo = String(ds.perfilCodigo ?? ds.codigoPerfil ?? ds.codigo ?? da.codigo ?? ds.accion ?? '');
      const resumen = `${r.operacion} en ${r.tabla}${codigo ? ` (${codigo})` : ''}`;
      return {
        idAuditoria: r.id_auditoria,
        correlationId: r.correlation_id,
        usuarioId: r.usuario_id,
        actorNombre: r.actor_nombre,
        ipOrigen: r.ip_origen,
        esquema: r.esquema,
        tabla: r.tabla,
        operacion: r.operacion,
        resumen,
        fechaHora: r.fecha_hora,
        datosAntes: r.datos_antes,
        datosDespues: r.datos_despues,
      };
    });
  }
}
