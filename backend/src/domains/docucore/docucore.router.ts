import type { NextFunction, Request, Response } from 'express';
import express, { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  AppError,
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  obtenerAutorizacionCuenta,
  resolverIdentidad,
} from '../../core/auth/auth.guard.js';

import {
  asignarFoliacionContinua,
} from './foliacionAgn.service.js';

import {
  registrarCallbackRefirma,
  verificarFirmaWebhook,
} from './callbackRefirma.service.js';

import {
  crearVerificadorCvd,
} from './validadorCvd.controller.js';
import { invalidarSesionesActivasPorDocumento } from './firma.controller.js';

import {
  actualizarBorradorDocumento,
  anularDocumentoInstitucional,
  crearBorradorDocumento,
  descartarBorradorDocumento,
  detectarEsquemaM42,
  esCuentaTemporalFirmaDemo,
  generarPdfDocumentoPreparadoParaFirma,
  generarVistaPreviaDocumentoPdf,
  listarDocumentosElaborados,
  obtenerContextoAutomaticoDocumento,
  obtenerDirectorioOrganicoreDocumental,
  registrarFalloFirmaDocumento,
  reservarCorrelativoParaEmision,
  transicionarEstadoDocumento,
} from './documentosEditor.service.js';
import {
  activarVersionTecnicaPlantilla,
  crearPropuestaVersionPlantilla,
  descartarPropuestaPlantilla,
  editarVersionBorradorPlantilla,
  generarVistaPreviaVersionPlantillaPdf,
  listarPlantillasAdministrables,
  obtenerDetallePlantillaVersionada,
} from './plantillasAdmin.service.js';
import {
  aprobarDocumentoInstitucional,
  consultarBandejaDocumental,
  enviarDocumentoARevision,
  observarDocumentoInstitucional,
  obtenerHistorialDocumental,
  prepararDocumentoParaFirma,
} from './flujoDocumental.service.js';
import { listarPlantillasDocumentales } from './plantillasCatalogo.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import {
  cargarAdjuntoDocumento,
  descargarAdjuntoDocumento,
  listarAdjuntosDocumento,
  retirarAdjuntoBorrador,
  type AlmacenAdjuntosS3Adapter,
} from './documentoAdjuntos.service.js';
import {
  listarItemsSolicitudDocumento,
  reemplazarItemsSolicitudDocumento,
} from './documentoItems.service.js';
import {
  confirmarDocumentoOperativoParaEnvio,
  consultarDistribucionesDocumento,
  enviarComunicacionInstitucional,
  resolverActorComunicacionDesdeBd,
  verificarAccesoDocumentoOComunicacion,
} from './comunicacionEnvio.service.js';
import {
  confirmarRecepcionEntrega,
  listarBandejaEnviados,
  listarBandejaRecibidos,
  obtenerDetalleComunicacion,
  obtenerPdfDocumentoComunicacion,
  registrarLecturaEntrega,
} from './comunicacionRecepcion.service.js';
import {
  derivarComunicacionInstitucional,
  iniciarAtencionEntrega,
  obtenerContextoContinuidadParaEditor,
  responderInformacionComplementaria,
  solicitarInformacionComplementaria,
} from './comunicacionContinuidad.service.js';
import {
  cerrarConocimientoEntrega,
  cerrarComunicacionInstitucional,
  registrarAtencionEntrega,
  registrarConformidadSolicitante,
} from './comunicacionAtencionCierre.service.js';
import {
  obtenerTrazabilidadDocumentalExpediente,
} from './trazabilidadExpedienteDocumental.service.js';
import {
  asignarEntregaInterna,
  listarDocumentosDigitalizadosExpediente,
  observarYDevolverEntrega,
  revisarDocumentoDigitalizado,
  verificarSubsanacionEntrega,
} from './asignacionObservacionDigitalizacion.service.js';
import {
  esPersonalOperativoInstitucionalHabilitado,
  exigirAutorizacionComunicacion,
} from './autorizacionComunicacion.service.js';
import { CATEGORIAS_ADJUNTO_INSTITUCIONAL, type CategoriaAdjuntoInstitucional } from './comunicacion.types.js';

type RequestConRawBody = Request & {
  rawBody?: Buffer;
};

const foliacionSchema = z.object({
  documento_id: z.string().uuid(),
  total_folios: z.number().int().positive(),
});

const callbackSchema = z.object({
  documento_id: z.string().uuid(),
  sha256_firmado: z.string().regex(/^[a-fA-F0-9]{64}$/),
  firmante: z.string().trim().min(1),
  fecha_sello_tsa: z.string().datetime(),
  s3_bucket: z.string().trim().min(1),
  s3_key: z.string().trim().min(1),
});

export function crearRouterDocuCore(
  pool: Pool,
  opciones?: { almacenAdjuntos?: AlmacenAdjuntosS3Adapter },
): Router {
  const router = Router();

  router.post(
    '/v1/expedientes/:id/foliar-documento',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const idParam = req.params.id;
        if (Array.isArray(idParam)) {
          throw new ValidationError({
            invalidParams: [{ name: 'id', reason: 'El ID de expediente no puede ser un arreglo.' }],
          });
        }
        if (!idParam || typeof idParam !== 'string' || !idParam.trim()) {
          throw new ValidationError({
            invalidParams: [{ name: 'id', reason: 'El ID de expediente es obligatorio.' }],
          });
        }

        const datos = foliacionSchema.parse(req.body);

        const identidad = resolverIdentidad(req);
        if (!z.string().uuid().safeParse(identidad.idUsuario).success) {
          throw new UnauthorizedError({ detail: 'Identificador de usuario no válido.' });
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
            message: 'El contexto activo ha sido revocado o no se encuentra vigente. Debe seleccionar un contexto vigente.',
          });
        }
        if (
          (identidad.contextoId && identidad.contextoId === identidad.idUsuario) ||
          identidad.roles.includes('PERSONAL') ||
          autorizacion.roles.includes('PERSONAL') ||
          autorizacion.requiereSeleccionContexto
        ) {
          throw new ForbiddenError({
            detail: 'Debe operar bajo un contexto institucional vigente habilitado (no PERSONAL ni pendiente de selección) para foliar documentos.',
          });
        }
        if (autorizacion.roles.includes('ADMINISTRADOR') || autorizacion.roles.includes('ESTUDIANTE') || autorizacion.roles.includes('CIUDADANO')) {
          throw new ForbiddenError({
            detail: 'El rol actual no tiene facultades operativas para foliar documentos institucionales.',
          });
        }

        const esDirectorInstitucional =
          autorizacion.roles.includes('DIRECTOR') ||
          autorizacion.permisos.some(
            (p) => p.codigo === 'FIRMA_FIRMAR' && p.ambito === 'GLOBAL' && p.areaId === null,
          );

        if (!esDirectorInstitucional) {
          const permisosFoliar = autorizacion.permisos.filter(
            (p) => p.codigo === 'EXPEDIENTE_DERIVAR' || p.codigo === 'EXPEDIENTE_RESOLVER',
          );
          const rolesOperativos = autorizacion.roles.some((r) =>
            ['SECRETARIO', 'MESA_PARTES'].includes(r),
          );

          if (!rolesOperativos && permisosFoliar.length === 0) {
            throw new ForbiddenError({
              detail: 'El usuario no dispone de facultades para foliar documentos en este expediente.',
            });
          }

          const tieneGlobal = permisosFoliar.some((p) => p.ambito === 'GLOBAL' && p.areaId === null);
          if (!tieneGlobal && z.string().uuid().safeParse(idParam.trim()).success) {
            const areasUsuario = permisosFoliar
              .filter((p) => p.ambito === 'AREA' && p.areaId !== null)
              .map((p) => p.areaId);

            if (autorizacion.unidadOrganicaId) {
              areasUsuario.push(autorizacion.unidadOrganicaId);
            }

            if (areasUsuario.length > 0) {
              const acceso = await pool.query<{ autorizado: boolean }>(
                `SELECT EXISTS (
                   SELECT 1 FROM sigd_tra.expediente e
                   LEFT JOIN sigd_rut.estado_actual_expediente a USING (expediente_id)
                   LEFT JOIN (
                     SELECT DISTINCT ON (expediente_id)
                            expediente_id, canal_ingreso, anulado
                       FROM sigd_tra.asiento_registro
                      WHERE anulado = FALSE
                      ORDER BY expediente_id, numero_registro ASC
                   ) ar ON ar.expediente_id = e.expediente_id
                  WHERE e.expediente_id = $1::uuid
                    AND (
                      CASE
                        WHEN a.expediente_id IS NOT NULL THEN NULLIF(a.area_actual_id, '')
                        WHEN ar.canal_ingreso IN ('MESA_PRESENCIAL', 'MESA_VIRTUAL') AND (ar.anulado IS FALSE OR ar.anulado IS NULL)
                          THEN (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP')
                        ELSE NULL
                      END
                    ) = ANY($2::text[])
                 ) AS autorizado`,
                [idParam.trim(), areasUsuario],
              );
              if (!acceso.rows[0]?.autorizado) {
                throw new ForbiddenError({
                  detail: 'El usuario no tiene competencia en el área del expediente para foliar.',
                });
              }
            }
          }
        }

        if (z.string().uuid().safeParse(idParam.trim()).success) {
          await exigirNoAutoActuacionSobreExpedientePropio(pool, identidad.idUsuario, idParam.trim(), 'foliar documentos en');
        }

        const cliente = await pool.connect();
        try {
          await cliente.query('BEGIN');

          const foliacion = await asignarFoliacionContinua(
            cliente,
            idParam.trim(),
            datos.documento_id,
            datos.total_folios,
          );

          await cliente.query('COMMIT');

          return res.status(201).json(foliacion);
        } catch (error) {
          await cliente.query('ROLLBACK');
          throw error;
        } finally {
          cliente.release();
        }
      } catch (error) {
        return next(error);
      }
    },
  );

  router.post(
    '/v1/firma/callback-refirma',
    async (
      req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      try {
        const rawReq = req as RequestConRawBody;
        if (!rawReq.rawBody) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'rawBody',
                reason: 'No se recibió el cuerpo original para validar el callback.',
              },
            ],
          });
        }

        const secretoWebhook = process.env.REFIRMA_WEBHOOK_SECRET;
        if (!secretoWebhook || secretoWebhook.trim() === '') {
          throw new ForbiddenError({
            detail: 'El servicio de firma no está configurado para recibir callbacks (falta REFIRMA_WEBHOOK_SECRET).',
          });
        }

        verificarFirmaWebhook(
          rawReq.rawBody,
          req.get('x-refirma-signature') ?? undefined,
          secretoWebhook,
          req.get('x-refirma-timestamp') ?? undefined,
        );

        const datos = callbackSchema.parse(req.body);

        const cliente = await pool.connect();
        try {
          await cliente.query('BEGIN');

          const cvd = await registrarCallbackRefirma(cliente, datos);

          await cliente.query('COMMIT');

          return res.status(200).json({
            estado: 'FIRMADO_DIGITALMENTE',
            cvd,
          });
        } catch (error) {
          await cliente.query('ROLLBACK');
          throw error;
        } finally {
          cliente.release();
        }
      } catch (error) {
        return next(error);
      }
    },
  );

  router.get(
    '/v1/validador-cvd/verificar/:cvd',
    crearVerificadorCvd(pool),
  );

  type OperacionDocumental = 'LECTURA' | 'CREAR' | 'EDITAR' | 'RESERVAR' | 'FALLO_FIRMA' | 'ANULAR' | 'PLANTILLAS_ADMIN';

  async function exigirOperadorDocumental(req: Request, operacion: OperacionDocumental = 'LECTURA') {
    const identidad = resolverIdentidad(req);
    if (!z.string().uuid().safeParse(identidad.idUsuario).success) {
      throw new UnauthorizedError({ detail: 'Identificador de usuario no válido.' });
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
      throw new ForbiddenError({ detail: 'Seleccione un contexto operativo vigente para redactar documentos institucionales.' });
    }
    const rolesOperativosDoc = [
      'DIRECTOR',
      'JEFE_UNIDAD_ACADEMICA',
      'COORDINADOR_AREA',
      'SECRETARIO',
      'MESA_PARTES',
      'TESORERO',
      'DOCENTE',
    ];
    let tieneAsignacionOperativaVigente = false;
    try {
      const asigCheck = await pool.query<{ ok: boolean }>(
        `SELECT (
           EXISTS (
             SELECT 1 FROM sigd_org.asignacion_personal ap
              WHERE ap.id_usuario = $1::uuid
                AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
           ) OR EXISTS (
             SELECT 1 FROM sigd_org.usuario_capacidad uc
             JOIN sigd_org.capacidad_sistema cs ON cs.id_capacidad = uc.id_capacidad
            WHERE uc.id_usuario = $1::uuid
              AND cs.codigo = 'GESTOR_APOYO_AREA'
              AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > NOW())
           )
         ) AS ok`,
        [identidad.idUsuario],
      );
      tieneAsignacionOperativaVigente = Boolean(asigCheck.rows[0]?.ok);
    } catch {
      tieneAsignacionOperativaVigente = false;
    }

    const esAdminTecnico = autorizacion.roles.some((r) => ['ADMINISTRADOR', 'SUPER_ADMIN'].includes(r));
    const esLecturaOAdminPlantillas = operacion === 'LECTURA' || operacion === 'PLANTILLAS_ADMIN';
    const esOperadorDoc =
      tieneAsignacionOperativaVigente ||
      autorizacion.roles.some((r) => rolesOperativosDoc.includes(r)) ||
      autorizacion.permisos.some((p) =>
        [
          'EXPEDIENTE_RESOLVER',
          'EXPEDIENTE_DERIVAR',
          'FIRMA_FIRMAR',
          'DOCUMENTO_EDITAR',
          'RESOLUCION_EMITIR',
          'DOCUMENTO_ANULAR',
          'COMUNICACION_AUDITAR',
          'COMUNICACION_SUPERVISAR',
        ].includes(p.codigo),
      );
    if (
      autorizacion.roles.includes('CIUDADANO') ||
      autorizacion.roles.includes('ESTUDIANTE') ||
      (!esOperadorDoc && !(esAdminTecnico && esLecturaOAdminPlantillas)) ||
      (esAdminTecnico && !esLecturaOAdminPlantillas && !esOperadorDoc)
    ) {
      throw new ForbiddenError({ detail: 'Acceso restringido a personal operativo con competencia en gestión documentaria.' });
    }

    const tienePermiso = (codigos: readonly string[], soloGlobal = false) =>
      autorizacion.permisos.some(
        (p) => codigos.includes(p.codigo) && (!soloGlobal || (p.ambito === 'GLOBAL' && p.areaId === null)),
      );
    const esDirector = autorizacion.roles.includes('DIRECTOR');

    if (operacion === 'CREAR' || operacion === 'EDITAR') {
      const habilitadoCrearOperativo =
        tieneAsignacionOperativaVigente ||
        autorizacion.roles.some((r) => ['TESORERO', 'DOCENTE'].includes(r));
      if (
        !esDirector &&
        !habilitadoCrearOperativo &&
        !tienePermiso(['EXPEDIENTE_RESOLVER', 'EXPEDIENTE_DERIVAR', 'DOCUMENTO_EDITAR', 'RESOLUCION_EMITIR'])
      ) {
        throw new ForbiddenError({
          detail: 'La facultad actual no habilita la creación o edición de borradores institucionales.',
        });
      }
    } else if (operacion === 'RESERVAR') {
      if (!esDirector && !tienePermiso(['EXPEDIENTE_RESOLVER', 'RESOLUCION_EMITIR'])) {
        throw new ForbiddenError({
          detail: 'Se requiere facultad expresa de resolución o emisión para reservar correlativos oficiales.',
        });
      }
    } else if (operacion === 'FALLO_FIRMA') {
      if (!esDirector && !tienePermiso(['FIRMA_FIRMAR', 'EXPEDIENTE_RESOLVER', 'RESOLUCION_EMITIR'])) {
        throw new ForbiddenError({
          detail: 'No cuenta con facultad para registrar fallos de firma documental.',
        });
      }
    } else if (operacion === 'ANULAR') {
      if (!esDirector && !tienePermiso(['EXPEDIENTE_RESOLVER', 'DOCUMENTO_ANULAR'])) {
        throw new ForbiddenError({
          detail: 'Se requiere facultad expresa de anulación o resolución para anular documentos institucionales.',
        });
      }
    }

    let usuarioCuenta: string | null = null;
    try {
      const uRes = await pool.query<{ usuario: string }>(
        `SELECT usuario FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1`,
        [identidad.idUsuario],
      );
      usuarioCuenta = uRes.rows[0]?.usuario ?? null;
    } catch {
      usuarioCuenta = null;
    }
    const soloSinteticosDemo = esCuentaTemporalFirmaDemo(usuarioCuenta);

    const accesoGlobalLectura =
      !soloSinteticosDemo &&
      (esDirector || esAdminTecnico || tienePermiso(['EXPEDIENTE_LEER', 'EXPEDIENTE_RESOLVER', 'FIRMA_FIRMAR'], true));
    const accesoGlobalEdicionBorrador =
      !soloSinteticosDemo && (esDirector || tienePermiso(['DOCUMENTO_EDITAR'], true));
    const accesoGlobalReserva =
      !soloSinteticosDemo && (esDirector || tienePermiso(['RESOLUCION_EMITIR'], true));
    const accesoGlobalFalloFirma =
      !soloSinteticosDemo && (esDirector || tienePermiso(['FIRMA_FIRMAR'], true));
    const accesoGlobalAnulacion =
      !soloSinteticosDemo && (esDirector || tienePermiso(['DOCUMENTO_ANULAR'], true));

    const puedeRevisar =
      esDirector ||
      (!esAdminTecnico && (
        autorizacion.roles.some((r) => ['JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA', 'SECRETARIO'].includes(r)) ||
        tienePermiso(['EXPEDIENTE_RESOLVER', 'DOCUMENTO_EDITAR'])
      ));
    const puedeAprobar =
      esDirector ||
      (!esAdminTecnico && (
        autorizacion.roles.some((r) => ['JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA', 'SECRETARIO'].includes(r)) ||
        tienePermiso(['EXPEDIENTE_RESOLVER', 'RESOLUCION_EMITIR'])
      ));
    const puedePrepararFirma =
      esDirector ||
      (!esAdminTecnico && tienePermiso(['EXPEDIENTE_RESOLVER', 'RESOLUCION_EMITIR', 'FIRMA_FIRMAR']));
    const puedeFirmar =
      esDirector ||
      (!esAdminTecnico && (
        autorizacion.roles.some((r) => ['SECRETARIO', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA'].includes(r)) ||
        tienePermiso(['FIRMA_FIRMAR'])
      ));
    const puedeAnular =
      esDirector ||
      (!esAdminTecnico && tienePermiso(['EXPEDIENTE_RESOLVER', 'DOCUMENTO_ANULAR']));
    const puedeAdministrarPlantillas =
      esDirector ||
      esAdminTecnico ||
      autorizacion.roles.some((r) => ['SECRETARIO', 'JEFE_UNIDAD_ACADEMICA'].includes(r)) ||
      tienePermiso(['RESOLUCION_EMITIR']);

    let areaCodigo: string | null = null;
    if (autorizacion.unidadOrganicaId) {
      try {
        const aRes = await pool.query<{ codigo: string }>(
          `SELECT codigo FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`,
          [autorizacion.unidadOrganicaId],
        );
        areaCodigo = aRes.rows[0]?.codigo ?? null;
      } catch {
        areaCodigo = null;
      }
    }

    return {
      usuarioId: identidad.idUsuario,
      usuarioCuenta,
      esDirector,
      soloSinteticosDemo,
      roles: autorizacion.roles,
      permisos: autorizacion.permisos.map((p) => p.codigo),
      areaCodigo,
      accesoGlobal: accesoGlobalLectura,
      accesoGlobalLectura,
      accesoGlobalEdicionBorrador,
      accesoGlobalReserva,
      accesoGlobalFalloFirma,
      accesoGlobalAnulacion,
      puedeRevisar,
      puedeAprobar,
      puedePrepararFirma,
      puedeFirmar,
      puedeAnular,
      puedeAdministrarPlantillas,
    };
  }

  router.get('/v1/docucore/plantillas', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'LECTURA');
      const refExp = typeof req.query.expediente === 'string' ? req.query.expediente : null;
      const [esquemaM42, contexto] = await Promise.all([
        detectarEsquemaM42(pool),
        obtenerContextoAutomaticoDocumento(pool, actor.usuarioId, refExp),
      ]);
      res.json({
        catalogoExtensible: true,
        limiteTipos: null,
        esquemaM42Disponible: esquemaM42.disponible,
        plantillas: listarPlantillasDocumentales(),
        contextoAutomatico: contexto,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/v1/docucore/organicore-directorio', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'LECTURA');
      const directorio = await obtenerDirectorioOrganicoreDocumental(pool, actor.usuarioId);
      res.json(directorio);
    } catch (error) {
      next(error);
    }
  });

  router.get('/v1/docucore/documentos', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'LECTURA');
      res.json(
        await listarDocumentosElaborados(pool, actor.usuarioId, actor.accesoGlobalLectura, {
          areaCodigo: actor.areaCodigo,
          esDirector: actor.esDirector,
          soloSinteticosDemo: actor.soloSinteticosDemo,
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/documentos/vista-previa', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'LECTURA');
      const generado = await generarVistaPreviaDocumentoPdf(pool, req.body, actor.usuarioId, {
        esBorrador: true,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="Borrador_${generado.plantilla.codigo}.pdf"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-SIGD-Documento-Estado', 'BORRADOR_SIN_VALIDEZ_OFICIAL');
      res.setHeader('X-Content-SHA256', generado.sha256);
      res.setHeader('Content-Length', generado.bytes.length);
      res.end(generado.bytes);
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/documentos/borradores', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'CREAR');
      const creado = await crearBorradorDocumento(pool, req.body, actor.usuarioId, {
        accesoGlobal: actor.accesoGlobalEdicionBorrador,
      });
      res.status(201).json(creado);
    } catch (error) {
      next(error);
    }
  });

  router.patch('/v1/docucore/documentos/borradores/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'EDITAR');
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const actualizado = await actualizarBorradorDocumento(pool, docId, req.body, actor.usuarioId, {
        accesoGlobal: actor.accesoGlobalEdicionBorrador,
      });
      res.json(actualizado);
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/documentos/borradores/:id/descartar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'EDITAR');
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo : '';
      const descartado = await descartarBorradorDocumento(pool, docId, motivo, actor.usuarioId, {
        accesoGlobal: false,
      });
      res.json(descartado);
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/documentos/borradores/:id/emitir-reserva', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'RESERVAR');
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const reservado = await reservarCorrelativoParaEmision(pool, docId, req.body, actor.usuarioId, {
        accesoGlobal: actor.accesoGlobalReserva,
      });
      res.json(reservado);
    } catch (error) {
      next(error);
    }
  });

  router.get('/v1/docucore/documentos/:id/pdf-preparado-firma', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req);
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const preparado = await generarPdfDocumentoPreparadoParaFirma(pool, docId, actor.usuarioId, {
        accesoGlobal: actor.accesoGlobalReserva || actor.accesoGlobalLectura,
        areaCodigo: actor.areaCodigo,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${preparado.numeroOficial}.pdf"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-SIGD-Numero-Oficial', preparado.numeroOficial);
      res.setHeader('X-Content-SHA256', preparado.sha256);
      res.setHeader('Content-Length', preparado.bytes.length);
      res.end(preparado.bytes);
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/documentos/:id/fallo-firma', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'FALLO_FIRMA');
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo : '';
      res.json(
        await registrarFalloFirmaDocumento(pool, docId, motivo, actor.usuarioId, {
          accesoGlobal: actor.accesoGlobalFalloFirma,
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/documentos/:id/transicion', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'RESERVAR');
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json(
        await transicionarEstadoDocumento(pool, docId, req.body, actor.usuarioId, {
          accesoGlobal: actor.accesoGlobalReserva,
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/documentos/:id/anular', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'ANULAR');
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo : '';
      const anulado = await anularDocumentoInstitucional(pool, docId, motivo, actor.usuarioId, {
        accesoGlobal: actor.accesoGlobalAnulacion,
        areaCodigo: actor.areaCodigo,
      });
      const sesionesFirmaInvalidadas = await invalidarSesionesActivasPorDocumento(
        docId,
        motivo.trim(),
        pool,
        actor.usuarioId,
      );
      res.json({
        ...anulado,
        sesionesFirmaInvalidadas,
      });
    } catch (error) {
      next(error);
    }
  });

  // --- B6: Bandeja documental con filtros, búsqueda, paginación y contadores autorizados ---
  router.get('/v1/docucore/bandeja', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'LECTURA');
      const resultado = await consultarBandejaDocumental(pool, req.query, actor.usuarioId, {
        accesoGlobal: actor.accesoGlobalLectura,
        areaCodigo: actor.areaCodigo,
        roles: actor.roles,
        permisos: actor.permisos,
        puedeRevisar: actor.puedeRevisar,
        puedeAprobar: actor.puedeAprobar,
        puedePrepararFirma: actor.puedePrepararFirma,
        puedeFirmar: actor.puedeFirmar,
        puedeAnular: actor.puedeAnular,
        accesoGlobalAnulacion: actor.accesoGlobalAnulacion,
        soloSinteticosDemo: actor.soloSinteticosDemo,
      });
      res.json(resultado);
    } catch (error) {
      next(error);
    }
  });

  // --- B4: Revisión, observación, aprobación e historial WORM ---
  router.post('/v1/docucore/documentos/:id/enviar-revision', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'EDITAR');
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json(
        await enviarDocumentoARevision(pool, docId, req.body, actor.usuarioId, {
          accesoGlobal: actor.accesoGlobalEdicionBorrador,
          areaCodigo: actor.areaCodigo,
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/documentos/:id/observar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'LECTURA');
      if (!actor.puedeRevisar) {
        throw new ForbiddenError({ detail: 'No cuenta con facultad para revisar u observar documentos institucionales.' });
      }
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json(await observarDocumentoInstitucional(pool, docId, req.body, actor.usuarioId));
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/documentos/:id/aprobar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'LECTURA');
      if (!actor.puedeAprobar) {
        throw new ForbiddenError({ detail: 'No cuenta con autoridad competente para aprobar documentos institucionales.' });
      }
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json(await aprobarDocumentoInstitucional(pool, docId, req.body, actor.usuarioId));
    } catch (error) {
      next(error);
    }
  });

  router.get('/v1/docucore/documentos/:id/historial', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'LECTURA');
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json(
        await obtenerHistorialDocumental(pool, docId, actor.usuarioId, {
          accesoGlobal: actor.accesoGlobalLectura,
          areaCodigo: actor.areaCodigo,
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  // --- B8: Preparación integral para firma digital (correlativo + PDF pre-firma + SHA-256 + firmantes) ---
  router.post('/v1/docucore/documentos/:id/preparar-firma', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'RESERVAR');
      const docId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json(
        await prepararDocumentoParaFirma(pool, docId, req.body, actor.usuarioId, {
          accesoGlobal: actor.accesoGlobalReserva,
          areaCodigo: actor.areaCodigo,
          soloSinteticosDemo: actor.soloSinteticosDemo,
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  // --- B7: Administración y versionado de plantillas documentales (siempre es_oficial = FALSE en DEMO) ---
  router.get('/v1/docucore/plantillas-admin', async (req: Request, res: Response, next: NextFunction) => {
    try {
      await exigirOperadorDocumental(req, 'LECTURA');
      res.json({ plantillas: await listarPlantillasAdministrables(pool) });
    } catch (error) {
      next(error);
    }
  });

  router.get('/v1/docucore/plantillas/:codigo/versiones', async (req: Request, res: Response, next: NextFunction) => {
    try {
      await exigirOperadorDocumental(req, 'LECTURA');
      const codigo = Array.isArray(req.params.codigo) ? req.params.codigo[0] : req.params.codigo;
      res.json(await obtenerDetallePlantillaVersionada(pool, codigo));
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/plantillas/:codigo/versiones', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'PLANTILLAS_ADMIN');
      if (!actor.puedeAdministrarPlantillas) {
        throw new ForbiddenError({ detail: 'No cuenta con facultad para proponer nuevas versiones de plantillas institucionales.' });
      }
      const codigo = Array.isArray(req.params.codigo) ? req.params.codigo[0] : req.params.codigo;
      res.status(201).json(await crearPropuestaVersionPlantilla(pool, codigo, req.body, actor.usuarioId));
    } catch (error) {
      next(error);
    }
  });

  router.patch('/v1/docucore/plantillas/:codigo/versiones/:version', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'PLANTILLAS_ADMIN');
      if (!actor.puedeAdministrarPlantillas) {
        throw new ForbiddenError({ detail: 'No cuenta con facultad para editar propuestas de plantillas.' });
      }
      const codigo = Array.isArray(req.params.codigo) ? req.params.codigo[0] : req.params.codigo;
      const versionNum = Number(Array.isArray(req.params.version) ? req.params.version[0] : req.params.version);
      res.json(await editarVersionBorradorPlantilla(pool, codigo, versionNum, req.body));
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/plantillas/:codigo/versiones/:version/activar-tecnica', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'PLANTILLAS_ADMIN');
      if (!actor.puedeAdministrarPlantillas) {
        throw new ForbiddenError({ detail: 'No cuenta con facultad para activar versiones técnicas de plantillas.' });
      }
      const codigo = Array.isArray(req.params.codigo) ? req.params.codigo[0] : req.params.codigo;
      const versionNum = Number(Array.isArray(req.params.version) ? req.params.version[0] : req.params.version);
      res.json(await activarVersionTecnicaPlantilla(pool, codigo, versionNum));
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/plantillas/:codigo/versiones/:version/descartar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'PLANTILLAS_ADMIN');
      if (!actor.puedeAdministrarPlantillas) {
        throw new ForbiddenError({ detail: 'No cuenta con facultad para descartar propuestas de plantillas.' });
      }
      const codigo = Array.isArray(req.params.codigo) ? req.params.codigo[0] : req.params.codigo;
      const versionNum = Number(Array.isArray(req.params.version) ? req.params.version[0] : req.params.version);
      res.json(await descartarPropuestaPlantilla(pool, codigo, versionNum));
    } catch (error) {
      next(error);
    }
  });

  router.post('/v1/docucore/plantillas/:codigo/versiones/:version/vista-previa', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await exigirOperadorDocumental(req, 'LECTURA');
      const codigo = Array.isArray(req.params.codigo) ? req.params.codigo[0] : req.params.codigo;
      const versionNum = Number(Array.isArray(req.params.version) ? req.params.version[0] : req.params.version);
      const gen = await generarVistaPreviaVersionPlantillaPdf(pool, codigo, versionNum, actor.usuarioId);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="Plantilla_${gen.codigo}_v${gen.version}.pdf"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-SHA256', gen.sha256);
      res.setHeader('Content-Length', gen.bytes.length);
      res.end(gen.bytes);
    } catch (error) {
      next(error);
    }
  });

  // ============================================================================
  // IMP-05 Etapa 5C: Destinatarios disponibles, ítems, adjuntos binarios MinIO,
  // confirmación operativa autenticada y envío institucional atómico/idempotente
  // ============================================================================
  async function exigirActorComunicacion(req: Request) {
    const identidad = resolverIdentidad(req);
    if (!z.string().uuid().safeParse(identidad.idUsuario).success) {
      throw new UnauthorizedError({ detail: 'Identificador de usuario no válido.' });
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
    const contextoEsPersonal = Boolean(
      (identidad.contextoId && identidad.contextoId === identidad.idUsuario) ||
        autorizacion.roles.includes('PERSONAL') ||
        identidad.roles.includes('PERSONAL'),
    );
    const resuelto = await resolverActorComunicacionDesdeBd(pool, {
      usuarioId: identidad.idUsuario,
      contextoId: identidad.contextoId ?? null,
      contextoEsPersonal,
      contextoRevocado: Boolean(autorizacion.contextoRevocado),
      requiereSeleccionContexto: Boolean(autorizacion.requiereSeleccionContexto),
      roles: autorizacion.roles,
      permisos: autorizacion.permisos,
      unidadOrganicaId: autorizacion.unidadOrganicaId ?? null,
    });
    if (
      resuelto.actor.contextoEsPersonal ||
      resuelto.actor.requiereSeleccionContexto ||
      !esPersonalOperativoInstitucionalHabilitado(resuelto.actor)
    ) {
      throw new ForbiddenError({
        detail: 'Seleccione un contexto institucional operativo vigente para gestionar comunicaciones.',
      });
    }
    return resuelto;
  }

  router.get('/v1/docucore/destinatarios-disponibles', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorRes = await exigirActorComunicacion(req);
      const directorio = await obtenerDirectorioOrganicoreDocumental(pool, actorRes.actor.usuarioId);
      res.json({
        dependencias: directorio.areas,
        personalOperativo: directorio.personalOperativo,
        coordinacionesPrograma: directorio.coordinacionesPrograma,
        remitenteActual: {
          usuarioId: actorRes.actor.usuarioId,
          nombre: actorRes.nombreCompleto,
          cargo: actorRes.actor.cargoNombre,
          areaId: actorRes.actor.areaActivaId,
          areaCodigo: actorRes.actor.areaActivaCodigo,
          areaNombre: actorRes.areaNombre,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/v1/docucore/documentos/:id/items', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorRes = await exigirActorComunicacion(req);
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const doc = await verificarAccesoDocumentoOComunicacion(pool, id, actorRes.actor, 'RECIBIR');
      const items = await listarItemsSolicitudDocumento(pool, doc.documentoId, doc.version);
      res.json({ documentoId: doc.documentoId, versionDocumento: doc.version, items });
    } catch (error) {
      next(error);
    }
  });

  router.put('/v1/docucore/documentos/:id/items', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorRes = await exigirActorComunicacion(req);
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const doc = await verificarAccesoDocumentoOComunicacion(pool, id, actorRes.actor, 'RECIBIR');
      exigirAutorizacionComunicacion(actorRes.actor, 'ELABORAR', {
        tipoCodigo: doc.tipoCodigo,
        areaEmisoraId: doc.areaEmisoraId,
        creadoPorUsuarioId: doc.creadoPor,
      });
      const cuerpo = (req.body ?? {}) as { items?: unknown };
      const items = await reemplazarItemsSolicitudDocumento(pool, doc.documentoId, cuerpo.items ?? req.body);
      res.json({ documentoId: doc.documentoId, versionDocumento: doc.version, items });
    } catch (error) {
      next(error);
    }
  });

  router.get('/v1/docucore/documentos/:id/adjuntos', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorRes = await exigirActorComunicacion(req);
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const doc = await verificarAccesoDocumentoOComunicacion(pool, id, actorRes.actor, 'DESCARGAR_ANEXO');
      const adjuntos = await listarAdjuntosDocumento(pool, doc.documentoId, doc.version);
      res.json({ documentoId: doc.documentoId, versionDocumento: doc.version, adjuntos });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/v1/docucore/documentos/:id/adjuntos',
    express.json({ limit: '36mb' }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const doc = await verificarAccesoDocumentoOComunicacion(pool, id, actorRes.actor, 'RECIBIR');
        exigirAutorizacionComunicacion(actorRes.actor, 'ELABORAR', {
          tipoCodigo: doc.tipoCodigo,
          areaEmisoraId: doc.areaEmisoraId,
          creadoPorUsuarioId: doc.creadoPor,
        });

        const schemaSubida = z
          .object({
            nombreOriginal: z.string().trim().min(1).max(260),
            mimeType: z.string().trim().max(120).optional().nullable(),
            contenidoBase64: z.string().min(1),
            categoriaAdjunto: z.enum(CATEGORIAS_ADJUNTO_INSTITUCIONAL).optional(),
            descripcion: z.string().trim().max(300).optional().nullable(),
          })
          .strict();
        const body = schemaSubida.parse(req.body);
        const base64Limpio = body.contenidoBase64.replace(/^data:[^;]+;base64,/i, '').trim();
        const bytes = Buffer.from(base64Limpio, 'base64');

        const adjunto = await cargarAdjuntoDocumento(
          pool,
          {
            documentoId: doc.documentoId,
            actorId: actorRes.actor.usuarioId,
            nombreOriginal: body.nombreOriginal,
            mimeDeclarado: body.mimeType,
            bytes,
            categoriaAdjunto: body.categoriaAdjunto as CategoriaAdjuntoInstitucional | undefined,
            descripcion: body.descripcion,
          },
          opciones?.almacenAdjuntos,
        );
        res.status(201).json(adjunto);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/v1/docucore/documentos/:id/adjuntos/:adjuntoId/descargar',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const adjuntoId = Array.isArray(req.params.adjuntoId) ? req.params.adjuntoId[0] : req.params.adjuntoId;
        if (!z.string().uuid().safeParse(adjuntoId).success) {
          throw new ValidationError({ invalidParams: [{ name: 'adjuntoId', reason: 'UUID inválido.' }] });
        }
        await verificarAccesoDocumentoOComunicacion(pool, id, actorRes.actor, 'DESCARGAR_ANEXO');
        const archivo = await descargarAdjuntoDocumento(
          pool,
          { documentoId: id, adjuntoId },
          opciones?.almacenAdjuntos,
        );
        const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
        res.setHeader('Content-Type', archivo.mimeType);
        res.setHeader('Content-Disposition', `${disposition}; filename="${archivo.nombreOriginal.replace(/"/g, '')}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-SHA256', archivo.sha256);
        res.setHeader('Content-Length', archivo.bytes.length);
        res.end(archivo.bytes);
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    '/v1/docucore/documentos/:id/adjuntos/:adjuntoId',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const adjuntoId = Array.isArray(req.params.adjuntoId) ? req.params.adjuntoId[0] : req.params.adjuntoId;
        if (!z.string().uuid().safeParse(adjuntoId).success) {
          throw new ValidationError({ invalidParams: [{ name: 'adjuntoId', reason: 'UUID inválido.' }] });
        }
        const doc = await verificarAccesoDocumentoOComunicacion(pool, id, actorRes.actor, 'RECIBIR');
        exigirAutorizacionComunicacion(actorRes.actor, 'ELABORAR', {
          tipoCodigo: doc.tipoCodigo,
          areaEmisoraId: doc.areaEmisoraId,
          creadoPorUsuarioId: doc.creadoPor,
        });
        res.json(
          await retirarAdjuntoBorrador(pool, {
            documentoId: doc.documentoId,
            adjuntoId,
            actorId: actorRes.actor.usuarioId,
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/documentos/:id/confirmar-operativo',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const resultado = await confirmarDocumentoOperativoParaEnvio(
          pool,
          id,
          req.body,
          actorRes,
          opciones?.almacenAdjuntos,
        );
        res.json(resultado);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post('/v1/docucore/documentos/:id/enviar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorRes = await exigirActorComunicacion(req);
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const distribucion = await enviarComunicacionInstitucional(pool, id, req.body, actorRes);
      res.status(distribucion.reutilizadoPorIdempotencia ? 200 : 201).json(distribucion);
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/v1/docucore/documentos/:id/comunicaciones',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const comunicaciones = await consultarDistribucionesDocumento(pool, id, actorRes);
        res.json({ documentoId: id, total: comunicaciones.length, comunicaciones });
      } catch (error) {
        next(error);
      }
    },
  );

  // ============================================================================
  // IMP-05 Etapa 5D: Bandejas reales Recibidos/Enviados, lectura, confirmación de
  // recepción inmutable WORM y descarga segura de PDF para destinatarios
  // ============================================================================
  router.get('/v1/docucore/comunicaciones/recibidos', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorRes = await exigirActorComunicacion(req);
      res.json(await listarBandejaRecibidos(pool, req.query, actorRes));
    } catch (error) {
      next(error);
    }
  });

  router.get('/v1/docucore/comunicaciones/enviados', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorRes = await exigirActorComunicacion(req);
      res.json(await listarBandejaEnviados(pool, req.query, actorRes));
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/v1/docucore/comunicaciones/:comunicacionId/detalle',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const comunicacionId = Array.isArray(req.params.comunicacionId)
          ? req.params.comunicacionId[0]
          : req.params.comunicacionId;
        res.json(await obtenerDetalleComunicacion(pool, comunicacionId, actorRes));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/leer',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        res.json(await registrarLecturaEntrega(pool, entregaId, actorRes));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/confirmar-recepcion',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        res.json(await confirmarRecepcionEntrega(pool, entregaId, req.body, actorRes));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get('/v1/docucore/documentos/:id/pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorRes = await exigirActorComunicacion(req);
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const pdf = await obtenerPdfDocumentoComunicacion(pool, id, actorRes, opciones?.almacenAdjuntos);
      const disposition = req.query.descargar === '1' ? 'attachment' : 'inline';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${disposition}; filename="${pdf.nombreArchivo}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-SHA256', pdf.sha256);
      res.setHeader('Content-Length', pdf.bytes.length);
      res.end(pdf.bytes);
    } catch (error) {
      next(error);
    }
  });

  // ============================================================================
  // IMP-05 Etapa 5E: Respuestas, información complementaria, derivaciones y red
  // ============================================================================
  router.get(
    '/v1/docucore/comunicaciones/:comunicacionId/contexto-continuidad',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const comunicacionId = Array.isArray(req.params.comunicacionId)
          ? req.params.comunicacionId[0]
          : req.params.comunicacionId;
        res.json(await obtenerContextoContinuidadParaEditor(pool, comunicacionId, req.query, actorRes));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/iniciar-atencion',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        res.json(await iniciarAtencionEntrega(pool, entregaId, req.body, actorRes));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/solicitar-info-complementaria',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        res.json(await solicitarInformacionComplementaria(pool, entregaId, req.body, actorRes));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/responder-info-complementaria',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        res.json(await responderInformacionComplementaria(pool, entregaId, req.body, actorRes));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/derivar',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        const result = await derivarComunicacionInstitucional(
          pool,
          entregaId,
          req.body,
          actorRes,
          opciones?.almacenAdjuntos,
        );
        res.status(result.reutilizadoPorIdempotencia ? 200 : 201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  // ============================================================================
  // IMP-05 Etapa 5F: Atención de solicitudes, conformidad de recepción y cierre
  // ============================================================================
  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/atender',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        const result = await registrarAtencionEntrega(pool, entregaId, req.body, actorRes);
        res.status(result.reutilizadoPorIdempotencia ? 200 : 201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/conformidad',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        const result = await registrarConformidadSolicitante(pool, entregaId, req.body, actorRes);
        res.status(result.reutilizadoPorIdempotencia ? 200 : 201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/cerrar-conocimiento',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        const result = await cerrarConocimientoEntrega(pool, entregaId, req.body, actorRes);
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/:comunicacionId/finalizar',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const comunicacionId = Array.isArray(req.params.comunicacionId)
          ? req.params.comunicacionId[0]
          : req.params.comunicacionId;
        const result = await cerrarComunicacionInstitucional(pool, comunicacionId, req.body, actorRes);
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  // ============================================================================
  // FASE 1: Trazabilidad documentaria institucional por expediente (documentos entre áreas)
  // ============================================================================
  router.get(
    '/v1/docucore/expedientes/:expedienteId/trazabilidad-documental',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const expedienteId = Array.isArray(req.params.expedienteId)
          ? req.params.expedienteId[0]
          : req.params.expedienteId;
        const result = await obtenerTrazabilidadDocumentalExpediente(pool, expedienteId, actorRes);
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  // ============================================================================
  // FASE 1 (Bloques 2 y 3): Asignaciones internas, observación/devolución y
  //                         revisión de documentos físicos digitalizados
  // ============================================================================
  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/asignar-interno',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        const result = await asignarEntregaInterna(pool, entregaId, req.body, actorRes);
        res.status(201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/observar-devolver',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        const result = await observarYDevolverEntrega(pool, entregaId, req.body, actorRes);
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/comunicaciones/entregas/:entregaId/verificar-subsanacion',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const entregaId = Array.isArray(req.params.entregaId) ? req.params.entregaId[0] : req.params.entregaId;
        const result = await verificarSubsanacionEntrega(pool, entregaId, req.body, actorRes);
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/v1/docucore/expedientes/:expedienteId/documentos-digitalizados',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const expedienteId = Array.isArray(req.params.expedienteId)
          ? req.params.expedienteId[0]
          : req.params.expedienteId;
        const documentos = await listarDocumentosDigitalizadosExpediente(pool, expedienteId, actorRes);
        res.json({ expedienteId, documentos });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/v1/docucore/documentos-digitalizados/:documentoAdjuntoId/revisar',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actorRes = await exigirActorComunicacion(req);
        const documentoAdjuntoId = Array.isArray(req.params.documentoAdjuntoId)
          ? req.params.documentoAdjuntoId[0]
          : req.params.documentoAdjuntoId;
        const result = await revisarDocumentoDigitalizado(pool, documentoAdjuntoId, req.body, actorRes);
        res.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
