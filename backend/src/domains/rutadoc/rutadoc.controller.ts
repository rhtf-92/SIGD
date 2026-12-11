import type { Request, Response, RequestHandler } from 'express';
import type { Pool } from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { UnauthorizedError, ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { headObject, generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import { DocumentoStorageService } from '../../core/storage/documento-storage.service.js';
import { ValidationError } from '../../shared/domain/errors/validation-error.js';
import { z } from 'zod';
import { filtrosSchema, idSchema } from './rutadoc.schemas.js';
import { reversionSchema } from './rutadoc.reversion.schemas.js';
import type { ServicioReversionRutaDoc } from './rutadoc.reversion.service.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import type { ActorRutaDoc, SolicitanteResumen } from './rutadoc.types.js';
import type { ActorProviderRutaDoc } from './rutadoc.actor-provider.js';
import type { ServicioRutaDoc } from './rutadoc.service.js';
import type { ServicioSlaRutaDoc } from './sla.service.js';
import {
  evaluarElegibilidadDerivacion,
  consultarEstadoEtapaTecnicaTupa,
  evaluarCapacidadesExpediente,
} from './derivaciones.service.js';
import {
  construirRecorridoInstitucional,
  type RecorridoInstitucionalDto,
} from './recorridoInstitucional.service.js';
import {
  ExpedienteObservacionService,
  type DtoExpedienteObservacion,
} from './expedienteObservacion.service.js';
import { clasificarDocumentoExpediente } from '../docucore/clasificacionDocumental.util.js';

/** El proveedor debe derivar el actor de una sesión/token verificado, nunca de headers libres. */
export type ObtenerActorRutaDoc = (req: Request) => ActorRutaDoc | null | Promise<ActorRutaDoc | null>;

export interface OpcionesControladorRutaDoc {
  sla?: ServicioSlaRutaDoc;
  pool?: Pool;
}

export function crearControladorRutaDoc(
  servicio: ServicioRutaDoc,
  reversion: ServicioReversionRutaDoc,
  actorProvider: ActorProviderRutaDoc,
  opciones: OpcionesControladorRutaDoc = {},
): {
  listar: RequestHandler;
  obtener: RequestHandler;
  resumen: RequestHandler;
  revertir: RequestHandler;
  obtenerUrlArchivo: RequestHandler;
  descargarArchivo: RequestHandler;
} {
  const actorAutenticado = async (req: Request): Promise<ActorRutaDoc> => {
    const actor = await actorProvider.obtenerActor(req);
    if (!actor) throw new UnauthorizedError();
    return actor;
  };

  return {
    listar: async (req, res) => {
      const actor = await actorAutenticado(req);
      const filtros = filtrosSchema.parse(req.query);
      res.json(await servicio.listar(filtros, actor));
    },
    obtener: async (req, res) => {
      const actor = await actorAutenticado(req);
      const id = idSchema.parse(req.params.id);
      res.json(await servicio.obtener(id, actor));
    },
    resumen: async (req, res) => {
      const actor = await actorAutenticado(req);
      const id = idSchema.parse(req.params.id);
      const expediente = await servicio.obtener(id, actor);

      let tupaData = null;
      if (opciones.pool) {
        // Consulta SQL con esquema real de PostgreSQL sin silenciar errores (P1 - Codex Audit)
        const resTupa = await opciones.pool.query(
          `SELECT v.registro_version_id AS "registroVersionId",
                  COALESCE(tp.codigo_ref, rv.referencia_fila, rv.codigo_externo) AS "codigo",
                  COALESCE(tp.denominacion, rv.denominacion_original) AS "denominacion",
                  COALESCE(tp.categoria, 'PROCEDIMIENTO_APROBADO') AS "clasificacion",
                  COALESCE(tp.plazo_dias, 30)::int AS "plazoDias",
                  COALESCE(tp.monto, 0.00)::float AS "costo",
                  COALESCE(v.unidad_responsable_id, tp.unidad_responsable_id)::text AS "unidadResponsableId",
                  resp.nombre AS "unidadResponsableNombre",
                  resp.codigo AS "unidadResponsableCodigo",
                  COALESCE(tp.version_codigo, v.tupa_codigo) AS "versionCodigo",
                  tp.version_denominacion AS "versionDenominacion",
                  tp.version_anio::int AS "versionAnio",
                  tp.version_revision::int AS "versionRevision"
             FROM sigd_doc.expediente_tupa_vinculo v
             JOIN sigd_doc.tupa_registro_version rv ON rv.registro_version_id = v.registro_version_id
        LEFT JOIN LATERAL (
          SELECT p.*, tv2.codigo AS version_codigo, tv2.denominacion AS version_denominacion,
                 tv2.anio AS version_anio, tv2.revision AS version_revision
            FROM sigd_doc.tupa_procedimiento p
            JOIN sigd_doc.tupa_version tv2 ON tv2.id_version = p.id_version
           WHERE (
             (v.tupa_codigo IS NOT NULL AND tv2.codigo = v.tupa_codigo AND (p.codigo_ref = v.codigo_ref OR p.registro_version_id = v.registro_version_id))
             OR (v.tupa_codigo IS NULL AND p.registro_version_id = v.registro_version_id)
           )
           ORDER BY p.activo DESC, p.orden ASC
           LIMIT 1
        ) tp ON TRUE
        LEFT JOIN sigd_org.area resp ON resp.area_id = COALESCE(v.unidad_responsable_id, tp.unidad_responsable_id)
            WHERE v.expediente_id = $1::uuid
              AND v.reemplaza_vinculo_id IS NULL
            ORDER BY v.vinculado_en DESC, v.vinculo_id DESC
            LIMIT 1`,
          [id],
        );
        tupaData = resTupa.rows[0] ?? null;
      }

      let documentos: any[] = [];
      if (opciones.pool) {
        try {
          // Sincronizar documentos no foliados en sigd_tra.expediente_documento_folio
          const docsSinFoliar = await opciones.pool.query<{
            documento_adjunto_id: string;
            s3_bucket: string | null;
            s3_key: string | null;
            subido_por: string | null;
          }>(
            `SELECT da.documento_adjunto_id, da.s3_bucket, da.s3_key, da.subido_por
               FROM sigd_doc.documento_adjunto da
          LEFT JOIN sigd_tra.expediente_documento_folio f ON f.id_documento = da.documento_adjunto_id AND f.expediente_id = $1::uuid
              WHERE (da.expediente_tra_id = $1::uuid OR da.expediente_id = $1::uuid)
                AND f.id_folio IS NULL
              ORDER BY da.creado_en ASC`,
            [id],
          );

          if (docsSinFoliar.rows.length > 0) {
            const storageService = new DocumentoStorageService();
            for (const docSin of docsSinFoliar.rows) {
              let numPaginas = 1;
              if (docSin.s3_key) {
                try {
                  const buffer = await storageService.obtenerObjetoS3(docSin.s3_key, docSin.s3_bucket ?? undefined);
                  numPaginas = await storageService.obtenerCantidadPaginasPdf(buffer);
                } catch {
                  numPaginas = 1;
                }
              }
              const maxFolioRes = await opciones.pool.query<{ max_folio: number | null }>(
                `SELECT MAX(folio_fin) AS max_folio FROM sigd_tra.expediente_documento_folio WHERE expediente_id = $1::uuid;`,
                [id],
              );
              const maxFolio = maxFolioRes.rows[0]?.max_folio ?? 0;
              const folioInicio = maxFolio + 1;
              const folioFin = folioInicio + numPaginas - 1;
              const asignadoPor = docSin.subido_por ?? expediente.solicitanteId ?? '00000000-0000-0000-0000-000000000001';

              await opciones.pool.query(
                `INSERT INTO sigd_tra.expediente_documento_folio (
                   id_folio, expediente_id, id_documento, folio_inicio, folio_fin, asignado_por, creado_en
                 ) VALUES (
                   gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5::uuid, NOW()
                 );`,
                [id, docSin.documento_adjunto_id, folioInicio, folioFin, asignadoPor],
              );
            }
          }

          const resDocs = await opciones.pool.query<{
            id_documento: string;
            nombre_archivo: string;
            s3_key: string | null;
            id_requisito: string | null;
            tamano_bytes: string;
            mime_type: string;
            sha256: string | null;
            creado_en: Date;
            tipo_codigo: string | null;
            tipo_documental: string | null;
            folio_inicio: number | null;
            folio_fin: number | null;
          }>(
            `SELECT da.documento_adjunto_id::text AS id_documento,
                    da.nombre_archivo,
                    da.s3_key,
                    da.id_requisito::text AS id_requisito,
                    da.tamano_bytes::text,
                    da.mime_type,
                    da.sha256,
                    da.creado_en,
                    td.codigo AS tipo_codigo,
                    td.nombre AS tipo_documental,
                    f.folio_inicio,
                    f.folio_fin
               FROM sigd_doc.documento_adjunto da
          LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = da.tipo_documental_id
          LEFT JOIN sigd_tra.expediente_documento_folio f ON f.id_documento = da.documento_adjunto_id AND f.expediente_id = $1::uuid
              WHERE da.expediente_tra_id = $1::uuid OR da.expediente_id = $1::uuid
              ORDER BY da.creado_en ASC`,
            [id],
          );
          documentos = resDocs.rows.map((d) => {
            const clasificado = clasificarDocumentoExpediente({
              fuenteTabla: 'documento_adjunto',
              tipoCodigoCatalogo: d.tipo_codigo,
              tipoNombreCatalogo: d.tipo_documental,
              nombreArchivo: d.nombre_archivo,
              s3Key: d.s3_key,
              idRequisito: d.id_requisito,
            });
            return {
              idDocumento: d.id_documento,
              nombreArchivo: d.nombre_archivo,
              s3Key: d.s3_key ?? undefined,
              tamanoBytes: Number(d.tamano_bytes),
              mimeType: d.mime_type,
              sha256: d.sha256 ? d.sha256.trim() : null,
              tipoDocumental: clasificado.etiquetaTipo,
              categoriaDocumental: clasificado.categoriaDocumental,
              origenDocumental: clasificado.origenDocumental,
              origenEtiqueta: clasificado.origenEtiqueta,
              clasificacionRectificada: clasificado.clasificacionRectificada,
              creadoEn: d.creado_en instanceof Date ? d.creado_en.toISOString() : String(d.creado_en),
              foliado: d.folio_inicio !== null && d.folio_inicio !== undefined,
              folios:
                d.folio_inicio !== null && d.folio_inicio !== undefined
                  ? `F. ${String(d.folio_inicio).padStart(4, '0')} - F. ${String(d.folio_fin).padStart(4, '0')}`
                  : null,
            };
          });
        } catch {
          documentos = [];
        }
      }

      let solicitanteResumen: SolicitanteResumen | null = null;
      if (opciones.pool && expediente.solicitanteId) {
        try {
          const resSol = await opciones.pool.query<{
            id_persona: string;
            tipo: string;
            id_documento: string;
            nombre_completo: string | null;
            nombres: string | null;
            apellidos: string | null;
            correo: string | null;
            telefono: string | null;
            direccion: string | null;
            condicion_actor: string | null;
            estado_cuenta: string | null;
            vinculos_json: Array<{ codigo: string; nombre: string; verificado: boolean }> | null;
          }>(
            `SELECT p.id_persona::text,
                    p.tipo,
                    p.id_documento,
                    pn.nombre_completo,
                    pn.nombres,
                    pn.apellidos,
                    COALESCE(pn.correo, cu.correo) AS correo,
                    pn.telefono,
                    p.direccion,
                    cu.condicion_actor,
                    cu.estado_cuenta,
                    (
                      SELECT COALESCE(json_agg(json_build_object(
                               'codigo', tv.codigo,
                               'nombre', tv.nombre,
                               'verificado', COALESCE(vi.verificado, false)
                             ) ORDER BY vi.creado_en DESC), '[]'::json)
                        FROM sigd_auth.vinculo_institucional vi
                        JOIN sigd_auth.tipo_vinculo_institucional tv ON tv.id_tipo_vinculo = vi.id_tipo_vinculo
                       WHERE vi.id_persona = p.id_persona
                         AND vi.estado = 'ACTIVO'
                         AND vi.vigente_desde <= clock_timestamp()
                         AND (vi.vigente_hasta IS NULL OR vi.vigente_hasta > clock_timestamp())
                    ) AS vinculos_json
               FROM sigd_auth.persona p
          LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
          LEFT JOIN LATERAL (
            SELECT c.condicion_actor, c.estado_cuenta, c.correo
              FROM sigd_auth.cuenta_usuario c
             WHERE c.id_persona = p.id_persona
             ORDER BY c.activo DESC, c.creado_en DESC
             LIMIT 1
          ) cu ON TRUE
              WHERE p.id_persona = $1::uuid`,
            [expediente.solicitanteId],
          );
          if (resSol.rows.length > 0) {
            const sol = resSol.rows[0];
            const numDoc = sol.id_documento ?? '';
            let docEnmascarado = numDoc;
            if (numDoc.length > 4) {
              docEnmascarado = `${numDoc.slice(0, 2)}***${numDoc.slice(-3)}`;
            } else if (numDoc.length > 0) {
              docEnmascarado = '***';
            }
            const nombre =
              sol.nombre_completo ||
              (sol.nombres || sol.apellidos ? `${sol.nombres ?? ''} ${sol.apellidos ?? ''}`.trim() : null) ||
              'Administrado';
            const vinculos = Array.isArray(sol.vinculos_json) ? sol.vinculos_json : [];
            const condicionInstitucional =
              vinculos.length > 0
                ? vinculos.map((v) => v.nombre).join(' · ')
                : sol.condicion_actor === 'INTERNO'
                  ? 'Personal institucional'
                  : sol.condicion_actor === 'EXTERNO'
                    ? 'Administrado externo'
                    : sol.tipo === 'JURIDICA'
                      ? 'Persona jurídica externa'
                      : 'Administrado externo';
            const cuentaActiva = sol.estado_cuenta === 'ACTIVA';
            const vinculoVerificado = vinculos.some((v) => v.verificado === true);
            const estadoVinculacion: SolicitanteResumen['estadoVinculacion'] = vinculoVerificado
              ? 'VINCULO_VERIFICADO'
              : vinculos.length > 0
                ? 'VINCULO_POR_VERIFICAR'
                : cuentaActiva
                  ? 'SOLO_CUENTA_CIUDADANA'
                  : 'SIN_CUENTA';

            solicitanteResumen = {
              idPersona: sol.id_persona,
              nombreCompleto: nombre,
              tipoDocumento: sol.tipo === 'JURIDICA' ? 'RUC' : 'DNI',
              numeroDocumento: numDoc,
              documentoEnmascarado: docEnmascarado,
              correo: sol.correo ?? null,
              telefono: sol.telefono ?? null,
              direccion: sol.direccion ?? null,
              condicionInstitucional,
              cuentaActiva,
              vinculoVerificado,
              cuentaVerificada: vinculoVerificado,
              estadoVinculacion,
              vinculosInstitucionales: vinculos,
            };
          }
        } catch {
          solicitanteResumen = null;
        }
      }

      const slaData = opciones.sla ? await opciones.sla.obtener(id).catch(() => null) : null;

      let pagoResumen = null;
      if (opciones.pool) {
        try {
          const resPago = await opciones.pool.query(
            `SELECT orden_pago_id AS "ordenPagoId",
                    codigo_pago AS "codigoPago",
                    expediente_id AS "expedienteId",
                    solicitante_id AS "solicitanteId",
                    concepto,
                    codigo_tupa AS "codigoTupa",
                    monto::float AS monto,
                    moneda,
                    estado,
                    metodo_pago AS "metodoPago",
                    referencia_operacion AS "referenciaOperacion",
                    monto_recibido::float AS "montoRecibido",
                    vuelto::float AS vuelto,
                    codigo_recibo AS "codigoRecibo",
                    fecha_creacion AS "fechaCreacion",
                    fecha_vencimiento AS "fechaVencimiento",
                    fecha_pago AS "fechaPago",
                    motivo_rechazo AS "motivoRechazo"
               FROM sigd_tra.orden_pago
              WHERE expediente_id = $1::uuid
              ORDER BY created_at DESC
              LIMIT 1`,
            [id],
          );
          if (resPago.rows.length > 0) {
            pagoResumen = resPago.rows[0];
          }
        } catch {
          pagoResumen = null;
        }
      }

      let elegibilidadDerivacion = null;
      if (opciones.pool) {
        try {
          elegibilidadDerivacion = await evaluarElegibilidadDerivacion(opciones.pool, id);
        } catch {
          elegibilidadDerivacion = null;
        }
      }

      let flujoAtencion = null;
      let etapaTecnicaPrecalculada = null;
      if (opciones.pool) {
        try {
          const etapa = await consultarEstadoEtapaTecnicaTupa(opciones.pool, id);
          etapaTecnicaPrecalculada = etapa;
          if (etapa.areaResponsableId || etapa.areaResolutivaId) {
            flujoAtencion = {
              requiereAtencionTecnica: etapa.requiereEvaluacionTecnica,
              atencionTecnicaCompletada: etapa.requiereEvaluacionTecnica ? etapa.completada : false,
              tieneAsignacion: etapa.tieneAsignacion,
              tieneDictamenTecnico: etapa.tieneDictamenTecnico,
              areaResponsableId: etapa.areaResponsableId,
              areaResolutivaId: etapa.areaResolutivaId,
            };
          }
        } catch {
          flujoAtencion = null;
        }
      }

      let accionesPermitidas = null;
      if (opciones.pool) {
        try {
          const rawContexto = req.headers['x-contexto-operacion'];
          const contextoOperacion: 'INSTITUCIONAL' | 'PERSONAL' =
            (typeof rawContexto === 'string' && rawContexto.trim().toUpperCase() === 'PERSONAL') ||
            (actor as any).contextoOperacion === 'PERSONAL'
              ? 'PERSONAL'
              : 'INSTITUCIONAL';

          accionesPermitidas = await evaluarCapacidadesExpediente(
            opciones.pool,
            id,
            actor,
            contextoOperacion,
            {
              estadoActual: expediente.estadoActual,
              areaActualId: expediente.areaActualId,
              solicitanteId: expediente.solicitanteId,
              elegibilidad: elegibilidadDerivacion,
              etapaTecnica: etapaTecnicaPrecalculada,
            },
          );
        } catch {
          accionesPermitidas = null;
        }
      }

      const foliosDesdeDocs = documentos.reduce((acc, d) => {
        if (d.foliado && d.folios) {
          const match = d.folios.match(/F\.\s*(\d+)\s*-\s*F\.\s*(\d+)/);
          if (match) {
            const ini = parseInt(match[1], 10);
            const fin = parseInt(match[2], 10);
            return acc + (fin - ini + 1);
          }
        }
        return acc;
      }, 0);
      const docsFoliadosCount = documentos.filter((d) => d.foliado).length;
      const totalFoliosEfectivo = foliosDesdeDocs > 0 ? foliosDesdeDocs : (expediente.resumenDocumentos?.totalFolios ?? 0);
      const cantFoliadosEfectiva = docsFoliadosCount > 0 ? docsFoliadosCount : (expediente.resumenDocumentos?.cantidadFoliados ?? 0);
      const cantDocsEfectiva = Math.max(documentos.length, expediente.resumenDocumentos?.cantidadDocumentos ?? 0);

      if (expediente.resumenDocumentos) {
        expediente.resumenDocumentos.totalFolios = totalFoliosEfectivo;
        expediente.resumenDocumentos.cantidadFoliados = cantFoliadosEfectiva;
        expediente.resumenDocumentos.cantidadDocumentos = cantDocsEfectiva;
      }

      const plazoAtencionVencido = Boolean(
        slaData &&
          slaData.diasHabilesTranscurridos > slaData.diasHabilesLimite &&
          !['RESUELTO', 'ARCHIVADO'].includes(expediente.estadoActual),
      );
      let tieneInasistenciaRegistrada = false;
      if (opciones.pool) {
        try {
          const resInas = await opciones.pool.query<{ existe: boolean }>(
            `SELECT EXISTS (
               SELECT 1
                 FROM sigd_rut.expediente_observacion eo
                WHERE eo.expediente_id = $1::uuid
                  AND eo.motivo ILIKE '%inasistencia%'
             ) OR EXISTS (
               SELECT 1
                 FROM sigd_rut.movimiento_tramite mt
                WHERE mt.expediente_id = $1::uuid
                  AND COALESCE(mt.datos->>'motivo', mt.datos->>'detalle', mt.datos->>'proveido', '') ILIKE '%inasistencia%'
             ) AS existe`,
            [id],
          );
          tieneInasistenciaRegistrada = Boolean(resInas.rows[0]?.existe);
        } catch {
          tieneInasistenciaRegistrada = false;
        }
      }

      const incidenciaPlazo =
        expediente.estadoActual === 'ARCHIVADO'
          ? 'ARCHIVADO'
          : expediente.estadoActual === 'RESUELTO'
            ? 'RESUELTO'
            : tieneInasistenciaRegistrada
              ? 'INASISTENCIA_REGISTRADA'
              : expediente.estadoActual === 'OBSERVADO'
                ? 'OBSERVADO'
                : expediente.estadoActual === 'SUBSANADO'
                  ? 'SUBSANACION_PENDIENTE'
                  : plazoAtencionVencido
                    ? 'PLAZO_ATENCION_VENCIDO'
                    : 'EN_PLAZO';

      let recorridoInstitucional: RecorridoInstitucionalDto | null = null;
      let historialObservaciones: DtoExpedienteObservacion[] = [];
      if (opciones.pool) {
        try {
          recorridoInstitucional = await construirRecorridoInstitucional(opciones.pool, id);
        } catch {
          recorridoInstitucional = null;
        }
        try {
          const obsSvc = new ExpedienteObservacionService(opciones.pool);
          historialObservaciones = await obsSvc.listarObservacionesPorExpediente(id);
        } catch {
          historialObservaciones = [];
        }
      }
      const observacionActual =
        historialObservaciones.length > 0
          ? historialObservaciones[historialObservaciones.length - 1]
          : null;

      const esUsuarioInstitucionalLectura =
        actor.contextoOperacion !== 'PERSONAL' &&
        actor.roles.some((rol) =>
          ['ADMINISTRADOR', 'ADMINISTRADOR_SIGD', 'DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES', 'TESORERIA', 'AUDITOR', 'AUDITOR_INSTITUCIONAL', 'SUPERADMINISTRADOR'].includes(rol.toUpperCase()),
        );

      const expedienteParaRespuesta = esUsuarioInstitucionalLectura
        ? expediente
        : {
            ...expediente,
            usuarioAsignadoId: null,
            usuarioAsignadoNombre: null,
            personaAsignadaId: null,
            ultimoMovimiento: expediente.ultimoMovimiento
              ? {
                  ...expediente.ultimoMovimiento,
                  operadorNombre: null,
                  operadorCargo: null,
                  operadorRol: null,
                }
              : null,
          };

      let archivoInstitucional: {
        codigoArchivo: string | null;
        serieCodigo: string | null;
        serieNombre: string | null;
        estante: string | null;
        balda: string | null;
        caja: string | null;
        fechaArchivado: string | null;
        resumenHistorial: string | null;
        archivadoAutomatico: boolean;
      } | null = null;
      if (opciones.pool && expediente.estadoActual === 'ARCHIVADO') {
        try {
          const resArch = await opciones.pool.query<{
            fecha_hora: Date | string;
            datos: Record<string, unknown> | null;
          }>(
            `SELECT fecha_hora, datos
               FROM sigd_rut.movimiento_tramite
              WHERE expediente_id = $1::uuid
                AND estado_nuevo = 'ARCHIVADO'
              ORDER BY fecha_hora DESC
              LIMIT 1`,
            [id],
          );
          if (resArch.rows[0]) {
            const d = (resArch.rows[0].datos ?? {}) as Record<string, unknown>;
            const fh = resArch.rows[0].fecha_hora;
            archivoInstitucional = {
              codigoArchivo: typeof d.codigo_archivo === 'string' ? d.codigo_archivo : null,
              serieCodigo: typeof d.serie_codigo === 'string' ? d.serie_codigo : null,
              serieNombre: typeof d.serie_nombre === 'string' ? d.serie_nombre : null,
              estante: typeof d.estante === 'string' ? d.estante : null,
              balda: typeof d.balda === 'string' ? d.balda : null,
              caja: typeof d.caja === 'string' ? d.caja : null,
              fechaArchivado: fh instanceof Date ? fh.toISOString() : String(fh),
              resumenHistorial:
                typeof d.resumen_historial === 'string'
                  ? d.resumen_historial
                  : typeof d.detalle === 'string'
                    ? d.detalle
                    : null,
              archivadoAutomatico: Boolean(d.archivado_automatico),
            };
          }
        } catch {
          archivoInstitucional = null;
        }
      }

      res.json({
        expediente: expedienteParaRespuesta,
        estado: expediente.estadoActual,
        incidenciaPlazo,
        estadoEntrega: expediente.estadoEntrega ?? null,
        estadoEntregaDetalle: expediente.estadoEntregaDetalle ?? null,
        archivoInstitucional,
        observacionActual,
        historialObservaciones,
        slaResumen: slaData
          ? {
              estado: slaData.estado,
              diasHabilesRestantes: slaData.diasHabilesRestantes,
              diasHabilesLimite: slaData.diasHabilesLimite,
              diasHabilesTranscurridos: slaData.diasHabilesTranscurridos,
              porcentaje: slaData.porcentaje,
              fechaLimite: slaData.fechaLimite,
              ...(slaData.diasHabilesSuspendidos !== undefined
                ? { diasHabilesSuspendidos: slaData.diasHabilesSuspendidos }
                : {}),
              ...(slaData.suspendidoActualmente !== undefined
                ? { suspendidoActualmente: slaData.suspendidoActualmente }
                : {}),
              ...(slaData.estadoCalendario ? { estadoCalendario: slaData.estadoCalendario } : {}),
              ...(slaData.notaCalendario !== undefined
                ? { notaCalendario: slaData.notaCalendario }
                : {}),
              ...(slaData.feriadosExcluidos ? { feriadosExcluidos: slaData.feriadosExcluidos } : {}),
            }
          : null,
        foliacionResumen: {
          cantidadDocumentos: cantDocsEfectiva,
          totalFolios: totalFoliosEfectivo,
          cantidadFoliados: cantFoliadosEfectiva,
        },
        tupaResumen: tupaData,
        documentos,
        solicitanteResumen,
        pago: pagoResumen,
        elegibilidadDerivacion,
        flujoAtencion,
        recorridoInstitucional,
        ...(accionesPermitidas ? { accionesPermitidas } : {}),
      });
    },
    revertir: async (req, res) => {
      const actor = await actorAutenticado(req);
      const id = idSchema.parse(req.params.id);
      const comando = reversionSchema.parse(req.body);
      const correlationId = getRequestContext()?.correlation_id;
      if (!correlationId || !z.string().uuid().safeParse(correlationId).success) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'x-correlation-id',
              reason: 'Debe ser un UUID para el outbox transaccional.',
            },
          ],
        });
      }
      res.json(await reversion.revertir(id, comando, actor, correlationId));
    },
    obtenerUrlArchivo: async (req: Request, res: Response) => {
      const actor = await actorAutenticado(req);
      const id = idSchema.parse(req.params.id);
      const documentoId = idSchema.parse(req.params.documentoId);

      // 1. Autorización de acceso al expediente (fail-closed)
      if (actor.puedeVerExpediente) {
        const puede = await actor.puedeVerExpediente(id);
        if (!puede) throw new ForbiddenError({ detail: 'No tiene permisos para ver documentos de este expediente.' });
      } else {
        const tieneRol = actor.roles.some((r) => ['ADMINISTRADOR', 'DIRECTOR', 'MESA_PARTES'].includes(r));
        if (!tieneRol) throw new ForbiddenError({ detail: 'No tiene permisos para ver documentos de este expediente.' });
      }

      if (!opciones.pool) {
        throw new ForbiddenError({ detail: 'Conexión a base de datos requerida para verificar el documento.' });
      }

      // 2. Validación BOLA / IDOR estricta: el documento debe pertenecer al expediente indicado
      const resDoc = await opciones.pool.query<{
        documento_adjunto_id: string;
        nombre_archivo: string;
        s3_bucket: string;
        s3_key: string;
        mime_type: string;
        sha256: string;
        tamano_bytes: string;
        firma_s3_key: string | null;
        firma_s3_bucket: string | null;
      }>(
        `SELECT da.documento_adjunto_id::text,
                da.nombre_archivo,
                da.s3_bucket,
                da.s3_key,
                da.mime_type,
                da.sha256,
                da.tamano_bytes,
                f.s3_key AS firma_s3_key,
                f.s3_bucket AS firma_s3_bucket
           FROM sigd_doc.documento_adjunto da
      LEFT JOIN sigd_doc.firma_digital_documento f
             ON f.documento_id = da.documento_adjunto_id
            AND f.estado = 'FIRMADO_DIGITALMENTE'
          WHERE da.documento_adjunto_id = $1::uuid
            AND (da.expediente_tra_id = $2::uuid OR da.expediente_id = $2::uuid)
          LIMIT 1`,
        [documentoId, id],
      );

      if (resDoc.rows.length === 0) {
        throw new NotFoundError({
          detail: 'El documento no existe o no se encuentra asociado al expediente indicado.',
        });
      }

      const doc = resDoc.rows[0];

      // 3. Verificación criptográfica y existencia real en MinIO (SEC-02: sin placeholders)
      // Si el documento ya está firmado digitalmente y tiene copia visual en firmados/, priorizarla.
      const configS3 = obtenerConfiguracionS3();
      let s3KeyObjetivo = doc.s3_key;
      let configParaArchivo = {
        ...configS3,
        bucket: doc.s3_bucket || configS3.bucket,
      };

      let encontradoFirmado = false;
      if (doc.firma_s3_key) {
        const configFirma = {
          ...configS3,
          bucket: doc.firma_s3_bucket || doc.s3_bucket || configS3.bucket,
        };
        try {
          const infoFirma = await headObject(doc.firma_s3_key, configFirma);
          if (infoFirma.existe) {
            s3KeyObjetivo = doc.firma_s3_key;
            configParaArchivo = configFirma;
            encontradoFirmado = true;
          }
        } catch {
          encontradoFirmado = false;
        }
      }

      if (!encontradoFirmado) {
        const info = await headObject(s3KeyObjetivo, configParaArchivo);
        if (!info.existe) {
          throw new NotFoundError({
            detail: 'El archivo físico no se encuentra disponible en el almacenamiento MinIO.',
          });
        }
      }

      // 4. URL prefirmada temporal GET (15 minutos = 900 s)
      const url = generarUrlPresigned(s3KeyObjetivo, configParaArchivo, {
        metodo: 'GET',
        expiraSegundos: 900,
      });

      res.status(200).json({
        url,
        downloadUrl: url,
        nombreArchivo: doc.nombre_archivo,
        mimeType: doc.mime_type,
        tamanoBytes: Number(doc.tamano_bytes),
        sha256: doc.sha256 ? doc.sha256.trim() : null,
        expiraEnSegundos: 900,
      });
    },
    descargarArchivo: async (req: Request, res: Response) => {
      const actor = await actorAutenticado(req);
      const id = idSchema.parse(req.params.id);
      const documentoId = idSchema.parse(req.params.documentoId);

      if (actor.puedeVerExpediente) {
        const puede = await actor.puedeVerExpediente(id);
        if (!puede) throw new ForbiddenError({ detail: 'No tiene permisos para ver documentos de este expediente.' });
      } else {
        const tieneRol = actor.roles.some((r) =>
          ['ADMINISTRADOR', 'DIRECTOR', 'MESA_PARTES', 'SECRETARIO', 'ESPECIALISTA', 'TESORERIA', 'CIUDADANO'].includes(r),
        );
        if (!tieneRol) throw new ForbiddenError({ detail: 'No tiene permisos para ver documentos de este expediente.' });
      }

      if (!opciones.pool) {
        throw new ForbiddenError({ detail: 'Conexión a base de datos requerida para verificar el documento.' });
      }

      const resDoc = await opciones.pool.query<{
        nombre_archivo: string;
        s3_bucket: string;
        s3_key: string;
        mime_type: string;
        firma_s3_key: string | null;
        firma_s3_bucket: string | null;
      }>(
        `SELECT da.nombre_archivo,
                da.s3_bucket,
                da.s3_key,
                da.mime_type,
                f.s3_key AS firma_s3_key,
                f.s3_bucket AS firma_s3_bucket
           FROM sigd_doc.documento_adjunto da
      LEFT JOIN sigd_doc.firma_digital_documento f
             ON f.documento_id = da.documento_adjunto_id
            AND f.estado = 'FIRMADO_DIGITALMENTE'
          WHERE da.documento_adjunto_id = $1::uuid
            AND (da.expediente_tra_id = $2::uuid OR da.expediente_id = $2::uuid)
          LIMIT 1`,
        [documentoId, id],
      );

      if (resDoc.rows.length === 0) {
        throw new NotFoundError({ detail: 'El documento no existe o no se encuentra asociado al expediente indicado.' });
      }

      const doc = resDoc.rows[0];
      const storage = new DocumentoStorageService();
      let buffer: Buffer | null = null;

      if (doc.firma_s3_key) {
        try {
          buffer = await storage.obtenerObjetoS3(
            doc.firma_s3_key,
            doc.firma_s3_bucket || doc.s3_bucket,
          );
        } catch {
          buffer = null;
        }
      }

      if (doc.s3_key.startsWith('certificados/')) {
        const rutaCertLocal = path.resolve(
          process.cwd(),
          '.storage',
          storage.canonicalBucket,
          doc.s3_key.replace(/^[/\\]+/, ''),
        );
        if (!fs.existsSync(rutaCertLocal)) {
          try {
            const resHermano = await opciones.pool.query<{ s3_key: string; s3_bucket: string }>(
              `SELECT s3_key, s3_bucket
                 FROM sigd_doc.documento_adjunto
                WHERE (expediente_tra_id = $1::uuid OR expediente_id = $1::uuid)
                  AND s3_key LIKE 'resoluciones/%'
                ORDER BY creado_en DESC
                LIMIT 1`,
              [id],
            );
            if (resHermano.rows[0]) {
              const bufRes = await storage.obtenerObjetoS3(
                resHermano.rows[0].s3_key,
                resHermano.rows[0].s3_bucket,
              );
              const pdfOrigen = await PDFDocument.load(bufRes, { ignoreEncryption: true });
              if (pdfOrigen.getPageCount() >= 2) {
                const pdfCertSolo = await PDFDocument.create();
                const [pagCert] = await pdfCertSolo.copyPages(pdfOrigen, [0]);
                pdfCertSolo.addPage(pagCert);
                buffer = Buffer.from(await pdfCertSolo.save());
                await storage.subirDocumentoPdf({ s3Key: doc.s3_key, buffer });
              }
            }
          } catch {
            // Continuar con obtenerObjetoS3 normal si no aplica extracción
          }
        }
      }

      if (!buffer) {
        buffer = await storage.obtenerObjetoS3(doc.s3_key, doc.s3_bucket);
      }

      const mime = doc.mime_type || 'application/pdf';
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.nombre_archivo)}"`);
      res.setHeader('Content-Length', buffer.length);
      res.send(buffer);
    },
  };
}
