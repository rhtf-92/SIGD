import type { Pool, PoolClient } from 'pg';
import type { EstadoRutaDoc } from './rutadoc.fsm.js';
import { ESTADOS_POR_PESTANA, type AlcanceRutaDoc, type ContadoresRutaDoc, type DocumentoAdjuntoResumen, type ExpedienteDetalle, type ExpedienteResumen, type FiltrosRutaDoc, type PosicionCursor, type UltimoMovimiento } from './rutadoc.types.js';

function calcularContadoresPestana(porEstado: Partial<Record<EstadoRutaDoc, number>>): ContadoresRutaDoc {
  return Object.fromEntries(
    Object.entries(ESTADOS_POR_PESTANA).map(([pestana, estados]) => [
      pestana,
      estados.reduce((total, estado) => total + (porEstado[estado] ?? 0), 0),
    ]),
  ) as ContadoresRutaDoc;
}

interface FilaBandeja {
  id_expediente: string;
  cut: string;
  asunto: string;
  fecha_radicacion: Date;
  estado_actual: EstadoRutaDoc;
  area_actual_id: string | null;
  area_actual_nombre?: string | null;
  area_actual_codigo?: string | null;
  area_origen_id?: string | null;
  area_origen_nombre?: string | null;
  area_origen_codigo?: string | null;
  persona_asignada_id?: string | null;
  usuario_asignado_id?: string | null;
  usuario_asignado_nombre?: string | null;
  estado_entrega?: string | null;
  estado_entrega_detalle?: string | null;
  ultimo_motivo?: string | null;
}

interface FilaBandejaConContadores {
  elementos: Array<Omit<FilaBandeja, 'fecha_radicacion'> & { fecha_radicacion: string }>;
  contadores: ContadoresRutaDoc;
}

interface FilaDetalle extends FilaBandeja {
  solicitante_id: string | null;
  id_movimiento: string | null;
  evento: string | null;
  fecha_hora: Date | null;
  usuario_operador_id: string | null;
  ultimo_mov_area_destino_id?: string | null;
  ultimo_mov_area_destino_nombre?: string | null;
  fecha_ingreso?: Date | null;
  canal_ingreso?: string | null;
  numero_registro?: string | null;
  programa_estudio_id?: string | null;
  programa_estudio_codigo?: string | null;
  programa_estudio_nombre?: string | null;
  modalidad_entrega?: string | null;
  ultimo_mov_datos?: Record<string, unknown> | null;
  op_nombre_live?: string | null;
}

export interface RepositorioRutaDoc {
  listar(filtros: FiltrosRutaDoc, estados: readonly EstadoRutaDoc[], posicion: PosicionCursor | null): Promise<{
    elementos: ExpedienteResumen[];
    porEstado: Partial<Record<EstadoRutaDoc, number>>;
    porPestana?: ContadoresRutaDoc;
  }>;
  listarConAlcance?(
    filtros: FiltrosRutaDoc,
    estados: readonly EstadoRutaDoc[],
    posicion: PosicionCursor | null,
    alcance?: AlcanceRutaDoc,
  ): Promise<{
    elementos: ExpedienteResumen[];
    porEstado: Partial<Record<EstadoRutaDoc, number>>;
    porPestana?: ContadoresRutaDoc;
  }>;
  obtener(idExpediente: string): Promise<ExpedienteDetalle | null>;
  listarDocumentosAdjuntos?(idExpediente: string): Promise<DocumentoAdjuntoResumen[]>;
}

/** Lectura del DDL ejecutable 05: UUID, CUT y fecha_radicacion con enriquecimiento de área, origen y asignado. */
const BASE = `
  FROM sigd_tra.expediente e
  LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
  LEFT JOIN sigd_rut.estado_actual_expediente ultimo
    ON ultimo.expediente_id = e.expediente_id
  LEFT JOIN sigd_org.area a
    ON a.area_id::text = COALESCE(ultimo.area_actual_id, e.area_destino_id::text)
  LEFT JOIN LATERAL (
    SELECT m.datos->>'areaOrigenId' AS area_origen_id,
           COALESCE(m.datos->>'motivo', m.datos->>'proveido', m.datos->>'resultado_resumen', m.datos->>'detalle') AS ultimo_motivo
      FROM sigd_rut.movimiento_tramite m
     WHERE m.expediente_id = e.expediente_id
       AND m.id_movimiento = ultimo.id_movimiento
     LIMIT 1
  ) ult_mov ON TRUE
  LEFT JOIN sigd_org.area a_ori
    ON a_ori.area_id::text = ult_mov.area_origen_id
  LEFT JOIN LATERAL (
    SELECT ea.id_usuario, ea.id_persona
      FROM sigd_rut.expediente_asignacion ea
     WHERE ea.expediente_id = e.expediente_id AND ea.activo = true
     ORDER BY ea.asignado_en DESC
     LIMIT 1
  ) ea_act ON TRUE
  LEFT JOIN sigd_auth.cuenta_usuario cu_asig
    ON cu_asig.id_usuario = COALESCE(ultimo.usuario_asignado_id, ea_act.id_usuario)
  LEFT JOIN sigd_auth.persona_natural pn_asig
    ON pn_asig.id_persona = COALESCE(cu_asig.id_persona, ultimo.persona_asignada_id, ea_act.id_persona)`;

const AREA_CANONICA_EXPRESION = `COALESCE(ultimo.area_actual_id, e.area_destino_id::text)`;
const ESTADO_CANONICO_EXPEDIENTE = "COALESCE(ultimo.estado_nuevo, NULLIF(btrim(e.estado), ''), 'REGISTRADO')";

const FILTROS = `
  WHERE ($1::text IS NULL OR position(lower($1::text) in lower(e.codigo_expediente || ' ' || COALESCE(t.asunto, ''))) > 0)
    AND ($2::text IS NULL OR ${AREA_CANONICA_EXPRESION} = $2::text)
    AND ($3::date IS NULL OR e.fecha_radicacion >= ($3::date::timestamp AT TIME ZONE 'UTC'))
    AND ($4::date IS NULL OR e.fecha_radicacion < (($4::date + 1)::timestamp AT TIME ZONE 'UTC'))`;

export const SQL_LISTAR_RUTADOC = `
  SELECT e.expediente_id::text AS id_expediente, e.codigo_expediente AS cut,
         COALESCE(t.asunto, '') AS asunto, e.fecha_radicacion,
         ${ESTADO_CANONICO_EXPEDIENTE} AS estado_actual,
         ${AREA_CANONICA_EXPRESION} AS area_actual_id,
         a.nombre AS area_actual_nombre,
         a.codigo AS area_actual_codigo,
         ult_mov.area_origen_id,
         a_ori.nombre AS area_origen_nombre,
         a_ori.codigo AS area_origen_codigo,
         ult_mov.ultimo_motivo,
         COALESCE(ultimo.persona_asignada_id, ea_act.id_persona)::text AS persona_asignada_id,
         COALESCE(ultimo.usuario_asignado_id, ea_act.id_usuario)::text AS usuario_asignado_id,
         COALESCE(pn_asig.nombre_completo, cu_asig.usuario) AS usuario_asignado_nombre
  ${BASE} ${FILTROS}
    AND ${ESTADO_CANONICO_EXPEDIENTE} = ANY($5::text[])
    AND ($6::timestamptz IS NULL OR
         (e.fecha_radicacion, e.expediente_id) < ($6::timestamptz, $7::uuid))
  ORDER BY e.fecha_radicacion DESC, e.expediente_id DESC
  LIMIT $8`;

const COLUMNAS_CONTEO = `
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'REGISTRADO')::integer AS "REGISTRADO",
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'RECEPCIONADO')::integer AS "RECEPCIONADO",
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'EN_CALIFICACION')::integer AS "EN_CALIFICACION",
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'DERIVADO')::integer AS "DERIVADO",
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'EN_REVISION')::integer AS "EN_REVISION",
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'OBSERVADO')::integer AS "OBSERVADO",
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'SUBSANADO')::integer AS "SUBSANADO",
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'EN_FIRMA')::integer AS "EN_FIRMA",
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'RESUELTO')::integer AS "RESUELTO",
  count(*) FILTER (WHERE ${ESTADO_CANONICO_EXPEDIENTE} = 'ARCHIVADO')::integer AS "ARCHIVADO"`;

export const SQL_CONTADORES_RUTADOC = `SELECT ${COLUMNAS_CONTEO} ${BASE} ${FILTROS}`;

// Sin término no se necesita unir 50 000 filas de trámite sólo para contar.
export const SQL_CONTADORES_SIN_TERMINO_RUTADOC = `
  SELECT ${COLUMNAS_CONTEO}
  FROM sigd_tra.expediente e
  LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
  WHERE $1::text IS NULL
    AND ($2::text IS NULL OR COALESCE(ultimo.area_actual_id, e.area_destino_id::text) = $2::text)
    AND ($3::date IS NULL OR e.fecha_radicacion >= ($3::date::timestamp AT TIME ZONE 'UTC'))
    AND ($4::date IS NULL OR e.fecha_radicacion < (($4::date + 1)::timestamp AT TIME ZONE 'UTC'))`;

/** Seis contadores exactos mantenidos por triggers transaccionales en ambos
 * lados del contrato expediente/proyección. La lectura no toca las tablas base.
 */
export const SQL_CONTADORES_LOCALES_RUTADOC = `
  SELECT pestana, cantidad::integer AS total
  FROM sigd_rut.contador_pestana_local`;

/** Una sentencia da snapshot único a la página y a las seis filas transaccionales. */
export const SQL_BANDEJA_LOCAL_RUTADOC = `
  WITH elementos AS MATERIALIZED (${SQL_LISTAR_RUTADOC})
  SELECT COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.fecha_radicacion DESC,
                        p.id_expediente::uuid DESC) FROM elementos p), '[]'::jsonb) AS elementos,
         CASE WHEN EXISTS (
           SELECT 1 FROM pg_catalog.pg_trigger
            WHERE tgrelid = to_regclass('sigd_tra.expediente')
              AND tgname = 'tr_rutadoc_contador_expediente'
              AND tgenabled IN ('O', 'A')
         ) AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_trigger
            WHERE tgrelid = to_regclass('sigd_rut.estado_actual_expediente')
              AND tgname = 'tr_contador_pestana_local'
              AND tgenabled IN ('O', 'A')
         ) THEN (SELECT jsonb_object_agg(pestana, cantidad::integer)
                   FROM sigd_rut.contador_pestana_local)
           ELSE (SELECT jsonb_build_object(
             'PENDIENTES', q."REGISTRADO" + q."RECEPCIONADO" + q."EN_CALIFICACION",
             'EN_TRAMITE', q."EN_REVISION" + q."OBSERVADO" + q."SUBSANADO",
             'DERIVADOS', q."DERIVADO", 'POR_FIRMAR', q."EN_FIRMA",
             'ATENDIDOS', q."RESUELTO", 'ARCHIVADOS', q."ARCHIVADO")
             FROM (${SQL_CONTADORES_SIN_TERMINO_RUTADOC}) q)
         END AS contadores`;

function resolverEstadoRecepcion(estado: EstadoRutaDoc): ExpedienteResumen['estadoRecepcion'] {
  if (estado === 'DERIVADO') return 'EN_TRANSITO';
  if (estado === 'RESUELTO' || estado === 'ARCHIVADO') return 'CONCLUIDO';
  if (estado === 'REGISTRADO') return 'PENDIENTE_CALIFICACION';
  return 'RECIBIDO';
}

function mapearResumen(fila: FilaBandeja): ExpedienteResumen {
  const fechaObj = fila.fecha_radicacion ? new Date(fila.fecha_radicacion) : null;
  const fechaIso = fechaObj && !Number.isNaN(fechaObj.getTime()) ? fechaObj.toISOString() : new Date().toISOString();
  const estadoEntregaNormalizado = (fila.estado_entrega as ExpedienteResumen['estadoEntrega']) ?? (
    fila.estado_actual === 'RESUELTO' ? 'PENDIENTE_ENTREGA' : 'NO_APLICA'
  );
  return {
    idExpediente: fila.id_expediente,
    cut: fila.cut,
    asunto: fila.asunto,
    fechaRadicacion: fechaIso,
    estadoActual: fila.estado_actual,
    areaActualId: fila.area_actual_id,
    areaActualNombre: fila.area_actual_nombre ?? null,
    areaActualCodigo: fila.area_actual_codigo ?? null,
    areaOrigenId: fila.area_origen_id ?? null,
    areaOrigenNombre: fila.area_origen_nombre ?? null,
    areaOrigenCodigo: fila.area_origen_codigo ?? null,
    estadoRecepcion: resolverEstadoRecepcion(fila.estado_actual),
    estadoEntrega: estadoEntregaNormalizado,
    estadoEntregaDetalle: fila.estado_entrega_detalle ?? null,
    personaAsignadaId: fila.persona_asignada_id ?? null,
    usuarioAsignadoId: fila.usuario_asignado_id ?? null,
    usuarioAsignadoNombre: fila.usuario_asignado_nombre ?? null,
  };
}

export class RepositorioPostgresRutaDoc implements RepositorioRutaDoc {
  constructor(private readonly pool: Pool) {}

  async listar(filtros: FiltrosRutaDoc, estados: readonly EstadoRutaDoc[], posicion: PosicionCursor | null): Promise<{
    elementos: ExpedienteResumen[];
    porEstado: Partial<Record<EstadoRutaDoc, number>>;
    porPestana?: ContadoresRutaDoc;
  }> {
    return this.listarConAlcance(filtros, estados, posicion);
  }

  async listarConAlcance(
    filtros: FiltrosRutaDoc,
    estados: readonly EstadoRutaDoc[],
    posicion: PosicionCursor | null,
    alcance?: AlcanceRutaDoc,
  ): Promise<{
    elementos: ExpedienteResumen[];
    porEstado: Partial<Record<EstadoRutaDoc, number>>;
    porPestana?: ContadoresRutaDoc;
  }> {
    const usaAlcanceEspecial =
      Boolean(alcance?.areaActorId) ||
      Boolean(alcance?.esMesaPartes) ||
      Boolean(filtros.usuarioAsignadoId);

    if (!usaAlcanceEspecial) {
      const comunes = [filtros.terminoBusqueda ?? null, filtros.areaId ?? null,
        filtros.fechaDesde ?? null, filtros.fechaHasta ?? null];
      const parametros = [...comunes, [...estados], posicion?.fechaRadicacion ?? null,
        posicion?.idExpediente ?? null, filtros.limite + 1];

      const cliente = await this.pool.connect();
      try {
        await cliente.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const listado = await cliente.query<FilaBandeja>(SQL_LISTAR_RUTADOC, parametros);
        const conteos = await cliente.query<Partial<Record<EstadoRutaDoc, number>>>(
          filtros.terminoBusqueda ? SQL_CONTADORES_RUTADOC : SQL_CONTADORES_SIN_TERMINO_RUTADOC, comunes);
        await cliente.query('COMMIT');
        const elementosEnriquecidos = await this.enriquecerEntregaResueltos(listado.rows.map(mapearResumen));
        const porEstado = conteos.rows[0] ?? {};
        return {
          elementos: elementosEnriquecidos,
          porEstado,
          porPestana: calcularContadoresPestana(porEstado),
        };
      } catch (error) {
        await cliente.query('ROLLBACK');
        throw error;
      } finally {
        cliente.release();
      }
    }

    // Consultas segmentadas por alcance operativo real (área, Mesa de Partes, derivados enviados o Mi Bandeja)
    const params: unknown[] = [
      filtros.terminoBusqueda ?? null,
      filtros.areaId ?? null,
      filtros.fechaDesde ?? null,
      filtros.fechaHasta ?? null,
      alcance?.areaActorId ?? null,
      filtros.usuarioAsignadoId ?? null,
      filtros.personaAsignadaId ?? null,
    ];

    const filtroUsuarioAsignadoSql = `AND ($6::text IS NULL OR COALESCE(ultimo.usuario_asignado_id, ea_act.id_usuario)::text = $6::text OR ($7::text IS NOT NULL AND COALESCE(ultimo.persona_asignada_id, ea_act.id_persona)::text = $7::text))`;
    const areaMesaRef = `COALESCE($5::text, 'a0000000-0000-0000-0000-000000000002')`;

    // Predicados unificados idénticos para listado y contadores (evita divergencias y doble conteo).
    const predicados: Record<
      'PENDIENTES' | 'EN_TRAMITE' | 'DERIVADOS' | 'POR_FIRMAR' | 'ATENDIDOS' | 'ARCHIVADOS',
      string
    > = filtros.usuarioAsignadoId
      ? {
          PENDIENTES: `${ESTADO_CANONICO_EXPEDIENTE} IN ('REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'DERIVADO')`,
          EN_TRAMITE: `${ESTADO_CANONICO_EXPEDIENTE} IN ('EN_REVISION', 'OBSERVADO', 'SUBSANADO')`,
          DERIVADOS: `FALSE`,
          POR_FIRMAR: `${ESTADO_CANONICO_EXPEDIENTE} = 'EN_FIRMA'`,
          ATENDIDOS: `${ESTADO_CANONICO_EXPEDIENTE} = 'RESUELTO'`,
          ARCHIVADOS: `${ESTADO_CANONICO_EXPEDIENTE} = 'ARCHIVADO'`,
        }
      : alcance?.esMesaPartes
        ? {
            PENDIENTES: `(
              (${ESTADO_CANONICO_EXPEDIENTE} IN ('REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION')
               AND (${AREA_CANONICA_EXPRESION} IS NULL OR ${AREA_CANONICA_EXPRESION} = 'a0000000-0000-0000-0000-000000000002' OR ($5::text IS NOT NULL AND ${AREA_CANONICA_EXPRESION} = $5::text)))
              OR (${ESTADO_CANONICO_EXPEDIENTE} = 'DERIVADO' AND ${AREA_CANONICA_EXPRESION} = ${areaMesaRef})
            )`,
            DERIVADOS: `(${ESTADO_CANONICO_EXPEDIENTE} = 'DERIVADO' AND ult_mov.area_origen_id = ${areaMesaRef} AND ${AREA_CANONICA_EXPRESION} IS DISTINCT FROM ${areaMesaRef})`,
            EN_TRAMITE: `(${ESTADO_CANONICO_EXPEDIENTE} IN ('EN_REVISION', 'OBSERVADO', 'SUBSANADO') AND (${AREA_CANONICA_EXPRESION} IS NULL OR ${AREA_CANONICA_EXPRESION} = ${areaMesaRef}))`,
            POR_FIRMAR: `(${ESTADO_CANONICO_EXPEDIENTE} = 'EN_FIRMA' AND ${AREA_CANONICA_EXPRESION} = ${areaMesaRef})`,
            ATENDIDOS: `(${ESTADO_CANONICO_EXPEDIENTE} = 'RESUELTO' AND (${AREA_CANONICA_EXPRESION} = 'a0000000-0000-0000-0000-000000000002' OR ($5::text IS NOT NULL AND ${AREA_CANONICA_EXPRESION} = $5::text) OR EXISTS (SELECT 1 FROM sigd_tra.expediente_entrega_configuracion eec WHERE eec.expediente_id = e.expediente_id AND eec.modalidad = 'RECOJO_PRESENCIAL')))`,
            ARCHIVADOS: `(${ESTADO_CANONICO_EXPEDIENTE} = 'ARCHIVADO' AND (${AREA_CANONICA_EXPRESION} = 'a0000000-0000-0000-0000-000000000002' OR ($5::text IS NOT NULL AND ${AREA_CANONICA_EXPRESION} = $5::text) OR EXISTS (SELECT 1 FROM sigd_tra.expediente_entrega_configuracion eec WHERE eec.expediente_id = e.expediente_id AND eec.modalidad = 'RECOJO_PRESENCIAL')))`,
          }
        : {
            PENDIENTES: `(${AREA_CANONICA_EXPRESION} = $5::text AND ${ESTADO_CANONICO_EXPEDIENTE} IN ('REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'DERIVADO'))`,
            DERIVADOS: `(${ESTADO_CANONICO_EXPEDIENTE} = 'DERIVADO' AND ult_mov.area_origen_id = $5::text AND ${AREA_CANONICA_EXPRESION} IS DISTINCT FROM $5::text)`,
            EN_TRAMITE: `(${AREA_CANONICA_EXPRESION} = $5::text AND ${ESTADO_CANONICO_EXPEDIENTE} IN ('EN_REVISION', 'OBSERVADO', 'SUBSANADO'))`,
            POR_FIRMAR: `(${AREA_CANONICA_EXPRESION} = $5::text AND ${ESTADO_CANONICO_EXPEDIENTE} = 'EN_FIRMA')`,
            ATENDIDOS: `(${AREA_CANONICA_EXPRESION} = $5::text AND ${ESTADO_CANONICO_EXPEDIENTE} = 'RESUELTO')`,
            ARCHIVADOS: `(${AREA_CANONICA_EXPRESION} = $5::text AND ${ESTADO_CANONICO_EXPEDIENTE} = 'ARCHIVADO')`,
          };

    const filtroAreaOpcional =
      filtros.usuarioAsignadoId || alcance?.esMesaPartes
        ? ` AND ($2::text IS NULL OR ${AREA_CANONICA_EXPRESION} = $2::text OR (${ESTADO_CANONICO_EXPEDIENTE} = 'DERIVADO' AND ult_mov.area_origen_id = $2::text))`
        : ` AND ($2::text IS NULL OR $2::text IS NOT NULL)`;

    const filtrosBase = `
      WHERE ($1::text IS NULL OR position(lower($1::text) in lower(e.codigo_expediente || ' ' || COALESCE(t.asunto, ''))) > 0)
        ${filtroAreaOpcional}
        AND ($3::date IS NULL OR e.fecha_radicacion >= ($3::date::timestamp AT TIME ZONE 'UTC'))
        AND ($4::date IS NULL OR e.fecha_radicacion < (($4::date + 1)::timestamp AT TIME ZONE 'UTC'))
        AND ($5::text IS NULL OR $5::text IS NOT NULL)
        ${filtroUsuarioAsignadoSql}`;

    const predicadoActivo = predicados[filtros.pestana];
    const filtroSubestado = filtros.estadoEspecifico
      ? ` AND ${ESTADO_CANONICO_EXPEDIENTE} = ANY($8::text[])`
      : ` AND cardinality($8::text[]) >= 0`;

    const sqlLista = `
      SELECT e.expediente_id::text AS id_expediente, e.codigo_expediente AS cut,
             COALESCE(t.asunto, '') AS asunto, e.fecha_radicacion,
             ${ESTADO_CANONICO_EXPEDIENTE} AS estado_actual,
             ${AREA_CANONICA_EXPRESION} AS area_actual_id,
             a.nombre AS area_actual_nombre,
             a.codigo AS area_actual_codigo,
             ult_mov.area_origen_id,
             a_ori.nombre AS area_origen_nombre,
             a_ori.codigo AS area_origen_codigo,
             ult_mov.ultimo_motivo,
             COALESCE(ultimo.persona_asignada_id, ea_act.id_persona)::text AS persona_asignada_id,
             COALESCE(ultimo.usuario_asignado_id, ea_act.id_usuario)::text AS usuario_asignado_id,
             COALESCE(pn_asig.nombre_completo, cu_asig.usuario) AS usuario_asignado_nombre
      ${BASE} ${filtrosBase}
        AND (${predicadoActivo})
        ${filtroSubestado}
        AND ($9::timestamptz IS NULL OR (e.fecha_radicacion, e.expediente_id) < ($9::timestamptz, $10::uuid))
      ORDER BY e.fecha_radicacion DESC, e.expediente_id DESC
      LIMIT $11`;

    const sqlConteos = `
      SELECT
        COUNT(*) FILTER (WHERE ${predicados.PENDIENTES})::integer AS "PENDIENTES",
        COUNT(*) FILTER (WHERE ${predicados.EN_TRAMITE})::integer AS "EN_TRAMITE",
        COUNT(*) FILTER (WHERE ${predicados.DERIVADOS})::integer AS "DERIVADOS",
        COUNT(*) FILTER (WHERE ${predicados.POR_FIRMAR})::integer AS "POR_FIRMAR",
        COUNT(*) FILTER (WHERE ${predicados.ATENDIDOS})::integer AS "ATENDIDOS",
        COUNT(*) FILTER (WHERE ${predicados.ARCHIVADOS})::integer AS "ARCHIVADOS"
      ${BASE} ${filtrosBase}`;

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const listado = await cliente.query<FilaBandeja>(sqlLista, [
        ...params,
        [...estados],
        posicion?.fechaRadicacion ?? null,
        posicion?.idExpediente ?? null,
        filtros.limite + 1,
      ]);
      const conteos = await cliente.query<ContadoresRutaDoc>(sqlConteos, params);
      await cliente.query('COMMIT');
      const elementosEnriquecidos = await this.enriquecerEntregaResueltos(listado.rows.map(mapearResumen));
      const contadoresReales: ContadoresRutaDoc = conteos.rows[0] ?? {
        PENDIENTES: 0,
        EN_TRAMITE: 0,
        DERIVADOS: 0,
        POR_FIRMAR: 0,
        ATENDIDOS: 0,
        ARCHIVADOS: 0,
      };
      return {
        elementos: elementosEnriquecidos,
        porEstado: {},
        porPestana: contadoresReales,
      };
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  private async enriquecerEntregaResueltos(elementos: ExpedienteResumen[]): Promise<ExpedienteResumen[]> {
    const resueltos = elementos.filter((e) => e.estadoActual === 'RESUELTO');
    if (resueltos.length === 0) return elementos;
    try {
      const ids = resueltos.map((e) => e.idExpediente);
      const resEntrega = await this.pool.query<{
        expediente_id: string;
        modalidad: string | null;
        ticket_estado: string | null;
        codigo_recojo: string | null;
        envio_estado: string | null;
        enlace_usado: boolean | null;
        casilla_acuse: boolean | null;
        casilla_emitida: boolean | null;
      }>(
        `SELECT e.expediente_id::text,
                ec.modalidad,
                trp.estado AS ticket_estado,
                trp.codigo_recojo,
                ere.estado_envio AS envio_estado,
                EXISTS (
                  SELECT 1 FROM sigd_tra.entrega_enlace_temporal eet
                   WHERE eet.expediente_id = e.expediente_id
                     AND (eet.usado_en IS NOT NULL OR eet.descargas_registradas > 0)
                ) AS enlace_usado,
                EXISTS (
                  SELECT 1 FROM sigd_auth.notificacion_casilla nc
                   WHERE nc.cut = e.codigo_expediente AND nc.id_acuse IS NOT NULL
                ) AS casilla_acuse,
                EXISTS (
                  SELECT 1 FROM sigd_auth.notificacion_casilla nc
                   WHERE nc.cut = e.codigo_expediente
                ) AS casilla_emitida
           FROM sigd_tra.expediente e
           LEFT JOIN sigd_tra.expediente_entrega_configuracion ec ON ec.expediente_id = e.expediente_id
           LEFT JOIN LATERAL (
             SELECT t.estado, t.codigo_recojo
               FROM sigd_tra.ticket_recojo_presencial t
              WHERE t.expediente_id = e.expediente_id AND t.estado IN ('DISPONIBLE_RECOJO', 'ENTREGADO')
              ORDER BY t.creado_en DESC LIMIT 1
           ) trp ON TRUE
           LEFT JOIN LATERAL (
             SELECT r.estado_envio
               FROM sigd_tra.entrega_registro_envio r
              WHERE r.expediente_id = e.expediente_id AND r.tipo_correo = 'RESULTADO_DISPONIBLE'
              ORDER BY r.creado_en DESC LIMIT 1
           ) ere ON TRUE
          WHERE e.expediente_id = ANY($1::uuid[])`,
        [ids],
      );
      const mapa = new Map<string, { estado: ExpedienteResumen['estadoEntrega']; detalle: string }>();
      for (const row of resEntrega.rows) {
        if (row.ticket_estado === 'ENTREGADO' || row.enlace_usado || row.casilla_acuse) {
          mapa.set(row.expediente_id, { estado: 'ENTREGADO', detalle: 'Entrega acreditada' });
        } else if (row.ticket_estado === 'DISPONIBLE_RECOJO') {
          mapa.set(row.expediente_id, {
            estado: 'DISPONIBLE_PARA_ENTREGA',
            detalle: `Ticket presencial disponible (${row.codigo_recojo ?? 'REC'})`,
          });
        } else if (row.envio_estado === 'ACEPTADO_SMTP' || row.casilla_emitida) {
          mapa.set(row.expediente_id, {
            estado: 'NOTIFICADO',
            detalle: row.casilla_emitida ? 'Notificado en Casilla (pendiente lectura/acuse)' : 'Correo SMTP enviado (pendiente descarga)',
          });
        } else {
          mapa.set(row.expediente_id, {
            estado: 'PENDIENTE_ENTREGA',
            detalle: row.modalidad === 'RECOJO_PRESENCIAL' ? 'Pendiente de emitir ticket presencial' : 'Entrega pendiente',
          });
        }
      }
      return elementos.map((item) => {
        if (item.estadoActual !== 'RESUELTO') return item;
        const info = mapa.get(item.idExpediente);
        return info ? { ...item, estadoEntrega: info.estado, estadoEntregaDetalle: info.detalle } : item;
      });
    } catch {
      return elementos;
    }
  }

  async obtener(idExpediente: string): Promise<ExpedienteDetalle | null> {
    const fila = await this.pool.query<FilaDetalle>(`
      SELECT e.expediente_id::text AS id_expediente, e.codigo_expediente AS cut,
             COALESCE(t.asunto, '') AS asunto, e.fecha_radicacion,
             ${ESTADO_CANONICO_EXPEDIENTE} AS estado_actual,
             ${AREA_CANONICA_EXPRESION} AS area_actual_id,
             a.nombre AS area_actual_nombre,
             a.codigo AS area_actual_codigo,
             ult_mov.area_origen_id,
             a_ori.nombre AS area_origen_nombre,
             a_ori.codigo AS area_origen_codigo,
             ult_mov.ultimo_motivo,
             COALESCE(ultimo.persona_asignada_id, ea_act.id_persona)::text AS persona_asignada_id,
             COALESCE(ultimo.usuario_asignado_id, ea_act.id_usuario)::text AS usuario_asignado_id,
             COALESCE(pn_asig.nombre_completo, cu_asig.usuario) AS usuario_asignado_nombre,
             e.solicitante_id::text,
             ultimo.id_movimiento::text, ultimo.evento, ultimo.fecha_hora,
             ultimo.usuario_operador_id::text,
             ar_ing.fecha_ingreso,
             ar_ing.canal_ingreso,
             ar_ing.numero_registro,
             pe.programa_id::text AS programa_estudio_id,
             pe.codigo AS programa_estudio_codigo,
             pe.nombre_oficial AS programa_estudio_nombre,
             eec.modalidad AS modalidad_entrega,
             mt_ult.datos AS ultimo_mov_datos,
             COALESCE(NULLIF(TRIM(pn_op.nombre_completo), ''), cu_op.usuario) AS op_nombre_live
      ${BASE}
      LEFT JOIN LATERAL (
        SELECT ar.fecha_ingreso, ar.canal_ingreso, ar.numero_registro
          FROM sigd_tra.asiento_registro ar
         WHERE ar.expediente_id = e.expediente_id
           AND COALESCE(ar.anulado, false) = false
         ORDER BY ar.fecha_ingreso ASC
         LIMIT 1
      ) ar_ing ON TRUE
      LEFT JOIN sigd_org.programa_estudio pe ON pe.programa_id = e.programa_estudios_id
      LEFT JOIN sigd_tra.expediente_entrega_configuracion eec ON eec.expediente_id = e.expediente_id
      LEFT JOIN sigd_rut.movimiento_tramite mt_ult ON mt_ult.id_movimiento = ultimo.id_movimiento
      LEFT JOIN sigd_auth.cuenta_usuario cu_op
             ON (('x' || substr(replace(cu_op.id_usuario::text, '-', ''), 1, 15))::bit(60)::bigint & 9223372036854775807) = ultimo.usuario_operador_id
      LEFT JOIN sigd_auth.persona_natural pn_op ON pn_op.id_persona = cu_op.id_persona
      WHERE e.expediente_id = $1::uuid`, [idExpediente]);
    if (fila.rowCount === 0) return null;

    const dato = fila.rows[0];
    let resumenDocumentos: ExpedienteDetalle['resumenDocumentos'] = null;

    // 1. Consultar cantidad real de documentos adjuntos persistidos en sigd_doc.documento_adjunto
    let cantAdjuntos = 0;
    try {
      const existeAdjuntos = await this.pool.query<{ existe: string | null }>(
        `SELECT to_regclass('sigd_doc.documento_adjunto')::text AS existe`);
      if (existeAdjuntos.rows[0]?.existe) {
        const docsAdjuntos = await this.pool.query<{ cantidad: number }>(`
          SELECT count(*)::integer AS cantidad
            FROM sigd_doc.documento_adjunto
           WHERE expediente_tra_id = $1::uuid OR expediente_id = $1::uuid`, [idExpediente]);
        cantAdjuntos = docsAdjuntos.rows[0]?.cantidad ?? 0;
      }
    } catch {
      cantAdjuntos = 0;
    }

    // 2. Consultar si existen folios reales registrados en sigd_tra.expediente_documento_folio
    let cantFoliados = 0;
    let totalFolios = 0;
    const existeFoliacion = await this.pool.query<{ existe: string | null }>(
      `SELECT to_regclass('sigd_tra.expediente_documento_folio')::text AS existe`);
    if (existeFoliacion.rows[0]?.existe) {
      const folios = await this.pool.query<{ cantidad: number; total: number }>(`
        SELECT count(DISTINCT id_documento)::integer AS cantidad,
               COALESCE(sum(folio_fin - folio_inicio + 1), 0)::integer AS total
          FROM sigd_tra.expediente_documento_folio
         WHERE expediente_id = $1::uuid`, [idExpediente]);
      cantFoliados = folios.rows[0]?.cantidad ?? 0;
      totalFolios = folios.rows[0]?.total ?? 0;
    }

    const cantidadDocumentos = Math.max(cantAdjuntos, cantFoliados);
    resumenDocumentos = {
      cantidadDocumentos,
      totalFolios,
      cantidadFoliados: cantFoliados,
    };
    const baseResumen = mapearResumen(dato);
    const [enriquecido] = await this.enriquecerEntregaResueltos([baseResumen]);
    const estadoRecepcionMov: UltimoMovimiento['estadoRecepcion'] =
      dato.estado_actual === 'DERIVADO'
        ? 'EN_TRANSITO_PENDIENTE_RECEPCION'
        : dato.evento === 'RECEPCION' || dato.estado_actual === 'EN_REVISION' || dato.estado_actual === 'RECEPCIONADO'
          ? 'RECIBIDO'
          : 'NO_APLICA';
    const ultimoDatos = (dato.ultimo_mov_datos && typeof dato.ultimo_mov_datos === 'object') ? dato.ultimo_mov_datos : {};
    const textoOpcional = (valor: unknown): string | null =>
      typeof valor === 'string' && valor.trim().length > 0 ? valor.trim() : null;
    const operadorNombre =
      textoOpcional(ultimoDatos.receptor_nombre) ??
      textoOpcional(ultimoDatos.remitente_nombre) ??
      textoOpcional(ultimoDatos.usuarioNombre) ??
      textoOpcional(dato.op_nombre_live);
    const operadorCargo =
      textoOpcional(ultimoDatos.receptor_cargo) ??
      textoOpcional(ultimoDatos.remitente_cargo);
    const operadorRol =
      textoOpcional(ultimoDatos.receptor_rol) ??
      textoOpcional(ultimoDatos.remitente_rol);

    const ultimoMovimiento: UltimoMovimiento | null = dato.id_movimiento && dato.evento && dato.fecha_hora && dato.usuario_operador_id
      ? {
          idMovimiento: dato.id_movimiento,
          evento: dato.evento,
          estadoNuevo: dato.estado_actual,
          fechaHora: dato.fecha_hora.toISOString(),
          usuarioOperadorId: dato.usuario_operador_id,
          ...(operadorNombre ? { operadorNombre } : {}),
          ...(operadorCargo ? { operadorCargo } : {}),
          ...(operadorRol ? { operadorRol } : {}),
          areaOrigenId: dato.area_origen_id ?? null,
          areaOrigenNombre: dato.area_origen_nombre ?? null,
          areaDestinoId: dato.area_actual_id ?? null,
          areaDestinoNombre: dato.area_actual_nombre ?? null,
          motivo: dato.ultimo_motivo ?? null,
          estadoRecepcion: estadoRecepcionMov,
        }
      : null;

    const fechaIngObj = dato.fecha_ingreso instanceof Date
      ? dato.fecha_ingreso
      : dato.fecha_ingreso ? new Date(dato.fecha_ingreso) : null;
    const fechaPresentacion = fechaIngObj && !Number.isNaN(fechaIngObj.getTime()) ? fechaIngObj.toISOString() : null;
    const fechaRadObj = dato.fecha_radicacion instanceof Date
      ? dato.fecha_radicacion
      : dato.fecha_radicacion ? new Date(dato.fecha_radicacion) : null;
    const fueraDeHorario = Boolean(
      fechaIngObj && fechaRadObj && !Number.isNaN(fechaIngObj.getTime()) && !Number.isNaN(fechaRadObj.getTime()) &&
      fechaRadObj.getTime() > fechaIngObj.getTime() + 60_000,
    );

    return {
      ...enriquecido,
      ...(fechaPresentacion ? { fechaPresentacion } : {}),
      ...(fechaPresentacion ? { fueraDeHorario } : {}),
      ...(dato.canal_ingreso ? { canalIngreso: dato.canal_ingreso } : {}),
      ...(dato.numero_registro ? { numeroRegistro: dato.numero_registro } : {}),
      ...(dato.programa_estudio_id ? { programaEstudioId: dato.programa_estudio_id } : {}),
      ...(dato.programa_estudio_codigo ? { programaEstudioCodigo: dato.programa_estudio_codigo } : {}),
      ...(dato.programa_estudio_nombre ? { programaEstudioNombre: dato.programa_estudio_nombre } : {}),
      ...(dato.modalidad_entrega ? { modalidadEntrega: dato.modalidad_entrega } : {}),
      solicitanteId: dato.solicitante_id,
      resumenDocumentos,
      ultimoMovimiento,
      sla: null,
    };
  }
  async listarDocumentosAdjuntos(idExpediente: string): Promise<DocumentoAdjuntoResumen[]> {
    try {
      const existeAdjuntos = await this.pool.query<{ existe: string | null }>(
        `SELECT to_regclass('sigd_doc.documento_adjunto')::text AS existe`);
      if (!existeAdjuntos.rows[0]?.existe) {
        return [];
      }

      const res = await this.pool.query<{
        id_documento: string;
        nombre_archivo: string;
        tamano_bytes: string;
        mime_type: string;
        sha256: string | null;
        creado_en: Date;
        tipo_documental: string | null;
        folio_inicio: number | null;
        folio_fin: number | null;
      }>(
        `SELECT da.documento_adjunto_id::text AS id_documento,
                da.nombre_archivo,
                da.tamano_bytes::text,
                da.mime_type,
                da.sha256,
                da.creado_en,
                td.nombre AS tipo_documental,
                f.folio_inicio,
                f.folio_fin
           FROM sigd_doc.documento_adjunto da
      LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = da.tipo_documental_id
      LEFT JOIN sigd_tra.expediente_documento_folio f ON f.id_documento = da.documento_adjunto_id AND f.expediente_id = $1::uuid
          WHERE da.expediente_tra_id = $1::uuid OR da.expediente_id = $1::uuid
          ORDER BY da.creado_en ASC`,
        [idExpediente],
      );

      return res.rows.map((d) => ({
        idDocumento: d.id_documento,
        nombreArchivo: d.nombre_archivo,
        tamanoBytes: Number(d.tamano_bytes),
        mimeType: d.mime_type,
        sha256: d.sha256 ? d.sha256.trim() : null,
        tipoDocumental: d.tipo_documental ?? 'Documento Principal',
        creadoEn: d.creado_en instanceof Date ? d.creado_en.toISOString() : String(d.creado_en),
        foliado: d.folio_inicio !== null && d.folio_inicio !== undefined,
        folios:
          d.folio_inicio !== null && d.folio_inicio !== undefined
            ? `F. ${String(d.folio_inicio).padStart(4, '0')} - F. ${String(d.folio_fin).padStart(4, '0')}`
            : null,
      }));
    } catch {
      return [];
    }
  }
}
