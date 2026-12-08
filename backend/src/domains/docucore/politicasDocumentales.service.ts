import type { Pool, PoolClient } from 'pg';
import type { ActorDocuCore } from './docucore.auth.js';
import { evaluarCompetenciaDocumental, type AccionDocumentalMemorando } from './memorandos.auth.js';
import { esModoEstrictoAutorizacion } from '../../core/auth/authorization.service.js';
import type {
  ConfiguracionTipoDocumentoDto,
  PlantillaDocumentalDisponibleDto,
  PoliticaDocumentalResueltaDto,
  ReglaActuacionRutaDocDto,
} from './motorDocumental.types.js';
import { AppError, ValidationError } from '../../shared/domain/errors/index.js';
import {
  PLANTILLA_MEMORANDO_DEFAULT,
  UUID_MEM_TIPO_DOCUMENTO,
} from './memorandos.types.js';

export function esEntornoLaboratorioPlantillas(): boolean {
  return process.env.SIGD_LAB_MODE === 'true';
}

function formatearEtiquetaPlantillaUi(
  codigo?: string | null,
  tituloFallback?: string | null,
): string {
  const norm = String(codigo ?? '').trim().toUpperCase();
  if (norm === 'MEMORANDO_A4_V1' || norm === 'MEMORANDO_A4_V2') {
    return 'Memorando General';
  }
  if (norm === 'MEMORANDO_NSP_A4_V1') {
    return 'Memorando de Inasistencia (NSP)';
  }
  return String(tituloFallback ?? '')
    .replace(/\s*—\s*Formato Ricardo\s*\([^)]+\)/gi, '')
    .replace(/\s*\[Lab[^\]]*\]/gi, '')
    .trim();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CONFIG_MEM_FALLBACK: ConfiguracionTipoDocumentoDto = {
  tipo_documental_id: UUID_MEM_TIPO_DOCUMENTO,
  codigo: 'MEM',
  nombre: 'Memorando Institucional',
  estado_implementacion: 'OPERATIVO',
  es_operativo: true,
  vigente: true,
  plantilla_codigo: 'MEMORANDO_A4_V1',
  campos_requeridos: ['area_emisora_id', 'area_destinataria_id', 'asunto', 'cuerpo'],
  firma_requerida: true,
  requiere_numeracion: true,
  flujo_aprobacion: 'AUTORIDAD_UNIDAD',
  admite_autonomo: true,
  requiere_expediente: false,
  admite_expediente: true,
  entrega_tipo: 'INTERNA',
  estados_permitidos: ['BORRADOR', 'PENDIENTE_FIRMA', 'FIRMADO', 'EMITIDO', 'ANULADO'],
  formato_numeracion: 'MEMORANDO N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
  prefijo_titulo_pdf: 'MEMORANDO',
  subtitulo_pdf: 'DOCUMENTO INTERNO INSTITUCIONAL',
  aprobado_oficial: false,
  observaciones: 'Configuración base piloto (Migración 61 pendiente de aplicación).',
};

export async function verificarTablasM61(db: Pool | PoolClient): Promise<boolean> {
  const res = await db.query<{ cfg: string | null; vinc: string | null }>(
    `SELECT to_regclass('sigd_doc.configuracion_tipo_documento')::text AS cfg,
            to_regclass('sigd_doc.documento_interno_actuacion_vinculo')::text AS vinc`,
  );
  return Boolean(res.rows[0]?.cfg && res.rows[0]?.vinc);
}

/**
 * Obtiene el catálogo completo de tipos documentales configurados.
 * Separa estrictamente los tipos OPERATIVO de los tipos EN_DISENO.
 */
export async function listarConfiguracionesTiposDocumentales(
  db: Pool | PoolClient,
): Promise<{ migracion_m61_instalada: boolean; tipos: ConfiguracionTipoDocumentoDto[] }> {
  const m61Ok = await verificarTablasM61(db);
  if (!m61Ok) {
    const resMem = await db.query<{ tipo_documental_id: string; nombre: string; exige_firma: boolean; vigente: boolean }>(
      `SELECT tipo_documental_id::text, nombre, exige_firma, vigente
         FROM sigd_doc.tipo_documento
        WHERE codigo = 'MEM'`,
    );
    const fila = resMem.rows[0];
    return {
      migracion_m61_instalada: false,
      tipos: [
        {
          ...CONFIG_MEM_FALLBACK,
          tipo_documental_id: fila?.tipo_documental_id ?? CONFIG_MEM_FALLBACK.tipo_documental_id,
          nombre: fila?.nombre ?? CONFIG_MEM_FALLBACK.nombre,
          firma_requerida: fila?.exige_firma ?? true,
          vigente: fila?.vigente ?? true,
        },
      ],
    };
  }

  const res = await db.query<{
    tipo_documental_id: string;
    codigo: string;
    nombre: string;
    estado_implementacion: 'OPERATIVO' | 'EN_DISENO' | 'SOLO_EXPEDIENTE';
    es_operativo: boolean;
    vigente: boolean;
    plantilla_codigo: string;
    campos_requeridos: string[];
    firma_requerida: boolean;
    requiere_numeracion: boolean;
    flujo_aprobacion: string;
    admite_autonomo: boolean;
    requiere_expediente: boolean;
    admite_expediente: boolean;
    entrega_tipo: 'INTERNA' | 'EXTERNA' | 'MIXTA';
    estados_permitidos: string[];
    formato_numeracion: string | null;
    prefijo_titulo_pdf: string;
    subtitulo_pdf: string | null;
    aprobado_oficial: boolean;
    observaciones: string | null;
  }>(
    `SELECT td.tipo_documental_id::text,
            td.codigo,
            td.nombre,
            c.estado_implementacion,
            c.es_operativo,
            td.vigente,
            c.plantilla_codigo,
            c.campos_requeridos,
            c.firma_requerida,
            c.requiere_numeracion,
            c.flujo_aprobacion,
            c.admite_autonomo,
            c.requiere_expediente,
            c.admite_expediente,
            c.entrega_tipo,
            c.estados_permitidos,
            c.formato_numeracion,
            c.prefijo_titulo_pdf,
            p.subtitulo_encabezado AS subtitulo_pdf,
            c.aprobado_oficial,
            c.observaciones
       FROM sigd_doc.configuracion_tipo_documento c
       JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = c.tipo_documental_id
  LEFT JOIN LATERAL (
         SELECT subtitulo_encabezado
           FROM sigd_doc.plantilla_documental pd
          WHERE pd.tipo_documental_id = td.tipo_documental_id
          ORDER BY (pd.codigo = c.plantilla_codigo) DESC, pd.vigente DESC, pd.version DESC
          LIMIT 1
       ) p ON TRUE
      ORDER BY c.es_operativo DESC,
               CASE c.estado_implementacion WHEN 'OPERATIVO' THEN 1 WHEN 'EN_DISENO' THEN 2 ELSE 3 END,
               td.codigo ASC`,
  );

  const mapPlantillasPorTipo = new Map<string, PlantillaDocumentalDisponibleDto[]>();
  try {
    const resPlantillas = await db.query<{
      tipo_documental_id: string;
      codigo: string;
      version: number;
      titulo_encabezado: string;
      subtitulo_encabezado: string;
      esquema_campos: Record<string, unknown> | null;
      vigente: boolean;
      aprobado_oficial: boolean;
    }>(
      `SELECT pd.tipo_documental_id::text,
              pd.codigo,
              pd.version,
              pd.titulo_encabezado,
              pd.subtitulo_encabezado,
              pd.esquema_campos,
              pd.vigente,
              pd.aprobado_oficial
         FROM sigd_doc.plantilla_documental pd
        WHERE pd.vigente = true
        ORDER BY pd.version ASC, pd.codigo ASC`,
    );

    const labHabilitado = esEntornoLaboratorioPlantillas();
    for (const fila of resPlantillas?.rows ?? []) {
      const esquema = fila.esquema_campos ?? {};
      const soloLab = esquema.laboratorio_solo === true;
      const coincideDefecto = res.rows.some(
        (t) => t.tipo_documental_id === fila.tipo_documental_id && t.plantilla_codigo === fila.codigo,
      );
      // Fuera de laboratorio solo se exponen plantillas oficialmente aprobadas o la predeterminada v1
      if (soloLab && !fila.aprobado_oficial && !coincideDefecto && !labHabilitado) {
        continue;
      }

      const especialidad =
        String(esquema.especialidad ?? '').toUpperCase() === 'NSP' ? 'NSP' : 'GENERAL';
      const etiquetaBruta =
        typeof esquema.etiqueta_ui === 'string' && esquema.etiqueta_ui.trim().length > 0
          ? esquema.etiqueta_ui.trim()
          : `${fila.titulo_encabezado} (${fila.codigo})`;
      const etiquetaUi = formatearEtiquetaPlantillaUi(fila.codigo, etiquetaBruta);

      const lista = mapPlantillasPorTipo.get(fila.tipo_documental_id) ?? [];
      lista.push({
        codigo: fila.codigo,
        version: Number(fila.version) || 1,
        etiqueta_ui: etiquetaUi,
        subtitulo_encabezado: fila.subtitulo_encabezado,
        especialidad,
        es_predeterminada: coincideDefecto,
        aprobado_oficial: fila.aprobado_oficial === true,
        laboratorio_solo: soloLab,
      });
      mapPlantillasPorTipo.set(fila.tipo_documental_id, lista);
    }
  } catch {
    // Entornos con mocks unitarios parciales o migración previa continúan usando la plantilla por defecto
  }

  return {
    migracion_m61_instalada: true,
    tipos: res.rows.map((r) => {
      const disponibles = mapPlantillasPorTipo.get(r.tipo_documental_id);
      return {
        ...r,
        campos_requeridos: Array.isArray(r.campos_requeridos) ? r.campos_requeridos : [],
        estados_permitidos: Array.isArray(r.estados_permitidos) ? r.estados_permitidos : [],
        subtitulo_pdf: r.subtitulo_pdf ?? 'DOCUMENTO INTERNO INSTITUCIONAL',
        plantillas_disponibles:
          disponibles && disponibles.length > 0
            ? disponibles.sort((a, b) => Number(b.es_predeterminada) - Number(a.es_predeterminada) || a.version - b.version)
            : [
                {
                  codigo: r.plantilla_codigo,
                  version: 1,
                  etiqueta_ui: formatearEtiquetaPlantillaUi(r.plantilla_codigo, r.nombre),
                  subtitulo_encabezado: r.subtitulo_pdf ?? 'DOCUMENTO INTERNO INSTITUCIONAL',
                  especialidad: 'GENERAL',
                  es_predeterminada: true,
                  aprobado_oficial: r.aprobado_oficial === true,
                  laboratorio_solo: false,
                },
              ],
      };
    }),
  };
}

export async function resolverPlantillaDocumentalPermitida(
  db: Pool | PoolClient,
  configTipo: ConfiguracionTipoDocumentoDto,
  plantillaCodigoSolicitada?: string | null,
): Promise<{
  codigo: string;
  version: number;
  especialidad: 'GENERAL' | 'NSP';
  aprobado_oficial: boolean;
}> {
  const codigoNorm = (plantillaCodigoSolicitada ?? '').trim().toUpperCase();
  const codigoEfectivo = codigoNorm || configTipo.plantilla_codigo || PLANTILLA_MEMORANDO_DEFAULT;

  if (codigoEfectivo === configTipo.plantilla_codigo) {
    return {
      codigo: configTipo.plantilla_codigo,
      version: 1,
      especialidad: 'GENERAL',
      aprobado_oficial: configTipo.aprobado_oficial === true,
    };
  }

  if (configTipo.codigo.toUpperCase() !== 'MEM') {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'plantilla_codigo',
          reason: `El tipo documental ${configTipo.codigo} solo admite su plantilla base (${configTipo.plantilla_codigo}).`,
        },
      ],
    });
  }

  const res = await db.query<{
    codigo: string;
    version: number;
    vigente: boolean;
    aprobado_oficial: boolean;
    esquema_campos: Record<string, unknown> | null;
  }>(
    `SELECT codigo, version, vigente, aprobado_oficial, esquema_campos
       FROM sigd_doc.plantilla_documental
      WHERE tipo_documental_id = $1::uuid
        AND UPPER(codigo) = $2
      ORDER BY vigente DESC, version DESC
      LIMIT 1`,
    [configTipo.tipo_documental_id, codigoEfectivo],
  );

  const fila = res.rows[0];
  if (!fila || !fila.vigente) {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'plantilla_codigo',
          reason: `La plantilla '${codigoEfectivo}' no existe o no está vigente para el tipo documental ${configTipo.codigo}.`,
        },
      ],
    });
  }

  const esquema = fila.esquema_campos ?? {};
  const labHabilitado = esEntornoLaboratorioPlantillas();
  if ((esquema.laboratorio_solo === true || !fila.aprobado_oficial) && !fila.aprobado_oficial && !labHabilitado) {
    throw new AppError({
      status: 422,
      code: 'PLANTILLA_NO_HABILITADA_FUERA_DE_LABORATORIO',
      message: `La plantilla '${fila.codigo}' aún no cuenta con aprobación oficial y solo está habilitada para revisión en sigd_lab.`,
    });
  }

  const especialidad =
    String(esquema.especialidad ?? '').toUpperCase() === 'NSP' ? 'NSP' : 'GENERAL';

  return {
    codigo: fila.codigo,
    version: Number(fila.version) || 1,
    especialidad,
    aprobado_oficial: fila.aprobado_oficial === true,
  };
}

export async function obtenerConfiguracionTipoPorCodigoOId(
  db: Pool | PoolClient,
  codigoOId: string,
): Promise<ConfiguracionTipoDocumentoDto | null> {
  const { tipos } = await listarConfiguracionesTiposDocumentales(db);
  const norm = codigoOId.trim().toUpperCase();
  return (
    tipos.find(
      (t) =>
        t.codigo.toUpperCase() === norm ||
        t.tipo_documental_id.toUpperCase() === norm,
    ) ?? null
  );
}

export function formatearNumeroPorConfiguracion(
  formato: string | null | undefined,
  correlativo: number,
  anioFiscal: number,
  siglaEmisor: string,
): string {
  const plant = formato?.trim() || 'MEMORANDO N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}';
  return plant
    .replace('{CORRELATIVO}', String(correlativo).padStart(6, '0'))
    .replace('{ANIO}', String(anioFiscal))
    .replace('{SIGLA}', siglaEmisor);
}

/**
 * Evalúa la política organizacional por área (OrganiCore ltree) + tipo documental + acción:
 *  - Solo hereda desde un ancestro cuando `aplica_subarbol = true` en `sigd_doc.politica_documental_unidad`.
 *  - Nunca convierte la mera pertenencia a un área o subárbol en autoridad de firma criptográfica.
 */
export async function evaluarPoliticaDocumentalUnidad(
  db: Pool | PoolClient,
  actor: ActorDocuCore,
  params: {
    areaEmisoraId: string;
    areaDestinatariaId?: string | null;
    estadoDocumento?: string | null;
    creadoPor?: string | null;
    tipoDocumentalCodigo: string;
    accion: AccionDocumentalMemorando;
  },
): Promise<PoliticaDocumentalResueltaDto> {
  const tipoCodigo = params.tipoDocumentalCodigo.toUpperCase();
  const accionBase = params.accion === 'ACUSAR' ? 'RECEPCIONAR' : params.accion;
  const esResolucion = tipoCodigo === 'RES';

  if (esResolucion && ['PREPARAR_FIRMA', 'FIRMAR', 'EMITIR'].includes(accionBase)) {
    return {
      autorizado: false,
      codigo_denegacion: 'RES_FIRMA_EMISION_BLOQUEADA_FASE2A',
      motivo_denegacion:
        'La preparación de firma, firma digital y emisión oficial de Resoluciones Institucionales están deshabilitadas en Bloque 5B-3 Fase 2A (pendientes de homologación, PKI RENIEC e integración Fase 2B).',
      fuente_politica: 'BLOQUEO_ESTRICITO_FASE2A_RES',
      herencia_ltree: false,
      area_politica_id: null,
      area_politica_codigo: null,
      aprobado_oficial: false,
    };
  }

  const configTipo = await obtenerConfiguracionTipoPorCodigoOId(db, tipoCodigo);
  const sinFirmaPorTipo = Boolean(configTipo && !configTipo.firma_requerida && accionBase === 'EMITIR');

  // 1. Evaluar primero la competencia estructural estricta de DocuCore/OrganiCore
  //    (para tipos con firma_requerida = false que consolidan sin firma, validar adscripción vigente;
  //     nunca eximir FIRMA_FIRMAR cuando firma_requerida = true).
  const competenciaBase = await evaluarCompetenciaDocumental(db, actor, {
    areaEmisoraId: params.areaEmisoraId,
    areaDestinatariaId: params.areaDestinatariaId,
    estadoDocumento: params.estadoDocumento,
    creadoPor: params.creadoPor,
    tipoDocumentalCodigo: tipoCodigo,
    accion: sinFirmaPorTipo ? 'REDACTAR' : params.accion,
  });

  if (!competenciaBase.autorizado) {
    return {
      autorizado: false,
      codigo_denegacion: competenciaBase.codigoDenegacion,
      motivo_denegacion: competenciaBase.motivoDenegacion,
      fuente_politica: 'COMPETENCIA_ESTRUCTURAL_FAIL_CLOSED',
      herencia_ltree: false,
      area_politica_id: null,
      area_politica_codigo: null,
      aprobado_oficial: false,
    };
  }

  // 2. Verificar si M61 tiene políticas configuradas para esta unidad/subárbol y tipo documental
  const m61Ok = await verificarTablasM61(db);
  if (!m61Ok || !UUID_RE.test(params.areaEmisoraId)) {
    if (esResolucion) {
      return {
        autorizado: false,
        codigo_denegacion: 'POLITICA_RES_EXPLICITA_AUSENTE',
        motivo_denegacion:
          'Denegación por defecto: el tipo documental RES exige tablas de política explícita (M61/M73) y unidad orgánica válida.',
        fuente_politica: 'DENEGACION_POR_DEFECTO_RES',
        herencia_ltree: false,
        area_politica_id: null,
        area_politica_codigo: null,
        aprobado_oficial: false,
      };
    }
    return {
      autorizado: true,
      codigo_denegacion: null,
      motivo_denegacion: null,
      fuente_politica: competenciaBase.fuenteAutoridad ?? 'M58_PILOTO_BASE',
      herencia_ltree: false,
      area_politica_id: params.areaEmisoraId,
      area_politica_codigo: null,
      aprobado_oficial: false,
    };
  }

  const usaPoliticaRevisarDirecta = esResolucion || tipoCodigo === 'INF';
  const areaObjetivoPoliticaId =
    (accionBase === 'RECEPCIONAR' || (usaPoliticaRevisarDirecta && accionBase === 'REVISAR')) &&
    params.areaDestinatariaId &&
    UUID_RE.test(params.areaDestinatariaId)
      ? params.areaDestinatariaId
      : params.areaEmisoraId;

  const accionPolitica =
    usaPoliticaRevisarDirecta ? accionBase : accionBase === 'REVISAR' ? 'REDACTAR' : accionBase;

  // Buscar coincidencia directa o por ancestro ltree ONLY si aplica_subarbol = true
  const resPol = await db.query<{
    politica_id: string;
    area_id: string;
    area_codigo: string;
    aplica_subarbol: boolean;
    roles_permitidos: string[];
    requiere_autoridad_firma: boolean;
    alcance: string;
    aprobado_oficial: boolean;
    es_directa: boolean;
    distancia_jerarquica: number;
  }>(
    `SELECT p.politica_id::text,
            p.area_id::text,
            a_pol.codigo AS area_codigo,
            p.aplica_subarbol,
            p.roles_permitidos,
            p.requiere_autoridad_firma,
            p.alcance,
            p.aprobado_oficial,
            (p.area_id = a_obj.area_id) AS es_directa,
            (nlevel(a_obj.path) - nlevel(a_pol.path)) AS distancia_jerarquica
       FROM sigd_doc.politica_documental_unidad p
       JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = p.tipo_documental_id
       JOIN sigd_org.area a_pol ON a_pol.area_id = p.area_id AND a_pol.vigente = true
       JOIN sigd_org.area a_obj ON a_obj.area_id = $1::uuid AND a_obj.vigente = true
      WHERE td.codigo = $2
        AND p.accion = $3
        AND p.vigente = true
        AND (
          p.area_id = a_obj.area_id
          OR (p.aplica_subarbol = true AND a_obj.path <@ a_pol.path)
        )
      ORDER BY (p.area_id = a_obj.area_id) DESC, nlevel(a_pol.path) DESC
      LIMIT 1`,
    [areaObjetivoPoliticaId, tipoCodigo, accionPolitica],
  );

  const modoEstricto = esModoEstrictoAutorizacion();
  const tienePermisoCanonicoEnPerfil = ((): boolean => {
    const perms = actor.permisosActivos;
    if (!perms || perms.size === 0) return false;
    switch (accionPolitica) {
      case 'REDACTAR':
        return perms.has('DOCUMENTO_REDACTAR');
      case 'PREPARAR_FIRMA':
        return perms.has('DOCUMENTO_PREPARAR_FIRMA') || perms.has('DOCUMENTO_FIRMAR') || perms.has('FIRMA_FIRMAR');
      case 'FIRMAR':
        return perms.has('DOCUMENTO_FIRMAR') || perms.has('FIRMA_FIRMAR');
      case 'EMITIR':
        return perms.has('DOCUMENTO_EMITIR') || perms.has('DOCUMENTO_FIRMAR') || perms.has('FIRMA_FIRMAR');
      case 'RECEPCIONAR':
        return perms.has('DOCUMENTO_RECEPCIONAR');
      case 'REVISAR':
        return (
          perms.has('DOCUMENTO_REVISAR') ||
          perms.has('DOCUMENTO_VER') ||
          perms.has('DOCUMENTO_REDACTAR')
        );
      default:
        return perms.has('DOCUMENTO_VER');
    }
  })();

  // Verificar si existen políticas explícitas para este tipo documental en absoluto:
  // si hay matriz cargada para la unidad/tipo y ninguna habilita la acción en el área ni subárbol,
  // validar de forma conservadora (para RES rige DENEGACIÓN POR DEFECTO sin permisos implícitos).
  if (resPol.rowCount === 0) {
    if (esResolucion) {
      return {
        autorizado: false,
        codigo_denegacion: 'POLITICA_RES_EXPLICITA_AUSENTE',
        motivo_denegacion: `Denegación por defecto: no existe política documental explícita vigente en la unidad para '${accionPolitica}' sobre Resoluciones Institucionales (RES).`,
        fuente_politica: 'DENEGACION_POR_DEFECTO_RES',
        herencia_ltree: false,
        area_politica_id: null,
        area_politica_codigo: null,
        aprobado_oficial: false,
      };
    }

    if (accionBase === 'REVISAR') {
      return {
        autorizado: true,
        codigo_denegacion: null,
        motivo_denegacion: null,
        fuente_politica: competenciaBase.fuenteAutoridad ?? 'REVISAR_COMPETENCIA_BASE',
        herencia_ltree: false,
        area_politica_id: null,
        area_politica_codigo: null,
        aprobado_oficial: false,
      };
    }

    if (modoEstricto && tienePermisoCanonicoEnPerfil) {
      return {
        autorizado: true,
        codigo_denegacion: null,
        motivo_denegacion: null,
        fuente_politica: `${competenciaBase.fuenteAutoridad ?? 'COMPETENCIA'}+PERMISO_CANONICO_RBAC02`,
        herencia_ltree: false,
        area_politica_id: params.areaEmisoraId,
        area_politica_codigo: null,
        aprobado_oficial: false,
      };
    }

    // Comprobar si la tabla tiene alguna política cargada para ese tipo documental
    const resHayPolTipo = await db.query<{ existe: boolean }>(
      `SELECT EXISTS(
         SELECT 1
           FROM sigd_doc.politica_documental_unidad p
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = p.tipo_documental_id
          WHERE td.codigo = $1 AND p.vigente = true
       ) AS existe`,
      [tipoCodigo],
    );
    if (resHayPolTipo.rows[0]?.existe) {
      return {
        autorizado: false,
        codigo_denegacion: 'POLITICA_UNIDAD_NO_HABILITADA',
        motivo_denegacion: `La unidad orgánica no cuenta con política documental vigente ni herencia ltree explícita (aplica_subarbol = true) para '${accionPolitica}' en tipo '${tipoCodigo}'.`,
        fuente_politica: 'POLITICA_DOCUMENTAL_UNIDAD',
        herencia_ltree: false,
        area_politica_id: null,
        area_politica_codigo: null,
        aprobado_oficial: false,
      };
    }

    return {
      autorizado: true,
      codigo_denegacion: null,
      motivo_denegacion: null,
      fuente_politica: competenciaBase.fuenteAutoridad ?? 'SIN_POLITICA_RESTRICTIVA',
      herencia_ltree: false,
      area_politica_id: null,
      area_politica_codigo: null,
      aprobado_oficial: false,
    };
  }

  const pol = resPol.rows[0];
  const rolesPermitidos = Array.isArray(pol.roles_permitidos)
    ? pol.roles_permitidos.map((r) => String(r).toUpperCase())
    : [];

  if (esResolucion && rolesPermitidos.length === 0) {
    return {
      autorizado: false,
      codigo_denegacion: 'POLITICA_RES_SIN_ROLES_HABILITADOS',
      motivo_denegacion: `La política de ${pol.area_codigo} mantiene bloqueada la actuación '${accionPolitica}' para Resoluciones Institucionales (RES).`,
      fuente_politica: 'DENEGACION_POR_DEFECTO_RES',
      herencia_ltree: !pol.es_directa,
      area_politica_id: pol.area_id,
      area_politica_codigo: pol.area_codigo,
      aprobado_oficial: pol.aprobado_oficial,
    };
  }

  if (rolesPermitidos.length > 0) {
    const tieneRolEnPolitica = actor.roles.some((r) => rolesPermitidos.includes(r.toUpperCase()));
    const bypassPermisoCanonico = !esResolucion && modoEstricto && tienePermisoCanonicoEnPerfil;
    if (!tieneRolEnPolitica && !bypassPermisoCanonico) {
      return {
        autorizado: false,
        codigo_denegacion: 'ROL_NO_PERMITIDO_POR_POLITICA_UNIDAD',
        motivo_denegacion: `La política de ${pol.area_codigo} para ${tipoCodigo}/${accionPolitica} exige uno de los roles: ${rolesPermitidos.join(', ')}.`,
        fuente_politica: 'POLITICA_DOCUMENTAL_UNIDAD',
        herencia_ltree: !pol.es_directa,
        area_politica_id: pol.area_id,
        area_politica_codigo: pol.area_codigo,
        aprobado_oficial: pol.aprobado_oficial,
      };
    }
  }

  return {
    autorizado: true,
    codigo_denegacion: null,
    motivo_denegacion: null,
    fuente_politica: `${competenciaBase.fuenteAutoridad ?? 'COMPETENCIA'}+POLITICA_${pol.area_codigo}`,
    herencia_ltree: !pol.es_directa,
    area_politica_id: pol.area_id,
    area_politica_codigo: pol.area_codigo,
    aprobado_oficial: pol.aprobado_oficial,
  };
}

/**
 * Consulta reglas configuradas para actuaciones RutaDoc en un área emisora.
 */
export async function consultarReglasActuacionRutaDoc(
  db: Pool | PoolClient,
  areaOrigenId?: string | null,
): Promise<Record<string, ReglaActuacionRutaDocDto[]>> {
  const m61Ok = await verificarTablasM61(db);
  if (!m61Ok) {
    const { tipos } = await listarConfiguracionesTiposDocumentales(db);
    const mem = tipos[0];
    if (!mem) return {};
    return {
      DERIVAR: [
        {
          accion_rutadoc: 'DERIVAR',
          tipo_documental_id: mem.tipo_documental_id,
          tipo_documental_codigo: mem.codigo,
          tipo_documental_nombre: mem.nombre,
          es_operativo: true,
          firma_requerida: mem.firma_requerida,
          requiere_numeracion: mem.requiere_numeracion,
          modo_sustento: 'OPCIONAL',
          exige_estado_minimo: 'EMITIDO',
          aprobado_oficial: false,
        },
      ],
    };
  }

  const areaParam = areaOrigenId && UUID_RE.test(areaOrigenId) ? areaOrigenId : null;
  const res = await db.query<{
    accion_rutadoc: string;
    tipo_documental_id: string;
    tipo_documental_codigo: string;
    tipo_documental_nombre: string;
    es_operativo: boolean;
    firma_requerida: boolean;
    requiere_numeracion: boolean;
    modo_sustento: 'OBLIGATORIO' | 'OPCIONAL' | 'NO_REQUIERE';
    exige_estado_minimo: string;
    aprobado_oficial: boolean;
  }>(
    `SELECT DISTINCT ON (r.accion_rutadoc, r.tipo_documental_id)
            r.accion_rutadoc,
            r.tipo_documental_id::text,
            td.codigo AS tipo_documental_codigo,
            td.nombre AS tipo_documental_nombre,
            c.es_operativo,
            c.firma_requerida,
            c.requiere_numeracion,
            r.modo_sustento,
            r.exige_estado_minimo,
            r.aprobado_oficial
       FROM sigd_doc.regla_actuacion_documental_rutadoc r
       JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = r.tipo_documental_id
       JOIN sigd_doc.configuracion_tipo_documento c ON c.tipo_documental_id = r.tipo_documental_id
      WHERE r.vigente = true
        AND (r.area_origen_id IS NULL OR ($1::uuid IS NOT NULL AND r.area_origen_id = $1::uuid))
      ORDER BY r.accion_rutadoc, r.tipo_documental_id, (r.area_origen_id IS NOT NULL) DESC`,
    [areaParam],
  );

  const agrupado: Record<string, ReglaActuacionRutaDocDto[]> = {};
  for (const row of res.rows) {
    if (!agrupado[row.accion_rutadoc]) {
      agrupado[row.accion_rutadoc] = [];
    }
    agrupado[row.accion_rutadoc].push(row);
  }
  return agrupado;
}
