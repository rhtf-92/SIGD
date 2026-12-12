import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { a4GeneratorService } from '../docucore/a4Generator.service.js';
import { crearAlmacenAdjuntosMinioPorDefecto } from '../docucore/documentoAdjuntos.service.js';
import { obtenerPoliticaComunicacionDocumental } from '../docucore/politicasComunicacion.service.js';
import { incorporarDocumentoComunicacionAlExpediente } from '../docucore/trazabilidadExpedienteDocumental.service.js';
import type { TipoDocumentoSustento } from './dto/derivarExpediente.dto.js';

const ESTADOS_DOC_VALIDOS_EMISION = new Set([
  'APROBADO',
  'EMITIDO',
  'EMITIDO_FIRMADO',
  'ENTREGADO',
  'FIRMADO',
  'NOTIFICADO',
]);

/** Tipos documentales que NO son pertinentes como sustento de una derivación administrativa entre áreas */
const TIPOS_NO_PERTINENTES_PARA_DERIVACION = new Set([
  'COMPROBANTE_PAGO',
  'ACUSE_RECEPCION',
  'FUT',
  'SUSTENTO_DEVOLUCION',
  'PAPELETA_ENTREGA',
  'REQUERIMIENTO_MATERIALES',
]);

const MAPA_SUSTENTO_A_CODIGOS_DOC: Readonly<Record<string, readonly string[]>> = {
  PROVEIDO: ['PROVEIDO_DERIVACION', 'PROVEIDO'],
  MEMORANDO: ['MEMORANDUM', 'MEMORANDUM_MULTIPLE', 'MEMORANDO'],
  OFICIO: ['OFICIO', 'OFICIO_MULTIPLE'],
  INFORME: ['INFORME', 'INFORME_TECNICO'],
  DICTAMEN: ['DICTAMEN'],
  ACTA: ['ACTA', 'ACTA_CIERRE_ARCHIVO'],
  AUTORIZACION: ['AUTORIZACION_ALQUILER', 'AUTORIZACION'],
  CONSTANCIA: ['CONSTANCIA', 'CONSTANCIA_EXPEDITO'],
  RESOLUCION: ['RESOLUCION_DIRECTORAL', 'RESOLUCION'],
  OBSERVACION: ['OBSERVACION_DOCUMENTAL', 'OBSERVACION'],
  SUBSANACION: ['SUBSANACION_DOCUMENTAL', 'SUBSANACION'],
  DOCUMENTO_CIERRE: ['ACTA_CIERRE_ARCHIVO', 'ACTA', 'INFORME'],
  DOCUMENTO_DIGITALIZADO: ['DOCUMENTO_DIGITALIZADO', 'ANEXO', 'CERTIFICADO', 'ACTA', 'INFORME', 'MEMORANDUM', 'CONSTANCIA'],
};

export interface SustentoDocumentalVerificado {
  origen: 'DOCUMENTO_INSTITUCIONAL' | 'DOCUMENTO_FISICO_DIGITALIZADO' | 'PROVEIDO_GENERADO';
  documentoId: string;
  tipoCodigo: string;
  numeroOficial: string;
  sha256: string;
  s3Key: string;
  modalidadFirma: 'FIRMA_DIGITAL' | 'CONFIRMACION_AUTENTICADA' | 'FISICO_DIGITALIZADO_PARA_REVISION' | 'FISICO_DIGITALIZADO_CONFORME';
  estadoRevisionFisico?: string | null;
}

/**
 * Comprueba que el expediente no tenga documentos físicos obligatorios
 * en estado OBSERVADO o PENDIENTE_VERIFICACION cuando se intenta ejecutar una actuación
 * que depende de su aprobación/conformidad (por ejemplo, resolución, emisión o verificación).
 */
export async function exigirConformidadDocumentosFisicosObligatorios(
  cliente: PoolClient,
  expedienteId: string,
): Promise<void> {
  const res = await cliente.query<{
    documento_adjunto_id: string;
    nombre_archivo: string;
    estado_revision: string;
    categoria_fisica: string;
  }>(
    `SELECT dm.documento_adjunto_id::text,
            da.nombre_archivo,
            dm.estado_revision,
            dm.categoria_fisica
       FROM sigd_doc.documento_digitalizado_meta dm
       JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id = dm.documento_adjunto_id
      WHERE dm.expediente_id = $1::uuid
        AND dm.es_sustento_obligatorio = TRUE
        AND dm.estado_revision IN ('PENDIENTE_VERIFICACION', 'OBSERVADO')
      ORDER BY dm.creado_en ASC
      LIMIT 1`,
    [expedienteId],
  );

  if (res.rows.length > 0) {
    const doc = res.rows[0];
    throw new ConflictError({
      code:
        doc.estado_revision === 'OBSERVADO'
          ? 'DOCUMENTO_FISICO_OBSERVADO_SIN_SUBSANAR'
          : 'CONFORMIDAD_DOCUMENTO_FISICO_PENDIENTE',
      detail:
        doc.estado_revision === 'OBSERVADO'
          ? `No se puede completar la actuación: el documento físico obligatorio '${doc.nombre_archivo}' (${doc.categoria_fisica}) fue OBSERVADO y requiere subsanación y conformidad previa.`
          : `No se puede completar la actuación: el documento físico obligatorio '${doc.nombre_archivo}' (${doc.categoria_fisica}) aún se encuentra PENDIENTE_VERIFICACION; el receptor debe dar conformidad antes de continuar.`,
    });
  }
}

/**
 * Valida estrictamente que una derivación administrativa entre áreas cuente con un
 * documento REAL, existente, íntegro, pertinente, del expediente correcto, con estado válido
 * y modalidad de firma autorizada (FASE 1 — Cierre de brechas).
 */
export async function validarSustentoDocumentalRealParaDerivacion(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    cutExpediente: string;
    areaOrigenId: string | null;
    areaDestinoIds: readonly string[];
    usuarioActorId: string;
    tipoDocumentoSustento?: TipoDocumentoSustento;
    numeroDocumentoSustento?: string | null;
    documentoSustentoId?: string | null;
    requiereConformidadSustentoFisico?: boolean;
  },
): Promise<SustentoDocumentalVerificado> {
  if (!params.documentoSustentoId) {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'documento_sustento_id',
          reason: params.numeroDocumentoSustento
            ? 'No se permite ingresar únicamente un correlativo manual sin seleccionar un documento real existente y verificable.'
            : 'Toda derivación administrativa entre áreas exige seleccionar un documento real existente del expediente o generar un proveído institucional persistido.',
        },
      ],
    });
  }

  // 1. Verificar códigos de área origen/destino para coherencia emisora/destinataria
  let areaOrigenCodigo: string | null = null;
  if (params.areaOrigenId) {
    const aoRes = await cliente.query<{ codigo: string }>(
      `SELECT codigo FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`,
      [params.areaOrigenId],
    );
    areaOrigenCodigo = aoRes.rows[0]?.codigo ?? null;
  }

  const destCodigosRes = await cliente.query<{ codigo: string }>(
    `SELECT codigo FROM sigd_org.area WHERE area_id = ANY($1::uuid[])`,
    [params.areaDestinoIds],
  );
  const destCodigosSet = new Set(destCodigosRes.rows.map((r) => r.codigo.toUpperCase()));

  // 2. Buscar en sigd_doc.documento_institucional
  const docInstRes = await cliente.query<{
    documento_id: string;
    tipo_codigo: string;
    numero_oficial: string | null;
    estado: string;
    expediente_id: string | null;
    cut_referencia: string | null;
    area_emisora_codigo: string;
    creado_por: string;
    s3_key: string | null;
    sha256_pdf: string | null;
    estructura_json: string | null;
    tiene_firma_demo: boolean;
    tiene_confirmacion_op: boolean;
  }>(
    `SELECT d.documento_id::text,
            d.tipo_codigo,
            d.numero_oficial,
            d.estado,
            d.expediente_id::text,
            d.cut_referencia,
            d.area_emisora_codigo,
            d.creado_por::text,
            d.s3_key,
            d.sha256_pdf,
            (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
              WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'BORRADOR_ESTRUCTURA'
              ORDER BY e.creado_en DESC LIMIT 1) AS estructura_json,
            EXISTS (
              SELECT 1 FROM sigd_doc.documento_institucional_evento e
               WHERE e.documento_id = d.documento_id
                 AND e.tipo_evento IN ('FIRMA_TECNICA_DEMO_COMPLETADA', 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION')
            ) AS tiene_firma_demo,
            EXISTS (
              SELECT 1 FROM sigd_doc.documento_institucional_evento e
               WHERE e.documento_id = d.documento_id
                 AND e.tipo_evento = 'CONFIRMACION_AUTENTICADA_OPERATIVA'
            ) AS tiene_confirmacion_op
       FROM sigd_doc.documento_institucional d
      WHERE d.documento_id = $1::uuid
      LIMIT 1`,
    [params.documentoSustentoId],
  );

  if (docInstRes.rows.length === 1) {
    const doc = docInstRes.rows[0];
    const tipoUpper = doc.tipo_codigo.toUpperCase();

    // 2.1 Vinculación estricta con el expediente correcto
    const coincideExpId = doc.expediente_id === params.expedienteId;
    const coincideCut =
      !doc.expediente_id &&
      Boolean(doc.cut_referencia) &&
      doc.cut_referencia!.trim().toUpperCase() === params.cutExpediente.trim().toUpperCase();

    if (!coincideExpId && !coincideCut) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'documento_sustento_id',
            reason: 'El documento seleccionado pertenece a otro expediente o no está vinculado a este CUT.',
          },
        ],
      });
    }

    // 2.2 Estado válido de emisión (rechazar borradores, observados, anulados, descartados, sustituidos)
    if (!ESTADOS_DOC_VALIDOS_EMISION.has(doc.estado.toUpperCase())) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'documento_sustento_id',
            reason: `El documento seleccionado está en estado '${doc.estado}' y no es válido para respaldar una derivación (no se admiten borradores, observados ni anulados).`,
          },
        ],
      });
    }

    // 2.3 Correlativo real (rechazar si falta o si el usuario intentó sustituirlo por uno inexistente)
    if (!doc.numero_oficial || !doc.numero_oficial.trim()) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'documento_sustento_id',
            reason: 'El documento seleccionado aún no cuenta con correlativo institucional asignado al emitir.',
          },
        ],
      });
    }
    if (
      params.numeroDocumentoSustento &&
      params.numeroDocumentoSustento.trim().toUpperCase() !== doc.numero_oficial.trim().toUpperCase()
    ) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'numero_documento_sustento',
            reason: `El correlativo indicado ('${params.numeroDocumentoSustento}') no coincide con el correlativo real del documento ('${doc.numero_oficial}').`,
          },
        ],
      });
    }

    // 2.4 Pertinencia del tipo documental según la actuación
    if (TIPOS_NO_PERTINENTES_PARA_DERIVACION.has(tipoUpper)) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'documento_sustento_id',
            reason: `El tipo documental '${doc.tipo_codigo}' no es pertinente como sustento de una derivación administrativa entre áreas.`,
          },
        ],
      });
    }
    if (params.tipoDocumentoSustento && params.tipoDocumentoSustento !== 'PROVEIDO') {
      const permitidos = MAPA_SUSTENTO_A_CODIGOS_DOC[params.tipoDocumentoSustento] ?? [];
      if (permitidos.length > 0 && !permitidos.includes(tipoUpper)) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'tipo_documento_sustento',
              reason: `El documento seleccionado es de tipo '${doc.tipo_codigo}', que no corresponde al tipo de sustento declarado '${params.tipoDocumentoSustento}'.`,
            },
          ],
        });
      }
    }

    // 2.5 Coherencia de área emisora y destinataria (si está declarada)
    if (areaOrigenCodigo && doc.area_emisora_codigo.toUpperCase() !== areaOrigenCodigo.toUpperCase()) {
      throw new ForbiddenError({
        detail: `El documento pertenece al área emisora '${doc.area_emisora_codigo}', distinta del área actual '${areaOrigenCodigo}' que ejecuta la derivación.`,
      });
    }
    if (doc.estructura_json && doc.estructura_json.trim().startsWith('{')) {
      try {
        const est = JSON.parse(doc.estructura_json) as { destinatarioAreaCodigo?: string };
        const destDecl = est.destinatarioAreaCodigo?.trim().toUpperCase();
        if (destDecl && destCodigosSet.size > 0 && !destCodigosSet.has(destDecl)) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'documento_sustento_id',
                reason: `El documento está dirigido al área '${destDecl}', que no coincide con el área de destino de la derivación.`,
              },
            ],
          });
        }
      } catch (err) {
        if (err instanceof ValidationError) throw err;
      }
    }

    // 2.6 Existencia e integridad del PDF
    if (!doc.s3_key || !doc.sha256_pdf || !/^[a-fA-F0-9]{64}$/.test(doc.sha256_pdf)) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'documento_sustento_id',
            reason: 'El documento seleccionado no cuenta con un PDF generado e íntegro (SHA-256 verificable).',
          },
        ],
      });
    }

    // 2.7 Modalidad de firma autorizada según política del tipo documental
    const politica = obtenerPoliticaComunicacionDocumental(doc.tipo_codigo);
    const tieneFirmaDigital = doc.estado === 'EMITIDO_FIRMADO' || doc.estado === 'FIRMADO' || Boolean(doc.tiene_firma_demo);
    const tieneConfirmacionOperativa = Boolean(doc.tiene_confirmacion_op) || (politica.permiteConfirmacionAutenticadaOperativa && doc.estado === 'APROBADO');

    if (politica.requiereFirmaDigital && !tieneFirmaDigital) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'documento_sustento_id',
            reason: `El documento '${doc.numero_oficial}' (${doc.tipo_codigo}) requiere firma digital completada antes de respaldar la derivación.`,
          },
        ],
      });
    }
    if (!tieneFirmaDigital && !tieneConfirmacionOperativa) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'documento_sustento_id',
            reason: `El documento '${doc.numero_oficial}' no cuenta con firma digital ni confirmación autenticada operativa.`,
          },
        ],
      });
    }

    return {
      origen: 'DOCUMENTO_INSTITUCIONAL',
      documentoId: doc.documento_id,
      tipoCodigo: doc.tipo_codigo,
      numeroOficial: doc.numero_oficial,
      sha256: doc.sha256_pdf,
      s3Key: doc.s3_key,
      modalidadFirma: tieneFirmaDigital ? 'FIRMA_DIGITAL' : 'CONFIRMACION_AUTENTICADA',
    };
  }

  // 3. Si no está en documento_institucional, buscar en documento_adjunto + documento_digitalizado_meta (documento físico escaneado)
  const docDigRes = await cliente.query<{
    documento_adjunto_id: string;
    expediente_id: string;
    nombre_archivo: string;
    s3_key: string;
    sha256: string;
    tipo_codigo: string | null;
    modalidad_origen: string | null;
    categoria_fisica: string | null;
    estado_revision: string | null;
    es_sustento_obligatorio: boolean | null;
  }>(
    `SELECT da.documento_adjunto_id::text,
            da.expediente_id::text,
            da.nombre_archivo,
            da.s3_key,
            da.sha256,
            td.codigo AS tipo_codigo,
            dm.modalidad_origen,
            dm.categoria_fisica,
            dm.estado_revision,
            dm.es_sustento_obligatorio
       FROM sigd_doc.documento_adjunto da
       LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = da.tipo_documental_id
       LEFT JOIN sigd_doc.documento_digitalizado_meta dm ON dm.documento_adjunto_id = da.documento_adjunto_id
      WHERE da.documento_adjunto_id = $1::uuid
      LIMIT 1`,
    [params.documentoSustentoId],
  );

  if (docDigRes.rows.length !== 1) {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'documento_sustento_id',
          reason: 'El documento de sustento indicado no existe en el repositorio documental del sistema.',
        },
      ],
    });
  }

  const dig = docDigRes.rows[0];
  if (dig.expediente_id !== params.expedienteId) {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'documento_sustento_id',
          reason: 'El documento físico digitalizado pertenece a otro expediente.',
        },
      ],
    });
  }
  if (!dig.s3_key || !dig.sha256 || !/^[a-fA-F0-9]{64}$/.test(dig.sha256)) {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'documento_sustento_id',
          reason: 'El documento digitalizado no cuenta con archivo PDF íntegro (SHA-256 verificable).',
        },
      ],
    });
  }
  if (dig.tipo_codigo && TIPOS_NO_PERTINENTES_PARA_DERIVACION.has(dig.tipo_codigo.toUpperCase())) {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'documento_sustento_id',
          reason: `El adjunto '${dig.nombre_archivo}' (${dig.tipo_codigo}) no es un documento pertinente para respaldar una derivación entre áreas.`,
        },
      ],
    });
  }
  if (dig.estado_revision === 'OBSERVADO') {
    throw new ValidationError({
      invalidParams: [
        {
          name: 'documento_sustento_id',
          reason: `El documento físico '${dig.nombre_archivo}' fue OBSERVADO; debe subsanarse con un nuevo archivo antes de utilizarse como sustento.`,
        },
      ],
    });
  }
  if (
    params.requiereConformidadSustentoFisico &&
    dig.es_sustento_obligatorio &&
    dig.estado_revision !== 'CONFORME'
  ) {
    throw new ConflictError({
      code: 'CONFORMIDAD_DOCUMENTO_FISICO_PENDIENTE',
      detail: `El documento físico '${dig.nombre_archivo}' aún se encuentra '${dig.estado_revision ?? 'PENDIENTE_VERIFICACION'}'; requiere conformidad previa del receptor antes de completar esta actuación.`,
    });
  }

  return {
    origen: 'DOCUMENTO_FISICO_DIGITALIZADO',
    documentoId: dig.documento_adjunto_id,
    tipoCodigo: dig.categoria_fisica || dig.tipo_codigo || 'DOCUMENTO_DIGITALIZADO',
    numeroOficial: dig.nombre_archivo,
    sha256: dig.sha256,
    s3Key: dig.s3_key,
    modalidadFirma:
      dig.estado_revision === 'CONFORME'
        ? 'FISICO_DIGITALIZADO_CONFORME'
        : 'FISICO_DIGITALIZADO_PARA_REVISION',
    estadoRevisionFisico: dig.estado_revision ?? 'PENDIENTE_VERIFICACION',
  };
}

/**
 * Genera y persiste atómicamente un Proveído de Derivación REAL (PROVEIDO_DERIVACION)
 * en sigd_doc.documento_institucional con correlativo en sigd_doc.correlativo_serie,
 * PDF A4 íntegro con SHA-256, almacenamiento persistente y foliación en el expediente.
 */
export async function generarYPersistirProveidoDerivacionReal(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    cutExpediente: string;
    areaOrigenId: string | null;
    areaDestinoId: string;
    usuarioActorId: string;
    proveido: string;
    instrucciones?: string | null;
  },
): Promise<SustentoDocumentalVerificado> {
  const [instRes, actorRes, areaOrigRes, areaDestRes] = await Promise.all([
    cliente.query<{ institucion_id: string }>(
      `SELECT institucion_id::text FROM sigd_org.institucion WHERE activo = TRUE ORDER BY creado_en ASC LIMIT 1`,
    ),
    cliente.query<{ nombre: string; cargo: string | null }>(
      `SELECT COALESCE(pn.nombre_completo, u.usuario) AS nombre,
              (SELECT c.nombre
                 FROM sigd_org.asignacion_personal ap
                 LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                WHERE ap.id_usuario = u.id_usuario
                  AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                ORDER BY (ap.area_id = $2::uuid) DESC NULLS LAST
                LIMIT 1) AS cargo
         FROM sigd_auth.cuenta_usuario u
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
        WHERE u.id_usuario = $1::uuid
        LIMIT 1`,
      [params.usuarioActorId, params.areaOrigenId],
    ),
    params.areaOrigenId
      ? cliente.query<{ codigo: string; nombre: string }>(
          `SELECT codigo, nombre FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`,
          [params.areaOrigenId],
        )
      : Promise.resolve({ rows: [] as Array<{ codigo: string; nombre: string }> }),
    cliente.query<{ codigo: string; nombre: string }>(
      `SELECT codigo, nombre FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`,
      [params.areaDestinoId],
    ),
  ]);

  const institucionId = instRes.rows[0]?.institucion_id ?? '018f9805-51aa-7000-8111-2b00c3f00001';
  const emisorNombre = actorRes.rows[0]?.nombre || 'Funcionario Institucional';
  const emisorCargo = actorRes.rows[0]?.cargo || 'Personal Institucional';
  const areaOrigCod = (areaOrigRes.rows[0]?.codigo || 'MP').toUpperCase();
  const areaOrigNom = areaOrigRes.rows[0]?.nombre || areaOrigCod;
  const areaDestCod = (areaDestRes.rows[0]?.codigo || 'DESTINO').toUpperCase();
  const areaDestNom = areaDestRes.rows[0]?.nombre || areaDestCod;

  const ahora = new Date();
  const anio = ahora.getUTCFullYear();
  const fechaIso = ahora.toISOString().slice(0, 10);

  // 1. Reservar correlativo atómico en sigd_doc.correlativo_serie al emitir
  await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `serie_doc_${institucionId}:PROVEIDO_DERIVACION:${areaOrigCod}:${anio}`,
  ]);
  const serieRes = await cliente.query<{ serie_id?: string; ultimo_correlativo: number }>(
    `INSERT INTO sigd_doc.correlativo_serie (
       institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie, patron_nomenclatura, ultimo_correlativo
     ) VALUES ($1::uuid, 'PROVEIDO_DERIVACION', $2, $3, 'PROV', '{PREFIJO}-{CORRELATIVO}-{ANIO}-{AREA}', 1)
     ON CONFLICT (institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie)
     DO UPDATE SET ultimo_correlativo = sigd_doc.correlativo_serie.ultimo_correlativo + 1, actualizado_en = now()
     RETURNING serie_id::text, ultimo_correlativo`,
    [institucionId, areaOrigCod, anio],
  );
  const serieId = serieRes.rows[0]?.serie_id ?? null;
  const numeroCorrelativo = Number(serieRes.rows[0]?.ultimo_correlativo ?? 1);
  const corr = String(numeroCorrelativo).padStart(4, '0');
  const numeroOficial = `PROV-${corr}-${anio}-${areaOrigCod}`;

  // 2. Generar PDF A4 real del Proveído de Derivación
  const asunto = `Proveído de Derivación - Expediente ${params.cutExpediente} (${areaOrigCod} a ${areaDestCod})`;
  const cuerpo = [
    `EXPEDIENTE (CUT): ${params.cutExpediente}`,
    `DEPENDENCIA EMISORA: ${areaOrigNom} (${areaOrigCod})`,
    `DEPENDENCIA DESTINATARIA: ${areaDestNom} (${areaDestCod})`,
    `RESPONSABLE: ${emisorNombre} (${emisorCargo})`,
    '',
    'PROVEÍDO / DISPOSICIÓN DE DERIVACIÓN:',
    params.proveido.trim(),
    ...(params.instrucciones?.trim() ? ['', 'INSTRUCCIONES ADICIONALES:', params.instrucciones.trim()] : []),
  ].join('\n');

  const bloquesProveido = [
    {
      tipo: 'tabla' as const,
      columnas: ['Campo', 'Detalle'],
      filas: [
        ['Número Oficial', numeroOficial],
        ['Fecha de Emisión', fechaIso],
        ['Expediente (CUT)', params.cutExpediente],
        ['Dependencia Emisora', `${areaOrigNom} (${areaOrigCod})`],
        ['Dependencia Destinataria', `${areaDestNom} (${areaDestCod})`],
        ['Responsable', `${emisorNombre} — ${emisorCargo}`],
      ],
      anchosRelativos: [0.32, 0.68],
      cuerpo: 10,
      espacioAntes: 4,
      espacioDespues: 10,
    },
    {
      tipo: 'encabezado' as const,
      nivel: 2 as const,
      texto: 'DISPOSICIÓN / PROVEÍDO DE DERIVACIÓN',
      espacioAntes: 6,
      espacioDespues: 4,
    },
    {
      tipo: 'parrafo' as const,
      texto: params.proveido.trim(),
      alineacion: 'justificado' as const,
      espacioDespues: 8,
    },
    ...(params.instrucciones?.trim()
      ? [
          {
            tipo: 'encabezado' as const,
            nivel: 3 as const,
            texto: 'INSTRUCCIONES ADICIONALES',
            espacioAntes: 4,
            espacioDespues: 4,
          },
          {
            tipo: 'parrafo' as const,
            texto: params.instrucciones.trim(),
            alineacion: 'justificado' as const,
            espacioDespues: 10,
          },
        ]
      : []),
    {
      tipo: 'firma' as const,
      nombre: emisorNombre,
      cargo: `${emisorCargo} — ${areaOrigNom}`,
      espacioAntes: 24,
      alineacion: 'centro' as const,
    },
  ];

  const pdf = await a4GeneratorService.generar(
    {
      titulo: `PROVEÍDO DE DERIVACIÓN N.º ${numeroOficial}`,
      subtitulo: asunto,
      bloques: bloquesProveido,
    },
    {
      membrete: {
        institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
        unidad: areaOrigNom.toUpperCase(),
        direccion: 'Av. Centenario Km. 3.500 — Pucallpa, Ucayali, Perú',
        tipoDocumento: 'PROVEÍDO DE DERIVACIÓN',
        numeroDocumento: numeroOficial,
        correlativo: numeroOficial,
        sigla: `IESTP-SUIZA-${areaOrigCod}`,
      },
    },
  );

  const pdfBuffer = Buffer.from(pdf.bytes);
  const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
  const documentoId = crypto.randomUUID();
  const s3Key = `docucore/proveidos/${documentoId}_${sha256.slice(0, 12)}.pdf`;
  const almacen = crearAlmacenAdjuntosMinioPorDefecto();
  const subido = await almacen.subir(s3Key, pdfBuffer, 'application/pdf');

  // 3. Persistir en sigd_doc.documento_institucional (estado EMITIDO compatible con chk_doc_inst_correlativo_no_borrador) + eventos WORM
  await cliente.query(
    `INSERT INTO sigd_doc.documento_institucional (
       documento_id, institucion_id, tipo_codigo, estado, version,
       area_emisora_codigo, emisor_nombre, emisor_cargo,
       destinatario, asunto, referencia, cut_referencia, expediente_id,
       cuerpo, fecha_documento, serie_id, numero_correlativo, numero_oficial,
       s3_bucket, s3_key, sha256_pdf,
       creado_por, autoridad_emisora_id, aprobado_por, aprobado_en, emitido_en
     ) VALUES (
       $1::uuid, $2::uuid, 'PROVEIDO_DERIVACION', 'EMITIDO', 1,
       $3, $4, $5,
       $6, $7, $8, $8, $9::uuid,
       $10, $11::date, $12::uuid, $13, $14,
       $15, $16, $17,
       $18::uuid, $18::uuid, $18::uuid, NOW(), NOW()
     )`,
    [
      documentoId,
      institucionId,
      areaOrigCod,
      emisorNombre,
      emisorCargo,
      areaDestNom,
      asunto,
      params.cutExpediente,
      params.expedienteId,
      cuerpo,
      fechaIso,
      serieId,
      numeroCorrelativo,
      numeroOficial,
      subido.bucket,
      subido.s3Key,
      sha256,
      params.usuarioActorId,
    ],
  );

  await cliente.query(
    `INSERT INTO sigd_doc.documento_institucional_evento
       (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
     VALUES ($1::uuid, 'CONFIRMACION_AUTENTICADA_OPERATIVA', 'BORRADOR', 'EMITIDO', $2, $3::uuid)`,
    [
      documentoId,
      JSON.stringify({
        numeroOficial,
        serieId,
        numeroCorrelativo,
        sha256Pdf: sha256,
        s3Bucket: subido.bucket,
        s3Key: subido.s3Key,
        confirmacionAutenticada: true,
        areaOrigenCodigo: areaOrigCod,
        areaDestinoCodigo: areaDestCod,
      }),
      params.usuarioActorId,
    ],
  );

  // 4. Incorporar y foliar automáticamente en el expediente
  await incorporarDocumentoComunicacionAlExpediente(cliente, {
    expedienteId: params.expedienteId,
    documentoId,
    tipoCodigo: 'PROVEIDO_DERIVACION',
    numeroOficial,
    asunto,
    s3Bucket: subido.bucket,
    s3Key: subido.s3Key,
    sha256,
    usuarioId: params.usuarioActorId,
    tamanoBytes: pdf.bytes.byteLength,
    paginas: pdf.paginas,
  });

  return {
    origen: 'PROVEIDO_GENERADO',
    documentoId,
    tipoCodigo: 'PROVEIDO_DERIVACION',
    numeroOficial,
    sha256,
    s3Key: subido.s3Key,
    modalidadFirma: 'CONFIRMACION_AUTENTICADA',
  };
}
