/**
 * T-BE-DC-11 / endpoint #35 — Controladores REST de invocacion a firma digital.
 *
 * Endpoints expuestos:
 *   POST /api/v1/firma/invocar-refirma
 *         Genera el token de sesion, la URI protocolar `refirma://` y la URL
 *         temporal de descarga del documento a firmar.
 *   POST /api/v1/firma/callback-refirma/:sesionId
 *         Callback que entrega el agente de escritorio de RENIEC al terminar de
 *         firmar. Consume la sesion de forma atomica.
 *   GET  /api/v1/firma/documento/:documentoId?token=...
 *         Descarga temporal del PDF a firmar, acotada a la vigencia de la sesion.
 *
 * Respuestas de error conforme al catalogo unificado
 * `docs/integracion/02_catalogo_errores_backend.md`.
 *
 * Estado: PROPUESTO. El prefijo `/api/v1` y el nombre en `kebab-case` siguen las
 * convenciones de API del backend; el correlationId se propaga desde el
 * middleware y aparece en toda respuesta de error.
 */

import express, { Router, type Request, type Response } from "express";
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { Readable } from 'node:stream';
import { resolverIdentidad, verificarFacultadFirma, obtenerAutorizacionCuenta } from '../../core/auth/auth.guard.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { generarDescargaAutorizada } from '../../core/storage/storage.router.js';
import { esModoAlmacenamientoLocalDemo, obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned, validarMagicBytes } from '../../core/storage/s3-storage.service.js';
import { HashIntegrityService } from './hashIntegrity.service.js';
import type { ActorProviderRutaDoc } from '../rutadoc/rutadoc.actor-provider.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import { reservarCorrelativoOficialCertificadoEstudiosParaFirma } from './certificadoEstudios.service.js';
import { prepararResolucionOficialParaFirma } from './resoluciones.service.js';

import { ErrorFirma } from "./firma.errors.js";
import { reconstruirPlanFirmasDesdeEventos, type FirmantePlanDTO } from './flujoDocumental.service.js';
import {
  evaluarCoincidenciaNombreInstitucional,
  verificarPdfPadesEnServidor,
} from "./verificadorPadesServidor.service.js";
import {
  consultarContextoDemoAutorizadoEnBd,
  enmascararDni,
  evaluarPoliticaFirmaMultiDnie,
  resolverModalidadFirmaSesion,
} from "./politicaModalidadFirma.service.js";
import type { ServicioFirmaService } from "./firma.service.js";
import type { ContenidoResolucion, MembreteInstitucional } from "./types.js";
import {
  esCuentaTemporalFirmaDemo,
  esDocumentoSinteticoDemo,
  generarPdfDocumentoPreparadoParaFirma,
} from "./documentosEditor.service.js";

/** Lee el correlationId dejado por el middleware de trazabilidad. */
function correlationIdDe(req: Request): string {
  const valor =
    (req as Request & { correlationId?: string }).correlationId ??
    getRequestContext()?.correlation_id;
  return typeof valor === "string" && valor.trim() !== "" ? valor : "sin-correlation-id";
}

/** Traduce cualquier error al formato unificado del catalogo. */
function responderError(res: Response, req: Request, error: unknown): void {
  const correlationId = correlationIdDe(req);

  if (error instanceof ErrorFirma) {
    res.status(error.estadoHttp).json(error.descripcion(correlationId));
    return;
  }

  // No se filtra el mensaje interno ni la traza: se registra y se responde de
  // forma generica, conforme a la regla de seguridad del catalogo.
  console.error(`[${correlationId}] Error no controlado en el modulo de firma:`, error);
  res.status(500).json({
    code: "ERR-FIR-500",
    message: "Ocurrio un error interno al procesar la solicitud de firma.",
    category: "Internal",
    retryable: true,
    correlationId,
  });
}

/** Extrae y valida el cuerpo de la solicitud de invocacion. */
function leerSolicitud(req: Request): {
  documentoId?: string;
  expedienteId?: string;
  firmante: { id: string; nombre: string; documento: string };
  contenido?: ContenidoResolucion;
  membrete?: MembreteInstitucional;
  titulo?: string;
  subtitulo?: string;
  hostPublico: string;
} {
  const cuerpo = (req.body ?? {}) as Record<string, unknown>;

  const hostPublico =
    typeof cuerpo["hostPublico"] === "string" && cuerpo["hostPublico"].length > 0
      ? cuerpo["hostPublico"]
      : process.env["HOST_PUBLICO"] ?? "";

  const solicitud: {
    documentoId?: string;
    expedienteId?: string;
    firmante: { id: string; nombre: string; documento: string };
    contenido?: ContenidoResolucion;
    membrete?: MembreteInstitucional;
    titulo?: string;
    subtitulo?: string;
    hostPublico: string;
  } = {
    // El servicio valida la presencia y forma del firmante; aqui solo se
    // delimita el tipo para no arrastrar `unknown` a la capa de aplicacion.
    firmante: cuerpo["firmante"] as { id: string; nombre: string; documento: string },
    hostPublico,
  };

  if (typeof cuerpo["documentoId"] === "string") {
    solicitud.documentoId = cuerpo["documentoId"];
  }
  if (typeof cuerpo["expedienteId"] === "string") {
    solicitud.expedienteId = cuerpo["expedienteId"];
  }
  if (cuerpo["contenido"] !== undefined) {
    solicitud.contenido = cuerpo["contenido"] as ContenidoResolucion;
  }
  if (cuerpo["membrete"] !== undefined) {
    solicitud.membrete = cuerpo["membrete"] as MembreteInstitucional;
  }
  if (typeof cuerpo["titulo"] === "string") {
    solicitud.titulo = cuerpo["titulo"];
  }
  if (typeof cuerpo["subtitulo"] === "string") {
    solicitud.subtitulo = cuerpo["subtitulo"];
  }

  return solicitud;
}

export interface CustodiaPdfFirmadoAdapter {
  persistir(s3Key: string, bytes: Buffer): Promise<{ guardado: boolean; bucket: string | null; s3Key: string | null }>;
  descargar(s3Key: string): Promise<Buffer | null>;
}

/** Construye el router de firma a partir del servicio ya configurado. */
export function crearFirmaRouter(
  servicio: ServicioFirmaService,
  pool: Pool,
  actores: ActorProviderRutaDoc,
  custodiaS3?: CustodiaPdfFirmadoAdapter,
): Router {
  const almacenCustodia: CustodiaPdfFirmadoAdapter = custodiaS3 ?? {
    persistir: persistirPdfFirmadoEnS3,
    descargar: descargarPdfFirmadoDeS3,
  };
  const router = Router();

  const autorizarFirmante = async (req: Request) => {
    const identidad = resolverIdentidad(req);
    if (!z.string().uuid().safeParse(identidad.idUsuario).success) throw new ForbiddenError();
    if (identidad.contextoId && identidad.contextoId === identidad.idUsuario) {
      throw new ForbiddenError({
        detail: 'El contexto PERSONAL corresponde a actuaciones como solicitante y no habilita firma institucional.',
      });
    }
    const autorizacion = await obtenerAutorizacionCuenta(
      pool,
      identidad.idUsuario,
      identidad.contextoId,
      identidad.sesionId,
      identidad.tokenVersion,
    );
    if (!autorizacion || autorizacion.contextoRevocado || autorizacion.requiereSeleccionContexto) {
      throw new ForbiddenError({
        detail: 'La sesión, el contexto activo o la autoridad del firmante han sido revocados o no se encuentran vigentes.',
      });
    }
    if (autorizacion.roles.includes('PERSONAL') || autorizacion.roles.includes('ADMINISTRADOR')) {
      throw new ForbiddenError({
        detail: 'El rol o contexto activo no habilita la suscripción de firma digital institucional.',
      });
    }
    const cuenta = await pool.query<{ nombre: string; documento: string }>(
      `SELECT pn.nombre_completo AS nombre, p.id_documento AS documento
       FROM sigd_auth.cuenta_usuario cu
       JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
       JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
       WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE`, [identidad.idUsuario],
    );
    if (cuenta.rows.length !== 1) throw new ForbiddenError();
    // La facultad se obtiene de PostgreSQL; los roles declarados por el cliente
    // no sustituyen las asignaciones institucionales persistidas.
    const facultad = await verificarFacultadFirma(pool, identidad.idUsuario, identidad.roles, identidad.contextoId);
    if (!facultad.puedeFirmar || !facultad.facultadGlobal) {
      throw new ForbiddenError({ detail: 'Se requiere facultad global o una asociación verificable con el tipo de resolución autorizado.' });
    }
    return { id: identidad.idUsuario, ...cuenta.rows[0] };
  };
  const obtenerDocumentoAutorizado = async (req: Request, documentoId: string) => {
    if (!z.string().uuid().safeParse(documentoId).success) throw new NotFoundError();
    const doc = await pool.query<{
      documento_adjunto_id: string; expediente_id: string; nombre_archivo: string;
      s3_bucket: string; s3_key: string; sha256: string; mime_type: string;
    }>(`SELECT documento_adjunto_id, expediente_id, nombre_archivo, s3_bucket, s3_key, sha256, mime_type
        FROM sigd_doc.documento_adjunto WHERE documento_adjunto_id = $1::uuid`, [documentoId]);
    if (doc.rows.length !== 1) {
      throw new NotFoundError();
    }
    const actor = await actores.obtenerActor(req);
    if (!actor || !actor.puedeVerExpediente) {
      throw new NotFoundError();
    }
    const puedeVer = await actor.puedeVerExpediente(doc.rows[0].expediente_id);
    if (!puedeVer) {
      throw new NotFoundError();
    }
    return doc.rows[0];
  };

  router.get('/documento/:documentoId/estado', async (req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await autorizarFirmante(req);
      const documentoId = String(req.params.documentoId ?? '');
      await obtenerDocumentoAutorizado(req, documentoId);
      const evidencia = await servicio.consultarResultadoPersistido(pool, documentoId);
      res.json({ documentoId, estado: evidencia?.estado ?? null,
        resultado: evidencia ? { cvd: evidencia.cvd, timestamp: evidencia.timestamp,
          urlFirmado: generarDescargaAutorizada(evidencia.bucket, evidencia.key, req) } : null,
        integridadVerificada: evidencia !== null,
        validacionCriptografica: false,
      });
    } catch (error) { next(error); }
  });

  router.post("/invocar-refirma", async (req: Request, res: Response, next) => {
    try {
      const firmante = await autorizarFirmante(req);
      const solicitud = leerSolicitud(req);
      if (solicitud.expedienteId) {
        await exigirNoAutoActuacionSobreExpedientePropio(pool, firmante.id, solicitud.expedienteId, 'firmar digitalmente');
      }
      solicitud.firmante = firmante;
      if (solicitud.documentoId && solicitud.contenido === undefined) {
        const documento = await obtenerDocumentoAutorizado(req, solicitud.documentoId);

        // H-02: Validar correspondencia exacta entre documentoId y expedienteId
        if (solicitud.expedienteId && solicitud.expedienteId !== documento.expediente_id) {
          throw new ConflictError({
            code: 'SIGN_DOCUMENT_EXPEDIENTE_MISMATCH',
            message: 'El documento indicado no pertenece al expediente especificado.',
            detail: `El documento ${solicitud.documentoId} pertenece al expediente ${documento.expediente_id}, no coincide con ${solicitud.expedienteId}.`,
          });
        }
        if (!solicitud.expedienteId) {
          await exigirNoAutoActuacionSobreExpedientePropio(pool, firmante.id, documento.expediente_id, 'firmar digitalmente');
        }
        solicitud.expedienteId = documento.expediente_id;

        // H-01: Validar que el expediente se encuentre formalmente en estado EN_FIRMA en RutaDoc
        const estadoExpRes = await pool.query<{ estado_nuevo: string }>(
          `SELECT estado_nuevo FROM sigd_rut.estado_actual_expediente WHERE expediente_id = $1::uuid`,
          [documento.expediente_id],
        );
        const estadoActual = estadoExpRes.rows[0]?.estado_nuevo;
        if (!estadoActual || estadoActual !== 'EN_FIRMA') {
          throw new ConflictError({
            code: 'EXPEDIENTE_ESTADO_INVALIDO_PARA_FIRMA',
            message: 'El expediente no se encuentra en estado formal para firma digital (EN_FIRMA).',
            detail: `El expediente ${documento.expediente_id} se encuentra en estado '${estadoActual ?? 'SIN_ESTADO'}' y no en 'EN_FIRMA'.`,
          });
        }

        // H-02: Validar correspondencia con borrador de resolución, Certificado de Inglés o Certificado de Estudios y convención de clave S3
        if (documento.s3_key.startsWith('certificados/')) {
          const certRes = await pool.query<{ certificado_id: string; numero_borrador: string }>(
            `SELECT certificado_id::text, numero_borrador
             FROM sigd_doc.certificado_ingles
             WHERE expediente_id = $1::uuid
               AND estado IN ('BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA')
               AND ('certificados/' || numero_borrador || '.pdf') = $2`,
            [documento.expediente_id, documento.s3_key],
          );
          if (certRes.rows.length === 0) {
            throw new ConflictError({
              code: 'SIGN_DOCUMENT_NOT_A_RESOLUTION',
              message: 'El documento indicado no corresponde a un Certificado de Inglés pendiente de firma para este expediente.',
              detail: `El documento adjunto con clave ${documento.s3_key} no corresponde a un Certificado de Inglés activo del expediente.`,
            });
          }
        } else if (documento.s3_key.startsWith('certificados-estudios/')) {
          const certEstRes = await pool.query<{ certificado_id: string; numero_borrador: string }>(
            `SELECT certificado_id::text, numero_borrador
             FROM sigd_doc.certificado_estudios_superiores
             WHERE expediente_id = $1::uuid
               AND estado IN ('BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA')
               AND (
                 ('certificados-estudios/' || numero_borrador || '.pdf') = $2
                 OR (numero_certificado IS NOT NULL AND ('certificados-estudios/' || numero_certificado || '.pdf') = $2)
               )`,
            [documento.expediente_id, documento.s3_key],
          );
          if (certEstRes.rows.length === 0) {
            throw new ConflictError({
              code: 'SIGN_DOCUMENT_NOT_A_RESOLUTION',
              message: 'El documento indicado no corresponde a un Certificado de Estudios Superiores pendiente de firma para este expediente.',
              detail: `El documento adjunto con clave ${documento.s3_key} no corresponde a un Certificado de Estudios Superiores activo del expediente.`,
            });
          }
        } else {
          const resolucionRes = await pool.query<{ resolucion_id: string; numero_borrador: string }>(
            `SELECT resolucion_id, numero_borrador
             FROM sigd_doc.resolucion
             WHERE expediente_id = $1::uuid
               AND estado IN ('BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA')
               AND ('resoluciones/' || numero_borrador || '.pdf') = $2`,
            [documento.expediente_id, documento.s3_key],
          );
          if (resolucionRes.rows.length === 0) {
            throw new ConflictError({
              code: 'SIGN_DOCUMENT_NOT_A_RESOLUTION',
              message: 'El documento indicado no corresponde a una resolución pendiente de firma para este expediente.',
              detail: `El documento adjunto con clave ${documento.s3_key} no corresponde a un borrador de resolución activo del expediente.`,
            });
          }
        }

        const config = obtenerConfiguracionS3();
        if (documento.s3_bucket !== config.bucket || documento.mime_type !== 'application/pdf' ||
            documento.s3_key.split('/').some(p => !p || p === '.' || p === '..')) throw new ForbiddenError();
        let bytes: Buffer;
        try {
          const respuesta = await fetch(generarUrlPresigned(documento.s3_key, config, { metodo: 'GET', expiraSegundos: 60 }),
            { signal: AbortSignal.timeout(10000), redirect: 'error' });
          if (!respuesta.ok || !respuesta.body) throw new Error('Objeto no disponible');
          const partes: Buffer[] = [];
          let tamano = 0;
          for await (const parte of Readable.fromWeb(respuesta.body as never)) {
            const contenido = Buffer.from(parte);
            tamano += contenido.length;
            if (tamano > 26_214_400) throw new Error('Documento demasiado grande');
            partes.push(contenido);
          }
          bytes = Buffer.concat(partes);
        } catch {
          throw new AppError({ status: 503, code: 'SIGN_DOCUMENT_UNAVAILABLE', message: 'El PDF no está disponible para firma.' });
        }
        const sha256 = new HashIntegrityService().calculateFromBuffer(bytes).sha256;
        if (!validarMagicBytes(bytes, 'PDF') || sha256 !== documento.sha256.toLowerCase()) {
          throw new AppError({ status: 409, code: 'SIGN_DOCUMENT_INTEGRITY', message: 'El PDF no coincide con el documento registrado.' });
        }
        await servicio.registrarDocumentoFirmable({ id: documento.documento_adjunto_id,
          nombreArchivo: documento.nombre_archivo, mimeType: documento.mime_type, bytes, sha256 });
      }
      const resultado = await servicio.invocarRefirma(solicitud);
      res.status(200).json(resultado);
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  router.post("/callback-refirma/:sesionId", async (req: Request, res: Response, next) => {
    try {
      const cuerpo = (req.body ?? {}) as Record<string, unknown>;
      const token = typeof cuerpo["token"] === "string" ? cuerpo["token"] : "";
      const hashDocumento =
        typeof cuerpo["hashDocumento"] === "string" ? cuerpo["hashDocumento"] : "";

      if (token.length === 0) {
        res.status(400).json({
          code: "ERR-FIR-400",
          message: "La solicitud de callback a firma es invalida.",
          category: "Validation",
          details: [
            {
              field: "token",
              issue: "El token de sesion es obligatorio en el callback.",
            },
          ],
          retryable: false,
          correlationId: correlationIdDe(req),
        });
        return;
      }

      const resultado = await servicio.recibirCallback(
        token,
        String(req.params["sesionId"] ?? ""),
        hashDocumento,
        pool
          ? async (sesion) => {
              if (!sesion.firmante?.id || !z.string().uuid().safeParse(sesion.firmante.id).success) {
                return;
              }
              const cuentaRes = await pool.query<{ activo: boolean }>(
                `SELECT activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1`,
                [sesion.firmante.id],
              );
              if (cuentaRes.rows.length > 0 && cuentaRes.rows[0].activo !== true) {
                throw new ForbiddenError({
                  detail: 'La cuenta del firmante ya no se encuentra activa para completar la firma digital.',
                });
              }
              const facultad = await verificarFacultadFirma(pool, sesion.firmante.id, [], null);
              if (!facultad.puedeFirmar) {
                throw new ForbiddenError({
                  detail: facultad.motivo ?? 'El firmante perdió su autoridad de despacho entre la invocación y el callback.',
                });
              }
            }
          : undefined,
      );

      res.status(200).json(resultado);
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  router.get("/documento/:documentoId", async (req: Request, res: Response, next) => {
    try {
      const documentoId = String(req.params["documentoId"] ?? "");
      const token = typeof req.query["token"] === "string" ? req.query["token"] : "";

      const documento = await servicio.descargarDocumento(documentoId, token);

      if (documento === null) {
        res.status(404).json({
          code: "ERR-FIR-404",
          message:
            "El documento no esta disponible o el enlace de descarga expiro. Las URL temporales de firma duran 300 segundos.",
          category: "NotFound",
          retryable: false,
          correlationId: correlationIdDe(req),
        });
        return;
      }

      res.status(200);
      res.setHeader("Content-Type", documento.mimeType);
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${documento.nombreArchivo.replace(/["\\]/gu, "_")}"`,
      );
      res.setHeader("Cache-Control", "no-store");
      res.send(Buffer.from(documento.bytes));
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  // -------------------------------------------------------------------------
  // C1 — Integración inicial DocuCore M42 (PDF preparado) ↔ ReFirma / DNIe
  // -------------------------------------------------------------------------
  const resolverFirmanteAutenticadoC1 = async (req: Request) => {
    const identidad = resolverIdentidad(req);
    if (!z.string().uuid().safeParse(identidad.idUsuario).success) throw new ForbiddenError();
    if (identidad.contextoId && identidad.contextoId === identidad.idUsuario) {
      throw new ForbiddenError({
        detail: 'El contexto PERSONAL no habilita inicio de firma institucional.',
      });
    }
    const autorizacion = await obtenerAutorizacionCuenta(
      pool,
      identidad.idUsuario,
      identidad.contextoId,
      identidad.sesionId,
      identidad.tokenVersion,
    );
    if (!autorizacion || autorizacion.contextoRevocado || autorizacion.requiereSeleccionContexto) {
      throw new ForbiddenError({
        detail: 'La sesión o contexto institucional ha sido revocado o requiere selección vigente.',
      });
    }
    if (
      autorizacion.roles.includes('PERSONAL') ||
      autorizacion.roles.includes('ADMINISTRADOR') ||
      autorizacion.roles.includes('CIUDADANO') ||
      autorizacion.roles.includes('ESTUDIANTE')
    ) {
      throw new ForbiddenError({
        detail: 'El rol o contexto activo no tiene facultad de firma digital institucional.',
      });
    }
    const cuenta = await pool.query<{ nombre: string; documento: string }>(
      `SELECT COALESCE(pn.nombre_completo, cu.usuario) AS nombre,
              COALESCE(p.id_documento, cu.usuario) AS documento
         FROM sigd_auth.cuenta_usuario cu
         LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
        WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE
        LIMIT 1`,
      [identidad.idUsuario],
    );
    if (cuenta.rows.length !== 1) {
      throw new ForbiddenError({ detail: 'Cuenta de firmante inactiva o inexistente.' });
    }
    const facultad = await verificarFacultadFirma(pool, identidad.idUsuario, identidad.roles, identidad.contextoId);
    return {
      id: identidad.idUsuario,
      nombre: cuenta.rows[0].nombre,
      documento: cuenta.rows[0].documento,
      roles: autorizacion.roles,
      facultadFirma: facultad,
    };
  };

  router.post("/docucore/:documentoId/iniciar", async (req: Request, res: Response, next) => {
    try {
      const firmante = await resolverFirmanteAutenticadoC1(req);
      const documentoId = String(req.params.documentoId ?? '').trim();
      if (!z.string().uuid().safeParse(documentoId).success) {
        throw new NotFoundError({ message: 'Identificador de documento institucional inválido.' });
      }

      const docRes = await pool.query<Record<string, unknown>>(
        `SELECT d.*,
                (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                  WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
                  ORDER BY e.creado_en DESC LIMIT 1) AS preparacion_json
           FROM sigd_doc.documento_institucional d
          WHERE d.documento_id = $1::uuid
          LIMIT 1`,
        [documentoId],
      );
      if (docRes.rows.length !== 1) {
        // Soporte nativo SIGD Signer (DNIe físico) para Certificado Oficial de Estudios Superiores (EST-YYYY-XXXX)
        const certEstRes = await pool.query<{
          certificado_id: string;
          expediente_id: string;
          numero_borrador: string;
          numero_certificado: string | null;
          asunto: string;
          estado: string;
          documento_adjunto_id: string;
          s3_bucket: string;
          s3_key: string;
          sha256: string;
        }>(
          `SELECT c.certificado_id::text, c.expediente_id::text, c.numero_borrador, c.numero_certificado,
                  c.asunto, c.estado, c.documento_adjunto_id::text,
                  a.s3_bucket, a.s3_key, a.sha256
             FROM sigd_doc.certificado_estudios_superiores c
             JOIN sigd_doc.documento_adjunto a ON a.documento_adjunto_id = c.documento_adjunto_id
            WHERE c.documento_adjunto_id = $1::uuid
              AND c.estado <> 'ANULADO'
            LIMIT 1`,
          [documentoId],
        );
        if (certEstRes.rows.length !== 1) {
          // Soporte nativo SIGD Signer (DNIe físico) para Resoluciones Directorales proyectadas (sigd_doc.resolucion)
          const resDocQuery = await pool.query<{
            resolucion_id: string;
            expediente_id: string;
            numero_borrador: string;
            numero_resolucion: string | null;
            tipo_resolucion: string;
            asunto: string;
            estado: string;
            documento_adjunto_id: string | null;
            s3_bucket: string | null;
            s3_key: string | null;
            sha256: string | null;
          }>(
            `SELECT r.resolucion_id::text, r.expediente_id::text, r.numero_borrador, r.numero_resolucion,
                    r.tipo_resolucion, r.asunto, r.estado,
                    a.documento_adjunto_id::text, a.s3_bucket, a.s3_key, a.sha256
               FROM sigd_doc.resolucion r
               LEFT JOIN sigd_doc.documento_adjunto a
                 ON a.expediente_id = r.expediente_id
                AND (
                  a.s3_key = ('resoluciones/' || r.numero_borrador || '.pdf')
                  OR (r.numero_resolucion IS NOT NULL AND a.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf'))
                )
                AND a.mime_type = 'application/pdf'
              WHERE (a.documento_adjunto_id = $1::uuid OR r.resolucion_id = $1::uuid)
                AND r.estado <> 'ANULADA'
              ORDER BY CASE WHEN a.documento_adjunto_id = $1::uuid THEN 0 ELSE 1 END,
                       CASE WHEN r.numero_resolucion IS NOT NULL AND a.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf') THEN 0 ELSE 1 END,
                       a.creado_en DESC NULLS LAST
              LIMIT 1`,
            [documentoId],
          );
          if (resDocQuery.rows.length !== 1) {
            throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
          }
          const resRow = resDocQuery.rows[0];
          if (!['BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(resRow.estado)) {
            throw new ConflictError({
              code: 'RESOLUCION_YA_FIRMADA',
              detail: `La resolución ${resRow.numero_resolucion ?? resRow.numero_borrador} se encuentra en estado ${resRow.estado} y no admite nueva firma.`,
            });
          }
          await exigirNoAutoActuacionSobreExpedientePropio(pool, firmante.id, resRow.expediente_id, 'firmar digitalmente');
          const rolFirmanteResValido =
            firmante.facultadFirma.puedeFirmar ||
            firmante.roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA'].includes(r));
          if (!rolFirmanteResValido) {
            throw new ForbiddenError({
              detail: 'El usuario no dispone de facultad institucional o autorización DEMO para suscribir resoluciones con DNIe.',
            });
          }

          let docIdRes = resRow.documento_adjunto_id;
          let numeroOficialRes = resRow.numero_resolucion;
          let bucketRes = resRow.s3_bucket ?? obtenerConfiguracionS3().bucket;
          let s3KeyRes = resRow.s3_key;
          let sha256Res = resRow.sha256 ? resRow.sha256.toLowerCase() : null;
          let bytesResBuf: Buffer | null = null;

          const necesitaPrepararRes =
            !docIdRes ||
            !numeroOficialRes ||
            !s3KeyRes ||
            !sha256Res ||
            !s3KeyRes.endsWith(`${numeroOficialRes}.pdf`);

          if (necesitaPrepararRes) {
            const prep = await prepararResolucionOficialParaFirma(pool, resRow.resolucion_id, firmante.id);
            docIdRes = prep.documentoId ?? docIdRes ?? resRow.resolucion_id;
            numeroOficialRes = prep.numeroResolucion;
            s3KeyRes = `resoluciones/${prep.numeroResolucion}.pdf`;
            sha256Res = prep.sha256.toLowerCase();
            bytesResBuf = Buffer.from(prep.pdfBytes);
          }

          if (!bytesResBuf && s3KeyRes) {
            bytesResBuf = await almacenCustodia.descargar(s3KeyRes);
            if (!bytesResBuf) {
              const cfgS3 = { ...obtenerConfiguracionS3(), bucket: bucketRes };
              const getUrl = generarUrlPresigned(s3KeyRes, cfgS3, { metodo: 'GET', expiraSegundos: 60 });
              const pdfResp = await fetch(getUrl, { signal: AbortSignal.timeout(10000), redirect: 'error' }).catch(() => null);
              if (pdfResp && pdfResp.ok) {
                bytesResBuf = Buffer.from(await pdfResp.arrayBuffer());
              } else if ((!pdfResp || pdfResp.status === 404) && esModoAlmacenamientoLocalDemo()) {
                const prepRehid = await prepararResolucionOficialParaFirma(pool, resRow.resolucion_id, firmante.id);
                docIdRes = prepRehid.documentoId ?? docIdRes ?? resRow.resolucion_id;
                numeroOficialRes = prepRehid.numeroResolucion;
                s3KeyRes = `resoluciones/${prepRehid.numeroResolucion}.pdf`;
                sha256Res = prepRehid.sha256.toLowerCase();
                bytesResBuf = Buffer.from(prepRehid.pdfBytes);
              }
            }
          }

          if (!bytesResBuf || !docIdRes || !numeroOficialRes || !sha256Res) {
            throw new AppError({
              status: 503,
              code: 'SIGN_DOCUMENT_UNAVAILABLE',
              message: 'No se pudo obtener el PDF oficial de la resolución desde almacenamiento.',
            });
          }

          const shaCalcRes = new HashIntegrityService().calculateFromBuffer(bytesResBuf).sha256;
          if (!validarMagicBytes(bytesResBuf, 'PDF') || shaCalcRes !== sha256Res) {
            throw new AppError({
              status: 409,
              code: 'SIGN_DOCUMENT_INTEGRITY',
              message: 'Integridad comprometida: el PDF oficial de la resolución no coincide con el SHA-256 registrado.',
            });
          }

          await servicio.registrarDocumentoFirmable({
            id: docIdRes,
            nombreArchivo: `${numeroOficialRes}.pdf`,
            mimeType: 'application/pdf',
            bytes: bytesResBuf,
            sha256: shaCalcRes,
          });

          const hostPublicoEnvRes = (
            process.env.HOST_PUBLICO ||
            process.env.SIGD_PUBLIC_BASE_URL ||
            process.env.RENDER_EXTERNAL_URL ||
            ''
          )
            .trim()
            .replace(/\/+$/, '');
          const hostRes =
            typeof (req.body as Record<string, unknown> | undefined)?.hostPublico === 'string' &&
            String((req.body as Record<string, unknown>).hostPublico).trim().length > 0
              ? String((req.body as Record<string, unknown>).hostPublico).trim()
              : (hostPublicoEnvRes.length > 0
                  ? hostPublicoEnvRes
                  : `${req.protocol}://${req.get('host') ?? 'localhost:3008'}`);

          const invocacionRes = await servicio.invocarRefirma({
            documentoId: docIdRes,
            firmante: { id: firmante.id, nombre: firmante.nombre, documento: firmante.documento },
            hostPublico: hostRes,
            versionAprobada: 1,
            numeroOficial: numeroOficialRes,
            origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
          });

          const urlObjRes = new URL(invocacionRes.urlDocumento);
          const uriSigdSignerRes =
            `sigd-signer://sign?server=${encodeURIComponent(urlObjRes.origin)}` +
            `&session=${encodeURIComponent(invocacionRes.sesionId)}` +
            `&token=${encodeURIComponent(invocacionRes.token)}` +
            `&doc=${encodeURIComponent(docIdRes)}`;

          registrarResultadoSesionC24(invocacionRes.sesionId, {
            sesionId: invocacionRes.sesionId,
            documentoId: docIdRes,
            asunto: resRow.asunto,
            estadoSesion: 'PENDIENTE',
            actualizadoEn: new Date().toISOString(),
            emisionBloqueadaSinValidacionDefinitiva: true,
          });
          registrarSesionActivaDocumento(docIdRes, {
            sesionId: invocacionRes.sesionId,
            token: invocacionRes.token,
            servicio,
          });

          res.status(200).json({
            ...invocacionRes,
            uriSigdSigner: uriSigdSignerRes,
            documentoId: docIdRes,
            resolucionId: resRow.resolucion_id,
            versionAprobada: 1,
            numeroOficial: numeroOficialRes,
            asunto: resRow.asunto,
            estadoDocumento: 'EN_FIRMA',
            firmante: { id: firmante.id, nombre: firmante.nombre },
            emisionBloqueadaSinValidacionCriptografica: true,
            validacionCriptografica: false,
          });
          return;
        }
        const certRow = certEstRes.rows[0];
        if (certRow.estado.startsWith('DIGITALIZADO_')) {
          throw new ConflictError({
            code: 'MODALIDAD_FISICO_DIGITALIZADO_NO_PERMITE_FIRMA',
            detail: `El certificado ${certRow.numero_certificado ?? certRow.numero_borrador} corresponde a un documento físico digitalizado y no requiere firma digital DNIe en SIGD.`,
          });
        }
        if (!['BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(certRow.estado)) {
          throw new ConflictError({
            code: 'CERTIFICADO_YA_FIRMADO',
            detail: `El certificado ${certRow.numero_certificado ?? certRow.numero_borrador} se encuentra en estado ${certRow.estado} y no admite nueva firma.`,
          });
        }
        await exigirNoAutoActuacionSobreExpedientePropio(pool, firmante.id, certRow.expediente_id, 'firmar digitalmente');
        const rolFirmanteCertValido =
          firmante.facultadFirma.puedeFirmar ||
          firmante.roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA'].includes(r));
        if (!rolFirmanteCertValido) {
          throw new ForbiddenError({
            detail: 'El usuario no dispone de facultad institucional o autorización DEMO para suscribir certificados con DNIe.',
          });
        }

        // Asegurar que el PDF definitivo EST-YYYY-XXXX.pdf (nunca BORR-EST) esté generado y almacenado en MinIO antes de firmar
        let numeroOficialCert = certRow.numero_certificado;
        let s3KeyCert = certRow.s3_key;
        let sha256Cert = certRow.sha256.toLowerCase();
        let bytesCertBuf: Buffer | null = null;

        const necesitaPrepararDefinitivo =
          !numeroOficialCert ||
          s3KeyCert.includes('BORR-EST-') ||
          !s3KeyCert.endsWith(`${numeroOficialCert}.pdf`);

        if (necesitaPrepararDefinitivo) {
          const clientPrep = await pool.connect();
          try {
            await clientPrep.query('BEGIN');
            const prep = await reservarCorrelativoOficialCertificadoEstudiosParaFirma(
              clientPrep,
              certRow.expediente_id,
              firmante.id,
            );
            await clientPrep.query('COMMIT');
            numeroOficialCert = prep.numeroCertificado;
            s3KeyCert = `certificados-estudios/${prep.numeroCertificado}.pdf`;
            sha256Cert = prep.sha256.toLowerCase();
            bytesCertBuf = Buffer.from(prep.pdfBytes);
          } catch (prepErr) {
            await clientPrep.query('ROLLBACK').catch(() => undefined);
            throw prepErr;
          } finally {
            clientPrep.release();
          }
        }

        if (!bytesCertBuf) {
          const cfgS3 = { ...obtenerConfiguracionS3(), bucket: certRow.s3_bucket };
          const getUrl = generarUrlPresigned(s3KeyCert, cfgS3, { metodo: 'GET', expiraSegundos: 60 });
          const pdfResp = await fetch(getUrl, { signal: AbortSignal.timeout(10000), redirect: 'error' });
          if (!pdfResp.ok) {
            // En STORAGE_MODE=local_demo (/tmp efímero en Render Free), si un redespliegue
            // limpió el archivo previo aún sin firmar, regeneramos el PDF definitivo desde
            // PostgreSQL conservando su mismo numero_certificado y CVD.
            if (pdfResp.status === 404 && esModoAlmacenamientoLocalDemo()) {
              const clientRehid = await pool.connect();
              try {
                await clientRehid.query('BEGIN');
                const prep = await reservarCorrelativoOficialCertificadoEstudiosParaFirma(
                  clientRehid,
                  certRow.expediente_id,
                  firmante.id,
                );
                await clientRehid.query('COMMIT');
                numeroOficialCert = prep.numeroCertificado;
                s3KeyCert = `certificados-estudios/${prep.numeroCertificado}.pdf`;
                sha256Cert = prep.sha256.toLowerCase();
                bytesCertBuf = Buffer.from(prep.pdfBytes);
              } catch (rehidErr) {
                await clientRehid.query('ROLLBACK').catch(() => undefined);
                throw rehidErr;
              } finally {
                clientRehid.release();
              }
            } else {
              throw new AppError({
                status: 503,
                code: 'SIGN_DOCUMENT_UNAVAILABLE',
                message: 'No se pudo obtener el PDF definitivo del certificado desde MinIO.',
              });
            }
          } else {
            bytesCertBuf = Buffer.from(await pdfResp.arrayBuffer());
          }
        }

        const shaCalc = new HashIntegrityService().calculateFromBuffer(bytesCertBuf).sha256;
        if (!validarMagicBytes(bytesCertBuf, 'PDF') || shaCalc !== sha256Cert) {
          throw new AppError({
            status: 409,
            code: 'SIGN_DOCUMENT_INTEGRITY',
            message: 'Integridad comprometida: el PDF definitivo del certificado no coincide con el SHA-256 registrado.',
          });
        }

        await servicio.registrarDocumentoFirmable({
          id: documentoId,
          nombreArchivo: `${numeroOficialCert}.pdf`,
          mimeType: 'application/pdf',
          bytes: bytesCertBuf,
          sha256: shaCalc,
        });

        const hostPublicoEnv = (
          process.env.HOST_PUBLICO ||
          process.env.SIGD_PUBLIC_BASE_URL ||
          process.env.RENDER_EXTERNAL_URL ||
          ''
        )
          .trim()
          .replace(/\/+$/, '');
        const hostCert =
          typeof (req.body as Record<string, unknown> | undefined)?.hostPublico === 'string' &&
          String((req.body as Record<string, unknown>).hostPublico).trim().length > 0
            ? String((req.body as Record<string, unknown>).hostPublico).trim()
            : (hostPublicoEnv.length > 0
                ? hostPublicoEnv
                : `${req.protocol}://${req.get('host') ?? 'localhost:3008'}`);

        const invocacionCert = await servicio.invocarRefirma({
          documentoId,
          firmante: { id: firmante.id, nombre: firmante.nombre, documento: firmante.documento },
          hostPublico: hostCert,
          versionAprobada: 1,
          numeroOficial: numeroOficialCert!,
          origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
        });

        const urlObjCert = new URL(invocacionCert.urlDocumento);
        const uriSigdSignerCert =
          `sigd-signer://sign?server=${encodeURIComponent(urlObjCert.origin)}` +
          `&session=${encodeURIComponent(invocacionCert.sesionId)}` +
          `&token=${encodeURIComponent(invocacionCert.token)}` +
          `&doc=${encodeURIComponent(documentoId)}`;

        registrarResultadoSesionC24(invocacionCert.sesionId, {
          sesionId: invocacionCert.sesionId,
          documentoId,
          asunto: certRow.asunto,
          estadoSesion: 'PENDIENTE',
          actualizadoEn: new Date().toISOString(),
          emisionBloqueadaSinValidacionDefinitiva: true,
        });
        registrarSesionActivaDocumento(documentoId, {
          sesionId: invocacionCert.sesionId,
          token: invocacionCert.token,
          servicio,
        });

        res.status(200).json({
          ...invocacionCert,
          uriSigdSigner: uriSigdSignerCert,
          documentoId,
          versionAprobada: 1,
          numeroOficial: numeroOficialCert,
          asunto: certRow.asunto,
          estadoDocumento: 'EN_FIRMA',
          firmante: { id: firmante.id, nombre: firmante.nombre },
          emisionBloqueadaSinValidacionCriptografica: true,
          validacionCriptografica: false,
        });
        return;
      }
      const row = docRes.rows[0];
      const estadoDoc = String(row.estado ?? '');
      const numeroOficial = typeof row.numero_oficial === 'string' ? row.numero_oficial.trim() : '';
      const sha256Registrado = typeof row.sha256_pdf === 'string' ? row.sha256_pdf.trim().toLowerCase() : '';
      if (!['RESERVADO_PARA_FIRMA', 'FALLO_FIRMA'].includes(estadoDoc) || !numeroOficial || !/^[a-f0-9]{64}$/.test(sha256Registrado)) {
        throw new ConflictError({
          code: 'DOCUMENTO_NO_PREPARADO_PARA_FIRMA',
          detail: 'El documento debe encontrarse preparado en estado RESERVADO_PARA_FIRMA (o FALLO_FIRMA) con correlativo reservado y SHA-256 registrado antes de invocar ReFirma.',
        });
      }
      if (row.expediente_id) {
        await exigirNoAutoActuacionSobreExpedientePropio(pool, firmante.id, String(row.expediente_id), 'iniciar firma digital sobre');
      }

      // Verificar que el solicitante sea uno de los firmantes autorizados del plan (anti-terceros / anti-apropiación)
      let firmantesPlan: Array<{ orden: number; usuarioId: string; nombre: string; cargo: string; areaCodigo: string; obligatorio: boolean; estadoFirma: string }> = [];
      let versionAprobada = Number(row.version ?? 1);
      if (typeof row.preparacion_json === 'string' && row.preparacion_json.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(row.preparacion_json) as { firmantes?: typeof firmantesPlan; versionAprobada?: number };
          if (Array.isArray(parsed.firmantes)) firmantesPlan = parsed.firmantes;
          if (typeof parsed.versionAprobada === 'number') versionAprobada = parsed.versionAprobada;
        } catch {
          // ignore
        }
      }
      // Reconstruir estado vivo del plan de firmantes desde eventos WORM del documento
      const evFirmasRes = await pool.query<{ tipo_evento: string; detalle: string; actor_id: string | null }>(
        `SELECT tipo_evento, detalle, actor_id::text
           FROM sigd_doc.documento_institucional_evento
          WHERE documento_id = $1::uuid
            AND tipo_evento IN ('PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', 'FIRMA_TECNICA_DEMO_COMPLETADA')
          ORDER BY creado_en ASC`,
        [documentoId],
      );
      const firmantesBaseNorm: FirmantePlanDTO[] = firmantesPlan.map((f) => ({
        rolEsperado: 'AUTORIDAD',
        tipoAutoridad: 'TITULAR',
        ...f,
        estadoFirma: f.estadoFirma === 'FIRMADO' ? 'FIRMADO' : 'PENDIENTE',
      }));
      const planEstado = reconstruirPlanFirmasDesdeEventos(
        firmantesBaseNorm,
        evFirmasRes.rows.map((e) => ({ tipoEvento: e.tipo_evento, detalle: e.detalle, actorId: e.actor_id })),
      );
      firmantesPlan = planEstado.firmantes;

      if (planEstado.firmantesCompletadosIds.includes(firmante.id)) {
        throw new ConflictError({
          code: 'FIRMANTE_YA_FIRMO_DOCUMENTO',
          detail: 'Este firmante ya registró una firma criptográfica válida sobre el documento actual.',
        });
      }
      if (firmantesPlan.length > 0 && planEstado.firmasPendientes === 0) {
        throw new ConflictError({
          code: 'FIRMAS_TECNICAS_YA_COMPLETADAS',
          detail: 'Todas las firmas obligatorias previstas en el plan ya fueron completadas y verificadas.',
        });
      }

      // Restringir cuentas temporales de firma DEMO exclusivamente a documentos sintéticos asignados
      const uCuentaInic = await pool
        .query<{ usuario: string }>(`SELECT usuario FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1`, [firmante.id])
        .catch(() => ({ rows: [] as Array<{ usuario: string }> }));
      const esDemoTempInic = esCuentaTemporalFirmaDemo(uCuentaInic.rows[0]?.usuario);
      if (esDemoTempInic) {
        const esSintetico = esDocumentoSinteticoDemo(numeroOficial, typeof row.preparacion_json === 'string' ? row.preparacion_json : null);
        if (!esSintetico || !firmantesPlan.some((f) => f.usuarioId === firmante.id)) {
          throw new ForbiddenError({
            detail: 'Las cuentas temporales de firma DEMO solo pueden firmar documentos sintéticos (serie >= 2090) en los que figuren asignadas.',
          });
        }
      }

      const esFirmanteDesignado = firmantesPlan.some((f) => f.usuarioId === firmante.id);
      const esDirectorGlobal = !esDemoTempInic && firmante.roles.includes('DIRECTOR') && firmante.facultadFirma.puedeFirmar;
      const esPlanMultiple = firmantesPlan.length > 1;
      const areaTurnoInic = planEstado.siguienteFirmante?.areaCodigo?.toUpperCase() ?? null;
      let areaFirmanteInic: string | null = null;
      if (areaTurnoInic && planEstado.siguienteFirmante?.usuarioId !== firmante.id) {
        const aFirmRes = await pool
          .query<{ codigo: string }>(
            `SELECT a.codigo
               FROM sigd_org.usuario_rol ur
               JOIN sigd_org.area a ON a.area_id = ur.area_id AND a.vigente = TRUE
              WHERE ur.id_usuario = $1::uuid
                AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
                AND UPPER(a.codigo) = $2
              LIMIT 1`,
            [firmante.id, areaTurnoInic],
          )
          .catch(() => ({ rows: [] as Array<{ codigo: string }> }));
        areaFirmanteInic = aFirmRes.rows[0]?.codigo?.toUpperCase() ?? null;
      }
      const coincideTurnoAreaODirector = Boolean(
        planEstado.siguienteFirmante &&
          (planEstado.siguienteFirmante.usuarioId === firmante.id ||
            (areaTurnoInic === 'DG' && firmante.roles.includes('DIRECTOR')) ||
            (areaTurnoInic && areaFirmanteInic === areaTurnoInic)),
      );
      if (!esFirmanteDesignado && !coincideTurnoAreaODirector && (esPlanMultiple || !esDirectorGlobal)) {
        throw new ForbiddenError({
          detail: 'Solo el firmante autorizado en el plan de firma vigente (o Dirección General competente) puede iniciar una sesión de firma sobre este documento.',
        });
      }
      if (planEstado.siguienteFirmante && !coincideTurnoAreaODirector && (esFirmanteDesignado || esPlanMultiple)) {
        throw new ConflictError({
          code: 'ORDEN_FIRMANTE_NO_CORRESPONDE',
          detail: `No corresponde aún el turno de este firmante. Corresponde primero a ${planEstado.siguienteFirmante.nombre} (orden ${planEstado.siguienteFirmante.orden}).`,
        });
      }
      if (!firmante.facultadFirma.puedeFirmar && !firmante.roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA'].includes(r))) {
        throw new ForbiddenError({
          detail: 'El usuario no dispone de facultad efectiva vigente de firma digital.',
        });
      }

      // Seleccionar PDF base incremental:
      // - 1ra firma: PDF preparado original (verificado contra sha256Registrado)
      // - 2da+ firma: PDF vigente acumulado con firmas anteriores verificadas (verificado contra último SHA-256)
      let bytesBuf: Buffer;
      let sha256Calculado: string;
      if (planEstado.firmasCompletadas > 0 && planEstado.ultimoSha256PdfFirmado) {
        let pdfAcumulado = await servicio.obtenerDocumentoFirmablePorId(`${documentoId}:pdf-vigente-firma`);
        if (!pdfAcumulado) {
          // Respaldo persistente desde MinIO/S3 (independiente de la RAM/sesión temporal)
          const ultimoEvFirma = [...evFirmasRes.rows]
            .reverse()
            .find((e) => e.tipo_evento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION');
          let s3KeyPrev: string | null = null;
          if (ultimoEvFirma?.detalle) {
            try {
              const p = JSON.parse(ultimoEvFirma.detalle) as { s3KeyFirmado?: string };
              if (typeof p.s3KeyFirmado === 'string' && p.s3KeyFirmado.trim()) s3KeyPrev = p.s3KeyFirmado.trim();
            } catch { /* ignore */ }
          }
          if (s3KeyPrev) {
            const bytesS3 = await almacenCustodia.descargar(s3KeyPrev);
            if (bytesS3) {
              pdfAcumulado = {
                bytes: bytesS3,
                sha256: new HashIntegrityService().calculateFromBuffer(bytesS3).sha256,
              };
            }
          }
        }
        if (!pdfAcumulado) {
          throw new ConflictError({
            code: 'PDF_INCREMENTAL_PREVIO_NO_DISPONIBLE',
            detail: 'No se encontró la versión PDF con las firmas anteriores verificadas para continuar la firma incremental.',
          });
        }
        bytesBuf = Buffer.from(pdfAcumulado.bytes);
        sha256Calculado = new HashIntegrityService().calculateFromBuffer(bytesBuf).sha256;
        if (!validarMagicBytes(bytesBuf, 'PDF') || sha256Calculado !== planEstado.ultimoSha256PdfFirmado) {
          throw new AppError({
            status: 409,
            code: 'SIGN_DOCUMENT_INTEGRITY',
            message: 'Integridad comprometida: el PDF acumulado con firmas anteriores no coincide con el último SHA-256 verificado.',
          });
        }
      } else if (typeof row.s3_key === 'string' && row.s3_key.startsWith('certificados-estudios/')) {
        // Certificado de Estudios Superiores sincronizado desde panel especializado:
        // cargar el PDF definitivo pre-firma desde custodia sin regenerarlo ni cambiar su layout.
        let shaEsperadoCert = sha256Registrado;
        let descargado = await almacenCustodia.descargar(row.s3_key);
        if (!descargado) {
          const cfgCertS3 = { ...obtenerConfiguracionS3(), bucket: String(row.s3_bucket ?? obtenerConfiguracionS3().bucket) };
          const urlCert = generarUrlPresigned(row.s3_key, cfgCertS3, { metodo: 'GET', expiraSegundos: 60 });
          const respCert = await fetch(urlCert, { signal: AbortSignal.timeout(10000), redirect: 'error' }).catch(() => null);
          if (respCert && respCert.ok) {
            descargado = Buffer.from(await respCert.arrayBuffer());
          }
        }
        if (!descargado && esModoAlmacenamientoLocalDemo() && row.expediente_id) {
          const clientRehidDoc = await pool.connect();
          try {
            await clientRehidDoc.query('BEGIN');
            const prepRehid = await reservarCorrelativoOficialCertificadoEstudiosParaFirma(
              clientRehidDoc,
              String(row.expediente_id),
              firmante.id,
            );
            await clientRehidDoc.query('COMMIT');
            descargado = Buffer.from(prepRehid.pdfBytes);
            shaEsperadoCert = prepRehid.sha256.toLowerCase();
          } catch (rehidErr) {
            await clientRehidDoc.query('ROLLBACK').catch(() => undefined);
            throw rehidErr;
          } finally {
            clientRehidDoc.release();
          }
        }
        if (!descargado) {
          throw new AppError({
            status: 503,
            code: 'SIGN_DOCUMENT_UNAVAILABLE',
            message: 'No se pudo obtener el PDF pre-firma del Certificado de Estudios Superiores desde custodia.',
          });
        }
        bytesBuf = descargado;
        sha256Calculado = new HashIntegrityService().calculateFromBuffer(bytesBuf).sha256;
        if (!validarMagicBytes(bytesBuf, 'PDF') || sha256Calculado !== shaEsperadoCert) {
          throw new AppError({
            status: 409,
            code: 'SIGN_DOCUMENT_INTEGRITY',
            message: 'Integridad comprometida: los bytes del certificado pre-firma no coinciden con el SHA-256 registrado.',
          });
        }
      } else {
        const preparado = await generarPdfDocumentoPreparadoParaFirma(pool, documentoId, firmante.id, {
          accesoGlobal: true,
        });
        bytesBuf = Buffer.from(preparado.bytes);
        sha256Calculado = new HashIntegrityService().calculateFromBuffer(bytesBuf).sha256;
        if (!validarMagicBytes(bytesBuf, 'PDF') || sha256Calculado !== sha256Registrado) {
          throw new AppError({
            status: 409,
            code: 'SIGN_DOCUMENT_INTEGRITY',
            message: 'Integridad comprometida: los bytes del PDF preparado no coinciden con el SHA-256 aprobado.',
          });
        }
      }

      await servicio.registrarDocumentoFirmable({
        id: documentoId,
        nombreArchivo: `${numeroOficial.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`,
        mimeType: 'application/pdf',
        bytes: bytesBuf,
        sha256: sha256Calculado,
      });

      const hostPublicoEnvDoc = (
        process.env.HOST_PUBLICO ||
        process.env.SIGD_PUBLIC_BASE_URL ||
        process.env.RENDER_EXTERNAL_URL ||
        ''
      )
        .trim()
        .replace(/\/+$/, '');
      const hostSolicitado =
        typeof (req.body as Record<string, unknown> | undefined)?.hostPublico === 'string' &&
        String((req.body as Record<string, unknown>).hostPublico).trim().length > 0
          ? String((req.body as Record<string, unknown>).hostPublico).trim()
          : (hostPublicoEnvDoc.length > 0
              ? hostPublicoEnvDoc
              : `${req.protocol}://${req.get('host') ?? 'localhost:3008'}`);

      const invocacion = await servicio.invocarRefirma({
        documentoId,
        firmante: { id: firmante.id, nombre: firmante.nombre, documento: firmante.documento },
        hostPublico: hostSolicitado,
        versionAprobada,
        numeroOficial,
        origenDocumento: 'DOCUMENTO_INSTITUCIONAL',
      });

      await pool.query(
        `INSERT INTO sigd_doc.documento_institucional_evento
           (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
         VALUES ($1::uuid, 'SESION_FIRMA_INICIADA', $2, $2, $3, $4::uuid)`,
        [
          documentoId,
          estadoDoc,
          JSON.stringify({
            sesionId: invocacion.sesionId,
            versionAprobada,
            numeroOficial,
            sha256Pdf: sha256Calculado,
            expiraEn: invocacion.expiraEn,
            firmanteNombre: firmante.nombre,
          }),
          firmante.id,
        ],
      );

      const urlObj = new URL(invocacion.urlDocumento);
      const asuntoDoc = typeof row.asunto === 'string' ? row.asunto : 'Documento institucional SIGD';
      const uriSigdSigner =
        `sigd-signer://sign?server=${encodeURIComponent(urlObj.origin)}` +
        `&session=${encodeURIComponent(invocacion.sesionId)}` +
        `&token=${encodeURIComponent(invocacion.token)}` +
        `&doc=${encodeURIComponent(documentoId)}`;

      registrarResultadoSesionC24(invocacion.sesionId, {
        sesionId: invocacion.sesionId,
        documentoId,
        asunto: asuntoDoc,
        estadoSesion: 'PENDIENTE',
        actualizadoEn: new Date().toISOString(),
        emisionBloqueadaSinValidacionDefinitiva: true,
      });
      registrarSesionActivaDocumento(documentoId, {
        sesionId: invocacion.sesionId,
        token: invocacion.token,
        servicio,
      });

      res.status(200).json({
        ...invocacion,
        uriSigdSigner,
        documentoId,
        versionAprobada,
        numeroOficial,
        asunto: asuntoDoc,
        estadoDocumento: estadoDoc,
        firmante: { id: firmante.id, nombre: firmante.nombre },
        firmantesPlan,
        emisionBloqueadaSinValidacionCriptografica: true,
        validacionCriptografica: false,
        contratoInvokerWeb: {
          app: 'pdf',
          type: 'W',
          protocol: urlObj.protocol === 'https:' ? 'S' : 'T',
          documentUrl: invocacion.urlDocumento,
          postUrl: `${urlObj.origin}/api/v1/firma/callback-refirma/${encodeURIComponent(invocacion.sesionId)}`,
          idFile: numeroOficial,
          reason: `Firma institucional SIGD — ${numeroOficial} (v${versionAprobada})`,
        },
      });
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  // C2.4 — Consulta de metadatos de sesión activa por SIGD Signer (autenticada por token temporal de un solo uso)
  router.get("/docucore/:documentoId/sesion-activa", async (req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const documentoId = String(req.params.documentoId ?? '').trim();
      const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
      if (!z.string().uuid().safeParse(documentoId).success || !token) {
        throw new AppError({
          status: 400,
          code: 'TOKEN_FIRMA_REQUERIDO',
          message: 'Debe proporcionar documentoId y token temporal de sesión.',
        });
      }

      const sesion = await servicio.obtenerSesionActiva(token);
      if (!sesion) {
        throw new AppError({
          status: 409,
          code: 'ERR-FIR-409',
          message: 'La sesión temporal de firma no existe, expiró o ya fue consumida.',
        });
      }
      if (sesion.documentoId !== documentoId) {
        throw new ForbiddenError({ detail: 'El token no corresponde al documento solicitado.' });
      }

      const docRes = await pool.query<{
        expediente_id: string | null;
        tipo_codigo: string | null;
        asunto: string;
        numero_oficial: string | null;
        version: number;
        estado: string;
        creado_por: string | null;
        revisado_por: string | null;
        aprobado_por: string | null;
        preparacion_json: string | null;
      }>(
        `SELECT d.expediente_id::text, d.tipo_codigo, d.asunto, d.numero_oficial, d.version, d.estado,
                d.creado_por::text, d.revisado_por::text, d.aprobado_por::text,
                (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                  WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
                  ORDER BY e.creado_en DESC LIMIT 1) AS preparacion_json
           FROM sigd_doc.documento_institucional d
          WHERE d.documento_id = $1::uuid
          LIMIT 1`,
        [documentoId],
      );
      const d = docRes.rows[0];
      if (!d) {
        const certSesRes = await pool.query<{
          expediente_id: string;
          asunto: string;
          numero_certificado: string | null;
          numero_borrador: string;
          estado: string;
        }>(
          `SELECT expediente_id::text, asunto, numero_certificado, numero_borrador, estado
             FROM sigd_doc.certificado_estudios_superiores
            WHERE documento_adjunto_id = $1::uuid AND estado <> 'ANULADO'
            LIMIT 1`,
          [documentoId],
        );
        const ce = certSesRes.rows[0];
        if (ce) {
          if (!['BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(ce.estado)) {
            throw new ConflictError({
              code: 'CERTIFICADO_YA_FIRMADO',
              detail: `El certificado se encuentra en estado ${ce.estado} y no admite operaciones de firma.`,
            });
          }
          const baseOriginCe = (
            process.env.HOST_PUBLICO ||
            process.env.SIGD_PUBLIC_BASE_URL ||
            process.env.RENDER_EXTERNAL_URL ||
            `${req.protocol}://${req.get('host') ?? 'localhost:3008'}`
          )
            .trim()
            .replace(/\/+$/, '');
          const ctxDemoCe = await consultarContextoDemoAutorizadoEnBd(pool, {
            usuarioId: sesion.firmante.id,
            expedienteId: ce.expediente_id,
            numeroOficial: sesion.numeroOficial ?? ce.numero_certificado ?? ce.numero_borrador,
          });
          const modCe = resolverModalidadFirmaSesion(
            {
              expedienteId: ce.expediente_id,
              numeroOficial: sesion.numeroOficial ?? ce.numero_certificado ?? ce.numero_borrador,
              expedienteEsDemoEnBd: ctxDemoCe.expedienteEsDemoEnBd,
              esDocumentoSinteticoEnBd: ctxDemoCe.esDocumentoSinteticoEnBd,
            },
            { usuario: ctxDemoCe.usuario, correo: ctxDemoCe.correo },
          );
          res.status(200).json({
            sesionId: sesion.id,
            documentoId: sesion.documentoId,
            numeroOficial: sesion.numeroOficial ?? ce.numero_certificado ?? ce.numero_borrador,
            versionAprobada: 1,
            asunto: ce.asunto,
            firmanteNombre: sesion.firmante.nombre,
            motivoFirma: 'Suscripción digital PAdES — Certificado de Estudios Superiores',
            modalidadFirma: modCe.modalidad,
            esModoDemo: modCe.esPoliticaAcademica,
            leyendaAcademica: modCe.leyendaAcademicaDiscreta,
            hashDocumento: sesion.hashDocumento,
            expiraEn: sesion.expiraEn,
            urlDescargaPdf: `${baseOriginCe}/api/v1/firma/documento/${encodeURIComponent(documentoId)}?token=${encodeURIComponent(token)}`,
            urlEnvioPdfFirmado: `${baseOriginCe}/api/v1/firma/docucore/${encodeURIComponent(documentoId)}/recibir-pdf-firmado?token=${encodeURIComponent(token)}`,
            urlCancelarSesion: `${baseOriginCe}/api/v1/firma/docucore/${encodeURIComponent(documentoId)}/cancelar-por-token`,
          });
          return;
        }

        const resSesRes = await pool.query<{
          expediente_id: string;
          asunto: string;
          numero_resolucion: string | null;
          numero_borrador: string;
          estado: string;
        }>(
          `SELECT r.expediente_id::text, r.asunto, r.numero_resolucion, r.numero_borrador, r.estado
             FROM sigd_doc.resolucion r
             JOIN sigd_doc.documento_adjunto a
               ON a.expediente_id = r.expediente_id
              AND (
                a.s3_key = ('resoluciones/' || r.numero_borrador || '.pdf')
                OR (r.numero_resolucion IS NOT NULL AND a.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf'))
              )
            WHERE (a.documento_adjunto_id = $1::uuid OR r.resolucion_id = $1::uuid)
              AND r.estado <> 'ANULADA'
            LIMIT 1`,
          [documentoId],
        );
        const rr = resSesRes.rows[0];
        if (rr) {
          if (!['BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(rr.estado)) {
            throw new ConflictError({
              code: 'RESOLUCION_YA_FIRMADA',
              detail: `La resolución se encuentra en estado ${rr.estado} y no admite operaciones de firma.`,
            });
          }
          const baseOriginRr = (
            process.env.HOST_PUBLICO ||
            process.env.SIGD_PUBLIC_BASE_URL ||
            process.env.RENDER_EXTERNAL_URL ||
            `${req.protocol}://${req.get('host') ?? 'localhost:3008'}`
          )
            .trim()
            .replace(/\/+$/, '');
          const ctxDemoRr = await consultarContextoDemoAutorizadoEnBd(pool, {
            usuarioId: sesion.firmante.id,
            expedienteId: rr.expediente_id,
            numeroOficial: sesion.numeroOficial ?? rr.numero_resolucion ?? rr.numero_borrador,
          });
          const modRr = resolverModalidadFirmaSesion(
            {
              expedienteId: rr.expediente_id,
              numeroOficial: sesion.numeroOficial ?? rr.numero_resolucion ?? rr.numero_borrador,
              expedienteEsDemoEnBd: ctxDemoRr.expedienteEsDemoEnBd,
              esDocumentoSinteticoEnBd: ctxDemoRr.esDocumentoSinteticoEnBd,
            },
            { usuario: ctxDemoRr.usuario, correo: ctxDemoRr.correo },
          );
          res.status(200).json({
            sesionId: sesion.id,
            documentoId: sesion.documentoId,
            numeroOficial: sesion.numeroOficial ?? rr.numero_resolucion ?? rr.numero_borrador,
            versionAprobada: 1,
            asunto: rr.asunto,
            firmanteNombre: sesion.firmante.nombre,
            motivoFirma: 'Suscripción digital PAdES — Resolución Directoral',
            modalidadFirma: modRr.modalidad,
            esModoDemo: modRr.esPoliticaAcademica,
            leyendaAcademica: modRr.leyendaAcademicaDiscreta,
            hashDocumento: sesion.hashDocumento,
            expiraEn: sesion.expiraEn,
            urlDescargaPdf: `${baseOriginRr}/api/v1/firma/documento/${encodeURIComponent(documentoId)}?token=${encodeURIComponent(token)}`,
            urlEnvioPdfFirmado: `${baseOriginRr}/api/v1/firma/docucore/${encodeURIComponent(documentoId)}/recibir-pdf-firmado?token=${encodeURIComponent(token)}`,
            urlCancelarSesion: `${baseOriginRr}/api/v1/firma/docucore/${encodeURIComponent(documentoId)}/cancelar-por-token`,
          });
          return;
        }
        throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
      }
      if (d && d.estado !== 'RESERVADO_PARA_FIRMA' && d.estado !== 'FALLO_FIRMA') {
        throw new ConflictError({
          code: 'DOCUMENTO_ANULADO_FIRMA_RECHAZADA',
          detail: `El documento se encuentra en estado ${d.estado} y no admite operaciones de firma.`,
        });
      }
      const motivoFirma = resolverMotivoFirmaDinamico(d, sesion.firmante.id);
      const baseOrigin = (
        process.env.HOST_PUBLICO ||
        process.env.SIGD_PUBLIC_BASE_URL ||
        process.env.RENDER_EXTERNAL_URL ||
        `${req.protocol}://${req.get('host') ?? 'localhost:3008'}`
      )
        .trim()
        .replace(/\/+$/, '');

      const ctxDemoDocSes = await consultarContextoDemoAutorizadoEnBd(pool, {
        usuarioId: sesion.firmante.id,
        expedienteId: d?.expediente_id ?? null,
        numeroOficial: sesion.numeroOficial ?? d?.numero_oficial ?? null,
        preparacionJson: d?.preparacion_json ?? null,
      });
      const modDoc = resolverModalidadFirmaSesion(
        {
          expedienteId: d?.expediente_id ?? null,
          numeroOficial: sesion.numeroOficial ?? d?.numero_oficial ?? null,
          expedienteEsDemoEnBd: ctxDemoDocSes.expedienteEsDemoEnBd,
          esDocumentoSinteticoEnBd: ctxDemoDocSes.esDocumentoSinteticoEnBd,
        },
        { usuario: ctxDemoDocSes.usuario, correo: ctxDemoDocSes.correo },
      );

      res.status(200).json({
        sesionId: sesion.id,
        documentoId: sesion.documentoId,
        numeroOficial: sesion.numeroOficial ?? d?.numero_oficial ?? 'SIN_NUMERO',
        versionAprobada: sesion.versionAprobada ?? d?.version ?? 1,
        asunto: d?.asunto ?? 'Documento institucional SIGD',
        firmanteNombre: sesion.firmante.nombre,
        motivoFirma,
        modalidadFirma: modDoc.modalidad,
        esModoDemo: modDoc.esPoliticaAcademica,
        leyendaAcademica: modDoc.leyendaAcademicaDiscreta,
        hashDocumento: sesion.hashDocumento,
        expiraEn: sesion.expiraEn,
        urlDescargaPdf: `${baseOrigin}/api/v1/firma/documento/${encodeURIComponent(documentoId)}?token=${encodeURIComponent(token)}`,
        urlEnvioPdfFirmado: `${baseOrigin}/api/v1/firma/docucore/${encodeURIComponent(documentoId)}/recibir-pdf-firmado?token=${encodeURIComponent(token)}`,
        urlCancelarSesion: `${baseOrigin}/api/v1/firma/docucore/${encodeURIComponent(documentoId)}/cancelar-por-token`,
      });
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  // C2.4 — Recepción automática del PDF firmado desde SIGD Signer con verificación independiente en servidor
  router.post(
    "/docucore/:documentoId/recibir-pdf-firmado",
    express.raw({ type: 'application/pdf', limit: '15mb' }),
    async (req: Request, res: Response, next) => {
    try {
      const documentoId = String(req.params.documentoId ?? '').trim();
      const tokenQuery = typeof req.query.token === 'string' ? req.query.token.trim() : '';
      const isRawPdf = Buffer.isBuffer(req.body);
      const bodyObj = !isRawPdf && req.body && typeof req.body === 'object' ? (req.body as { token?: string; pdfBase64?: string }) : {};
      const token = tokenQuery || (typeof bodyObj.token === 'string' ? bodyObj.token.trim() : '');

      if (!z.string().uuid().safeParse(documentoId).success) {
        throw new NotFoundError({ message: 'Documento institucional inválido.' });
      }

      const pdfFirmadoBuf = isRawPdf
        ? (req.body as Buffer)
        : (typeof bodyObj.pdfBase64 === 'string' && bodyObj.pdfBase64.trim().length >= 32
            ? Buffer.from(bodyObj.pdfBase64, 'base64')
            : Buffer.alloc(0));

      if (pdfFirmadoBuf.length < 32) {
        throw new AppError({
          status: 400,
          code: 'PDF_FIRMADO_REQUERIDO',
          message: 'Debe enviar el PDF firmado como application/pdf o pdfBase64.',
        });
      }

      // Consumo atómico (GETDEL) — impide reutilización/replay
      const sesion = await servicio.consumirSesionPorToken(token, documentoId);
      quitarSesionActivaDocumento(documentoId, sesion.id);

      if (pdfFirmadoBuf.length > 15 * 1024 * 1024) {
        throw new AppError({ status: 413, code: 'PDF_FIRMADO_MUY_GRANDE', message: 'El PDF firmado excede el límite de 15 MB.' });
      }

      const original = await servicio.obtenerDocumentoFirmablePorId(documentoId);
      if (!original) {
        throw new ConflictError({
          code: 'PDF_ORIGINAL_NO_DISPONIBLE',
          detail: 'No se encontró el PDF preparado original asociado a la sesión.',
        });
      }

      // Consultar estado actual, plan de firmantes y firmas previas del documento
      const planDocRes = await pool.query<{
        expediente_id: string | null;
        estado?: string | null;
        preparacion_json: string | null;
      }>(
        `SELECT d.expediente_id::text, d.estado,
                (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                  WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
                  ORDER BY e.creado_en DESC LIMIT 1) AS preparacion_json
           FROM sigd_doc.documento_institucional d
          WHERE d.documento_id = $1::uuid
          LIMIT 1`,
        [documentoId],
      );
      const estadoActualDoc = planDocRes.rows[0]?.estado ?? null;
      if (planDocRes.rows.length === 0) {
        // Recepción y validación criptográfica PAdES de Certificado Oficial de Estudios Superiores (DNIe físico vía SIGD Signer)
        const certRecRes = await pool.query<{
          certificado_id: string;
          expediente_id: string;
          numero_certificado: string | null;
          numero_borrador: string;
          cvd: string;
          estado: string;
        }>(
          `SELECT certificado_id::text, expediente_id::text, numero_certificado, numero_borrador, cvd, estado
             FROM sigd_doc.certificado_estudios_superiores
            WHERE documento_adjunto_id = $1::uuid AND estado <> 'ANULADO'
            LIMIT 1`,
          [documentoId],
        );
        if (certRecRes.rows.length === 1) {
          const certRec = certRecRes.rows[0];
          if (!['BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(certRec.estado)) {
            throw new ConflictError({
              code: 'CERTIFICADO_YA_FIRMADO',
              detail: `El certificado ${certRec.numero_certificado ?? certRec.numero_borrador} ya se encuentra en estado ${certRec.estado}.`,
            });
          }

          let verifCert = verificarPdfPadesEnServidor(
            pdfFirmadoBuf,
            original.bytes,
            sesion.hashDocumento,
            sesion.firmante.documento,
          );
          const ctxDemoCertRec = await consultarContextoDemoAutorizadoEnBd(pool, {
            usuarioId: sesion.firmante.id,
            expedienteId: certRec.expediente_id,
            numeroOficial: certRec.numero_certificado ?? certRec.numero_borrador,
          });
          const politicaCert = evaluarPoliticaFirmaMultiDnie({
            verificacion: verifCert,
            sesionFirmante: {
              usuarioId: sesion.firmante.id,
              usuario: ctxDemoCertRec.usuario,
              correo: ctxDemoCertRec.correo,
              nombre: sesion.firmante.nombre,
              documento: sesion.firmante.documento,
              cargo: ctxDemoCertRec.cargo,
              area: ctxDemoCertRec.area,
              rol: ctxDemoCertRec.rol,
              actuacion: 'FIRMA_CERTIFICADO_ESTUDIOS',
            },
            documento: {
              expedienteId: certRec.expediente_id,
              numeroOficial: certRec.numero_certificado ?? certRec.numero_borrador,
              expedienteEsDemoEnBd: ctxDemoCertRec.expedienteEsDemoEnBd,
              esDocumentoSinteticoEnBd: ctxDemoCertRec.esDocumentoSinteticoEnBd,
              competenciaInstitucionalVerificada: true,
            },
          });

          if (!politicaCert.permitido) {
            registrarResultadoSesionC24(sesion.id, {
              sesionId: sesion.id,
              documentoId,
              estadoSesion: 'RECHAZADA_SERVIDOR',
              actualizadoEn: new Date().toISOString(),
              detalle: politicaCert.motivoRechazo ?? verifCert.errores.join(' | '),
              emisionBloqueadaSinValidacionDefinitiva: true,
            });
            res.status(422).json({
              recibido: false,
              code: 'PDF_FIRMADO_INVALIDO',
              message:
                politicaCert.motivoRechazo ??
                'El PDF firmado del certificado fue rechazado por la verificación criptográfica independiente del servidor.',
              modalidadFirma: politicaCert.modalidadAplicada,
              verificacion: verifCert,
            });
            return;
          }

          // Multi-DNIe DEMO aprobado criptográficamente: preservar separación de identidades sin atribuir firma a otra persona
          verifCert = {
            ...verifCert,
            valido: true,
            errores: politicaCert.erroresFiltrados,
          };
          const modoFirmaReal = politicaCert.modoFirmaReal;
          const firmanteCriptograficoUsuarioId = sesion.firmante.id;
          const firmanteRealEtiqueta = politicaCert.firmanteAuditoriaEtiqueta;

          const numDefinitivo = certRec.numero_certificado ?? certRec.numero_borrador.replace(/^BORR-/, '');
          const s3KeyFirmadoCert = `certificados-estudios/${numDefinitivo}.signed.pdf`;
          const persistCertS3 = await almacenCustodia.persistir(s3KeyFirmadoCert, pdfFirmadoBuf);
          if (!persistCertS3.guardado || !persistCertS3.s3Key) {
            throw new AppError({
              status: 503,
              code: 'CUSTODIA_PERSISTENTE_NO_DISPONIBLE',
              message: 'No se pudo persistir el certificado firmado en MinIO/S3.',
            });
          }

          const fechaFirmaIso = new Date().toISOString();
          const cvdDefinitivo =
            certRec.cvd && /^CVD-[A-Z0-9-]{6,36}$/.test(certRec.cvd)
              ? certRec.cvd
              : `CVD-${new Date().getUTCFullYear()}-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;

          const clientCertTx = await pool.connect();
          try {
            await clientCertTx.query('BEGIN');

            await clientCertTx.query(
              `INSERT INTO sigd_doc.firma_digital_documento
                 (documento_id, cvd, sha256_firmado, firmante, fecha_sello_tsa, s3_bucket, s3_key, estado)
               VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, $6, $7, 'FIRMADO_DIGITALMENTE')
               ON CONFLICT (documento_id) DO NOTHING`,
              [
                documentoId,
                cvdDefinitivo,
                verifCert.sha256PdfFirmado,
                firmanteRealEtiqueta,
                fechaFirmaIso,
                persistCertS3.bucket,
                persistCertS3.s3Key,
              ],
            );

            await clientCertTx.query(
              `UPDATE sigd_doc.certificado_estudios_superiores
                  SET estado = 'EMITIDO_FIRMADO',
                      numero_certificado = $2,
                      cvd = $3,
                      firmado_en = $4::timestamptz,
                      firmado_por = $5::uuid,
                      hash_pades = $6
                WHERE certificado_id = $1::uuid`,
              [
                certRec.certificado_id,
                numDefinitivo,
                cvdDefinitivo,
                fechaFirmaIso,
                firmanteCriptograficoUsuarioId,
                verifCert.sha256PdfFirmado,
              ],
            );

            const correlationIdCert = randomUUID();
            await clientCertTx.query(
              `INSERT INTO sigd_audit.bitacora_auditoria
                 (correlation_id, usuario_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora)
               VALUES ($1::uuid, $2::uuid, 'sigd_doc', 'certificado_estudios_superiores', 'UPDATE', $3::jsonb, $4::jsonb, clock_timestamp())`,
              [
                correlationIdCert,
                sesion.firmante.id,
                JSON.stringify({ estado: certRec.estado }),
                JSON.stringify({
                  certificado_id: certRec.certificado_id,
                  numero_certificado: numDefinitivo,
                  documento_id: documentoId,
                  cvd: cvdDefinitivo,
                  sha256_original: verifCert.sha256PdfOriginalVerificado,
                  sha256_firmado: verifCert.sha256PdfFirmado,
                  modo_firma: modoFirmaReal,
                  modalidad_firma: politicaCert.modalidadAplicada,
                  leyenda_academica: politicaCert.leyendaAcademicaDiscreta,
                  mismo_titular_multiples_firmas: politicaCert.mismoTitularCertificadoEnMultiplesFirmas,
                  usuario_iniciador_actuacion: sesion.firmante.nombre,
                  usuario_iniciador_id: sesion.firmante.id,
                  autoridad_aprobacion: sesion.firmante.nombre,
                  identidad_sesion_autenticada: politicaCert.identidadSesion,
                  identidad_certificado_dnie: politicaCert.identidadCertificado,
                  firmante_auditoria_etiqueta: firmanteRealEtiqueta,
                  firmante_usuario_id: firmanteCriptograficoUsuarioId,
                  titular_certificado_dnie: verifCert.nombreTitularCertificado,
                  dni_certificado_dnie: verifCert.dniCertificadoExtraido,
                  dni_certificado_enmascarado: politicaCert.identidadCertificado.dniEnmascarado,
                  emisor_certificado_dnie: verifCert.emisorCertificadoLegible ?? verifCert.emisorCertificado,
                  sub_filter: verifCert.subFilter,
                  byte_range: verifCert.byteRange,
                  revocacion_comprobada: false,
                  sello_tiempo_confiable: false,
                  modo_demo_dnie: true,
                  s3_bucket: persistCertS3.bucket,
                  s3_key: persistCertS3.s3Key,
                  estado: 'EMITIDO_FIRMADO',
                }),
              ],
            );

            const resExpEst = await clientCertTx.query<{ estado_actual: string; area_actual_id: string | null }>(
              `SELECT COALESCE(ultimo.estado_nuevo, 'REGISTRADO') AS estado_actual,
                      ultimo.area_actual_id
                 FROM sigd_tra.expediente e
                 LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
                WHERE e.expediente_id = $1::uuid
                  FOR UPDATE OF e`,
              [certRec.expediente_id],
            );

            if (resExpEst.rows.length > 0 && resExpEst.rows[0].estado_actual === 'EN_FIRMA') {
              const resOp = await clientCertTx.query<{ operador_id: string }>(
                `SELECT oi.operador_id::text
                   FROM sigd_auth.operador_identidad oi
                  WHERE oi.id_usuario = $1::uuid
                  LIMIT 1`,
                [sesion.firmante.id],
              ).catch(() => ({ rows: [] as Array<{ operador_id: string }> }));

              const operadorParam = resOp.rows[0]?.operador_id
                ? BigInt(resOp.rows[0].operador_id)
                : 990000002n;

              await clientCertTx.query(
                `INSERT INTO sigd_rut.movimiento_tramite (
                   expediente_id, estado_anterior, evento, estado_nuevo,
                   usuario_operador_id, correlation_id, clave_idempotencia, datos
                 ) VALUES (
                   $1::uuid, 'EN_FIRMA', 'FIRMA', 'RESUELTO',
                   $2, $3::uuid, $4, $5::jsonb
                 )`,
                [
                  certRec.expediente_id,
                  operadorParam,
                  correlationIdCert,
                  `FIRMA-CERTIFICADO-ESTUDIOS-${certRec.certificado_id}`,
                  JSON.stringify({
                    areaId: resExpEst.rows[0]?.area_actual_id || null,
                    certificado_id: certRec.certificado_id,
                    numero_certificado: numDefinitivo,
                    cvd: cvdDefinitivo,
                    firmante: firmanteRealEtiqueta,
                    sha256_firmado: verifCert.sha256PdfFirmado,
                    fecha_sello_tsa: fechaFirmaIso,
                    modo_demo_dnie: true,
                  }),
                ],
              );
              await clientCertTx.query(
                `UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
                [certRec.expediente_id],
              );
              await clientCertTx.query(
                `UPDATE sigd_doc.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
                [certRec.expediente_id],
              );
            }

            const titularRes = await clientCertTx.query<{ usuario_id: string | null; cut: string; correo: string | null }>(
              `SELECT cu.id_usuario AS usuario_id, e.codigo_expediente AS cut, cu.correo
                 FROM sigd_doc.expediente e
                 LEFT JOIN sigd_auth.cuenta_usuario cu
                   ON cu.id_persona = e.solicitante_id AND cu.activo = TRUE
                WHERE e.expediente_id = $1::uuid
                LIMIT 1`,
              [certRec.expediente_id],
            );
            const titular = titularRes.rows[0];

            await clientCertTx.query(
              `INSERT INTO sigd_audit.evento_outbox
                 (correlation_id, agregado, tipo_evento, payload, estado)
               VALUES ($1::uuid, 'certificado_estudios', 'certificado_emitido', $2::jsonb, 'PENDIENTE')`,
              [
                correlationIdCert,
                JSON.stringify({
                  documento_id: documentoId,
                  certificado_id: certRec.certificado_id,
                  expediente_id: certRec.expediente_id,
                  numero_certificado: numDefinitivo,
                  cvd: cvdDefinitivo,
                  sha256_firmado: verifCert.sha256PdfFirmado,
                  firmado_en: fechaFirmaIso,
                  s3_bucket: persistCertS3.bucket,
                  s3_key: persistCertS3.s3Key,
                  usuario_id: titular?.usuario_id ?? null,
                  cut: titular?.cut ?? null,
                  asunto: `Certificado de Estudios Superiores ${numDefinitivo} emitido — Expediente ${titular?.cut ?? certRec.expediente_id}`,
                  correo_destinatario: titular?.correo ?? null,
                  tipo_acto: 'certificado_emitido',
                  numero_documento: numDefinitivo,
                }),
              ],
            );

            await clientCertTx.query('COMMIT');
          } catch (txErr) {
            await clientCertTx.query('ROLLBACK').catch(() => undefined);
            throw txErr;
          } finally {
            clientCertTx.release();
          }

          registrarResultadoSesionC24(sesion.id, {
            sesionId: sesion.id,
            documentoId,
            estadoSesion: 'PDF_FIRMADO_RECIBIDO',
            actualizadoEn: new Date().toISOString(),
            sha256PdfFirmado: verifCert.sha256PdfFirmado,
            verificacionServidorOk: true,
            detalle: `Certificado ${numDefinitivo} firmado con DNIe físico (${firmanteRealEtiqueta}) y verificado criptográficamente en servidor. CVD: ${cvdDefinitivo}.`,
            emisionBloqueadaSinValidacionDefinitiva: true,
          });

          res.status(200).json({
            recibido: true,
            sesionId: sesion.id,
            documentoId,
            numeroOficial: numDefinitivo,
            cvd: cvdDefinitivo,
            firmanteDnie: firmanteRealEtiqueta,
            custodiaPersistenteS3: true,
            s3BucketFirmado: persistCertS3.bucket,
            s3KeyFirmado: persistCertS3.s3Key,
            verificacion: verifCert,
            estadoDocumento: 'EMITIDO_FIRMADO',
            verificacionServidorOk: true,
            sha256PdfOriginal: verifCert.sha256PdfOriginalVerificado,
            sha256PdfFirmado: verifCert.sha256PdfFirmado,
            subFilter: verifCert.subFilter,
            byteRange: verifCert.byteRange,
            cmsTamanoBytes: verifCert.cmsTamanoBytes,
            revocacionComprobada: false,
            selloTiempoConfiable: false,
            emisionBloqueadaSinValidacionDefinitiva: true,
          });
          return;
        }

        // Recepción y validación criptográfica PAdES de Resoluciones Directorales (DNIe físico vía SIGD Signer)
        const resRecRes = await pool.query<{
          resolucion_id: string;
          expediente_id: string;
          numero_resolucion: string | null;
          numero_borrador: string;
          estado: string;
          documento_adjunto_id: string | null;
          cvd: string | null;
        }>(
          `SELECT r.resolucion_id::text, r.expediente_id::text, r.numero_resolucion, r.numero_borrador,
                  r.estado, a.documento_adjunto_id::text, fd.cvd
             FROM sigd_doc.resolucion r
             LEFT JOIN sigd_doc.documento_adjunto a
               ON a.expediente_id = r.expediente_id
              AND (
                a.s3_key = ('resoluciones/' || r.numero_borrador || '.pdf')
                OR (r.numero_resolucion IS NOT NULL AND a.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf'))
              )
              AND a.mime_type = 'application/pdf'
             LEFT JOIN sigd_doc.firma_digital_documento fd ON fd.documento_id = a.documento_adjunto_id
            WHERE (a.documento_adjunto_id = $1::uuid OR r.resolucion_id = $1::uuid)
              AND r.estado <> 'ANULADA'
            ORDER BY CASE WHEN a.documento_adjunto_id = $1::uuid THEN 0 ELSE 1 END,
                     CASE WHEN r.numero_resolucion IS NOT NULL AND a.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf') THEN 0 ELSE 1 END
            LIMIT 1`,
          [documentoId],
        );
        if (resRecRes.rows.length === 1) {
          const resRec = resRecRes.rows[0];
          if (!['BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(resRec.estado)) {
            throw new ConflictError({
              code: 'RESOLUCION_YA_FIRMADA',
              detail: `La resolución ${resRec.numero_resolucion ?? resRec.numero_borrador} ya se encuentra en estado ${resRec.estado}.`,
            });
          }

          let verifRes = verificarPdfPadesEnServidor(
            pdfFirmadoBuf,
            original.bytes,
            sesion.hashDocumento,
            sesion.firmante.documento,
          );
          const ctxDemoResRec = await consultarContextoDemoAutorizadoEnBd(pool, {
            usuarioId: sesion.firmante.id,
            expedienteId: resRec.expediente_id,
            numeroOficial: resRec.numero_resolucion ?? resRec.numero_borrador,
          });
          const politicaRes = evaluarPoliticaFirmaMultiDnie({
            verificacion: verifRes,
            sesionFirmante: {
              usuarioId: sesion.firmante.id,
              usuario: ctxDemoResRec.usuario,
              correo: ctxDemoResRec.correo,
              nombre: sesion.firmante.nombre,
              documento: sesion.firmante.documento,
              cargo: ctxDemoResRec.cargo,
              area: ctxDemoResRec.area,
              rol: ctxDemoResRec.rol,
              actuacion: 'FIRMA_RESOLUCION_DIRECTORAL',
            },
            documento: {
              expedienteId: resRec.expediente_id,
              numeroOficial: resRec.numero_resolucion ?? resRec.numero_borrador,
              expedienteEsDemoEnBd: ctxDemoResRec.expedienteEsDemoEnBd,
              esDocumentoSinteticoEnBd: ctxDemoResRec.esDocumentoSinteticoEnBd,
              competenciaInstitucionalVerificada: true,
            },
          });

          if (!politicaRes.permitido) {
            registrarResultadoSesionC24(sesion.id, {
              sesionId: sesion.id,
              documentoId,
              estadoSesion: 'RECHAZADA_SERVIDOR',
              actualizadoEn: new Date().toISOString(),
              detalle: politicaRes.motivoRechazo ?? verifRes.errores.join(' | '),
              emisionBloqueadaSinValidacionDefinitiva: true,
            });
            res.status(422).json({
              recibido: false,
              code: 'PDF_FIRMADO_INVALIDO',
              message:
                politicaRes.motivoRechazo ??
                'El PDF firmado de la resolución fue rechazado por la verificación criptográfica independiente del servidor.',
              modalidadFirma: politicaRes.modalidadAplicada,
              verificacion: verifRes,
            });
            return;
          }

          verifRes = {
            ...verifRes,
            valido: true,
            errores: politicaRes.erroresFiltrados,
          };
          const modoFirmaRealRes = politicaRes.modoFirmaReal;
          const firmanteRealEtiquetaRes = politicaRes.firmanteAuditoriaEtiqueta;
          const numDefinitivoRes = resRec.numero_resolucion ?? resRec.numero_borrador;
          const s3KeyFirmadoRes = `resoluciones/${numDefinitivoRes}.signed.pdf`;
          const persistResS3 = await almacenCustodia.persistir(s3KeyFirmadoRes, pdfFirmadoBuf);
          if (!persistResS3.guardado || !persistResS3.s3Key) {
            throw new AppError({
              status: 503,
              code: 'CUSTODIA_PERSISTENTE_NO_DISPONIBLE',
              message: 'No se pudo persistir la resolución firmada en almacenamiento.',
            });
          }

          const fechaFirmaIsoRes = new Date().toISOString();
          let cvdPreReservadoRes: string | null = null;
          if (!resRec.cvd || !/^CVD-[A-Z0-9-]{6,36}$/.test(resRec.cvd)) {
            const audCvdRes = await pool
              .query<{ cvd: string | null }>(
                `SELECT datos_despues->>'cvd' AS cvd
                   FROM sigd_audit.bitacora_auditoria
                  WHERE tabla = 'resolucion'
                    AND datos_despues->>'resolucion_id' = $1
                    AND datos_despues ? 'cvd'
                  ORDER BY fecha_hora DESC
                  LIMIT 1`,
                [resRec.resolucion_id],
              )
              .catch(() => ({ rows: [] as Array<{ cvd: string | null }> }));
            cvdPreReservadoRes = audCvdRes.rows[0]?.cvd ?? null;
          }
          const cvdRes =
            resRec.cvd && /^CVD-[A-Z0-9-]{6,36}$/.test(resRec.cvd)
              ? resRec.cvd
              : cvdPreReservadoRes && /^CVD-[A-Z0-9-]{6,36}$/.test(cvdPreReservadoRes)
                ? cvdPreReservadoRes
                : `CVD-${new Date().getUTCFullYear()}-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
          const clientResTx = await pool.connect();
          try {
            await clientResTx.query('BEGIN');

            let docAdjIdFinal = resRec.documento_adjunto_id;
            if (!docAdjIdFinal) {
              const adjExistRes = await clientResTx.query<{ documento_adjunto_id: string }>(
                `SELECT documento_adjunto_id::text
                   FROM sigd_doc.documento_adjunto
                  WHERE expediente_id = $1::uuid
                    AND s3_key IN ($2, $3, $4)
                  ORDER BY creado_en DESC
                  LIMIT 1`,
                [
                  resRec.expediente_id,
                  persistResS3.s3Key,
                  `resoluciones/${numDefinitivoRes}.pdf`,
                  `resoluciones/${resRec.numero_borrador}.pdf`,
                ],
              );
              docAdjIdFinal = adjExistRes.rows[0]?.documento_adjunto_id ?? null;
            }
            if (!docAdjIdFinal) {
              const adjCreadoRes = await clientResTx.query<{ documento_adjunto_id: string }>(
                `INSERT INTO sigd_doc.documento_adjunto
                   (documento_adjunto_id, expediente_id, tipo_documental_id, nombre_archivo,
                    s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por)
                 VALUES
                   (gen_random_uuid(), $1::uuid,
                    COALESCE(
                      (SELECT tipo_documental_id FROM sigd_doc.tipo_documento WHERE codigo = 'RESOLUCION_DIRECTORAL' AND vigente = TRUE LIMIT 1),
                      (SELECT tipo_documental_id FROM sigd_doc.tipo_documento WHERE vigente = TRUE ORDER BY codigo LIMIT 1)
                    ),
                    $2, $3, $4, $5, $6, 'application/pdf', '25504446', $7::uuid)
                 ON CONFLICT (s3_bucket, s3_key) DO UPDATE
                   SET sha256 = EXCLUDED.sha256,
                       tamano_bytes = EXCLUDED.tamano_bytes
                 RETURNING documento_adjunto_id::text`,
                [
                  resRec.expediente_id,
                  `${numDefinitivoRes}_firmado.pdf`,
                  persistResS3.bucket ?? obtenerConfiguracionS3().bucket,
                  persistResS3.s3Key,
                  verifRes.sha256PdfFirmado,
                  pdfFirmadoBuf.length,
                  sesion.firmante.id,
                ],
              );
              docAdjIdFinal = adjCreadoRes.rows[0].documento_adjunto_id;
            }

            await clientResTx.query(
              `INSERT INTO sigd_doc.firma_digital_documento
                 (documento_id, cvd, sha256_firmado, firmante, fecha_sello_tsa, s3_bucket, s3_key, estado)
               VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, $6, $7, 'FIRMADO_DIGITALMENTE')
               ON CONFLICT (documento_id) DO UPDATE
                 SET cvd = EXCLUDED.cvd,
                     sha256_firmado = EXCLUDED.sha256_firmado,
                     firmante = EXCLUDED.firmante,
                     fecha_sello_tsa = EXCLUDED.fecha_sello_tsa,
                     s3_bucket = EXCLUDED.s3_bucket,
                     s3_key = EXCLUDED.s3_key,
                     estado = 'FIRMADO_DIGITALMENTE',
                     fecha_registro = now()`,
              [
                docAdjIdFinal,
                cvdRes,
                verifRes.sha256PdfFirmado,
                firmanteRealEtiquetaRes,
                fechaFirmaIsoRes,
                persistResS3.bucket,
                persistResS3.s3Key,
              ],
            );

            await clientResTx.query(
              `UPDATE sigd_doc.resolucion
                  SET estado = 'FIRMADA',
                      numero_resolucion = COALESCE(numero_resolucion, $2),
                      firmado_en = $3::timestamptz,
                      firmado_por = $4::uuid,
                      hash_pades = $5
                WHERE resolucion_id = $1::uuid`,
              [
                resRec.resolucion_id,
                numDefinitivoRes,
                fechaFirmaIsoRes,
                sesion.firmante.id,
                verifRes.sha256PdfFirmado,
              ],
            );

            const correlationIdRes = randomUUID();
            await clientResTx.query(
              `INSERT INTO sigd_audit.bitacora_auditoria
                 (correlation_id, usuario_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora)
               VALUES ($1::uuid, $2::uuid, 'sigd_doc', 'resolucion', 'UPDATE', $3::jsonb, $4::jsonb, clock_timestamp())`,
              [
                correlationIdRes,
                sesion.firmante.id,
                JSON.stringify({ estado: resRec.estado }),
                JSON.stringify({
                  resolucion_id: resRec.resolucion_id,
                  numero_resolucion: numDefinitivoRes,
                  documento_id: docAdjIdFinal,
                  cvd: cvdRes,
                  sha256_original: verifRes.sha256PdfOriginalVerificado,
                  sha256_firmado: verifRes.sha256PdfFirmado,
                  modo_firma: modoFirmaRealRes,
                  modalidad_firma: politicaRes.modalidadAplicada,
                  leyenda_academica: politicaRes.leyendaAcademicaDiscreta,
                  usuario_iniciador_actuacion: sesion.firmante.nombre,
                  usuario_iniciador_id: sesion.firmante.id,
                  identidad_sesion_autenticada: politicaRes.identidadSesion,
                  identidad_certificado_dnie: politicaRes.identidadCertificado,
                  firmante_auditoria_etiqueta: firmanteRealEtiquetaRes,
                  titular_certificado_dnie: verifRes.nombreTitularCertificado,
                  dni_certificado_enmascarado: politicaRes.identidadCertificado.dniEnmascarado,
                  emisor_certificado_dnie: verifRes.emisorCertificadoLegible ?? verifRes.emisorCertificado,
                  sub_filter: verifRes.subFilter,
                  byte_range: verifRes.byteRange,
                  revocacion_comprobada: false,
                  sello_tiempo_confiable: false,
                  s3_bucket: persistResS3.bucket,
                  s3_key: persistResS3.s3Key,
                  estado: 'FIRMADA',
                }),
              ],
            );

            const resExpEstado = await clientResTx.query<{ estado_actual: string; area_actual_id: string | null }>(
              `SELECT COALESCE(ultimo.estado_nuevo, 'REGISTRADO') AS estado_actual,
                      ultimo.area_actual_id
                 FROM sigd_tra.expediente e
                 LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
                WHERE e.expediente_id = $1::uuid
                  FOR UPDATE OF e`,
              [resRec.expediente_id],
            );

            if (resExpEstado.rows.length > 0 && resExpEstado.rows[0].estado_actual === 'EN_FIRMA') {
              const resOp = await clientResTx.query<{ operador_id: string }>(
                `SELECT oi.operador_id::text
                   FROM sigd_auth.operador_identidad oi
                  WHERE oi.id_usuario = $1::uuid
                  LIMIT 1`,
                [sesion.firmante.id],
              ).catch(() => ({ rows: [] as Array<{ operador_id: string }> }));

              const operadorParam = resOp.rows[0]?.operador_id
                ? BigInt(resOp.rows[0].operador_id)
                : 990000002n;

              const claveMovFirmaRes = `FIRMA-RESOLUCION-${resRec.resolucion_id}`;
              const movFirmaPrev = await clientResTx.query<{ id_movimiento: string }>(
                `SELECT id_movimiento::text
                   FROM sigd_rut.movimiento_identidad
                  WHERE expediente_id = $1::uuid
                    AND clave_idempotencia = $2
                  LIMIT 1`,
                [resRec.expediente_id, claveMovFirmaRes],
              );
              if (movFirmaPrev.rows.length === 0) {
                await clientResTx.query(
                  `INSERT INTO sigd_rut.movimiento_tramite (
                     expediente_id, estado_anterior, evento, estado_nuevo,
                     usuario_operador_id, correlation_id, clave_idempotencia, datos
                   ) VALUES (
                     $1::uuid, 'EN_FIRMA', 'FIRMA', 'RESUELTO',
                     $2, $3::uuid, $4, $5::jsonb
                   )`,
                  [
                    resRec.expediente_id,
                    operadorParam,
                    correlationIdRes,
                    claveMovFirmaRes,
                    JSON.stringify({
                      areaId: resExpEstado.rows[0]?.area_actual_id || null,
                      resolucion_id: resRec.resolucion_id,
                      numero_resolucion: numDefinitivoRes,
                      cvd: cvdRes,
                      firmante: firmanteRealEtiquetaRes,
                      sha256_firmado: verifRes.sha256PdfFirmado,
                      fecha_sello_tsa: fechaFirmaIsoRes,
                    }),
                  ],
                );
              }
              await clientResTx.query(
                `UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
                [resRec.expediente_id],
              );
              await clientResTx.query(
                `UPDATE sigd_doc.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
                [resRec.expediente_id],
              );
            }

            const titularRes = await clientResTx.query<{ usuario_id: string | null; cut: string; correo: string | null }>(
              `SELECT cu.id_usuario AS usuario_id, e.codigo_expediente AS cut, cu.correo
                 FROM sigd_doc.expediente e
                 LEFT JOIN sigd_auth.cuenta_usuario cu
                   ON cu.id_persona = e.solicitante_id AND cu.activo = TRUE
                WHERE e.expediente_id = $1::uuid
                LIMIT 1`,
              [resRec.expediente_id],
            );
            const titular = titularRes.rows[0];

            await clientResTx.query(
              `INSERT INTO sigd_audit.evento_outbox
                 (correlation_id, agregado, tipo_evento, payload, estado)
               VALUES ($1::uuid, 'resolucion', 'resolucion_emitida', $2::jsonb, 'PENDIENTE')`,
              [
                correlationIdRes,
                JSON.stringify({
                  documento_id: docAdjIdFinal,
                  resolucion_id: resRec.resolucion_id,
                  expediente_id: resRec.expediente_id,
                  numero_resolucion: numDefinitivoRes,
                  cvd: cvdRes,
                  sha256_firmado: verifRes.sha256PdfFirmado,
                  firmado_en: fechaFirmaIsoRes,
                  s3_bucket: persistResS3.bucket,
                  s3_key: persistResS3.s3Key,
                  usuario_id: titular?.usuario_id ?? null,
                  cut: titular?.cut ?? null,
                  asunto: `Resolución ${numDefinitivoRes} emitida — Expediente ${titular?.cut ?? resRec.expediente_id}`,
                  correo_destinatario: titular?.correo ?? null,
                  tipo_acto: 'resolucion_emitida',
                  numero_documento: numDefinitivoRes,
                }),
              ],
            );

            await clientResTx.query('COMMIT');
          } catch (txErr) {
            await clientResTx.query('ROLLBACK').catch(() => undefined);
            throw txErr;
          } finally {
            clientResTx.release();
          }

          await servicio.registrarDocumentoFirmable({
            id: `${documentoId}:pdf-vigente-firma`,
            nombreArchivo: `${numDefinitivoRes}_firmado.pdf`,
            mimeType: 'application/pdf',
            bytes: pdfFirmadoBuf,
            sha256: verifRes.sha256PdfFirmado,
          });

          registrarResultadoSesionC24(sesion.id, {
            sesionId: sesion.id,
            documentoId,
            estadoSesion: 'PDF_FIRMADO_RECIBIDO',
            actualizadoEn: new Date().toISOString(),
            sha256PdfFirmado: verifRes.sha256PdfFirmado,
            verificacionServidorOk: true,
            detalle: `Resolución ${numDefinitivoRes} firmada con DNIe físico (${firmanteRealEtiquetaRes}) y verificada criptográficamente en servidor. CVD: ${cvdRes}.`,
            emisionBloqueadaSinValidacionDefinitiva: true,
          });

          res.status(200).json({
            recibido: true,
            sesionId: sesion.id,
            documentoId,
            resolucionId: resRec.resolucion_id,
            numeroOficial: numDefinitivoRes,
            cvd: cvdRes,
            firmanteDnie: firmanteRealEtiquetaRes,
            custodiaPersistenteS3: true,
            s3BucketFirmado: persistResS3.bucket,
            s3KeyFirmado: persistResS3.s3Key,
            verificacion: verifRes,
            estadoDocumento: 'FIRMADA',
            verificacionServidorOk: true,
            sha256PdfOriginal: verifRes.sha256PdfOriginalVerificado,
            sha256PdfFirmado: verifRes.sha256PdfFirmado,
            subFilter: verifRes.subFilter,
            byteRange: verifRes.byteRange,
            cmsTamanoBytes: verifRes.cmsTamanoBytes,
            revocacionComprobada: false,
            selloTiempoConfiable: false,
            emisionBloqueadaSinValidacionDefinitiva: true,
          });
          return;
        }
        throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
      }
      if (estadoActualDoc && estadoActualDoc !== 'RESERVADO_PARA_FIRMA' && estadoActualDoc !== 'FALLO_FIRMA') {
        registrarResultadoSesionC24(sesion.id, {
          sesionId: sesion.id,
          documentoId,
          estadoSesion: 'RECHAZADA_SERVIDOR',
          actualizadoEn: new Date().toISOString(),
          detalle: `Documento en estado ${estadoActualDoc}; recepción tardía de firma rechazada.`,
          emisionBloqueadaSinValidacionDefinitiva: true,
        });
        await pool.query(
          `INSERT INTO sigd_doc.documento_institucional_evento
             (documento_id, tipo_evento, detalle, actor_id)
           VALUES ($1::uuid, 'FIRMA_RECHAZADA_POR_DOCUMENTO_ANULADO', $2, $3::uuid)`,
          [
            documentoId,
            JSON.stringify({
              sesionId: sesion.id,
              estadoDocumento: estadoActualDoc,
              motivo: 'Recepción de PDF firmado rechazada porque el documento ya fue anulado o no está pendiente de firma.',
            }),
            sesion.firmante.id,
          ],
        );
        throw new ConflictError({
          code: 'DOCUMENTO_ANULADO_FIRMA_RECHAZADA',
          detail: `El documento se encuentra en estado ${estadoActualDoc} y ya no admite la recepción de firmas.`,
        });
      }
      const evPrevRes = await pool.query<{ tipo_evento: string; detalle: string; actor_id: string | null }>(
        `SELECT tipo_evento, detalle, actor_id::text
           FROM sigd_doc.documento_institucional_evento
          WHERE documento_id = $1::uuid
            AND tipo_evento IN ('PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', 'FIRMA_TECNICA_DEMO_COMPLETADA')
          ORDER BY creado_en ASC`,
        [documentoId],
      );
      let firmantesBaseRec: FirmantePlanDTO[] = [];
      const prepRaw = planDocRes.rows[0]?.preparacion_json;
      if (typeof prepRaw === 'string') {
        try {
          const parsed = JSON.parse(prepRaw) as { firmantes?: FirmantePlanDTO[] };
          if (Array.isArray(parsed.firmantes)) firmantesBaseRec = parsed.firmantes;
        } catch {
          // ignore
        }
      }
      const planAntes = reconstruirPlanFirmasDesdeEventos(
        firmantesBaseRec,
        evPrevRes.rows.map((e) => ({ tipoEvento: e.tipo_evento, detalle: e.detalle, actorId: e.actor_id })),
      );

      if (planAntes.firmantesCompletadosIds.includes(sesion.firmante.id)) {
        throw new ConflictError({
          code: 'FIRMANTE_YA_FIRMO_DOCUMENTO',
          detail: 'El firmante de esta sesión ya aplicó su firma previamente sobre este documento.',
        });
      }
      if (
        firmantesBaseRec.length > 1 &&
        planAntes.siguienteFirmante &&
        planAntes.siguienteFirmante.usuarioId !== sesion.firmante.id
      ) {
        const areaTurnoRec = planAntes.siguienteFirmante.areaCodigo?.toUpperCase() ?? null;
        let coincideAreaODirectorRec = false;
        if (areaTurnoRec) {
          const verifTurnoRec = await pool
            .query<{ ok: boolean }>(
              `SELECT EXISTS (
                 SELECT 1
                   FROM sigd_org.usuario_rol ur
                   JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
                   LEFT JOIN sigd_org.area a ON a.area_id = ur.area_id
                  WHERE ur.id_usuario = $1::uuid
                    AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
                    AND (($2 = 'DG' AND rs.codigo = 'DIRECTOR') OR UPPER(COALESCE(a.codigo, '')) = $2)
               ) AS ok`,
              [sesion.firmante.id, areaTurnoRec],
            )
            .catch(() => ({ rows: [{ ok: false }] }));
          coincideAreaODirectorRec = Boolean(verifTurnoRec.rows[0]?.ok);
        }
        if (!coincideAreaODirectorRec) {
          throw new ConflictError({
            code: 'ORDEN_FIRMANTE_NO_CORRESPONDE',
            detail: `El turno de firma corresponde a ${planAntes.siguienteFirmante.nombre} (orden ${planAntes.siguienteFirmante.orden}).`,
          });
        }
      }

      // Verificación independiente en servidor (jamás confiar en el cliente; exige preservación de firmas previas y política Multi-DNIe DEMO vs Institucional)
      let verif = verificarPdfPadesEnServidor(
        pdfFirmadoBuf,
        original.bytes,
        sesion.hashDocumento,
        sesion.firmante.documento,
      );

      const firmasPreviasEsperadas = planAntes.firmasCompletadas;
      if (verif.totalFirmasEnPdf < firmasPreviasEsperadas + 1) {
        verif.valido = false;
        verif.errores.push(
          `CONTEO_FIRMAS_INCREMENTAL_INSUFICIENTE: se esperaban al menos ${firmasPreviasEsperadas + 1} firma(s) en el PDF y se detectaron ${verif.totalFirmasEnPdf}.`,
        );
      }

      const ctxDemoDocRec = await consultarContextoDemoAutorizadoEnBd(pool, {
        usuarioId: sesion.firmante.id,
        expedienteId: planDocRes.rows[0]?.expediente_id ?? null,
        numeroOficial: sesion.numeroOficial,
        preparacionJson: typeof prepRaw === 'string' ? prepRaw : null,
      });
      const politicaDoc = evaluarPoliticaFirmaMultiDnie({
        verificacion: verif,
        sesionFirmante: {
          usuarioId: sesion.firmante.id,
          usuario: ctxDemoDocRec.usuario,
          correo: ctxDemoDocRec.correo,
          nombre: sesion.firmante.nombre,
          documento: sesion.firmante.documento,
          cargo: ctxDemoDocRec.cargo,
          area: ctxDemoDocRec.area,
          rol: ctxDemoDocRec.rol,
          actuacion: 'FIRMA_DOCUMENTO_INSTITUCIONAL',
        },
        documento: {
          expedienteId: planDocRes.rows[0]?.expediente_id ?? null,
          numeroOficial: sesion.numeroOficial,
          expedienteEsDemoEnBd: ctxDemoDocRec.expedienteEsDemoEnBd,
          esDocumentoSinteticoEnBd: ctxDemoDocRec.esDocumentoSinteticoEnBd,
          competenciaInstitucionalVerificada: true,
        },
      });

      if (!politicaDoc.permitido) {
        registrarResultadoSesionC24(sesion.id, {
          sesionId: sesion.id,
          documentoId,
          estadoSesion: 'RECHAZADA_SERVIDOR',
          actualizadoEn: new Date().toISOString(),
          detalle: politicaDoc.motivoRechazo ?? verif.errores.join(' | '),
          emisionBloqueadaSinValidacionDefinitiva: true,
        });

        await pool.query(
          `INSERT INTO sigd_doc.documento_institucional_evento
             (documento_id, tipo_evento, detalle, actor_id)
           VALUES ($1::uuid, 'PDF_FIRMADO_RECHAZADO_SERVIDOR', $2, $3::uuid)`,
          [
            documentoId,
            JSON.stringify({
              sesionId: sesion.id,
              modalidadFirma: politicaDoc.modalidadAplicada,
              errores: politicaDoc.erroresFiltrados,
              sha256Recibido: verif.sha256PdfFirmado,
            }),
            sesion.firmante.id,
          ],
        );

        res.status(422).json({
          recibido: false,
          code: 'PDF_FIRMADO_INVALIDO',
          message:
            politicaDoc.motivoRechazo ??
            'El PDF firmado fue rechazado por la verificación independiente del servidor.',
          modalidadFirma: politicaDoc.modalidadAplicada,
          verificacion: verif,
        });
        return;
      }

      verif = {
        ...verif,
        valido: true,
        errores: politicaDoc.erroresFiltrados,
      };

      const ordenFirmanteAplicado =
        planAntes.firmantes.find((f) => f.usuarioId === sesion.firmante.id)?.orden ??
        planAntes.siguienteFirmante?.orden ??
        (planAntes.firmasCompletadas + 1);

      // Restringir cuentas temporales de firma DEMO exclusivamente a documentos sintéticos
      const uCuentaRec = await pool
        .query<{ usuario: string }>(`SELECT usuario FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1`, [sesion.firmante.id])
        .catch(() => ({ rows: [] as Array<{ usuario: string }> }));
      if (esCuentaTemporalFirmaDemo(uCuentaRec.rows[0]?.usuario)) {
        const esSinteticoRec = esDocumentoSinteticoDemo(
          sesion.numeroOficial,
          typeof prepRaw === 'string' ? prepRaw : null,
        );
        if (!esSinteticoRec) {
          throw new ForbiddenError({
            detail: 'Las cuentas temporales de firma DEMO están restringidas exclusivamente a documentos sintéticos (serie >= 2090).',
          });
        }
      }

      // 1. Exigir custodia persistente exitosa en MinIO/S3 ANTES de confirmar la firma, guardar en RAM o escribir WORM
      const nombreSeguro = (sesion.numeroOficial ?? documentoId).replace(/[^A-Za-z0-9._-]/g, '_');
      const s3KeyCandidata = `docucore/firmado-demo/${documentoId}_f${verif.totalFirmasEnPdf}_${verif.sha256PdfFirmado.slice(0, 12)}.pdf`;
      const persistS3 = await almacenCustodia.persistir(s3KeyCandidata, pdfFirmadoBuf);

      if (!persistS3.guardado || !persistS3.s3Key) {
        const mensajeErrorCustodia =
          'El almacenamiento persistente de documentos (MinIO/S3) no está disponible en este momento. La firma no fue confirmada ni registrada; el correlativo y las firmas anteriores permanecen intactos y puede reintentar en una nueva sesión.';
        registrarResultadoSesionC24(sesion.id, {
          sesionId: sesion.id,
          documentoId,
          estadoSesion: 'RECHAZADA_SERVIDOR',
          actualizadoEn: new Date().toISOString(),
          detalle: mensajeErrorCustodia,
          emisionBloqueadaSinValidacionDefinitiva: true,
        });
        await pool.query(
          `INSERT INTO sigd_doc.documento_institucional_evento
             (documento_id, tipo_evento, detalle, actor_id)
           VALUES ($1::uuid, 'FALLO_CUSTODIA_PERSISTENTE_S3', $2, $3::uuid)`,
          [
            documentoId,
            JSON.stringify({
              sesionId: sesion.id,
              numeroOficial: sesion.numeroOficial,
              sha256PdfFirmadoNoConfirmado: verif.sha256PdfFirmado,
              s3KeyIntentada: s3KeyCandidata,
              motivo: mensajeErrorCustodia,
              planAvanzado: false,
            }),
            sesion.firmante.id,
          ],
        );
        res.status(503).json({
          recibido: false,
          code: 'CUSTODIA_PERSISTENTE_NO_DISPONIBLE',
          message: mensajeErrorCustodia,
          custodiaPersistenteS3: false,
          correlativoPreservado: true,
          reintentoSeguroDisponible: true,
        });
        return;
      }

      const evaluacionNombre = evaluarCoincidenciaNombreInstitucional(
        sesion.firmante.nombre,
        verif.nombreTitularCertificado,
      );

      const detalleEventoFirma = JSON.stringify({
        sesionId: sesion.id,
        numeroOficial: sesion.numeroOficial,
        versionAprobada: sesion.versionAprobada,
        modalidadFirma: politicaDoc.modalidadAplicada,
        modoFirmaReal: politicaDoc.modoFirmaReal,
        leyendaAcademica: politicaDoc.leyendaAcademicaDiscreta,
        mismoTitularCertificadoEnMultiplesFirmas: politicaDoc.mismoTitularCertificadoEnMultiplesFirmas,
        firmanteAuditoriaEtiqueta: politicaDoc.firmanteAuditoriaEtiqueta,
        identidadSesionAutenticada: politicaDoc.identidadSesion,
        identidadCertificadoDnie: politicaDoc.identidadCertificado,
        firmanteUsuarioId: sesion.firmante.id,
        firmanteNombre: sesion.firmante.nombre,
        cuentaFirmanteNombre: sesion.firmante.nombre,
        titularCertificado: verif.nombreTitularCertificado,
        emisorCertificado: verif.emisorCertificadoLegible ?? verif.emisorCertificado,
        discrepanciaIdentidadNombre: evaluacionNombre.discrepancia,
        detalleDiscrepanciaIdentidad: evaluacionNombre.detalle,
        firmanteOrden: ordenFirmanteAplicado,
        dniCertificadoExtraido: verif.dniCertificadoExtraido,
        dniCertificadoEnmascarado: enmascararDni(verif.dniCertificadoExtraido),
        totalFirmasEnPdf: verif.totalFirmasEnPdf,
        firmasAnterioresVerificadas: verif.firmasAnterioresVerificadas,
        todasFirmasAnterioresPreservadas: verif.todasFirmasAnterioresPreservadas,
        sha256PdfOriginal: verif.sha256PdfOriginalVerificado,
        sha256PdfFirmado: verif.sha256PdfFirmado,
        custodiaPersistenteS3: true,
        s3BucketFirmado: persistS3.bucket,
        s3KeyFirmado: persistS3.s3Key,
        subFilter: verif.subFilter,
        byteRange: verif.byteRange,
        cmsTamanoBytes: verif.cmsTamanoBytes,
        verificadorCriptoUsado: verif.verificadorCriptoUsado,
        revocacionComprobada: false,
        selloTiempoConfiable: false,
        emisionOficialBloqueada: true,
      });

      // 2. Serializar contra anulación concurrente y firmas duplicadas (SELECT ... FOR UPDATE)
      if (typeof pool.connect === 'function') {
        const clientTx = await pool.connect();
        try {
          await clientTx.query('BEGIN');
          const lockRes = await clientTx.query<{ estado: string }>(
            `SELECT estado FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid FOR UPDATE`,
            [documentoId],
          );
          const estadoBloqueado = lockRes.rows[0]?.estado;
          if (estadoBloqueado && estadoBloqueado !== 'RESERVADO_PARA_FIRMA' && estadoBloqueado !== 'FALLO_FIRMA') {
            await clientTx.query(
              `INSERT INTO sigd_doc.documento_institucional_evento
                 (documento_id, tipo_evento, detalle, actor_id)
               VALUES ($1::uuid, 'FIRMA_RECHAZADA_POR_DOCUMENTO_ANULADO', $2, $3::uuid)`,
              [
                documentoId,
                JSON.stringify({
                  sesionId: sesion.id,
                  estadoDocumento: estadoBloqueado,
                  motivo: 'Carrera resuelta a favor de la anulación previa del documento.',
                }),
                sesion.firmante.id,
              ],
            );
            await clientTx.query('COMMIT');
            registrarResultadoSesionC24(sesion.id, {
              sesionId: sesion.id,
              documentoId,
              estadoSesion: 'RECHAZADA_SERVIDOR',
              actualizadoEn: new Date().toISOString(),
              detalle: `Documento en estado ${estadoBloqueado}; firma rechazada por anulación concurrente.`,
              emisionBloqueadaSinValidacionDefinitiva: true,
            });
            throw new ConflictError({
              code: 'DOCUMENTO_ANULADO_FIRMA_RECHAZADA',
              detail: `El documento fue anulado (${estadoBloqueado}) antes de completar la recepción de la firma.`,
            });
          }

          // Protección contra duplicación concurrente o reintento por misma sesión dentro del lock transaccional
          const dupLockRes = await clientTx.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count
               FROM sigd_doc.documento_institucional_evento
              WHERE documento_id = $1::uuid
                AND tipo_evento = 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION'
                AND (actor_id = $2::uuid OR detalle LIKE '%"sesionId":"' || $3 || '"%')`,
            [documentoId, sesion.firmante.id, sesion.id],
          );
          if (Number(dupLockRes.rows[0]?.count ?? 0) > 0) {
            throw new ConflictError({
              code: 'FIRMANTE_YA_FIRMO_DOCUMENTO',
              detail: 'El firmante de esta sesión ya registró su firma sobre este documento.',
            });
          }

          await clientTx.query(
            `INSERT INTO sigd_doc.documento_institucional_evento
               (documento_id, tipo_evento, detalle, actor_id)
             VALUES ($1::uuid, 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', $2, $3::uuid)`,
            [documentoId, detalleEventoFirma, sesion.firmante.id],
          );
          await clientTx.query('COMMIT');
        } catch (txErr) {
          try { await clientTx.query('ROLLBACK'); } catch { /* ignore */ }
          throw txErr;
        } finally {
          clientTx.release();
        }
      } else {
        await pool.query(
          `INSERT INTO sigd_doc.documento_institucional_evento
             (documento_id, tipo_evento, detalle, actor_id)
           VALUES ($1::uuid, 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', $2, $3::uuid)`,
          [documentoId, detalleEventoFirma, sesion.firmante.id],
        );
      }

      // 3. Actualizar caché en memoria SOLO tras confirmar custodia persistente S3 y registro WORM
      await servicio.registrarDocumentoFirmable({
        id: `${documentoId}:pdf-vigente-firma`,
        nombreArchivo: `${nombreSeguro}_f${verif.totalFirmasEnPdf}.pdf`,
        mimeType: 'application/pdf',
        bytes: pdfFirmadoBuf,
        sha256: verif.sha256PdfFirmado,
      });
      await servicio.registrarDocumentoFirmable({
        id: `${documentoId}:firmado-pendiente`,
        nombreArchivo: `${nombreSeguro}_firmado_pendiente.pdf`,
        mimeType: 'application/pdf',
        bytes: pdfFirmadoBuf,
        sha256: verif.sha256PdfFirmado,
      });

      const planDespues = reconstruirPlanFirmasDesdeEventos(firmantesBaseRec, [
        ...evPrevRes.rows.map((e) => ({ tipoEvento: e.tipo_evento, detalle: e.detalle, actorId: e.actor_id })),
        { tipoEvento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', detalle: detalleEventoFirma, actorId: sesion.firmante.id },
      ]);
      // Jamás marcar como FIRMADO un documento sin un plan de firmantes válido (> 0).
      const tienePlanValido = firmantesBaseRec.length > 0;
      const finalizacionTecnicaDemo =
        tienePlanValido &&
        planDespues.finalizacionTecnicaDemo &&
        planDespues.firmasPendientes === 0 &&
        planDespues.firmasCompletadas >= firmantesBaseRec.length;
      const estadoDocumentoFinal = finalizacionTecnicaDemo ? 'FIRMADO' : 'RESERVADO_PARA_FIRMA';

      if (finalizacionTecnicaDemo) {
        const fechaFirmaActualIso = new Date().toISOString();
        await pool.query(
          `UPDATE sigd_doc.documento_institucional
              SET estado = 'FIRMADO',
                  firmado_en = COALESCE(firmado_en, now()),
                  firmado_por = COALESCE(firmado_por, $2::uuid),
                  actualizado_en = now()
            WHERE documento_id = $1::uuid
              AND estado IN ('RESERVADO_PARA_FIRMA', 'FALLO_FIRMA')`,
          [documentoId, sesion.firmante.id],
        );
        await pool.query(
          `INSERT INTO sigd_doc.documento_institucional_evento
             (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
           VALUES ($1::uuid, 'FIRMA_TECNICA_DEMO_COMPLETADA', 'RESERVADO_PARA_FIRMA', 'FIRMADO', $2, $3::uuid)`,
          [
            documentoId,
            JSON.stringify({
              numeroOficial: sesion.numeroOficial,
              totalFirmasVerificadas: verif.totalFirmasEnPdf,
              firmantesCompletados: planDespues.firmasCompletadas,
              firmasRequeridas: firmantesBaseRec.length,
              fechaFirmaCompletada: fechaFirmaActualIso,
              sha256PdfFinalDemo: verif.sha256PdfFirmado,
              emisionOficialBloqueada: true,
              motivoBloqueoOficial: 'Todas las firmas criptográficas PAdES fueron completadas y verificadas (estado FIRMADO); emisión institucional oficial bloqueada mientras la plantilla no esté ratificada ni validada por OCSP/CRL/TSA.',
            }),
            sesion.firmante.id,
          ],
        );
        await pool.query(
          `INSERT INTO sigd_doc.documento_institucional_evento
             (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
           VALUES ($1::uuid, 'TRANSICION_FIRMADO', 'RESERVADO_PARA_FIRMA', 'FIRMADO', $2, $3::uuid)`,
          [
            documentoId,
            JSON.stringify({
              numeroOficial: sesion.numeroOficial,
              firmasCompletadas: planDespues.firmasCompletadas,
              firmasRequeridas: firmantesBaseRec.length,
              sha256PdfFirmado: verif.sha256PdfFirmado,
              emisionOficialBloqueada: true,
            }),
            sesion.firmante.id,
          ],
        );

        // Sincronizar con sigd_doc.certificado_estudios_superiores SOLO al completarse todas las firmas (2/2):
        // - Persiste PDF final con ambas firmas PAdES y actualiza custodia / firma_digital_documento / documento_adjunto.
        // - NO marca el expediente como RESUELTO ni dispara correo prematuro: queda listo para entrega/notificación por SEC.
        try {
          const certSyncRes = await pool.query<{
            certificado_id: string;
            expediente_id: string;
            numero_certificado: string | null;
            numero_borrador: string;
            cvd: string | null;
            estado: string;
          }>(
            `SELECT certificado_id::text, expediente_id::text, numero_certificado, numero_borrador, cvd, estado
               FROM sigd_doc.certificado_estudios_superiores
              WHERE documento_adjunto_id = $1::uuid
                AND estado <> 'ANULADO'
              LIMIT 1`,
            [documentoId],
          );
          if (certSyncRes.rows.length === 1) {
            const certLink = certSyncRes.rows[0];
            const numCertFinal = certLink.numero_certificado ?? sesion.numeroOficial ?? certLink.numero_borrador.replace(/^BORR-/, '');
            const cvdCertFinal =
              certLink.cvd && /^CVD-[A-Z0-9-]{6,36}$/.test(certLink.cvd)
                ? certLink.cvd
                : `CVD-${new Date().getUTCFullYear()}-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
            const s3KeyCertSigned = `certificados-estudios/${numCertFinal}.signed.pdf`;
            const persistCertSigned = await almacenCustodia.persistir(s3KeyCertSigned, pdfFirmadoBuf);
            const bucketFinalCert = persistCertSigned.guardado ? persistCertSigned.bucket : persistS3.bucket;
            const keyFinalCert = persistCertSigned.guardado && persistCertSigned.s3Key ? persistCertSigned.s3Key : persistS3.s3Key;
            const firmanteEtiquetaConjunta = `${planDespues.firmantes.map((f) => f.cargo || f.rolEsperado).join(' + ')} (${planDespues.firmasCompletadas}/${firmantesBaseRec.length} PAdES — Demostración académica)`;

            await pool.query(
              `INSERT INTO sigd_doc.firma_digital_documento
                 (documento_id, cvd, sha256_firmado, firmante, fecha_sello_tsa, s3_bucket, s3_key, estado)
               VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, $6, $7, 'FIRMADO_DIGITALMENTE')
               ON CONFLICT (documento_id) DO UPDATE
                  SET cvd = EXCLUDED.cvd,
                      sha256_firmado = EXCLUDED.sha256_firmado,
                      firmante = EXCLUDED.firmante,
                      fecha_sello_tsa = EXCLUDED.fecha_sello_tsa,
                      s3_bucket = EXCLUDED.s3_bucket,
                      s3_key = EXCLUDED.s3_key,
                      estado = 'FIRMADO_DIGITALMENTE'`,
              [
                documentoId,
                cvdCertFinal,
                verif.sha256PdfFirmado,
                firmanteEtiquetaConjunta,
                fechaFirmaActualIso,
                bucketFinalCert,
                keyFinalCert,
              ],
            );

            await pool.query(
              `UPDATE sigd_doc.documento_adjunto
                  SET s3_bucket = $2,
                      s3_key = $3,
                      nombre_archivo = $4,
                      sha256 = $5,
                      tamano_bytes = $6
                WHERE documento_adjunto_id = $1::uuid`,
              [
                documentoId,
                bucketFinalCert,
                keyFinalCert,
                `${numCertFinal}_firmado.pdf`,
                verif.sha256PdfFirmado,
                pdfFirmadoBuf.length,
              ],
            );

            await pool.query(
              `UPDATE sigd_doc.certificado_estudios_superiores
                  SET estado = CASE WHEN estado = 'NOTIFICADO' THEN estado ELSE 'EMITIDO_FIRMADO' END,
                      numero_certificado = COALESCE(numero_certificado, $2),
                      cvd = $3,
                      firmado_en = COALESCE(firmado_en, $4::timestamptz),
                      firmado_por = COALESCE(firmado_por, $5::uuid),
                      hash_pades = $6
                WHERE certificado_id = $1::uuid`,
              [
                certLink.certificado_id,
                numCertFinal,
                cvdCertFinal,
                fechaFirmaActualIso,
                sesion.firmante.id,
                verif.sha256PdfFirmado,
              ],
            );

            await pool.query(
              `INSERT INTO sigd_audit.bitacora_auditoria
                 (correlation_id, usuario_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora)
               VALUES ($1::uuid, $2::uuid, 'sigd_doc', 'certificado_estudios_superiores', 'UPDATE', $3::jsonb, $4::jsonb, clock_timestamp())`,
              [
                randomUUID(),
                sesion.firmante.id,
                JSON.stringify({ estado: certLink.estado }),
                JSON.stringify({
                  certificado_id: certLink.certificado_id,
                  numero_certificado: numCertFinal,
                  documento_id: documentoId,
                  cvd: cvdCertFinal,
                  firmas_completadas: planDespues.firmasCompletadas,
                  firmas_requeridas: firmantesBaseRec.length,
                  sha256_firmado: verif.sha256PdfFirmado,
                  s3_key: keyFinalCert,
                  estado: 'EMITIDO_FIRMADO',
                  listo_para_entrega_sec: true,
                  emision_oficial_bloqueada: true,
                }),
              ],
            );
          }
        } catch {
          // En tests unitarios sin tabla certificado_estudios_superiores, no bloquear la firma DocuCore
        }
      }

      const detalleSesion = finalizacionTecnicaDemo
        ? `Firmado (${planDespues.firmasCompletadas}/${firmantesBaseRec.length} firma/s PAdES verificada/s en servidor, correlativo ${sesion.numeroOficial} conservado). Emisión institucional oficial bloqueada hasta ratificación de plantilla y validación definitiva PKI/OCSP/CRL/TSA.`
        : `Firma #${ordenFirmanteAplicado} verificada criptográficamente en servidor (${planDespues.firmasCompletadas}/${firmantesBaseRec.length}). Pendiente siguiente firmante en turno: ${planDespues.siguienteFirmante?.rolEsperado ?? planDespues.siguienteFirmante?.cargo ?? planDespues.siguienteFirmante?.nombre ?? 'por asignar'} (${planDespues.firmasPendientes} firma/s restante/s).`;

      registrarResultadoSesionC24(sesion.id, {
        sesionId: sesion.id,
        documentoId,
        estadoSesion: 'PDF_FIRMADO_RECIBIDO',
        actualizadoEn: new Date().toISOString(),
        sha256PdfFirmado: verif.sha256PdfFirmado,
        verificacionServidorOk: true,
        detalle: detalleSesion,
        emisionBloqueadaSinValidacionDefinitiva: true,
      });

      res.status(200).json({
        recibido: true,
        sesionId: sesion.id,
        documentoId,
        numeroOficial: sesion.numeroOficial,
        ordenFirmanteAplicado,
        firmasRequeridas: firmantesBaseRec.length,
        firmasCompletadas: tienePlanValido ? planDespues.firmasCompletadas : verif.totalFirmasEnPdf,
        firmasPendientes: tienePlanValido ? planDespues.firmasPendientes : 0,
        siguienteFirmante: planDespues.siguienteFirmante,
        finalizacionTecnicaDemo,
        custodiaPersistenteS3: true,
        s3BucketFirmado: persistS3.bucket,
        s3KeyFirmado: persistS3.s3Key,
        emisionOficialBloqueada: true,
        verificacion: verif,
        estadoDocumento: estadoDocumentoFinal,
        verificacionServidorOk: true,
        sha256PdfOriginal: verif.sha256PdfOriginalVerificado,
        sha256PdfFirmado: verif.sha256PdfFirmado,
        subFilter: verif.subFilter,
        byteRange: verif.byteRange,
        cmsTamanoBytes: verif.cmsTamanoBytes,
        revocacionComprobada: false,
        selloTiempoConfiable: false,
        emisionBloqueadaSinValidacionDefinitiva: true,
      });
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  // C2.4 — Cancelación iniciada por el titular desde SIGD Signer (usando el token temporal)
  router.post("/docucore/:documentoId/cancelar-por-token", async (req: Request, res: Response, next) => {
    try {
      const documentoId = String(req.params.documentoId ?? '').trim();
      const body = (req.body ?? {}) as { token?: string; motivo?: string };
      const token = typeof body.token === 'string' ? body.token.trim() : '';
      const sesion = await servicio.consumirSesionPorToken(token, documentoId);

      await pool.query(
        `INSERT INTO sigd_doc.documento_institucional_evento
           (documento_id, tipo_evento, detalle, actor_id)
         SELECT $1::uuid, 'SESION_FIRMA_CANCELADA', $2, $3::uuid
          WHERE EXISTS (SELECT 1 FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid)`,
        [
          documentoId,
          JSON.stringify({
            sesionId: sesion.id,
            motivo: body.motivo || 'Cancelada por el titular en SIGD Signer sin consumir correlativo',
          }),
          sesion.firmante.id,
        ],
      );

      registrarResultadoSesionC24(sesion.id, {
        sesionId: sesion.id,
        documentoId,
        estadoSesion: 'CANCELADA_POR_TITULAR',
        actualizadoEn: new Date().toISOString(),
        detalle: body.motivo || 'Cancelada por el titular en SIGD Signer.',
        emisionBloqueadaSinValidacionDefinitiva: true,
      });

      res.status(200).json({
        cancelada: true,
        sesionId: sesion.id,
        documentoId,
        correlativoPreservado: true,
      });
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  router.post("/docucore/:documentoId/cancelar-sesion", async (req: Request, res: Response, next) => {
    try {
      const firmante = await resolverFirmanteAutenticadoC1(req);
      const documentoId = String(req.params.documentoId ?? '').trim();
      const token = typeof (req.body as Record<string, unknown> | undefined)?.token === 'string'
        ? String((req.body as Record<string, unknown>).token)
        : '';
      const cancelada = await servicio.cancelarSesion(token, firmante.id, documentoId);

      await pool.query(
        `INSERT INTO sigd_doc.documento_institucional_evento
           (documento_id, tipo_evento, detalle, actor_id)
         SELECT $1::uuid, 'SESION_FIRMA_CANCELADA', $2, $3::uuid
          WHERE EXISTS (SELECT 1 FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid)`,
        [
          documentoId,
          JSON.stringify({
            sesionId: cancelada.sesionId,
            motivo: 'Sesión cancelada por el firmante sin consumir nuevo correlativo',
          }),
          firmante.id,
        ],
      );

      registrarResultadoSesionC24(cancelada.sesionId, {
        sesionId: cancelada.sesionId,
        documentoId,
        estadoSesion: 'CANCELADA_POR_TITULAR',
        actualizadoEn: new Date().toISOString(),
        detalle: 'Sesión cancelada por el firmante sin consumir nuevo correlativo.',
        emisionBloqueadaSinValidacionDefinitiva: true,
      });

      res.status(200).json({
        ...cancelada,
        correlativoPreservado: true,
      });
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  router.get("/docucore/:documentoId/estado", async (req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await resolverFirmanteAutenticadoC1(req);
      const documentoId = String(req.params.documentoId ?? '').trim();
      if (!z.string().uuid().safeParse(documentoId).success) {
        throw new NotFoundError({ message: 'Documento institucional inválido.' });
      }
      const docRes = await pool.query<{ estado: string; version: number; numero_oficial: string | null; sha256_pdf: string | null }>(
        `SELECT estado, version, numero_oficial, sha256_pdf
           FROM sigd_doc.documento_institucional
          WHERE documento_id = $1::uuid
          LIMIT 1`,
        [documentoId],
      );
      if (docRes.rows.length !== 1) {
        const certEstEstado = await pool.query<{
          estado: string;
          numero_certificado: string | null;
          numero_borrador: string;
          hash_pades: string | null;
          cvd: string | null;
        }>(
          `SELECT estado, numero_certificado, numero_borrador, hash_pades, cvd
             FROM sigd_doc.certificado_estudios_superiores
            WHERE documento_adjunto_id = $1::uuid AND estado <> 'ANULADO'
            LIMIT 1`,
          [documentoId],
        );
        if (certEstEstado.rows.length === 1) {
          const ce = certEstEstado.rows[0];
          const sesionIdQueryCe = typeof req.query.sesionId === 'string' ? req.query.sesionId.trim() : '';
          const resultadoSesionCe = sesionIdQueryCe ? obtenerResultadoSesionC24(sesionIdQueryCe, documentoId) : null;
          res.json({
            documentoId,
            estado: ce.estado,
            version: 1,
            numeroOficial: ce.numero_certificado ?? ce.numero_borrador,
            sha256Pdf: ce.hash_pades,
            cvd: ce.cvd,
            validacionCriptografica: ce.estado === 'EMITIDO_FIRMADO' || ce.estado === 'NOTIFICADO',
            emisionBloqueadaSinValidacionCriptografica: ce.estado !== 'EMITIDO_FIRMADO' && ce.estado !== 'NOTIFICADO',
            resultadoSesionC24: resultadoSesionCe,
          });
          return;
        }
        const resEstEstado = await pool.query<{
          estado: string;
          numero_resolucion: string | null;
          numero_borrador: string;
          hash_pades: string | null;
          cvd: string | null;
          sha256_firmado: string | null;
        }>(
          `SELECT r.estado, r.numero_resolucion, r.numero_borrador, r.hash_pades,
                  fd.cvd, fd.sha256_firmado
             FROM sigd_doc.resolucion r
             LEFT JOIN sigd_doc.documento_adjunto a
               ON a.expediente_id = r.expediente_id
              AND (
                a.s3_key = ('resoluciones/' || r.numero_borrador || '.pdf')
                OR (r.numero_resolucion IS NOT NULL AND a.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf'))
              )
             LEFT JOIN sigd_doc.firma_digital_documento fd ON fd.documento_id = a.documento_adjunto_id
            WHERE (a.documento_adjunto_id = $1::uuid OR r.resolucion_id = $1::uuid)
              AND r.estado <> 'ANULADA'
            ORDER BY CASE WHEN fd.cvd IS NOT NULL THEN 0 ELSE 1 END
            LIMIT 1`,
          [documentoId],
        );
        if (resEstEstado.rows.length === 1) {
          const rr = resEstEstado.rows[0];
          const sesionIdQueryRr = typeof req.query.sesionId === 'string' ? req.query.sesionId.trim() : '';
          const resultadoSesionRr = sesionIdQueryRr ? obtenerResultadoSesionC24(sesionIdQueryRr, documentoId) : null;
          res.json({
            documentoId,
            estado: rr.estado,
            version: 1,
            numeroOficial: rr.numero_resolucion ?? rr.numero_borrador,
            sha256Pdf: rr.hash_pades ?? rr.sha256_firmado,
            cvd: rr.cvd,
            validacionCriptografica: rr.estado === 'FIRMADA' || rr.estado === 'NOTIFICADA',
            emisionBloqueadaSinValidacionCriptografica: rr.estado !== 'FIRMADA' && rr.estado !== 'NOTIFICADA',
            resultadoSesionC24: resultadoSesionRr,
          });
          return;
        }
        throw new NotFoundError({ message: 'Documento no encontrado.' });
      }
      const d = docRes.rows[0];
      const sesionIdQuery = typeof req.query.sesionId === 'string' ? req.query.sesionId.trim() : '';
      const resultadoSesion = sesionIdQuery ? obtenerResultadoSesionC24(sesionIdQuery, documentoId) : null;
      res.json({
        documentoId,
        estado: d.estado,
        version: d.version,
        numeroOficial: d.numero_oficial,
        sha256Pdf: d.sha256_pdf,
        validacionCriptografica: false,
        emisionBloqueadaSinValidacionCriptografica: d.estado !== 'FIRMADO' && d.estado !== 'EMITIDO',
        resultadoSesionC24: resultadoSesion,
      });
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  // Consulta y descarga autenticada del PDF firmado real (desde custodia persistente MinIO/S3 o almacén vigente)
  router.get("/docucore/:documentoId/pdf-firmado", async (req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const identidad = resolverIdentidad(req);
      if (!z.string().uuid().safeParse(identidad.idUsuario).success) {
        throw new AppError({ status: 401, code: 'UNAUTHORIZED', message: 'Sesión no válida.' });
      }
      const autorizacion = await obtenerAutorizacionCuenta(
        pool,
        identidad.idUsuario,
        identidad.contextoId,
        identidad.sesionId,
        identidad.tokenVersion,
      );
      if (!autorizacion) {
        throw new ForbiddenError({ detail: 'Cuenta institucional inactiva o no autorizada.' });
      }
      if (identidad.contextoId && autorizacion.contextoRevocado) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_REVOKED',
          message: 'El contexto activo ha sido revocado o no se encuentra vigente.',
        });
      }
      if (
        (identidad.contextoId && identidad.contextoId === identidad.idUsuario) ||
        autorizacion.requiereSeleccionContexto ||
        autorizacion.roles.includes('PERSONAL') ||
        identidad.roles.includes('PERSONAL')
      ) {
        throw new ForbiddenError({ detail: 'Seleccione un contexto operativo vigente para consultar PDFs firmados.' });
      }
      const rolesOperativosDoc = ['DIRECTOR', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA', 'SECRETARIO', 'MESA_PARTES'];
      const esOperadorDoc =
        autorizacion.roles.some((r) => rolesOperativosDoc.includes(r)) ||
        autorizacion.permisos.some((p) =>
          ['EXPEDIENTE_RESOLVER', 'EXPEDIENTE_DERIVAR', 'FIRMA_FIRMAR', 'DOCUMENTO_EDITAR', 'RESOLUCION_EMITIR', 'DOCUMENTO_ANULAR'].includes(p.codigo),
        );
      if (
        autorizacion.roles.includes('CIUDADANO') ||
        autorizacion.roles.includes('ESTUDIANTE') ||
        autorizacion.roles.includes('ADMINISTRADOR') ||
        !esOperadorDoc
      ) {
        throw new ForbiddenError({ detail: 'No cuenta con autorización institucional para consultar el PDF firmado.' });
      }

      const uCuentaPdf = await pool
        .query<{ usuario: string }>(`SELECT usuario FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1`, [identidad.idUsuario])
        .catch(() => ({ rows: [] as Array<{ usuario: string }> }));
      const soloSinteticosDemoPdf = esCuentaTemporalFirmaDemo(uCuentaPdf.rows[0]?.usuario);

      const documentoId = String(req.params.documentoId ?? '').trim();
      if (!z.string().uuid().safeParse(documentoId).success) {
        throw new NotFoundError({ message: 'Documento institucional inválido.' });
      }

      const docRes = await pool.query<{
        estado: string;
        numero_oficial: string | null;
        creado_por: string | null;
        aprobado_por: string | null;
        area_emisora_codigo: string | null;
        preparacion_json: string | null;
        firma_json: string | null;
      }>(
        `SELECT d.estado,
                d.numero_oficial,
                d.creado_por::text,
                d.aprobado_por::text,
                d.area_emisora_codigo,
                (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                  WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
                  ORDER BY e.creado_en DESC LIMIT 1) AS preparacion_json,
                (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                  WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION'
                  ORDER BY e.creado_en DESC LIMIT 1) AS firma_json
           FROM sigd_doc.documento_institucional d
          WHERE d.documento_id = $1::uuid
          LIMIT 1`,
        [documentoId],
      );
      if (docRes.rows.length !== 1) {
        const resPdfQuery = await pool.query<{
          resolucion_id: string;
          numero_resolucion: string | null;
          numero_borrador: string;
          hash_pades: string | null;
          s3_key_firmado: string | null;
          sha256_firmado: string | null;
        }>(
          `SELECT r.resolucion_id::text, r.numero_resolucion, r.numero_borrador, r.hash_pades,
                  fd.s3_key AS s3_key_firmado, fd.sha256_firmado
             FROM sigd_doc.resolucion r
             LEFT JOIN sigd_doc.documento_adjunto a
               ON a.expediente_id = r.expediente_id
              AND (
                a.s3_key = ('resoluciones/' || r.numero_borrador || '.pdf')
                OR (r.numero_resolucion IS NOT NULL AND a.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf'))
              )
             LEFT JOIN sigd_doc.firma_digital_documento fd ON fd.documento_id = a.documento_adjunto_id
            WHERE (a.documento_adjunto_id = $1::uuid OR r.resolucion_id = $1::uuid)
              AND r.estado <> 'ANULADA'
            ORDER BY CASE WHEN fd.s3_key IS NOT NULL THEN 0 ELSE 1 END
            LIMIT 1`,
          [documentoId],
        );
        if (resPdfQuery.rows.length !== 1) {
          throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
        }
        const rr = resPdfQuery.rows[0];
        const puedeVerRes =
          autorizacion.roles.includes('DIRECTOR') ||
          autorizacion.roles.includes('SECRETARIO') ||
          autorizacion.permisos.some((p) =>
            ['EXPEDIENTE_LEER', 'EXPEDIENTE_RESOLVER', 'FIRMA_FIRMAR'].includes(p.codigo),
          );
        if (!puedeVerRes) {
          throw new ForbiddenError({ detail: 'No cuenta con autorización para consultar o descargar esta resolución firmada.' });
        }
        const shaEsperadoRes = rr.sha256_firmado ?? rr.hash_pades;
        if (!rr.s3_key_firmado && !shaEsperadoRes) {
          throw new NotFoundError({ message: 'Esta resolución todavía no cuenta con un PDF firmado recibido.' });
        }
        let pdfBytesRes: Buffer | null = rr.s3_key_firmado
          ? await almacenCustodia.descargar(rr.s3_key_firmado)
          : null;
        if (!pdfBytesRes) {
          const memVigenteRes =
            (await servicio.obtenerDocumentoFirmablePorId(`${documentoId}:pdf-vigente-firma`)) ??
            (await servicio.obtenerDocumentoFirmablePorId(`${documentoId}:firmado-pendiente`));
          if (memVigenteRes) pdfBytesRes = Buffer.from(memVigenteRes.bytes);
        }
        if (!pdfBytesRes) {
          throw new NotFoundError({ message: 'No se encontró el PDF firmado de la resolución en almacenamiento.' });
        }
        const shaRealRes = new HashIntegrityService().calculateFromBuffer(pdfBytesRes).sha256;
        if (shaEsperadoRes && shaRealRes !== shaEsperadoRes.toLowerCase()) {
          throw new AppError({
            status: 409,
            code: 'PDF_FIRMADO_INTEGRIDAD_FALLIDA',
            message: 'Integridad comprometida: el SHA-256 del PDF firmado recuperado no coincide con la resolución.',
          });
        }
        const numResArchivo = (rr.numero_resolucion ?? rr.numero_borrador ?? documentoId).replace(/[^A-Za-z0-9._-]/g, '_');
        const descargarRes = req.query.descargar === '1' || req.query.descargar === 'true';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('X-Content-SHA256', shaRealRes);
        res.setHeader('Content-Disposition', `${descargarRes ? 'attachment' : 'inline'}; filename="${numResArchivo}_firmado.pdf"`);
        res.status(200).send(pdfBytesRes);
        return;
      }
      const d = docRes.rows[0];

      const esDirector = autorizacion.roles.includes('DIRECTOR');
      const accesoGlobal =
        !soloSinteticosDemoPdf &&
        (esDirector ||
          autorizacion.permisos.some(
            (p) => ['EXPEDIENTE_LEER', 'EXPEDIENTE_RESOLVER', 'FIRMA_FIRMAR'].includes(p.codigo) && p.ambito === 'GLOBAL' && p.areaId === null,
          ));

      let areaUsuario: string | null = null;
      if (autorizacion.unidadOrganicaId) {
        const aRes = await pool.query<{ codigo: string }>(
          `SELECT codigo FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`,
          [autorizacion.unidadOrganicaId],
        ).catch(() => ({ rows: [] as Array<{ codigo: string }> }));
        areaUsuario = aRes.rows[0]?.codigo ?? null;
      }

      let esFirmantePlan = false;
      if (typeof d.preparacion_json === 'string') {
        try {
          const p = JSON.parse(d.preparacion_json) as { firmantes?: Array<{ usuarioId?: string }> };
          esFirmantePlan = Array.isArray(p.firmantes) && p.firmantes.some((f) => f.usuarioId === identidad.idUsuario);
        } catch { /* ignore */ }
      }

      if (soloSinteticosDemoPdf) {
        const esSint = esDocumentoSinteticoDemo(d.numero_oficial, d.preparacion_json);
        if (!esSint || !(d.creado_por === identidad.idUsuario || esFirmantePlan)) {
          throw new ForbiddenError({
            detail: 'Las cuentas temporales de firma DEMO solo pueden consultar PDFs firmados de documentos sintéticos asignados.',
          });
        }
      }

      const autorizadoDoc =
        accesoGlobal ||
        d.creado_por === identidad.idUsuario ||
        d.aprobado_por === identidad.idUsuario ||
        esFirmantePlan ||
        Boolean(areaUsuario && d.area_emisora_codigo && areaUsuario.toUpperCase() === d.area_emisora_codigo.toUpperCase());

      if (!autorizadoDoc) {
        throw new ForbiddenError({ detail: 'No cuenta con autorización para consultar o descargar el PDF firmado de este documento.' });
      }

      if (!d.firma_json) {
        throw new NotFoundError({ message: 'Este documento todavía no cuenta con un PDF firmado recibido.' });
      }
      const metaFirma = JSON.parse(d.firma_json) as {
        sha256PdfFirmado?: string;
        s3KeyFirmado?: string | null;
        numeroOficial?: string;
      };
      const shaEsperado = typeof metaFirma.sha256PdfFirmado === 'string' ? metaFirma.sha256PdfFirmado : null;
      const s3KeyFirmado = typeof metaFirma.s3KeyFirmado === 'string' && metaFirma.s3KeyFirmado.trim() ? metaFirma.s3KeyFirmado.trim() : null;

      let pdfBytes: Buffer | null = null;
      if (s3KeyFirmado) {
        pdfBytes = await almacenCustodia.descargar(s3KeyFirmado);
      }
      if (!pdfBytes) {
        const memVigente =
          (await servicio.obtenerDocumentoFirmablePorId(`${documentoId}:pdf-vigente-firma`)) ??
          (await servicio.obtenerDocumentoFirmablePorId(`${documentoId}:firmado-pendiente`));
        if (memVigente) {
          pdfBytes = Buffer.from(memVigente.bytes);
        }
      }

      if (!pdfBytes) {
        throw new NotFoundError({
          message:
            'El PDF firmado de este registro previo no cuenta con copia en almacenamiento persistente MinIO/S3 (fue firmado antes de habilitar custodia S3 y la caché en memoria del proceso ya se reinició).',
        });
      }

      const shaReal = new HashIntegrityService().calculateFromBuffer(pdfBytes).sha256;
      if (shaEsperado && shaReal !== shaEsperado) {
        throw new AppError({
          status: 409,
          code: 'PDF_FIRMADO_INTEGRIDAD_FALLIDA',
          message: 'Integridad comprometida: el SHA-256 del PDF firmado recuperado no coincide con el evento WORM.',
        });
      }

      const nombreArchivo = `${(d.numero_oficial ?? metaFirma.numeroOficial ?? documentoId).replace(/[^A-Za-z0-9._-]/g, '_')}_firmado.pdf`;
      const descargar = req.query.descargar === '1' || req.query.descargar === 'true';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-SHA256', shaReal);
      res.setHeader('Content-Disposition', `${descargar ? 'attachment' : 'inline'}; filename="${nombreArchivo}"`);
      res.status(200).send(pdfBytes);
    } catch (error) {
      if (error instanceof AppError) return next(error);
      responderError(res, req, error);
    }
  });

  return router;
}

async function persistirPdfFirmadoEnS3(
  s3Key: string,
  bytes: Buffer,
): Promise<{ guardado: boolean; bucket: string | null; s3Key: string | null }> {
  try {
    const cfg = obtenerConfiguracionS3();
    if (!cfg.endpoint || !cfg.bucket || !cfg.accessKey || !cfg.secretKey) {
      return { guardado: false, bucket: null, s3Key: null };
    }
    const putUrl = generarUrlPresigned(s3Key, cfg, {
      metodo: 'PUT',
      contentType: 'application/pdf',
      expiraSegundos: 120,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(putUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body: new Uint8Array(bytes),
        signal: controller.signal,
      });
      if (!resp.ok) return { guardado: false, bucket: null, s3Key: null };
      return { guardado: true, bucket: cfg.bucket, s3Key };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { guardado: false, bucket: null, s3Key: null };
  }
}

async function descargarPdfFirmadoDeS3(s3Key: string): Promise<Buffer | null> {
  try {
    const cfg = obtenerConfiguracionS3();
    if (!cfg.endpoint || !cfg.bucket || !cfg.accessKey || !cfg.secretKey) return null;
    const getUrl = generarUrlPresigned(s3Key, cfg, { metodo: 'GET', expiraSegundos: 120 });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(getUrl, { method: 'GET', signal: controller.signal });
      if (!resp.ok) return null;
      return Buffer.from(await resp.arrayBuffer());
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

interface ResultadoSesionC24 {
  sesionId: string;
  documentoId: string;
  asunto?: string;
  estadoSesion: 'PENDIENTE' | 'PDF_FIRMADO_RECIBIDO' | 'CANCELADA_POR_TITULAR' | 'RECHAZADA_SERVIDOR';
  actualizadoEn: string;
  sha256PdfFirmado?: string;
  verificacionServidorOk?: boolean;
  detalle?: string;
  emisionBloqueadaSinValidacionDefinitiva: true;
}

const resultadosSesionC24 = new Map<string, { data: ResultadoSesionC24; expiraMs: number }>();

interface RegistroSesionActivaDoc {
  sesionId: string;
  token: string;
  servicio: ServicioFirmaService;
}
const sesionesActivasPorDocumento = new Map<string, Map<string, RegistroSesionActivaDoc>>();

function registrarSesionActivaDocumento(documentoId: string, reg: RegistroSesionActivaDoc): void {
  let mapa = sesionesActivasPorDocumento.get(documentoId);
  if (!mapa) {
    mapa = new Map();
    sesionesActivasPorDocumento.set(documentoId, mapa);
  }
  mapa.set(reg.sesionId, reg);
}

function quitarSesionActivaDocumento(documentoId: string, sesionId: string): void {
  const mapa = sesionesActivasPorDocumento.get(documentoId);
  if (!mapa) return;
  mapa.delete(sesionId);
  if (mapa.size === 0) sesionesActivasPorDocumento.delete(documentoId);
}

/**
 * Invalida y cancela de inmediato todas las sesiones de firma activas asociadas a un documento anulado,
 * impidiendo recepciones tardías y dejando trazabilidad WORM.
 */
export async function invalidarSesionesActivasPorDocumento(
  documentoId: string,
  motivo: string,
  pool?: Pool,
  actorId?: string,
): Promise<number> {
  const mapa = sesionesActivasPorDocumento.get(documentoId);
  let invalidadas = 0;

  if (mapa && mapa.size > 0) {
    for (const reg of mapa.values()) {
      try {
        await reg.servicio.cancelarSesion(reg.token, documentoId);
      } catch {
        // la sesión pudo expirar o consumirse justo antes
      }
      registrarResultadoSesionC24(reg.sesionId, {
        sesionId: reg.sesionId,
        documentoId,
        estadoSesion: 'RECHAZADA_SERVIDOR',
        actualizadoEn: new Date().toISOString(),
        detalle: `Sesión de firma invalidada por anulación del documento: ${motivo}`,
        emisionBloqueadaSinValidacionDefinitiva: true,
      });
      invalidadas += 1;
    }
    sesionesActivasPorDocumento.delete(documentoId);
  }

  // Marcar también cualquier resultado C2.4 aún pendiente en memoria para este documento
  for (const [sid, entry] of resultadosSesionC24.entries()) {
    if (entry.data.documentoId === documentoId && entry.data.estadoSesion === 'PENDIENTE') {
      resultadosSesionC24.set(sid, {
        ...entry,
        data: {
          ...entry.data,
          estadoSesion: 'RECHAZADA_SERVIDOR',
          actualizadoEn: new Date().toISOString(),
          detalle: `Sesión invalidada por anulación del documento: ${motivo}`,
        },
      });
    }
  }

  if (invalidadas > 0 && pool && actorId) {
    await pool.query(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, detalle, actor_id)
       VALUES ($1::uuid, 'SESION_FIRMA_INVALIDADA_POR_ANULACION', $2, $3::uuid)`,
      [
        documentoId,
        JSON.stringify({ sesionesInvalidadas: invalidadas, motivo }),
        actorId,
      ],
    );
  }

  return invalidadas;
}

function registrarResultadoSesionC24(sesionId: string, data: ResultadoSesionC24): void {
  const now = Date.now();
  for (const [k, v] of resultadosSesionC24) {
    if (v.expiraMs < now) resultadosSesionC24.delete(k);
  }
  resultadosSesionC24.set(sesionId, { data, expiraMs: now + 10 * 60 * 1000 });
}

function obtenerResultadoSesionC24(sesionId: string, documentoId: string): ResultadoSesionC24 | null {
  const entry = resultadosSesionC24.get(sesionId);
  if (!entry || entry.expiraMs < Date.now()) {
    resultadosSesionC24.delete(sesionId);
    return null;
  }
  return entry.data.documentoId === documentoId ? entry.data : null;
}

function resolverMotivoFirmaDinamico(
  doc:
    | {
        tipo_codigo?: string | null;
        creado_por: string | null;
        revisado_por: string | null;
        aprobado_por: string | null;
        preparacion_json: string | null;
      }
    | undefined,
  firmanteId: string,
): string {
  if (!doc) return 'Conformidad institucional';
  const tipoUpper = String(doc.tipo_codigo ?? '').trim().toUpperCase();
  if (typeof doc.preparacion_json === 'string' && doc.preparacion_json.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(doc.preparacion_json) as {
        firmantes?: Array<{
          usuarioId?: string;
          orden?: number;
          rol?: string;
          rolEsperado?: string;
          cargo?: string;
          areaCodigo?: string;
          motivo?: string;
        }>;
      };
      const entrada = Array.isArray(parsed.firmantes)
        ? parsed.firmantes.find((f) => f.usuarioId === firmanteId)
        : undefined;
      if (entrada) {
        if (typeof entrada.motivo === 'string' && entrada.motivo.trim().length > 0) {
          return entrada.motivo.trim();
        }
        const areaUpper = String(entrada.areaCodigo ?? '').trim().toUpperCase();
        const rolUpper = `${entrada.rol ?? ''} ${entrada.rolEsperado ?? ''} ${entrada.cargo ?? ''}`.toUpperCase();
        if (tipoUpper === 'CERTIFICADO_ESTUDIOS' || areaUpper.startsWith('COORD_')) {
          if (areaUpper.startsWith('COORD_') || rolUpper.includes('COORDINADOR')) {
            return 'Conformidad académica';
          }
          if (areaUpper === 'DG' || rolUpper.includes('DIRECTOR')) {
            return 'Aprobación del certificado académico';
          }
        }
        if (tipoUpper === 'CERTIFICADO_IDIOMAS') {
          if (areaUpper === 'DG' || rolUpper.includes('DIRECTOR')) {
            return 'Aprobación del certificado de idiomas';
          }
          return 'Conformidad académica de idiomas';
        }
        if (rolUpper.includes('APROB')) return 'Aprobación del documento';
        if (rolUpper.includes('REVIS') || rolUpper.includes('VISTO')) return 'Visto bueno / Revisión';
        if (rolUpper.includes('CONFORM')) return 'Conformidad del documento';
        if (areaUpper === 'DG' || rolUpper.includes('DIRECTOR')) return 'Aprobación institucional';
        if (typeof entrada.orden === 'number' && entrada.orden >= 2) {
          return 'Conformidad del documento';
        }
        if (doc.creado_por === firmanteId) return 'Autor del documento';
        if (doc.aprobado_por === firmanteId) return 'Aprobación del documento';
        return 'Conformidad institucional';
      }
    } catch {
      // usar inferencia por participación del documento
    }
  }
  if (doc.creado_por === firmanteId) return 'Autor del documento';
  if (doc.aprobado_por === firmanteId) return 'Aprobación del documento';
  if (doc.revisado_por === firmanteId) return 'Conformidad del documento';
  return 'Conformidad institucional';
}

export default crearFirmaRouter;
