import type { Pool } from 'pg';
import { ValidationError, NotFoundError } from '../../shared/domain/errors/index.js';
import type { RadicacionVirtualInput } from './tramites.schemas.js';
import { TesoreriaService } from '../tesoreria/tesoreria.service.js';
import { TesoreriaRepository } from '../tesoreria/tesoreria.repository.js';
import { CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO } from './catalogoDocumentalTupa2026.js';
import { construirRequerimientosYAnexosProcedimiento } from './requerimientosAnexosTupa.service.js';
import { obtenerClasificacionProcedimiento } from './clasificacionCatalogoTupa.js';
import { obtenerResultadoFinalProcedimiento } from './resultadosFinalesTupa.js';

type Consulta = Pick<Pool, 'query'>;
export type ClasificacionAdjunto = 'EXPEDIENTE' | 'ANEXO';
interface TipoDocumento { id: string; codigo: string; nombre: string; condicion: string | null }
function esRequisitoFut(requisito: { codigo: string; nombre?: string; tipos?: TipoDocumento[] }) {
  const codigo = requisito.codigo.trim().toUpperCase();
  const nombre = (requisito.nombre ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  return codigo === 'FUT' || /(?:^|[-_])FUT$/.test(codigo) ||
    (requisito.tipos?.length ? requisito.tipos.every((tipo) => tipo.codigo.toUpperCase() === 'FUT') : false) ||
    (/SOLICITUD/.test(nombre) && /\bFUT\b/.test(nombre));
}
function retirarInstruccionesFut(texto: string) {
  return texto.split(/(?<=[.!?])\s+/u).filter((frase) => !/\bFUT\b|Solicitud\s+Única\s+de\s+Trámite/i.test(frase)).join(' ').trim();
}
export interface RequisitoDocumental {
  id: string;
  codigo: string;
  nombre: string;
  descripcion?: string;
  obligatorio: boolean;
  clasificacion: ClasificacionAdjunto;
  formatosAdmitidos?: readonly string[];
  observaciones?: string;
  fuente?: string;
  estadoValidacion?: string;
  versionTupa?: string;
  tipos: TipoDocumento[];
}
export interface DocumentoClasificado {
  tipoDocumentalId: string;
  requisitoId?: string;
  clasificacion?: ClasificacionAdjunto;
}

export async function leerRequisitosDocumentales(c: Consulta, procedimiento: string) {
  const filas = await c.query<{ id: string; codigo: string; nombre: string; obligatorio: boolean; tipos: TipoDocumento[] }>(`
    SELECT r.requisito_id AS id,r.codigo,r.denominacion AS nombre,r.obligatorio,
      COALESCE(json_agg(json_build_object('id',td.tipo_documental_id,'codigo',td.codigo,'nombre',td.nombre,
        'condicion',x.condicion_json_pointer) ORDER BY td.codigo) FILTER(WHERE td.tipo_documental_id IS NOT NULL),'[]') AS tipos
    FROM sigd_doc.requisito r
    LEFT JOIN sigd_doc.tipo_documento_requisito x ON x.requisito_id=r.requisito_id
    LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id=x.tipo_documental_id AND td.vigente
    WHERE r.tipo_tramite_id=$1::uuid GROUP BY r.requisito_id ORDER BY r.orden,r.codigo`, [procedimiento]);
  const requisitos: RequisitoDocumental[] = filas.rows
    .filter(r => r.codigo !== 'COMPROBANTE_PAGO' && !esRequisitoFut(r) && !(r.tipos.length > 0 && r.tipos.every(t => t.codigo === 'COMPROBANTE_PAGO')))
    .map(r => ({ ...r, tipos: r.tipos.filter(t => t.codigo !== 'COMPROBANTE_PAGO' && t.codigo !== 'FUT'),
      clasificacion: r.codigo === 'ANEXO' || r.codigo.startsWith('ANEXO_') || r.tipos.some(t => t.codigo === 'ANEXO') ? 'ANEXO' : 'EXPEDIENTE' }));
  return requisitos;
}

/** Añade detalle documental al catálogo institucional; los importes siguen viniendo de M10. */
export async function obtenerDocumentacionTramite(pool: Pool, id: string) {
  const procRes = await pool.query<{ tipo_tramite_id: string; codigo: string; denominacion: string; plazo_dias: number | null }>(
    'SELECT tipo_tramite_id, codigo, denominacion, plazo_dias FROM sigd_doc.tipo_tramite_tupa WHERE tipo_tramite_id = $1::uuid AND vigente = TRUE',
    [id],
  );
  const procDb = procRes.rows[0];
  if (!procDb) throw new NotFoundError({ detail: 'El procedimiento no está vigente.' });

  const [catalogoTesoreria, requisitosDb, tiposGeneralesRes] = await Promise.all([
    new TesoreriaService(new TesoreriaRepository(pool)).catalogo().catch(() => []),
    leerRequisitosDocumentales(pool, id),
    pool.query<{ tipo_documental_id: string; codigo: string; nombre: string }>(
      "SELECT tipo_documental_id, codigo, nombre FROM sigd_doc.tipo_documento WHERE vigente = TRUE",
    ),
  ]);

  const tramite = catalogoTesoreria.find((t) => t.id === id);
  const configDoc = CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO.get(procDb.codigo.toUpperCase());

  const tipoFut = tiposGeneralesRes.rows.find((t) => t.codigo === 'FUT');
  const tipoAnexo = tiposGeneralesRes.rows.find((t) => t.codigo === 'ANEXO');
  const tipoPago = tiposGeneralesRes.rows.find((t) => t.codigo === 'COMPROBANTE_PAGO');

  let requisitosFinales: RequisitoDocumental[] = requisitosDb.filter((r) => !esRequisitoFut(r));
  if (requisitosFinales.length === 0 && configDoc) {
    const todos = [...configDoc.requisitos, ...configDoc.anexos].filter(
      (req) => !esRequisitoFut(req) && req.codigo !== 'COMPROBANTE_PAGO',
    );
    requisitosFinales = todos.map((req) => {
      const tipoDoc = req.codigo === 'COMPROBANTE_PAGO'
        ? (tipoPago ?? tipoAnexo)
        : (tiposGeneralesRes.rows.find((t) => t.codigo === req.codigo) ?? tipoAnexo ?? tipoFut);
      return {
        id: req.id,
        codigo: req.codigo,
        nombre: req.nombre,
        descripcion: req.descripcion,
        obligatorio: req.obligatorio,
        clasificacion: req.clasificacion,
        formatosAdmitidos: req.formatosAdmitidos,
        observaciones: req.observaciones,
        fuente: req.fuente,
        estadoValidacion: req.estadoValidacion,
        versionTupa: req.versionTupa,
        tipos: tipoDoc
          ? [{ id: tipoDoc.tipo_documental_id, codigo: tipoDoc.codigo, nombre: tipoDoc.nombre, condicion: null }]
          : [],
      };
    });
  }

  const esRequisitoDni = (r: { codigo?: string; nombre?: string }) =>
    /DNI/i.test(r.codigo ?? '') || /\bDNI\b|Documento\s+Nacional\s+de\s+Identidad/i.test(r.nombre ?? '');

  requisitosFinales = requisitosFinales.map((r) =>
    esRequisitoDni(r)
      ? {
          ...r,
          formatosAdmitidos: ['application/pdf', 'image/jpeg', 'image/png'],
        }
      : r,
  );

  const requisitosExp = requisitosFinales.filter((r) => r.clasificacion === 'EXPEDIENTE');
  const anexosExp = requisitosFinales.filter((r) => r.clasificacion === 'ANEXO');
  const tarifaUnica = tramite?.tarifas.length === 1 ? tramite.tarifas[0] : null;
  const clasif = obtenerClasificacionProcedimiento(procDb.codigo);
  const condicionFinancieraBase = tramite?.condicionFinanciera ?? 'PENDIENTE_VALIDACION';
  const condicionFinancieraEfectiva =
    condicionFinancieraBase === 'PENDIENTE_VALIDACION' && clasif?.esTarifaVariable
      ? 'TARIFA_VARIABLE'
      : condicionFinancieraBase;
  const estructuraReqAnx = construirRequerimientosYAnexosProcedimiento({
    codigo: procDb.codigo,
    denominacion: procDb.denominacion,
    condicionFinanciera: condicionFinancieraEfectiva,
    importeTarifa: tarifaUnica?.importe ?? clasif?.tarifaFija ?? null,
    requisitosDocumentalesActivos: requisitosFinales,
  });

  const notaLimpia = (() => {
    const obs = retirarInstruccionesFut(configDoc?.observacionInstitucional ?? '')
      .replace(/Opción\s+A\s*[—-]\s*/gi, '')
      .replace(/Parámetro operativo:[^.]*\./gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (clasif?.esTarifaVariable && clasif.notaTarifaVariable) return clasif.notaTarifaVariable;
    if (clasif?.requiereDisponibilidad) {
      return 'El área responsable confirmará disponibilidad antes de habilitar el pago en Tesorería.';
    }
    return obs || 'Los documentos requeridos se adjuntan en formato digital. Los pagos, cuando correspondan, se gestionan en Tesorería.';
  })();

  const plazoDiasReal = procDb.plazo_dias ?? configDoc?.plazoDias ?? null;
  const plazoVisibleCalculado =
    plazoDiasReal !== null && plazoDiasReal !== undefined
      ? `${plazoDiasReal} ${plazoDiasReal === 1 ? 'día hábil' : 'días hábiles'}`
      : (clasif?.plazoVisible && clasif.plazoVisible !== 'Por confirmar'
          ? clasif.plazoVisible
          : clasif?.requiereDisponibilidad
            ? 'Según disponibilidad del área'
            : 'Hasta 30 días hábiles (LPAG Art. 39)');

  return {
    id: procDb.tipo_tramite_id,
    codigo: procDb.codigo,
    codigoVisible: configDoc?.codigoVisible ?? procDb.codigo,
    numeroVisible: configDoc?.numeroVisible ?? '001',
    denominacion: procDb.denominacion,
    categoriaProcedimiento: estructuraReqAnx.categoria,
    categoriaEtiqueta: clasif?.categoriaVisible ?? estructuraReqAnx.categoriaEtiqueta,
    categoriaVisible: clasif?.categoriaVisible ?? estructuraReqAnx.categoriaEtiqueta,
    familiaFuncional: clasif?.familiaFuncional ?? 'TRAMITE',
    modalidadAtencion: clasif?.modalidadAtencion ?? 'SOLICITUD_PUBLICA_CON_FUT',
    requiereDisponibilidad: clasif?.requiereDisponibilidad ?? false,
    condicionFinanciera: condicionFinancieraEfectiva,
    tarifa: tarifaUnica,
    tarifaVisible: tarifaUnica
      ? `S/ ${Number(tarifaUnica.importe).toFixed(2)}`
      : (clasif?.tarifaVisible ?? null),
    esTarifaVariable: clasif?.esTarifaVariable ?? false,
    variantesTarifarias: clasif?.variantesTarifarias ?? [],
    requiereContrato: Boolean(clasif?.requiereContrato),
    resultadoFinal: obtenerResultadoFinalProcedimiento(procDb.codigo) ?? null,
    unidadCobro: clasif?.unidadCobro ?? 'por trámite',
    plazoVisible: plazoVisibleCalculado,
    asuntoSugerido: clasif?.asuntoSugerido ?? `Solicito atención del procedimiento ${procDb.denominacion}.`,
    estadoValidacion: configDoc?.estadoValidacion ?? 'VALIDADO',
    sinAnexosEspecificos: configDoc?.sinAnexosEspecificos ?? (anexosExp.length === 0),
    observacionInstitucional: notaLimpia,
    unidadRecepcion: configDoc?.unidadRecepcion ?? 'Mesa de Partes (MP)',
    unidadResponsable: clasif?.areaResponsableVisible ?? configDoc?.unidadResponsable ?? 'Secretaría Académica (SEC)',
    autoridadResolutiva: configDoc?.autoridadResolutiva ?? 'Dirección General',
    plazoDias: clasif?.requiereDisponibilidad ? null : plazoDiasReal,
    silencioAdministrativo: configDoc?.silencioAdministrativo ?? null,
    versionTupa: configDoc?.versionTupa ?? 'TUPA-2026-V1',
    requisitos: requisitosExp,
    anexos: anexosExp,
    requerimientosProcedimiento: estructuraReqAnx.requerimientosProcedimiento,
    anexosProcedimiento: estructuraReqAnx.anexosProcedimiento,
    nota: notaLimpia,
  };
}

/** Valida pertenencia y obligatoriedad contra PostgreSQL antes de generar el CUT. */
export async function validarDocumentacionTramite(c: Consulta, datos: RadicacionVirtualInput) {
  let requisitos = await leerRequisitosDocumentales(c, datos.idTipoTramiteTupa);
  const tiposGenerales = (await c.query<{ id: string; codigo: string; nombre: string }>(
    "SELECT tipo_documental_id AS id, codigo, nombre FROM sigd_doc.tipo_documento WHERE codigo IN ('FUT','ANEXO') AND vigente=TRUE"
  )).rows;

  if (requisitos.length === 0) {
    const proc = (await c.query<{ codigo: string }>(
      'SELECT codigo FROM sigd_doc.tipo_tramite_tupa WHERE tipo_tramite_id=$1::uuid',
      [datos.idTipoTramiteTupa]
    )).rows[0];
    const configDoc = proc?.codigo
      ? CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO.get(proc.codigo.toUpperCase())
      : undefined;
    if (configDoc) {
      const tipoFut = tiposGenerales.find(t => t.codigo === 'FUT');
      const tipoAnx = tiposGenerales.find(t => t.codigo === 'ANEXO');
      requisitos = [...configDoc.requisitos, ...configDoc.anexos]
        .filter((req) => !esRequisitoFut(req) && req.codigo !== 'COMPROBANTE_PAGO')
        .map(req => {
        const td = req.codigo === 'DNI_AMBAS_CARAS'
          ? (tipoAnx ?? tipoFut)
          : (req.clasificacion === 'EXPEDIENTE' ? tipoFut : tipoAnx);
        return {
          id: req.id,
          codigo: req.codigo,
          nombre: req.nombre,
          obligatorio: req.obligatorio,
          clasificacion: req.clasificacion,
          tipos: td ? [{ id: td.id, codigo: td.codigo, nombre: td.nombre, condicion: null }] : [],
        };
      });
    }
  }

  const fallar = (reason: string): never => { throw new ValidationError({ invalidParams: [{ name: 'documentos', reason }] }); };
  if (datos.documentos.length === 0) {
    const faltantes = requisitos.filter((r) => r.obligatorio);
    if (faltantes.length) fallar(`Faltan documentos obligatorios: ${faltantes.map((r) => r.nombre).join('; ')}.`);
    // expediente.tipo_documental_id sigue siendo NOT NULL en el esquema vigente.
    // Se conserva la clasificación heredada del expediente como metadato; no se
    // crea documento_adjunto ni se asignan folios cuando la solicitud es digital.
    const tipoPrincipalId = tiposGenerales.find((t) => t.codigo === 'FUT')?.id;
    if (!tipoPrincipalId) return fallar('No se encontró la clasificación documental heredada necesaria para registrar el expediente.');
    return { tipoPrincipalId, documentosClasificados: [] };
  }
  
  const asignados = new Set<string>();
  const documentosClasificados: DocumentoClasificado[] = datos.documentos.map(doc => {
    if (!doc.clasificacion) return fallar('Clasifique todos los archivos como EXPEDIENTE o ANEXO.');
    let requisito = doc.requisitoId ? requisitos.find(r => r.id === doc.requisitoId) : undefined;
    const esAsociacionFutLegada = Boolean(doc.requisitoId && /(?:^|[-_])FUT$/i.test(doc.requisitoId));
    if (doc.requisitoId && !requisito) {
      if (esAsociacionFutLegada) {
        // Mantener compatibilidad con adjuntos legados sin volver a exigir FUT
        // ni usar ese archivo para satisfacer otro requisito del procedimiento.
        requisito = undefined;
      } else {
        const codigoBuscado = doc.requisitoId.replace(/^(REQ|ANX)-[^-]+-/, '');
        requisito = requisitos.find(r => r.codigo === codigoBuscado && !asignados.has(r.id))
          ?? requisitos.find(r => r.codigo === codigoBuscado);
      }
      if (!requisito && !esAsociacionFutLegada) return fallar('El requisito indicado no pertenece al procedimiento o corresponde a Tesorería.');
    }
    if (requisito) {
      asignados.add(requisito.id);
    }
    if (requisito && requisito.clasificacion !== doc.clasificacion) return fallar(`Revise la clasificación de ${requisito.nombre}.`);
    if (requisito?.tipos.some(t => t.condicion !== null)) return fallar(`La condición documental de ${requisito.nombre} requiere validación institucional.`);
    const permitidos = requisito && requisito.tipos.length > 0
      ? requisito.tipos
      : tiposGenerales.filter(t => t.codigo === (doc.clasificacion === 'EXPEDIENTE' ? 'FUT' : 'ANEXO')).map(t => ({ id: t.id, codigo: t.codigo, nombre: t.nombre, condicion: null }));
    const tipo = doc.tipoDocumentalId || doc.tipoDocumentalCodigo
      ? permitidos.find(t => (!doc.tipoDocumentalId || t.id === doc.tipoDocumentalId) && (!doc.tipoDocumentalCodigo || t.codigo === doc.tipoDocumentalCodigo))
      : permitidos.length === 1 ? permitidos[0] : undefined;
    if (!tipo) return fallar(`El tipo documental no está configurado de forma unívoca para ${requisito?.nombre ?? doc.clasificacion}.`);
    return { tipoDocumentalId: tipo.id, clasificacion: doc.clasificacion, ...(requisito ? { requisitoId: requisito.id } : {}) };
  });

  const faltantes = requisitos.filter(r => r.obligatorio && !documentosClasificados.some(d => d.requisitoId === r.id));
  if (faltantes.length) fallar(`Faltan documentos obligatorios: ${faltantes.map(r => r.nombre).join('; ')}.`);
  
  return {
    tipoPrincipalId: documentosClasificados.find(d => d.clasificacion === 'EXPEDIENTE')?.tipoDocumentalId
      ?? documentosClasificados[0].tipoDocumentalId,
    documentosClasificados,
  };
}
