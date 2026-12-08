import type { Pool, PoolClient } from 'pg';

export type OrigenDocumental =
  | 'APORTADO_CIUDADANO'
  | 'GENERADO_SISTEMA'
  | 'EMITIDO_AREA'
  | 'RESULTADO_FINAL';

export type CategoriaDocumental =
  | 'FUT_SOLICITUD'
  | 'CARGO_RECEPCION'
  | 'ANEXO'
  | 'ORDEN_PAGO'
  | 'COMPROBANTE_PAGO'
  | 'PROVEIDO'
  | 'ACUSE_RECEPCION'
  | 'MEMORANDO'
  | 'INFORME'
  | 'CERTIFICADO'
  | 'RESOLUCION'
  | 'CONSTANCIA'
  | 'OFICIO'
  | 'CARTA'
  | 'REQUERIMIENTO_INTERNO'
  | 'ACTA'
  | 'DOCUMENTO_GENERAL';

export type RolIngresoDocumental =
  | 'FUT_SOLICITUD'
  | 'CARGO_RECEPCION'
  | 'ANEXO'
  | 'ORDEN_PAGO'
  | 'COMPROBANTE_PAGO'
  | 'ACUSE_RECEPCION'
  | 'PROVEIDO'
  | 'MEMORANDO'
  | 'INFORME'
  | 'CERTIFICADO';

export interface RectificacionClasificacion {
  aplicada: boolean;
  tipoCatalogoHistorico: string;
  nombreCatalogoHistorico: string | null;
  motivo: string;
}

export interface ResultadoClasificacionDocumental {
  categoriaDocumental: CategoriaDocumental;
  etiquetaTipo: string;
  origenDocumental: OrigenDocumental;
  origenEtiqueta: string;
  clasificacionRectificada: RectificacionClasificacion | null;
}

export interface EntradaClasificacionDocumental {
  fuenteTabla?: 'documento_adjunto' | 'documento_interno';
  tipoCodigoCatalogo?: string | null;
  tipoNombreCatalogo?: string | null;
  nombreArchivo?: string | null;
  s3Key?: string | null;
  idRequisito?: string | null;
  codigoDocumentoInterno?: string | null;
  rolSemantico?: RolIngresoDocumental | null;
}

export const ETIQUETAS_ORIGEN_DOCUMENTAL: Readonly<Record<OrigenDocumental, string>> = Object.freeze({
  APORTADO_CIUDADANO: 'Aportado por el solicitante',
  GENERADO_SISTEMA: 'Generado automáticamente por el sistema',
  EMITIDO_AREA: 'Emitido por área institucional',
  RESULTADO_FINAL: 'Resultado final del procedimiento',
});

const ETIQUETAS_CATEGORIA: Readonly<Record<CategoriaDocumental, string>> = Object.freeze({
  FUT_SOLICITUD: 'FUT / Solicitud',
  CARGO_RECEPCION: 'Cargo de Recepción',
  ANEXO: 'Anexo / Documento Sustento',
  ORDEN_PAGO: 'Orden de Pago',
  COMPROBANTE_PAGO: 'Comprobante de Pago',
  PROVEIDO: 'Proveído de Derivación',
  ACUSE_RECEPCION: 'Acuse de Recepción',
  MEMORANDO: 'Memorando Institucional',
  INFORME: 'Informe Institucional',
  CERTIFICADO: 'Certificado',
  RESOLUCION: 'Resolución Institucional',
  CONSTANCIA: 'Constancia Institucional',
  OFICIO: 'Oficio Institucional',
  CARTA: 'Carta Institucional',
  REQUERIMIENTO_INTERNO: 'Requerimiento Interno',
  ACTA: 'Acta Institucional',
  DOCUMENTO_GENERAL: 'Documento del Expediente',
});

const PRIORIDAD_CODIGOS_POR_ROL: Readonly<Record<RolIngresoDocumental, readonly string[]>> = Object.freeze({
  FUT_SOLICITUD: ['FUT', 'SOLICITUD', 'SOL', 'CONST', 'OFI'],
  CARGO_RECEPCION: ['CARGO_RECEPCION', 'CARGO', 'CONST', 'OFI'],
  ANEXO: ['ANEXO', 'ADJUNTO', 'SOLICITUD', 'CONST', 'OFI'],
  ORDEN_PAGO: ['ORDEN_PAGO', 'OP', 'CONST', 'OFI'],
  COMPROBANTE_PAGO: ['COMPROBANTE_PAGO', 'COMPROBANTE', 'VOUCHER', 'CONST', 'OFI'],
  ACUSE_RECEPCION: ['ACUSE_RECEPCION', 'ACUSE', 'CONST', 'OFI'],
  PROVEIDO: ['PROV'],
  MEMORANDO: ['MEM', 'MEMORANDUM', 'MEM_MULT'],
  INFORME: ['INF', 'INFORME', 'INF_TEC'],
  CERTIFICADO: ['CERT_ESTUDIOS', 'CERTIFICADO', 'CONST'],
});

function crearResultado(
  categoriaDocumental: CategoriaDocumental,
  origenDocumental: OrigenDocumental,
  etiquetaCustom: string | null,
  entrada: EntradaClasificacionDocumental,
): ResultadoClasificacionDocumental {
  const codigoHist = entrada.tipoCodigoCatalogo?.trim().toUpperCase() || null;
  const esHistoricoActaMalClasificado =
    codigoHist === 'ACTA' && categoriaDocumental !== 'ACTA';

  return {
    categoriaDocumental,
    etiquetaTipo: etiquetaCustom ?? ETIQUETAS_CATEGORIA[categoriaDocumental],
    origenDocumental,
    origenEtiqueta: ETIQUETAS_ORIGEN_DOCUMENTAL[origenDocumental],
    clasificacionRectificada: esHistoricoActaMalClasificado
      ? {
          aplicada: true,
          tipoCatalogoHistorico: 'ACTA',
          nombreCatalogoHistorico: entrada.tipoNombreCatalogo ?? 'Acta Institucional',
          motivo:
            'Rectificación trazable en proyección de lectura sin alterar el archivo histórico WORM (registrado previamente bajo tipo por defecto ACTA).',
        }
      : null,
  };
}

/**
 * Clasifica deterministamente cualquier documento del expediente distinguiendo tipo documental
 * y origen (aportado por ciudadano, generado automáticamente, emitido por área, resultado final).
 * Preserva intactos los registros WORM históricos y expone rectificación trazable cuando un
 * adjunto antiguo recibió `ACTA` por selección alfabética de catálogo.
 */
export function clasificarDocumentoExpediente(
  entrada: EntradaClasificacionDocumental,
): ResultadoClasificacionDocumental {
  const codigo = (entrada.tipoCodigoCatalogo ?? '').trim().toUpperCase();
  const nombreTipo = (entrada.tipoNombreCatalogo ?? '').trim();
  const nombreArchivo = (entrada.nombreArchivo ?? '').trim();
  const lowerArchivo = nombreArchivo.toLowerCase();
  const lowerS3 = (entrada.s3Key ?? '').trim().toLowerCase();

  if (entrada.rolSemantico) {
    switch (entrada.rolSemantico) {
      case 'CARGO_RECEPCION':
        return crearResultado('CARGO_RECEPCION', 'GENERADO_SISTEMA', null, entrada);
      case 'ORDEN_PAGO':
        return crearResultado('ORDEN_PAGO', 'GENERADO_SISTEMA', null, entrada);
      case 'ACUSE_RECEPCION':
        return crearResultado('ACUSE_RECEPCION', 'GENERADO_SISTEMA', null, entrada);
      case 'FUT_SOLICITUD':
        return crearResultado('FUT_SOLICITUD', 'APORTADO_CIUDADANO', null, entrada);
      case 'COMPROBANTE_PAGO':
        return crearResultado('COMPROBANTE_PAGO', 'APORTADO_CIUDADANO', null, entrada);
      case 'ANEXO':
        return crearResultado('ANEXO', 'APORTADO_CIUDADANO', null, entrada);
      case 'PROVEIDO':
        return crearResultado('PROVEIDO', 'EMITIDO_AREA', null, entrada);
      case 'MEMORANDO':
        return crearResultado('MEMORANDO', 'EMITIDO_AREA', null, entrada);
      case 'INFORME':
        return crearResultado('INFORME', 'EMITIDO_AREA', null, entrada);
      case 'CERTIFICADO':
        return crearResultado('CERTIFICADO', 'RESULTADO_FINAL', null, entrada);
    }
  }

  // 1. Códigos explícitos inequívocos (prioridad sobre nombre de archivo salvo adjuntos genéricos)
  if (codigo === 'PROV') {
    return crearResultado('PROVEIDO', 'EMITIDO_AREA', 'Proveído de Derivación', entrada);
  }
  if (codigo === 'ACUSE' || codigo === 'ACUSE_RECEPCION') {
    return crearResultado('ACUSE_RECEPCION', 'GENERADO_SISTEMA', null, entrada);
  }
  if (codigo === 'CARGO' || codigo === 'CARGO_RECEPCION') {
    return crearResultado('CARGO_RECEPCION', 'GENERADO_SISTEMA', null, entrada);
  }
  if (codigo === 'ORDEN_PAGO' || codigo === 'OP') {
    return crearResultado('ORDEN_PAGO', 'GENERADO_SISTEMA', null, entrada);
  }
  if (codigo === 'COMPROBANTE_PAGO' || codigo === 'COMPROBANTE' || codigo === 'VOUCHER') {
    return crearResultado('COMPROBANTE_PAGO', 'APORTADO_CIUDADANO', null, entrada);
  }
  if (codigo === 'FUT' || codigo === 'SOLICITUD') {
    return crearResultado('FUT_SOLICITUD', 'APORTADO_CIUDADANO', null, entrada);
  }
  if (codigo === 'ANEXO') {
    return crearResultado('ANEXO', 'APORTADO_CIUDADANO', null, entrada);
  }
  if (codigo === 'MEM' || codigo === 'MEMORANDUM' || codigo === 'MEM_MULT') {
    return crearResultado(
      'MEMORANDO',
      'EMITIDO_AREA',
      nombreTipo || 'Memorando Institucional',
      entrada,
    );
  }
  if (codigo === 'INF' || codigo === 'INFORME' || codigo === 'INF_TEC') {
    return crearResultado(
      'INFORME',
      'EMITIDO_AREA',
      nombreTipo || 'Informe Institucional',
      entrada,
    );
  }
  if (codigo === 'CERTIFICADO' || codigo === 'CERT_ESTUDIOS') {
    return crearResultado(
      'CERTIFICADO',
      'RESULTADO_FINAL',
      codigo === 'CERT_ESTUDIOS'
        ? 'Certificado de Estudios Superiores'
        : nombreTipo || 'Certificado Oficial',
      entrada,
    );
  }
  if (codigo === 'RES') {
    return crearResultado(
      'RESOLUCION',
      'RESULTADO_FINAL',
      nombreTipo || 'Resolución Institucional',
      entrada,
    );
  }
  if (codigo === 'REQ_INT') {
    return crearResultado(
      'REQUERIMIENTO_INTERNO',
      'EMITIDO_AREA',
      'Requerimiento Interno',
      entrada,
    );
  }

  // 2. Patrones de documentos generados automáticamente o aportados en radicación/adjuntos
  if (
    lowerArchivo.startsWith('cargo_mesa_digital_') ||
    lowerArchivo.startsWith('cargo_recepcion_') ||
    lowerArchivo.includes('cargo_digital') ||
    lowerS3.includes('/cargos/')
  ) {
    return crearResultado('CARGO_RECEPCION', 'GENERADO_SISTEMA', null, entrada);
  }

  if (
    lowerArchivo.startsWith('acuse-') ||
    lowerArchivo.startsWith('acuse_') ||
    lowerArchivo.includes('acuse_recepcion') ||
    lowerS3.includes('/acuses/')
  ) {
    return crearResultado('ACUSE_RECEPCION', 'GENERADO_SISTEMA', null, entrada);
  }

  if (
    lowerArchivo.startsWith('proveido-') ||
    lowerArchivo.startsWith('proveido_') ||
    lowerArchivo.includes('proveído') ||
    lowerS3.includes('/proveidos/')
  ) {
    return crearResultado('PROVEIDO', 'EMITIDO_AREA', 'Proveído de Derivación', entrada);
  }

  if (
    lowerArchivo.startsWith('orden_pago') ||
    lowerArchivo.startsWith('orden-pago') ||
    lowerArchivo.includes('orden_de_pago')
  ) {
    return crearResultado('ORDEN_PAGO', 'GENERADO_SISTEMA', null, entrada);
  }

  if (
    lowerArchivo.includes('comprobante') ||
    lowerArchivo.includes('voucher') ||
    lowerArchivo.includes('recibo_pago') ||
    lowerArchivo.includes('constancia_pago')
  ) {
    return crearResultado('COMPROBANTE_PAGO', 'APORTADO_CIUDADANO', null, entrada);
  }

  if (
    /^fut[\s._-]|^solicitud[\s._-]|formulario.*unico.*tramite/.test(lowerArchivo)
  ) {
    return crearResultado('FUT_SOLICITUD', 'APORTADO_CIUDADANO', null, entrada);
  }

  if (
    Boolean(entrada.idRequisito) ||
    lowerS3.includes('/presentados/') ||
    lowerS3.includes('/anexos/') ||
    lowerS3.includes('/subsanaciones/') ||
    lowerArchivo.startsWith('respaldo') ||
    lowerArchivo.startsWith('anexo')
  ) {
    return crearResultado('ANEXO', 'APORTADO_CIUDADANO', null, entrada);
  }

  // 3. Resto de tipos institucionales catalogados reales
  if (codigo === 'CONST') {
    const esResultado = lowerArchivo.includes('constancia_');
    return crearResultado(
      'CONSTANCIA',
      esResultado ? 'RESULTADO_FINAL' : 'EMITIDO_AREA',
      nombreTipo || 'Constancia Institucional',
      entrada,
    );
  }
  if (codigo === 'OFI') {
    return crearResultado('OFICIO', 'EMITIDO_AREA', nombreTipo || 'Oficio Institucional', entrada);
  }
  if (codigo === 'CART') {
    return crearResultado('CARTA', 'EMITIDO_AREA', nombreTipo || 'Carta Institucional', entrada);
  }
  if (codigo === 'ACTA') {
    if (
      entrada.fuenteTabla === 'documento_interno' ||
      /^acta[\s._-]/i.test(lowerArchivo)
    ) {
      return crearResultado('ACTA', 'EMITIDO_AREA', nombreTipo || 'Acta Institucional', entrada);
    }
    return crearResultado(
      'ANEXO',
      'APORTADO_CIUDADANO',
      'Anexo / Documento del Expediente',
      entrada,
    );
  }

  return crearResultado(
    'DOCUMENTO_GENERAL',
    entrada.fuenteTabla === 'documento_interno' ? 'EMITIDO_AREA' : 'APORTADO_CIUDADANO',
    nombreTipo || null,
    entrada,
  );
}

function elegirTipoDeFilas(
  rows: ReadonlyArray<{ tipo_documental_id: string; codigo?: string }>,
  rolSemantico: RolIngresoDocumental | string = 'FUT_SOLICITUD',
): string | null {
  if (!rows || rows.length === 0) {
    return null;
  }

  const normalizado = String(rolSemantico).trim().toUpperCase();
  const prioridades =
    PRIORIDAD_CODIGOS_POR_ROL[normalizado as RolIngresoDocumental] ??
    [normalizado, 'SOLICITUD', 'CONST', 'OFI'];

  const porCodigo = new Map<string, string>();
  for (const row of rows) {
    if (row.codigo) {
      porCodigo.set(row.codigo.trim().toUpperCase(), row.tipo_documental_id);
    } else if (row.tipo_documental_id) {
      return row.tipo_documental_id;
    }
  }

  for (const candidato of prioridades) {
    const match = porCodigo.get(candidato);
    if (match) return match;
  }

  const noActa = rows.find((r) => (r.codigo ?? '').trim().toUpperCase() !== 'ACTA');
  return (noActa ?? rows[0]).tipo_documental_id ?? null;
}

/**
 * Resuelve en una sola consulta los UUIDs de `sigd_doc.tipo_documento` para todos los roles
 * solicitados, evitando seleccionar `'ACTA'` por orden alfabético y sin duplicar round-trips.
 */
export async function resolverTiposDocumentalesIngreso(
  db: Pool | PoolClient,
  roles: readonly (RolIngresoDocumental | string)[] = ['FUT_SOLICITUD'],
): Promise<Map<string, string | null>> {
  const res = await db.query<{ tipo_documental_id: string; codigo?: string }>(
    `SELECT tipo_documental_id::text AS tipo_documental_id, codigo FROM sigd_doc.tipo_documento WHERE vigente = TRUE ORDER BY codigo ASC`,
  );
  const rows = res?.rows ?? [];
  const mapa = new Map<string, string | null>();
  for (const rol of roles) {
    mapa.set(String(rol), elegirTipoDeFilas(rows, rol));
  }
  return mapa;
}

/**
 * Resuelve el UUID de `sigd_doc.tipo_documento` más apropiado para un rol de ingreso o documento
 * evitando seleccionar ciegamente `'ACTA'` por orden alfabético cuando existen tipos más coherentes
 * vigentes en catálogo. No muta tablas maestras ni requiere migraciones.
 */
export async function resolverTipoDocumentalIngreso(
  db: Pool | PoolClient,
  rolSemantico: RolIngresoDocumental | string = 'FUT_SOLICITUD',
): Promise<string | null> {
  const mapa = await resolverTiposDocumentalesIngreso(db, [rolSemantico]);
  return mapa.get(String(rolSemantico)) ?? null;
}
