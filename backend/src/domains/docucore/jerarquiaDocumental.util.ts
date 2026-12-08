/**
 * Reglas jerárquicas e institucionales de emisión documental entre unidades orgánicas M54
 * (Ley N.º 30512, D.S. 010-2017-MINEDU y criterio operativo del IESTP «Suiza»).
 *
 * Modela las 3 relaciones administrativas reales sobre áreas existentes:
 *   - DESCENDENTE: Alta Dirección / Jefatura (DIR, SDA, SEC_ACAD) -> Subunidad -> Memorando (MEM) / Proveído (PROV) / Resolución (RES)
 *   - ASCENDENTE: Unidad técnica/coordinación -> Superior -> Informe Técnico (INF) o Solicitud/Requerimiento Interno (REQ_INT)
 *   - HORIZONTAL: Áreas equivalentes / soporte -> Oficio Interno (OFI), Solicitud/Requerimiento Interno (REQ_INT), Memorando de Coordinación (MEM) o Proveído TUPA (PROV)
 */

export type NivelJerarquicoArea = 1 | 2 | 3;

export type RelacionJerarquicaAreas = 'DESCENDENTE' | 'ASCENDENTE' | 'HORIZONTAL';

export interface RecomendacionJerarquicaDto {
  area_origen_codigo: string;
  area_destino_codigo: string;
  nivel_origen: NivelJerarquicoArea;
  nivel_destino: NivelJerarquicoArea;
  relacion: RelacionJerarquicaAreas;
  tipo_documental_sugerido: 'MEM' | 'INF' | 'REQ_INT' | 'OFI' | 'PROV';
  tipos_documentales_permitidos: ReadonlyArray<'MEM' | 'INF' | 'REQ_INT' | 'OFI' | 'PROV' | 'CONST' | 'RES'>;
  regla_aplicada: string;
}

const NIVEL_AREA_POR_CODIGO: Readonly<Record<string, NivelJerarquicoArea>> = {
  DIR: 1,
  SDA: 2,
  SEC_ACAD: 2,
  ADM: 2,
  MP: 3,
  TES: 3,
  CI: 3,
  ABAST: 3,
  PROD: 3,
  VIG: 3,
};

export function obtenerNivelJerarquicoArea(areaCodigo?: string | null): NivelJerarquicoArea {
  const norm = (areaCodigo ?? '').trim().toUpperCase();
  if (!norm) return 3;
  if (norm in NIVEL_AREA_POR_CODIGO) {
    return NIVEL_AREA_POR_CODIGO[norm];
  }
  if (norm.startsWith('COORD_')) return 3;
  return 3;
}

export function evaluarJerarquiaDocumentalEntreAreas(params: {
  areaOrigenCodigo?: string | null;
  areaDestinoCodigo?: string | null;
  contexto?: 'DERIVACION_EXPEDIENTE' | 'PEDIDO_INTERNO' | 'COMUNICACION_GENERAL';
}): RecomendacionJerarquicaDto {
  const origen = (params.areaOrigenCodigo ?? 'MP').trim().toUpperCase() || 'MP';
  const destino = (params.areaDestinoCodigo ?? '').trim().toUpperCase() || origen;
  const nivelOrigen = obtenerNivelJerarquicoArea(origen);
  const nivelDestino = obtenerNivelJerarquicoArea(destino);
  const ctx = params.contexto ?? 'DERIVACION_EXPEDIENTE';

  // Mesa de Partes al derivar expediente TUPA: siempre Proveído oficial de pase (PROV)
  if (origen === 'MP' && ctx === 'DERIVACION_EXPEDIENTE') {
    return {
      area_origen_codigo: origen,
      area_destino_codigo: destino,
      nivel_origen: nivelOrigen,
      nivel_destino: nivelDestino,
      relacion: nivelOrigen < nivelDestino ? 'DESCENDENTE' : nivelOrigen > nivelDestino ? 'ASCENDENTE' : 'HORIZONTAL',
      tipo_documental_sugerido: 'PROV',
      tipos_documentales_permitidos: ['PROV', 'OFI', 'MEM'],
      regla_aplicada:
        'Mesa de Partes deriva los expedientes hacia el área técnica o jefatura competente mediante Proveído Oficial (PROV) con trazabilidad y Orden de Cargo.',
    };
  }

  if (nivelOrigen < nivelDestino) {
    return {
      area_origen_codigo: origen,
      area_destino_codigo: destino,
      nivel_origen: nivelOrigen,
      nivel_destino: nivelDestino,
      relacion: 'DESCENDENTE',
      tipo_documental_sugerido: 'MEM',
      tipos_documentales_permitidos:
        origen === 'DIR'
          ? ['MEM', 'PROV', 'RES', 'OFI']
          : ['MEM', 'PROV', 'OFI', 'CONST'],
      regla_aplicada:
        `Comunicación jerárquica descendente (${origen} → ${destino}): corresponde Memorando (MEM)${ctx === 'DERIVACION_EXPEDIENTE' ? ' o Proveído de pase (PROV)' : ''}.`,
    };
  }

  if (nivelOrigen > nivelDestino) {
    const sugerido = ctx === 'PEDIDO_INTERNO' ? 'REQ_INT' : 'INF';
    return {
      area_origen_codigo: origen,
      area_destino_codigo: destino,
      nivel_origen: nivelOrigen,
      nivel_destino: nivelDestino,
      relacion: 'ASCENDENTE',
      tipo_documental_sugerido: sugerido,
      tipos_documentales_permitidos: ['INF', 'REQ_INT', 'PROV', 'OFI'],
      regla_aplicada:
        `Comunicación jerárquica ascendente (${origen} → ${destino}): una unidad operativa eleva Informe (INF) o Solicitud/Requerimiento Interno (REQ_INT) hacia jefatura; no corresponde emitir Memorando ascendente.`,
    };
  }

  const sugeridoHorizontal =
    ctx === 'PEDIDO_INTERNO'
      ? 'REQ_INT'
      : nivelOrigen <= 2
        ? 'MEM'
        : ctx === 'DERIVACION_EXPEDIENTE'
          ? 'PROV'
          : 'OFI';

  return {
    area_origen_codigo: origen,
    area_destino_codigo: destino,
    nivel_origen: nivelOrigen,
    nivel_destino: nivelDestino,
    relacion: 'HORIZONTAL',
    tipo_documental_sugerido: sugeridoHorizontal,
    tipos_documentales_permitidos:
      nivelOrigen <= 2
        ? ['MEM', 'OFI', 'REQ_INT', 'INF', 'PROV', 'CONST']
        : ['OFI', 'REQ_INT', 'INF', 'PROV'],
    regla_aplicada:
      `Comunicación horizontal entre pares (${origen} ↔ ${destino}): utilice ${sugeridoHorizontal} (Oficio Interno / Solicitud Interna${nivelOrigen <= 2 ? ' / Memorando de coordinación' : ' / Proveído'}).`,
  };
}

export function validarDocumentoSegunJerarquia(params: {
  tipoDocumentalCodigo: string;
  areaOrigenCodigo?: string | null;
  areaDestinoCodigo?: string | null;
}): { valido: boolean; codigo?: string; motivo?: string; sugerencia: RecomendacionJerarquicaDto } {
  const tipo = params.tipoDocumentalCodigo.trim().toUpperCase();
  const sugerencia = evaluarJerarquiaDocumentalEntreAreas({
    areaOrigenCodigo: params.areaOrigenCodigo,
    areaDestinoCodigo: params.areaDestinoCodigo,
    contexto: 'COMUNICACION_GENERAL',
  });

  if (tipo === 'MEM' && sugerencia.relacion === 'ASCENDENTE') {
    return {
      valido: false,
      codigo: 'MEMORANDO_ASCENDENTE_NO_CORRESPONDE',
      motivo:
        `Por jerarquía administrativa, ${sugerencia.area_origen_codigo} (nivel ${sugerencia.nivel_origen}) no emite Memorando hacia ${sugerencia.area_destino_codigo} (nivel ${sugerencia.nivel_destino}). Utilice Informe (INF) o Solicitud Interna (REQ_INT).`,
      sugerencia,
    };
  }

  if (tipo === 'RES' && sugerencia.area_origen_codigo !== 'DIR' && sugerencia.area_origen_codigo !== 'SDA') {
    return {
      valido: false,
      codigo: 'RESOLUCION_RESERVADA_ALTA_DIRECCION',
      motivo:
        `Solo Dirección General (DIR) o instancias directivas facultadas proyectan/emiten Resoluciones; ${sugerencia.area_origen_codigo} debe emitir Informe (INF) o Solicitud Interna (REQ_INT).`,
      sugerencia,
    };
  }

  return { valido: true, sugerencia };
}
