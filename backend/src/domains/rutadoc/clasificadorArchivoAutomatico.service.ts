import type { Pool, PoolClient } from 'pg';

export interface ClasificacionArchivoAutomatico {
  codigoArchivo: string;
  serieCodigo: string;
  serieNombre: string;
  subserieCodigo: string;
  estante: string;
  balda: string;
  caja: string;
  observaciones: string;
  resumenHistorial: string;
  archivadoAutomatico: true;
}

export interface ParametrosClasificacionArchivo {
  tipoTramite: string;
  codigoDocumento: string;
  anio?: number;
  correlativoNumero?: number;
  totalFolios?: number;
  totalMovimientos?: number;
  areaResponsable?: string | null;
  documentoFinal?: string | null;
}

interface ReglaSerieArchivo {
  serieCodigo: string;
  serieNombre: string;
  subserieCodigo: string;
  estante: string;
  prefijo: string;
}

function normalizarTexto(txt: string): string {
  return txt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function resolverSerieArchivo(tipoTramite: string, codigoDocumento: string): ReglaSerieArchivo {
  const fuente = `${normalizarTexto(tipoTramite)} ${normalizarTexto(codigoDocumento)}`;

  if (
    fuente.includes('abast') ||
    fuente.includes('req_int') ||
    fuente.includes('req-') ||
    fuente.includes('requerimiento') ||
    fuente.includes('bidon') ||
    fuente.includes('logistica') ||
    fuente.includes('insumo')
  ) {
    return {
      serieCodigo: 'AD-02',
      serieNombre: 'Abastecimiento y Logística Interna',
      subserieCodigo: 'AD-02.01',
      estante: 'EST-AD02',
      prefijo: 'ABAST',
    };
  }

  if (fuente.includes('constancia') || fuente.includes('const_')) {
    return {
      serieCodigo: 'AC-02',
      serieNombre: 'Constancias Académicas',
      subserieCodigo: 'AC-02.01',
      estante: 'EST-AC02',
      prefijo: 'CONST',
    };
  }

  if (
    fuente.includes('certificado') ||
    fuente.includes('ingles') ||
    fuente.includes('idioma') ||
    fuente.includes('cert_') ||
    fuente.includes('estudios')
  ) {
    return {
      serieCodigo: 'AC-01',
      serieNombre: 'Certificaciones Académicas',
      subserieCodigo: 'AC-01.01',
      estante: 'EST-AC01',
      prefijo: 'CERT',
    };
  }

  if (
    fuente.includes('alquiler') ||
    fuente.includes('auditorio') ||
    fuente.includes('venta') ||
    fuente.includes('producto')
  ) {
    return {
      serieCodigo: 'AD-01',
      serieNombre: 'Gestión Administrativa y Alquileres',
      subserieCodigo: 'AD-01.01',
      estante: 'EST-AD01',
      prefijo: 'ADM',
    };
  }

  if (
    fuente.includes('mem') ||
    fuente.includes('inf') ||
    fuente.includes('ofi') ||
    fuente.includes('prov') ||
    fuente.includes('memorando') ||
    fuente.includes('informe') ||
    fuente.includes('oficio') ||
    fuente.includes('proveido')
  ) {
    return {
      serieCodigo: 'GD-01',
      serieNombre: 'Correspondencia Institucional Interna',
      subserieCodigo: 'GD-01.01',
      estante: 'EST-GD01',
      prefijo: 'DOC',
    };
  }

  return {
    serieCodigo: 'GD-02',
    serieNombre: 'Gestión Documental General',
    subserieCodigo: 'GD-02.01',
    estante: 'EST-GD02',
    prefijo: 'GEN',
  };
}

function extraerCorrelativo(codigoDocumento: string, fallback?: number): number {
  if (typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0) {
    return Math.trunc(fallback);
  }
  const matchFinal = codigoDocumento.match(/(\d+)\s*$/);
  if (matchFinal) {
    const n = Number.parseInt(matchFinal[1], 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 1;
}

/**
 * Calcula de forma determinista el código de archivo, serie CCD, estante, balda y caja
 * a partir del tipo de trámite/documento, su número correlativo y el resumen de su historial.
 */
export function clasificarParaArchivoAutomatico(
  input: ParametrosClasificacionArchivo,
): ClasificacionArchivoAutomatico {
  const anio = input.anio && input.anio >= 2000 ? input.anio : new Date().getFullYear();
  const seq = extraerCorrelativo(input.codigoDocumento, input.correlativoNumero);
  const serie = resolverSerieArchivo(input.tipoTramite, input.codigoDocumento);

  const cajaIndex = Math.floor((seq - 1) / 25) + 1;
  const baldaIndex = Math.floor((cajaIndex - 1) / 5) + 1;

  const balda = `B-${String(baldaIndex).padStart(2, '0')}`;
  const caja = `CAJ-${anio}-${serie.prefijo}-${String(cajaIndex).padStart(2, '0')}`;
  const codigoArchivo = `ARC-${anio}-${serie.prefijo}-${String(seq).padStart(4, '0')}`;

  const foliosTxt =
    typeof input.totalFolios === 'number' && input.totalFolios > 0
      ? `${input.totalFolios} folio(s)`
      : 'foliación completa';
  const movsTxt =
    typeof input.totalMovimientos === 'number' && input.totalMovimientos > 0
      ? `${input.totalMovimientos} actuación(es)`
      : 'circuito concluido';
  const areaTxt = input.areaResponsable?.trim() || 'Unidad competente';
  const docFinalTxt = input.documentoFinal?.trim() || input.codigoDocumento;

  const resumenHistorial = `${input.codigoDocumento} (${serie.serieCodigo} ${serie.serieNombre}) · ${areaTxt} · ${foliosTxt} · ${movsTxt} · Cierre: ${docFinalTxt}`;
  const observaciones = `Archivado automático SIGD [${codigoArchivo}] según Serie ${serie.serieCodigo} (${serie.serieNombre}), documento ${docFinalTxt}, ${foliosTxt} y ${movsTxt}.`;

  return {
    codigoArchivo,
    serieCodigo: serie.serieCodigo,
    serieNombre: serie.serieNombre,
    subserieCodigo: serie.subserieCodigo,
    estante: serie.estante,
    balda,
    caja,
    observaciones,
    resumenHistorial,
    archivadoAutomatico: true,
  };
}

export async function calcularArchivoAutomaticoExpediente(
  db: Pool | PoolClient,
  expedienteId: string,
): Promise<ClasificacionArchivoAutomatico> {
  const expRes = await db.query<{
    codigo_expediente: string;
    fecha_radicacion: Date | null;
    procedimiento: string | null;
    area_nombre: string | null;
    movimientos_count: string;
    total_folios: string;
    documento_final: string | null;
  }>(
    `SELECT e.codigo_expediente,
            e.fecha_radicacion,
            COALESCE(v.denominacion_snapshot, v.tarifa_variante_nombre, t.asunto, 'Trámite Institucional') AS procedimiento,
            COALESCE(a_resp.nombre, a_dest.nombre, 'Unidad competente') AS area_nombre,
            (SELECT COUNT(*)::text FROM sigd_rut.movimiento_tramite mt WHERE mt.expediente_id = e.expediente_id) AS movimientos_count,
            COALESCE((SELECT SUM(f.folio_fin - f.folio_inicio + 1) FROM sigd_tra.expediente_documento_folio f WHERE f.expediente_id = e.expediente_id), 1)::text AS total_folios,
            (
              SELECT d.nombre_archivo
                FROM sigd_doc.documento_adjunto d
               WHERE (d.expediente_tra_id = e.expediente_id OR d.expediente_id = e.expediente_id)
                 AND (d.s3_key LIKE 'entregables/%' OR d.s3_key LIKE 'firmados/%' OR d.s3_key LIKE 'resoluciones/%')
               ORDER BY CASE WHEN d.s3_key LIKE 'entregables/%' THEN 0 WHEN d.s3_key LIKE 'firmados/%' THEN 1 ELSE 2 END,
                        d.creado_en DESC
               LIMIT 1
            ) AS documento_final
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
       LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
       LEFT JOIN sigd_org.area a_resp ON a_resp.area_id = v.unidad_responsable_id
       LEFT JOIN sigd_org.area a_dest ON a_dest.area_id = e.area_destino_id
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );

  const row = expRes.rows[0];
  if (!row) {
    return clasificarParaArchivoAutomatico({
      tipoTramite: 'Trámite Institucional',
      codigoDocumento: expedienteId,
    });
  }

  const anioExp = row.fecha_radicacion instanceof Date
    ? row.fecha_radicacion.getFullYear()
    : new Date().getFullYear();

  return clasificarParaArchivoAutomatico({
    tipoTramite: row.procedimiento || 'Trámite Institucional',
    codigoDocumento: row.codigo_expediente,
    anio: anioExp,
    totalFolios: Number.parseInt(row.total_folios || '1', 10) || 1,
    totalMovimientos: Number.parseInt(row.movimientos_count || '1', 10) || 1,
    areaResponsable: row.area_nombre,
    documentoFinal: row.documento_final,
  });
}
