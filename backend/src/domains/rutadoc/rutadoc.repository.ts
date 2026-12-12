import type { Pool, PoolClient } from 'pg';
import type { EstadoRutaDoc } from './rutadoc.fsm.js';
import type { AlcanceBandejaRutaDoc, ContadoresRutaDoc, ExpedienteDetalle, ExpedienteResumen, FiltrosRutaDoc, PosicionCursor, ResolucionInfoRutaDoc, SlaResumenRutaDoc, UltimoMovimiento } from './rutadoc.types.js';
import { calcularSla, RepositorioSlaRutaDoc } from './sla.service.js';
import { calendarioLaboralPredeterminadoRutaDoc } from './sla.calendario.js';

interface FilaBandeja {
  id_expediente: string;
  cut: string;
  asunto: string;
  fecha_radicacion: Date;
  fecha_ingreso?: Date | string | null;
  estado_actual: EstadoRutaDoc;
  area_actual_id: string | null;
  area_actual_nombre?: string | null;
  solicitante_nombre?: string | null;
  total_folios?: number | null;
  cantidad_documentos?: number | null;
  tipo_tramite_plazo_dias?: number | null;
  habilitado?: boolean | null;
  estado_pago?: string | null;
  requiere_pago?: boolean | null;
  fecha_habilitacion?: Date | string | null;
  fecha_inicio_computo?: Date | string | null;
  fecha_confirmacion_pago?: Date | string | null;
  dias_habiles_restantes?: number | null;
  hab_actualizado_en?: Date | string | null;
}

interface FilaBandejaConContadores {
  elementos: Array<Omit<FilaBandeja, 'fecha_radicacion'> & { fecha_radicacion: string }>;
  contadores: ContadoresRutaDoc;
}

interface FilaDetalle extends FilaBandeja {
  solicitante_id: string | null;
  solicitante_documento?: string | null;
  id_movimiento: string | null;
  evento: string | null;
  fecha_hora: Date | null;
  usuario_operador_id: string | null;
  usuario_operador_nombre?: string | null;
}

export interface RepositorioRutaDoc {
  listar(filtros: FiltrosRutaDoc, estados: readonly EstadoRutaDoc[], posicion: PosicionCursor | null,
    alcance: AlcanceBandejaRutaDoc): Promise<{
    elementos: ExpedienteResumen[];
    porEstado: Partial<Record<EstadoRutaDoc, number>>;
    porPestana?: ContadoresRutaDoc;
  }>;
  obtener(idExpediente: string): Promise<ExpedienteDetalle | null>;
}

/** Lectura del DDL ejecutable 05: UUID, CUT y fecha_radicacion. */
const BASE = `
  FROM sigd_tra.expediente e
  LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
  LEFT JOIN sigd_rut.estado_actual_expediente ultimo
    ON ultimo.expediente_id = e.expediente_id
  LEFT JOIN sigd_doc.expediente recibido
    ON recibido.expediente_id = e.expediente_id
   AND recibido.codigo_expediente = e.codigo_expediente
  LEFT JOIN (
    SELECT DISTINCT ON (expediente_id)
           expediente_id, canal_ingreso, anulado, asunto, fecha_ingreso
      FROM sigd_tra.asiento_registro
     WHERE anulado = FALSE
     ORDER BY expediente_id, numero_registro ASC
  ) ar ON ar.expediente_id = e.expediente_id
  LEFT JOIN sigd_tra.expediente_habilitacion hab ON hab.expediente_id = e.expediente_id`;

// Physical reception is distinct from the projected legal start of deadlines.
// No fallback to now(), a placeholder, or the legal date for missing receipts.
const FECHA_INGRESO_SQL = 'COALESCE(ar.fecha_ingreso, recibido.fecha_registro)';

const AREA_EFECTIVA_SQL = `
  CASE
    WHEN ultimo.expediente_id IS NOT NULL THEN NULLIF(ultimo.area_actual_id, '')
    WHEN ar.canal_ingreso IN ('MESA_PRESENCIAL', 'MESA_VIRTUAL')
      THEN (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP')
    ELSE NULL
  END`;

const COLUMNAS_CONTEO = `
  count(*) FILTER (WHERE ultimo.estado_nuevo IS NULL OR ultimo.estado_nuevo = 'REGISTRADO')::integer AS "REGISTRADO",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'RECEPCIONADO')::integer AS "RECEPCIONADO",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'EN_CALIFICACION')::integer AS "EN_CALIFICACION",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'DERIVADO')::integer AS "DERIVADO",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'EN_REVISION')::integer AS "EN_REVISION",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'OBSERVADO')::integer AS "OBSERVADO",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'SUBSANADO')::integer AS "SUBSANADO",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'EN_FIRMA')::integer AS "EN_FIRMA",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'ATENDIDO')::integer AS "ATENDIDO",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'RESUELTO')::integer AS "RESUELTO",
  count(*) FILTER (WHERE ultimo.estado_nuevo = 'ARCHIVADO')::integer AS "ARCHIVADO"`;

export function construirConsultasRutaDoc(excluirLimpiezaAcademica: boolean) {
  const filtroTestCleanup = excluirLimpiezaAcademica
    ? `
    AND NOT EXISTS (
      SELECT 1 FROM sigd_tra.asiento_registro ar_tc
       WHERE ar_tc.expediente_id = e.expediente_id
         AND ar_tc.anulado = TRUE
         AND ar_tc.motivo_anulacion = 'TEST_CLEANUP'
    )`
    : '';

  const filtros = `
  WHERE ($1::text IS NULL OR position(lower($1::text) in lower(e.codigo_expediente || ' ' || COALESCE(t.asunto, ar.asunto, ''))) > 0)${filtroTestCleanup}
    AND (($2::text IS NULL OR (${AREA_EFECTIVA_SQL}) = $2::text)
      OR EXISTS (
        SELECT 1 FROM sigd_tra.disponibilidad_tramite dt
         WHERE dt.expediente_id = e.expediente_id
           AND dt.area_responsable_id::text = $2::text
      )
      OR (
        $2::text = (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'CI' AND vigente = TRUE LIMIT 1)
        AND EXISTS (
          SELECT 1 FROM sigd_doc.expediente de_ci
          JOIN sigd_doc.tipo_tramite_tupa tt_ci ON tt_ci.tipo_tramite_id = de_ci.tipo_tramite_id
           WHERE de_ci.expediente_id = e.expediente_id
             AND tt_ci.codigo IN ('SUZ26-006', 'SUZ26-007', 'SUZ26-008', 'SUZ26-009')
        )
      )
      OR (
        $2::text = (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'AC' AND vigente = TRUE LIMIT 1)
        AND COALESCE(ultimo.estado_nuevo, e.estado) IN ('RESUELTO', 'ARCHIVADO')
      )
    )
    AND ($3::date IS NULL OR ${FECHA_INGRESO_SQL} >= ($3::date::timestamp AT TIME ZONE 'America/Lima'))
    AND ($4::date IS NULL OR ${FECHA_INGRESO_SQL} < (($4::date + 1)::timestamp AT TIME ZONE 'America/Lima'))
    AND ($5::boolean OR e.solicitante_id = $6::uuid)`;

  const listarSql = `
  SELECT e.expediente_id::text AS id_expediente, e.codigo_expediente AS cut,
         COALESCE(t.asunto, ar.asunto, '') AS asunto, e.fecha_radicacion,
         ${FECHA_INGRESO_SQL} AS fecha_ingreso,
         COALESCE(ultimo.estado_nuevo, 'REGISTRADO') AS estado_actual,
         (${AREA_EFECTIVA_SQL}) AS area_actual_id,
         area_act.nombre AS area_actual_nombre,
         COALESCE(
           NULLIF(TRIM(pn_sol.nombre_completo), ''),
           NULLIF(TRIM(COALESCE(pn_sol.nombres, '') || ' ' || COALESCE(pn_sol.apellidos, '')), ''),
           NULLIF(TRIM(pj_sol.razon_social), '')
         ) AS solicitante_nombre,
         COALESCE(fol_res.cantidad_documentos, 0)::integer AS cantidad_documentos,
         COALESCE(fol_res.total_folios, 0)::integer AS total_folios,
         tt_list.plazo_dias::integer AS tipo_tramite_plazo_dias,
         hab.habilitado, hab.estado_pago, hab.requiere_pago, hab.fecha_habilitacion,
         hab.fecha_inicio_computo, hab.fecha_confirmacion_pago,
         hab.dias_habiles_regla AS dias_habiles_restantes, hab.actualizado_en AS hab_actualizado_en
  ${BASE}
  LEFT JOIN sigd_org.area area_act ON area_act.area_id::text = (${AREA_EFECTIVA_SQL})
  LEFT JOIN sigd_auth.persona_natural pn_sol ON pn_sol.id_persona = e.solicitante_id
  LEFT JOIN sigd_auth.persona_juridica pj_sol ON pj_sol.id_persona = e.solicitante_id
  LEFT JOIN sigd_doc.tipo_tramite_tupa tt_list ON tt_list.tipo_tramite_id = recibido.tipo_tramite_id
  LEFT JOIN LATERAL (
    SELECT count(DISTINCT f.id_documento)::integer AS cantidad_documentos,
           COALESCE(sum(f.folio_fin - f.folio_inicio + 1), 0)::integer AS total_folios
      FROM sigd_tra.expediente_documento_folio f
     WHERE f.expediente_id = e.expediente_id
  ) fol_res ON TRUE
  ${filtros}
    AND COALESCE(ultimo.estado_nuevo, 'REGISTRADO') = ANY($7::text[])
    AND ($8::timestamptz IS NULL OR
         (e.fecha_radicacion, e.expediente_id) < ($8::timestamptz, $9::uuid))
  ORDER BY e.fecha_radicacion DESC, e.expediente_id DESC
  LIMIT $10`;

  const contadoresSql = `SELECT ${COLUMNAS_CONTEO} ${BASE} ${filtros}`;

  const contadoresSinTerminoSql = `
  SELECT ${COLUMNAS_CONTEO}
  FROM sigd_tra.expediente e
  LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
  LEFT JOIN sigd_doc.expediente recibido
    ON recibido.expediente_id = e.expediente_id
   AND recibido.codigo_expediente = e.codigo_expediente
  LEFT JOIN (
    SELECT DISTINCT ON (expediente_id)
           expediente_id, canal_ingreso, anulado, fecha_ingreso
      FROM sigd_tra.asiento_registro
     WHERE anulado = FALSE
     ORDER BY expediente_id, numero_registro ASC
  ) ar ON ar.expediente_id = e.expediente_id
  WHERE $1::text IS NULL${filtroTestCleanup}
    AND (($2::text IS NULL OR (${AREA_EFECTIVA_SQL}) = $2::text)
      OR EXISTS (
        SELECT 1 FROM sigd_tra.disponibilidad_tramite dt
         WHERE dt.expediente_id = e.expediente_id
           AND dt.area_responsable_id::text = $2::text
      )
      OR (
        $2::text = (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'CI' AND vigente = TRUE LIMIT 1)
        AND EXISTS (
          SELECT 1 FROM sigd_doc.expediente de_ci
          JOIN sigd_doc.tipo_tramite_tupa tt_ci ON tt_ci.tipo_tramite_id = de_ci.tipo_tramite_id
           WHERE de_ci.expediente_id = e.expediente_id
             AND tt_ci.codigo IN ('SUZ26-006', 'SUZ26-007', 'SUZ26-008', 'SUZ26-009')
        )
      )
      OR (
        $2::text = (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'AC' AND vigente = TRUE LIMIT 1)
        AND COALESCE(ultimo.estado_nuevo, e.estado) IN ('RESUELTO', 'ARCHIVADO')
      )
    )
    AND ($3::date IS NULL OR ${FECHA_INGRESO_SQL} >= ($3::date::timestamp AT TIME ZONE 'America/Lima'))
    AND ($4::date IS NULL OR ${FECHA_INGRESO_SQL} < (($4::date + 1)::timestamp AT TIME ZONE 'America/Lima'))
    AND ($5::boolean OR e.solicitante_id = $6::uuid)`;

  const filtroTriggerCleanup = excluirLimpiezaAcademica
    ? ` AND NOT EXISTS (
           SELECT 1 FROM sigd_tra.asiento_registro ar_tc
            WHERE ar_tc.anulado = TRUE
              AND ar_tc.motivo_anulacion = 'TEST_CLEANUP'
         )`
    : '';

  const bandejaLocalSql = `
  WITH elementos AS MATERIALIZED (${listarSql})
  SELECT COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.fecha_radicacion DESC,
                        p.id_expediente::uuid DESC) FROM elementos p), '[]'::jsonb) AS elementos,
         CASE WHEN $5::boolean AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_trigger
            WHERE tgrelid = to_regclass('sigd_tra.expediente')
              AND tgname = 'tr_rutadoc_contador_expediente'
              AND tgenabled IN ('O', 'A')
         ) AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_trigger
            WHERE tgrelid = to_regclass('sigd_rut.estado_actual_expediente')
              AND tgname = 'tr_contador_pestana_local'
              AND tgenabled IN ('O', 'A')
         )${filtroTriggerCleanup} THEN (SELECT jsonb_object_agg(pestana, cantidad::integer)
                   FROM sigd_rut.contador_pestana_local)
           ELSE (SELECT jsonb_build_object(
             'PENDIENTES', q."REGISTRADO" + q."RECEPCIONADO" + q."EN_CALIFICACION",
             'EN_TRAMITE', q."EN_REVISION" + q."OBSERVADO" + q."SUBSANADO",
             'DERIVADOS', q."DERIVADO", 'POR_FIRMAR', q."EN_FIRMA",
             'ATENDIDOS', q."RESUELTO" + COALESCE(q."ATENDIDO", 0), 'ARCHIVADOS', q."ARCHIVADO")
             FROM (${contadoresSinTerminoSql}) q)
         END AS contadores`;

  return { listarSql, contadoresSql, contadoresSinTerminoSql, bandejaLocalSql };
}

const SQL_RUTADOC_ACADEMICO = construirConsultasRutaDoc(true);
const SQL_RUTADOC_OFICIAL = construirConsultasRutaDoc(false);

export const SQL_LISTAR_RUTADOC = SQL_RUTADOC_ACADEMICO.listarSql;
export const SQL_CONTADORES_RUTADOC = SQL_RUTADOC_ACADEMICO.contadoresSql;

/** Seis contadores exactos mantenidos por triggers transaccionales en ambos
 * lados del contrato expediente/proyección. La lectura no toca las tablas base.
 */
export const SQL_CONTADORES_LOCALES_RUTADOC = `
  SELECT pestana, cantidad::integer AS total
  FROM sigd_rut.contador_pestana_local`;

export const SQL_CONTADORES_SIN_TERMINO_RUTADOC = SQL_RUTADOC_ACADEMICO.contadoresSinTerminoSql;

/** Una sentencia da snapshot único a la página y a las seis filas transaccionales. */
export const SQL_BANDEJA_LOCAL_RUTADOC = SQL_RUTADOC_ACADEMICO.bandejaLocalSql;

function mapearResumen(fila: FilaBandeja): ExpedienteResumen {
  const pagoVerificado = fila.estado_pago === 'VERIFICADO' || fila.estado_pago === 'PAGADO';
  const estadoPago = pagoVerificado ? 'PAGADO' : (fila.estado_pago ?? (fila.requiere_pago ? 'PENDIENTE' : 'NO_REQUIERE'));
  return {
    idExpediente: fila.id_expediente,
    cut: fila.cut,
    asunto: fila.asunto,
    fechaRadicacion: new Date(fila.fecha_radicacion).toISOString(),
    fechaIngreso: fila.fecha_ingreso == null ? null : new Date(fila.fecha_ingreso).toISOString(),
    estadoActual: fila.estado_actual,
    areaActualId: fila.area_actual_id,
    ...(fila.area_actual_nombre !== undefined ? { areaActualNombre: fila.area_actual_nombre } : {}),
    ...(fila.solicitante_nombre !== undefined ? { solicitanteNombre: fila.solicitante_nombre } : {}),
    ...(fila.total_folios !== undefined ? { totalFolios: fila.total_folios } : {}),
    ...(fila.cantidad_documentos !== undefined ? { cantidadDocumentos: fila.cantidad_documentos } : {}),
    ...(fila.tipo_tramite_plazo_dias !== undefined ? { tipoTramitePlazoDias: fila.tipo_tramite_plazo_dias } : {}),
    habilitacionInfo: fila.habilitado !== undefined && fila.habilitado !== null ? {
      habilitado: Boolean(fila.habilitado),
      requierePago: Boolean(fila.requiere_pago ?? (fila.estado_pago && fila.estado_pago !== 'NO_REQUIERE')),
      estadoPago,
      pagoVerificado,
      fechaHabilitacion: fila.fecha_habilitacion ? new Date(fila.fecha_habilitacion).toISOString() : null,
      fechaInicioComputo: fila.fecha_inicio_computo ? new Date(fila.fecha_inicio_computo).toISOString() : null,
      fechaConfirmacionPago: fila.fecha_confirmacion_pago ? new Date(fila.fecha_confirmacion_pago).toISOString() : null,
      diasHabilesRestantes: fila.dias_habiles_restantes ?? 0,
      computoRealizadoEn: fila.hab_actualizado_en ? new Date(fila.hab_actualizado_en).toISOString() : new Date().toISOString(),
    } : null,
  };
}

export class RepositorioPostgresRutaDoc implements RepositorioRutaDoc {
  constructor(private readonly pool: Pool) {}

  async listar(filtros: FiltrosRutaDoc, estados: readonly EstadoRutaDoc[], posicion: PosicionCursor | null,
    alcance: AlcanceBandejaRutaDoc) {
    const exentoSolicitante = alcance.accesoGlobal || Boolean(alcance.esOperadorArea && filtros.areaId);
    const comunes = [filtros.terminoBusqueda ?? null, filtros.areaId ?? null,
      filtros.fechaDesde ?? null, filtros.fechaHasta ?? null, exentoSolicitante, alcance.solicitanteId];
    const parametros = [...comunes, [...estados], posicion?.fechaRadicacion ?? null,
      posicion?.idExpediente ?? null, filtros.limite + 1];
    const consultas = process.env.SIGD_ENTORNO_OFICIAL === 'true' ? SQL_RUTADOC_OFICIAL : SQL_RUTADOC_ACADEMICO;
    const sinFiltros = !filtros.terminoBusqueda && !filtros.areaId &&
      !filtros.fechaDesde && !filtros.fechaHasta;
    if (sinFiltros) {
      const consulta = await this.pool.query<FilaBandejaConContadores>(consultas.bandejaLocalSql, parametros);
      const fila = consulta.rows[0];
      return { elementos: fila.elementos.map((elemento) => mapearResumen({
        ...elemento, fecha_radicacion: new Date(elemento.fecha_radicacion),
      })), porEstado: {}, porPestana: fila.contadores };
    }
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const listado = await cliente.query<FilaBandeja>(consultas.listarSql, parametros);
      const conteos = await cliente.query<Partial<Record<EstadoRutaDoc, number>>>(
        filtros.terminoBusqueda ? consultas.contadoresSql : consultas.contadoresSinTerminoSql, comunes);
      await cliente.query('COMMIT');
      return {
        elementos: listado.rows.map(mapearResumen),
        porEstado: conteos.rows[0] ?? {},
      };
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  async obtener(idExpediente: string): Promise<ExpedienteDetalle | null> {
    const fila = await this.pool.query<FilaDetalle>(`
      SELECT e.expediente_id::text AS id_expediente, e.codigo_expediente AS cut,
             COALESCE(t.asunto, ar.asunto, '') AS asunto, e.fecha_radicacion,
             ${FECHA_INGRESO_SQL} AS fecha_ingreso,
             COALESCE(ultimo.estado_nuevo, 'REGISTRADO') AS estado_actual,
             (${AREA_EFECTIVA_SQL}) AS area_actual_id,
             area_act.nombre AS area_actual_nombre,
             e.solicitante_id::text,
             COALESCE(
               NULLIF(TRIM(pn_sol.nombre_completo), ''),
               NULLIF(TRIM(COALESCE(pn_sol.nombres, '') || ' ' || COALESCE(pn_sol.apellidos, '')), ''),
               NULLIF(TRIM(pj_sol.razon_social), '')
             ) AS solicitante_nombre,
             per_sol.id_documento AS solicitante_documento,
             documentado.id_movimiento::text, documentado.evento, documentado.fecha_hora,
             documentado.usuario_operador_id::text,
             COALESCE(
               NULLIF(TRIM(pn_op.nombre_completo), ''),
               NULLIF(TRIM(COALESCE(pn_op.nombres, '') || ' ' || COALESCE(pn_op.apellidos, '')), ''),
               CASE
                 WHEN cu_op.usuario IS NOT NULL THEN 'Cuenta ' || cu_op.usuario
                 WHEN documentado.usuario_operador_id IS NOT NULL THEN 'Operador histórico #' || documentado.usuario_operador_id::text
                 ELSE NULL
               END
             ) AS usuario_operador_nombre
      ${BASE}
      LEFT JOIN sigd_org.area area_act ON area_act.area_id::text = (${AREA_EFECTIVA_SQL})
      LEFT JOIN sigd_auth.persona per_sol ON per_sol.id_persona = e.solicitante_id
      LEFT JOIN sigd_auth.persona_natural pn_sol ON pn_sol.id_persona = e.solicitante_id
      LEFT JOIN sigd_auth.persona_juridica pj_sol ON pj_sol.id_persona = e.solicitante_id
      LEFT JOIN sigd_rut.movimiento_tramite documentado
        ON documentado.expediente_id = e.expediente_id
       AND documentado.id_movimiento = ultimo.id_movimiento
       AND documentado.secuencia = ultimo.secuencia AND documentado.estado_nuevo = ultimo.estado_nuevo
      LEFT JOIN sigd_auth.operador_identidad oi_op ON oi_op.operador_id = documentado.usuario_operador_id
      LEFT JOIN sigd_auth.cuenta_usuario cu_op ON cu_op.id_usuario = COALESCE(
        CASE WHEN (documentado.datos->>'usuarioActorUuid') ~ '^[0-9a-fA-F-]{36}$'
             THEN (documentado.datos->>'usuarioActorUuid')::uuid ELSE NULL END,
        oi_op.id_usuario
      )
      LEFT JOIN sigd_auth.persona_natural pn_op ON pn_op.id_persona = cu_op.id_persona
      WHERE e.expediente_id = $1::uuid`, [idExpediente]);
    if (fila.rowCount === 0) return null;

    const dato = fila.rows[0];
    let resumenDocumentos: ExpedienteDetalle['resumenDocumentos'] = null;
    let documentos: NonNullable<ExpedienteDetalle['documentos']> = [];
    const existeFoliacion = await this.pool.query<{ existe: string | null }>(
      `SELECT to_regclass('sigd_tra.expediente_documento_folio')::text AS existe`);
    if (existeFoliacion.rows[0].existe) {
      const folios = await this.pool.query<{ cantidad: number; total: number }>(`
        SELECT count(DISTINCT id_documento)::integer AS cantidad,
               COALESCE(sum(folio_fin - folio_inicio + 1), 0)::integer AS total
          FROM sigd_tra.expediente_documento_folio
         WHERE expediente_id = $1::uuid`, [idExpediente]);
      resumenDocumentos = {
        cantidadDocumentos: folios.rows[0].cantidad,
        totalFolios: folios.rows[0].total,
      };
      const adjuntos = await this.pool.query<{
        id_documento: string; nombre: string; mime_type: string; folio_inicio: number; folio_fin: number; tiene_firma_digital: boolean;
        desglosado: boolean;
      }>(`
        SELECT f.id_documento::text, a.nombre_archivo AS nombre, a.mime_type,
               f.folio_inicio, f.folio_fin,
               EXISTS (
                 SELECT 1 FROM sigd_doc.firma_digital_documento fd
                  WHERE fd.documento_id = a.documento_adjunto_id
                    AND fd.estado = 'FIRMADO_DIGITALMENTE'
               ) AS tiene_firma_digital,
               COALESCE(a.desglosado, FALSE) AS desglosado
          FROM sigd_tra.expediente_documento_folio f
          JOIN sigd_doc.documento_adjunto a
            ON a.documento_adjunto_id = f.id_documento AND a.expediente_id = f.expediente_id
         WHERE f.expediente_id = $1::uuid
         ORDER BY f.folio_inicio ASC`, [idExpediente]);
      documentos = adjuntos.rows.map((adjunto) => ({
        idDocumento: adjunto.id_documento, nombre: adjunto.nombre,
        mimeType: adjunto.mime_type, folioInicio: adjunto.folio_inicio, folioFin: adjunto.folio_fin,
        tieneFirmaDigital: Boolean(adjunto.tiene_firma_digital),
        desglosado: Boolean(adjunto.desglosado),
      }));
    }

    let acumulacionInfo: ExpedienteDetalle['acumulacionInfo'] = null;
    const existeAcumulacion = await this.pool.query<{ existe: string | null }>(
      "SELECT to_regclass('sigd_tra.expediente_acumulacion')::text AS existe",
    );
    if (existeAcumulacion.rows[0]?.existe) {
      const infoAcumulacion = await this.pool.query<{
        id_acumulacion: string;
        expediente_principal_id: string;
        principal_codigo: string;
        expediente_accesorio_id: string;
        accesorio_codigo: string;
        acto_resolutivo: string;
        fecha_acumulacion: Date;
        rol: 'PRINCIPAL' | 'ACCESORIO';
      }>(`
        SELECT a.id_acumulacion::text,
               a.expediente_principal::text AS expediente_principal_id,
               ep.codigo_expediente AS principal_codigo,
               a.expediente_accesorio::text AS expediente_accesorio_id,
               ea.codigo_expediente AS accesorio_codigo,
               a.acto_resolutivo,
               a.fecha_acumulacion,
               CASE WHEN a.expediente_principal = $1::uuid THEN 'PRINCIPAL' ELSE 'ACCESORIO' END AS rol
          FROM sigd_tra.expediente_acumulacion a
          JOIN sigd_tra.expediente ep ON ep.expediente_id = a.expediente_principal
          JOIN sigd_tra.expediente ea ON ea.expediente_id = a.expediente_accesorio
         WHERE (a.expediente_principal = $1::uuid OR a.expediente_accesorio = $1::uuid)
           AND a.estado = 'ACUMULADO'
         ORDER BY a.fecha_acumulacion DESC
         LIMIT 1`, [idExpediente]);

      const acumulacionFila = infoAcumulacion.rows[0];
      if (acumulacionFila) {
        acumulacionInfo = {
          idAcumulacion: acumulacionFila.id_acumulacion,
          esAccesorio: acumulacionFila.rol === 'ACCESORIO',
          esPrincipal: acumulacionFila.rol === 'PRINCIPAL',
          expedientePrincipalId: acumulacionFila.expediente_principal_id,
          expedientePrincipalCodigo: acumulacionFila.principal_codigo,
          expedienteAccesorioId: acumulacionFila.expediente_accesorio_id,
          expedienteAccesorioCodigo: acumulacionFila.accesorio_codigo,
          actoResolutivo: acumulacionFila.acto_resolutivo,
          fechaAcumulacion: acumulacionFila.fecha_acumulacion.toISOString(),
        };
      }
    }

    let resolucionInfo: ResolucionInfoRutaDoc | null = null;
    const existeResolucion = await this.pool.query<{ existe: string | null }>(
      "SELECT to_regclass('sigd_doc.resolucion')::text AS existe",
    );
    if (existeResolucion.rows[0]?.existe) {
      const resResolucion = await this.pool.query<{
        resolucion_id: string;
        expediente_id: string;
        numero_borrador: string;
        numero_resolucion: string | null;
        tipo_resolucion: string;
        asunto: string;
        estado: string;
        fecha_proyeccion: string;
        firmado_por: string | null;
        firmante_nombre: string | null;
        firmado_en: Date | null;
        cvd: string | null;
        hash_pades: string | null;
        documento_adjunto_id: string | null;
      }>(`
        SELECT r.resolucion_id::text,
               r.expediente_id::text,
               r.numero_borrador,
               r.numero_resolucion,
               r.tipo_resolucion,
               r.asunto,
               r.estado,
               r.fecha_proyeccion::text,
               r.firmado_por::text,
               COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), cu.usuario, fd.firmante) AS firmante_nombre,
               r.firmado_en,
               fd.cvd,
               COALESCE(r.hash_pades, fd.sha256_firmado) AS hash_pades,
               adj.documento_adjunto_id::text
          FROM sigd_doc.resolucion r
          LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = r.firmado_por
          LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          LEFT JOIN sigd_doc.documento_adjunto adj
            ON adj.expediente_id = r.expediente_id
           AND (
             (r.numero_resolucion IS NOT NULL AND adj.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf'))
             OR adj.s3_key = ('resoluciones/' || r.numero_borrador || '.pdf')
             OR adj.mime_type = 'application/pdf'
           )
          LEFT JOIN sigd_doc.firma_digital_documento fd
            ON fd.documento_id = adj.documento_adjunto_id
           AND fd.estado = 'FIRMADO_DIGITALMENTE'
         WHERE r.expediente_id = $1::uuid
         ORDER BY r.creado_en DESC
         LIMIT 1`, [idExpediente]);

      if (resResolucion.rows.length > 0) {
        const row = resResolucion.rows[0];
        const numeroVigente =
          row.numero_resolucion && ['EN_FIRMA', 'FIRMADA'].includes((row.estado ?? '').toUpperCase())
            ? row.numero_resolucion
            : row.numero_borrador;
        resolucionInfo = {
          resolucionId: row.resolucion_id,
          expedienteId: row.expediente_id,
          numeroBorrador: numeroVigente,
          numeroResolucion: row.numero_resolucion,
          tipoResolucion: row.tipo_resolucion,
          asunto: row.asunto,
          estado: row.estado,
          fechaProyeccion: row.fecha_proyeccion,
          firmadoPor: row.firmado_por,
          firmanteNombre: row.firmante_nombre,
          firmadoEn: row.firmado_en ? row.firmado_en.toISOString() : null,
          cvd: row.cvd,
          hashPades: row.hash_pades,
          documentoAdjuntoId: row.documento_adjunto_id,
        };
      }
    }

    let certificadoInglesInfo: ExpedienteDetalle['certificadoInglesInfo'] = null;
    let tipoTramiteCodigo: string | null = null;
    let tipoTramiteDenominacion: string | null = null;
    let tipoTramitePlazoDias: number | null = null;

    const existeTupa = await this.pool.query<{ existe: string | null }>(
      "SELECT to_regclass('sigd_doc.tipo_tramite_tupa')::text AS existe",
    );
    if (existeTupa.rows[0]?.existe) {
      const procTupaRes = await this.pool.query<{ codigo: string; denominacion: string; plazo_dias: number | null }>(
        `SELECT tt.codigo, tt.denominacion, tt.plazo_dias::integer AS plazo_dias
           FROM sigd_doc.expediente doc_exp
           JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = doc_exp.tipo_tramite_id
          WHERE doc_exp.expediente_id = $1::uuid
          LIMIT 1`,
        [idExpediente],
      );
      if (procTupaRes.rows[0]) {
        tipoTramiteCodigo = procTupaRes.rows[0].codigo;
        tipoTramiteDenominacion = procTupaRes.rows[0].denominacion;
        tipoTramitePlazoDias = procTupaRes.rows[0].plazo_dias;
      }
    }

    const existeCertIngles = await this.pool.query<{ existe: string | null }>(
      "SELECT to_regclass('sigd_doc.certificado_ingles')::text AS existe",
    );
    if (existeCertIngles.rows[0]?.existe) {
      const certRes = await this.pool.query<{
        certificado_id: string;
        numero_borrador: string;
        numero_certificado: string | null;
        estado: string;
        titular_nombre: string;
        nivel_estudios: string;
        horas_academicas: number;
        promedio_final: string;
        numero_acta: string;
        fecha_proyeccion: string;
        firmante_nombre: string | null;
        firmado_en: Date | null;
        cvd: string | null;
        hash_pades: string | null;
        documento_adjunto_id: string | null;
      }>(`
        SELECT c.certificado_id::text, c.numero_borrador, c.numero_certificado, c.estado,
               c.titular_nombre, c.nivel_estudios, c.horas_academicas, c.promedio_final::text,
               c.numero_acta, c.fecha_proyeccion::text,
               COALESCE(pn.nombre_completo, cu.usuario, fd.firmante) AS firmante_nombre,
               c.firmado_en, fd.cvd, COALESCE(c.hash_pades, fd.sha256_firmado) AS hash_pades,
               c.documento_adjunto_id::text
          FROM sigd_doc.certificado_ingles c
          LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = c.firmado_por
          LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          LEFT JOIN sigd_doc.firma_digital_documento fd
            ON fd.documento_id = c.documento_adjunto_id AND fd.estado = 'FIRMADO_DIGITALMENTE'
         WHERE c.expediente_id = $1::uuid AND c.estado <> 'ANULADO'
         ORDER BY c.creado_en DESC
         LIMIT 1`, [idExpediente]);

      if (certRes.rows[0]) {
        const c = certRes.rows[0];
        certificadoInglesInfo = {
          certificadoId: c.certificado_id,
          numeroBorrador: c.numero_borrador,
          numeroCertificado: c.numero_certificado,
          estado: c.estado,
          titularNombre: c.titular_nombre,
          nivelEstudios: c.nivel_estudios,
          horasAcademicas: c.horas_academicas,
          promedioFinal: Number(c.promedio_final),
          numeroActa: c.numero_acta,
          fechaProyeccion: c.fecha_proyeccion,
          firmanteNombre: c.firmante_nombre,
          firmadoEn: c.firmado_en ? c.firmado_en.toISOString() : null,
          cvd: c.cvd,
          hashPades: c.hash_pades,
          documentoAdjuntoId: c.documento_adjunto_id,
        };
      }
    }

    let ordenPagoInfo: ExpedienteDetalle['ordenPagoInfo'] = null;
    const existeTes = await this.pool.query<{ existe: string | null }>(
      "SELECT to_regclass('sigd_tes.aplicacion_pago')::text AS existe",
    );
    if (existeTes.rows[0]?.existe) {
      const pagoRes = await this.pool.query<{
        orden_id: string;
        numero_orden: string;
        importe: number;
        concepto: string;
        tiene_pago: boolean;
        pago_verificado: boolean;
        recibo_numero: string | null;
        fecha_pago: Date | null;
      }>(`
        SELECT o.id::text AS orden_id,
               o.codigo AS numero_orden,
               o.importe::float AS importe,
               o.concepto,
               EXISTS(SELECT 1 FROM sigd_tes.pago p WHERE p.orden_id = o.id) AS tiene_pago,
               EXISTS(
                 SELECT 1 FROM sigd_tes.pago p
                  WHERE p.orden_id = o.id
                    AND p.estado = 'VERIFICADO'
                    AND NOT EXISTS(SELECT 1 FROM sigd_tes.devolucion d WHERE d.pago_id = p.id AND d.estado <> 'RECHAZADA')
               ) AS pago_verificado,
               (SELECT p.numero_recibo::text FROM sigd_tes.pago p WHERE p.orden_id = o.id AND p.estado = 'VERIFICADO' ORDER BY p.fecha_operacion DESC LIMIT 1) AS recibo_numero,
               (SELECT p.fecha_operacion FROM sigd_tes.pago p WHERE p.orden_id = o.id AND p.estado = 'VERIFICADO' ORDER BY p.fecha_operacion DESC LIMIT 1) AS fecha_pago
          FROM sigd_tes.aplicacion_pago a
          JOIN sigd_tes.orden_pago o ON o.id = a.orden_id
         WHERE a.expediente_id = $1::uuid
         LIMIT 1
      `, [idExpediente]);
      if (pagoRes.rows[0]) {
        const row = pagoRes.rows[0];
        ordenPagoInfo = {
          ordenId: row.orden_id,
          numeroOrden: row.numero_orden,
          importe: row.importe,
          estadoOrden: row.pago_verificado ? 'PAGADO' : 'PENDIENTE',
          tienePago: Boolean(row.tiene_pago),
          pagoVerificado: Boolean(row.pago_verificado),
          reciboNumero: row.recibo_numero,
          pendienteVerificacion: row.importe > 0 && !row.pago_verificado,
          fechaPago: row.fecha_pago ? new Date(row.fecha_pago).toISOString() : null,
          comprobantePdfUrl: row.pago_verificado ? `/api/v1/tesoreria/pasarela/expedientes/${dato.cut}/comprobante/pdf` : null,
        };
      }
    }

    if (!ordenPagoInfo) {
      const existeRadicacionPub = await this.pool.query<{ existe: string | null }>(
        "SELECT to_regclass('sigd_tra.radicacion_publica')::text AS existe",
      );
      if (existeRadicacionPub.rows[0]?.existe) {
        const radPubRes = await this.pool.query<{ pendiente: boolean }>(`
          SELECT EXISTS(
            SELECT 1 FROM sigd_tra.radicacion_publica
             WHERE expediente_id = $1::uuid AND datos_declarados->>'estado_economico' = 'NO_VERIFICADO'
          ) AS pendiente
        `, [idExpediente]);
        if (radPubRes.rows[0]?.pendiente) {
          ordenPagoInfo = {
            ordenId: '',
            numeroOrden: 'DEMO-PENDIENTE',
            importe: 0,
            estadoOrden: 'PENDIENTE',
            tienePago: false,
            pagoVerificado: false,
            reciboNumero: null,
            pendienteVerificacion: true,
          };
        }
      }
    }

    let habilitacionInfo: ExpedienteDetalle['habilitacionInfo'] = null;
    const existeHab = await this.pool.query<{ existe: string | null }>(
      "SELECT to_regclass('sigd_tra.expediente_habilitacion')::text AS existe",
    );
    if (existeHab.rows[0]?.existe) {
      const habRes = await this.pool.query<{
        requiere_pago: boolean;
        estado_pago: string;
        fecha_confirmacion_pago: Date | null;
        fecha_inicio_computo: string | null;
        fecha_habilitacion: string | null;
        dias_habiles_regla: number;
        habilitado: boolean;
      }>(`
        SELECT requiere_pago,
               estado_pago,
               fecha_confirmacion_pago,
               to_char(fecha_inicio_computo, 'YYYY-MM-DD') AS fecha_inicio_computo,
               to_char(fecha_habilitacion, 'YYYY-MM-DD') AS fecha_habilitacion,
               dias_habiles_regla,
               habilitado
          FROM sigd_tra.expediente_habilitacion
         WHERE expediente_id = $1::uuid
         LIMIT 1
      `, [idExpediente]);

      if (habRes.rows[0]) {
        const h = habRes.rows[0];
        const pagoVerificado = h.estado_pago === 'PAGADO' || h.estado_pago === 'VERIFICADO';
        const nowIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
        const esCumplido = (!h.requiere_pago || pagoVerificado)
          ? true
          : (h.fecha_habilitacion ? nowIso >= h.fecha_habilitacion : Boolean(h.habilitado));
        const fechaHabilitacionEfectiva = h.fecha_habilitacion;
        let diasRestantes = 0;
        if (!esCumplido && fechaHabilitacionEfectiva) {
          const msDia = 24 * 3600 * 1000;
          const diffCalendario = Math.max(
            1,
            Math.ceil((Date.parse(`${fechaHabilitacionEfectiva}T00:00:00Z`) - Date.parse(`${nowIso}T00:00:00Z`)) / msDia),
          );
          diasRestantes = Math.min(15, diffCalendario);
        } else if (!esCumplido) {
          diasRestantes = Number(h.dias_habiles_regla ?? 15);
        }
        habilitacionInfo = {
          requierePago: h.requiere_pago,
          estadoPago: h.estado_pago,
          pagoVerificado,
          fechaConfirmacionPago: h.fecha_confirmacion_pago ? h.fecha_confirmacion_pago.toISOString() : null,
          fechaInicioComputo: h.fecha_inicio_computo,
          fechaHabilitacion: h.fecha_habilitacion,
          diasHabilesRestantes: diasRestantes,
          habilitado: esCumplido,
          mensaje: esCumplido
            ? 'Expediente habilitado para recepción formal por Mesa de Partes.'
            : `Pago pendiente en Tesorería (LPAG Art. 143: espera legal hasta ${h.fecha_habilitacion ?? 'cómputo de 15 días hábiles'}).`,
        };
      }
    }

    let sla: SlaResumenRutaDoc | null = null;
    try {
      const fechaInicioLima = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' })
        .format(new Date(dato.fecha_radicacion));
      const hoyLima = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' })
        .format(new Date());
      const fechaActualCalculo = hoyLima < fechaInicioLima ? fechaInicioLima : hoyLima;
      const finVentana = new Date(Date.parse(`${fechaInicioLima}T00:00:00.000Z`) + 150 * 86_400_000)
        .toISOString().slice(0, 10);
      const noLaborables = new Set(
        await calendarioLaboralPredeterminadoRutaDoc.obtenerDiasNoLaborables(fechaInicioLima, finVentana),
      );
      const intervalosSuspension = await new RepositorioSlaRutaDoc(this.pool)
        .obtenerIntervalosSuspension(idExpediente);
      const tienePlazoTupa = typeof tipoTramitePlazoDias === 'number' && tipoTramitePlazoDias > 0;
      const calc = calcularSla({
        fechaInicio: fechaInicioLima,
        fechaActual: fechaActualCalculo,
        diasHabilesLimite: tienePlazoTupa ? tipoTramitePlazoDias! : 30,
        diasNoLaborables: noLaborables,
        intervalosSuspension,
      });
      sla = {
        ...calc,
        suspendidoActualmente: Boolean(calc.suspendidoActualmente),
        plazoFuente: tienePlazoTupa ? 'TUPA' : 'REFERENCIAL_LPAG',
      };
    } catch {
      sla = null;
    }

    const ultimoMovimiento: UltimoMovimiento | null = dato.id_movimiento && dato.evento && dato.fecha_hora && dato.usuario_operador_id
      ? { idMovimiento: dato.id_movimiento, evento: dato.evento,
          estadoNuevo: dato.estado_actual, fechaHora: dato.fecha_hora.toISOString(),
          usuarioOperadorId: dato.usuario_operador_id,
          ...(dato.usuario_operador_nombre !== undefined ? { usuarioOperadorNombre: dato.usuario_operador_nombre } : {}) }
      : null;
    return {
      ...mapearResumen(dato), tipoTramiteCodigo, tipoTramiteDenominacion,
      ...(tipoTramitePlazoDias !== null ? { tipoTramitePlazoDias } : {}),
      solicitanteId: dato.solicitante_id,
      ...(dato.solicitante_nombre !== undefined ? { solicitanteNombre: dato.solicitante_nombre } : {}),
      ...(dato.solicitante_documento !== undefined ? { solicitanteDocumento: dato.solicitante_documento } : {}),
      resumenDocumentos, documentos, acumulacionInfo, resolucionInfo, certificadoInglesInfo, ordenPagoInfo, habilitacionInfo, ultimoMovimiento, sla,
    };
  }
}
