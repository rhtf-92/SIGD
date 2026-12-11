import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { documentoStorageService } from '../../core/storage/documento-storage.service.js';
import { decodificarValidarPdfEscaneadoB64 } from '../../shared/utils/pdfEscaneado.util.js';
import {
  DerivarExpedienteSchema,
  RecepcionarExpedienteSchema,
  VistaPreviaProveidoDerivacionSchema,
} from './dto/derivarExpediente.dto.js';
import { AtenderExpedienteSchema } from './dto/atenderExpediente.dto.js';
import { ArchivarExpedienteSchema } from './dto/archivarExpediente.dto.js';
import {
  calcularArchivoAutomaticoExpediente,
  type ClasificacionArchivoAutomatico,
} from './clasificadorArchivoAutomatico.service.js';
import {
  derivarExpediente,
  recepcionarExpediente,
  atenderExpediente,
  enviarAFirmaExpediente,
  resolverExpedienteConFirma,
  archivarExpediente,
  observarExpediente,
  subsanarExpediente,
  iniciarRevisionExpediente,
  evaluarElegibilidadDerivacion,
  verificarEvidenciaEtapaTecnica,
  verificarFacultadDerivacion,
  verificarObservacionesInternasPendientes,
  consultarReintentoIdempotenteDerivacion,
  tieneCustodiaEfectiva,
  verificarEncargaturaDespacho,
  rollbackSavepointSeguro,
} from './derivaciones.service.js';
import { obtenerUrlBasePublica } from '../../shared/urlPublica.js';
import {
  DevolverExpedienteSchema,
  RegistrarObservacionInternaSchema,
  ResponderObservacionInternaSchema,
  VerificarObservacionInternaSchema,
} from './dto/observacionInterna.dto.js';
import {
  TIPOS_ACTO_CASILLERO_INTERNO_RUTADOC,
  consultarReintentoIdempotenteDevolucion,
  devolverExpedienteControlado,
  evaluarRutasDevolucionPermitidas,
  listarObservacionesInternasExpediente,
  registrarObservacionInterna,
  responderObservacionInterna,
  verificarObservacionInterna,
} from './observacionesInternas.service.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { crearJwtActorProvider, type ActorProviderRutaDoc } from './rutadoc.actor-provider.js';
import type { ActorRutaDoc } from './rutadoc.types.js';
import { bloquearExpedienteRutaDoc } from './rutadoc.lock.js';
import {
  AuthorizationService,
  esModoEstrictoAutorizacion,
} from '../../core/auth/authorization.service.js';
import type { AccionPermiso } from '../../core/auth/authorization.types.js';
import { ExpedienteAsignacionService } from './expedienteAsignacion.service.js';
import { ExpedienteObservacionService } from './expedienteObservacion.service.js';
import { WorkflowService } from './workflow.service.js';
import { EnrutabilidadService } from './enrutabilidad.service.js';
import { TupaDestinoService } from './tupaDestino.service.js';
import { verificarFacultadFirma } from '../../core/auth/auth.guard.js';
import {
  registrarVinculoMovimientoActuacion,
  validarSustentoDocumentalParaActuacion,
} from '../docucore/motorDocumental.service.js';
import { AppError } from '../../shared/domain/errors/app-error.js';
import { prevalidacionArchivo } from './prevalidacionArchivo.service.js';
import { crearRouterFlujoCertificado } from './flujoCertificado.controller.js';
import { FlujosOperativosSuizaService } from '../tramicore/flujosOperativosSuiza.service.js';
import { notificadorInstitucional } from '../../core/email/notificador-institucional.service.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { MemorandoStorageService } from '../docucore/memorandoStorage.service.js';
import { renderizarProveidoDerivacionA4 } from '../docucore/proveidoDerivacionPdf.helper.js';
import {
  construirPdfAcuseRecepcionInterna,
  emitirProveidoDerivacionEnTransaccion,
  generarCodigoVerificacionProveido,
  generarVistaPreviaProveidoPdf,
  obtenerContextoDerivacionInteligente,
  obtenerDocumentosVinculadosExpediente,
  registrarAuditoriaLecturaSiAuditor,
  resolverDestinatarioArea,
  resolverIdentidadInstitucionalActor,
  type IdentidadInstitucionalSnapshot,
  type ProveidoEmitidoResumenDto,
} from './derivacionInteligente.service.js';

interface ContextoExpedienteRutaDoc {
  expedienteId: string;
  solicitanteId: string;
  estadoActual: string;
  areaActualId: string;
}

export function crearRouterDerivaciones(
  pool: Pool,
  proveedorActor?: ActorProviderRutaDoc,
  authService?: AuthorizationService,
): Router {
  const router = Router();
  const actorProviderEfectivo = proveedorActor ?? crearJwtActorProvider(pool);
  const authSvc = authService ?? new AuthorizationService(pool);
  const asignacionSvc = new ExpedienteAsignacionService(pool);
  const observacionSvc = new ExpedienteObservacionService(pool);
  const workflowSvc = new WorkflowService(pool);
  const enrutabilidadSvc = new EnrutabilidadService(pool);
  const tupaDestinoSvc = new TupaDestinoService(pool, enrutabilidadSvc);
  const flujosSuizaSvc = new FlujosOperativosSuizaService(pool);

  async function resolverActor(req: Request): Promise<ActorRutaDoc | null> {
    if ((req as any).actor) {
      return (req as any).actor as ActorRutaDoc;
    }
    if (actorProviderEfectivo) {
      return await actorProviderEfectivo.obtenerActor(req);
    }
    return null;
  }

  async function consultarContextoExpediente(expedienteId: string): Promise<ContextoExpedienteRutaDoc> {
    const queryStr = `SELECT
         e.expediente_id::text AS expediente_id,
         e.solicitante_id::text AS solicitante_id,
         COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual_id,
         COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
       WHERE e.expediente_id = $1::uuid`;

    let res: any;
    try {
      res = await pool.query(queryStr, [expedienteId]);
    } catch {
      const cliente = await pool.connect();
      try {
        res = await cliente.query(queryStr, [expedienteId]);
      } finally {
        cliente.release();
      }
    }

    if (!res.rows || res.rows.length === 0) {
      throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
    }

    return {
      expedienteId: res.rows[0].expediente_id,
      solicitanteId: res.rows[0].solicitante_id,
      estadoActual: res.rows[0].estado_actual_id,
      areaActualId: res.rows[0].area_contexto_id,
    };
  }

  async function resolverIdPersonaActor(actor: ActorRutaDoc): Promise<string | null> {
    if (actor.idPersona) {
      return actor.idPersona;
    }
    const queryStr = 'SELECT id_persona::text AS id_persona FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1';
    try {
      const res = await pool.query<{ id_persona: string | null }>(queryStr, [actor.id]);
      if (res.rows && res.rows.length > 0) {
        return res.rows[0].id_persona;
      }
    } catch {
      try {
        const cliente = await pool.connect();
        try {
          const res = await cliente.query<{ id_persona: string | null }>(queryStr, [actor.id]);
          if (res.rows && res.rows.length > 0) {
            return res.rows[0].id_persona;
          }
        } finally {
          cliente.release();
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  function resolverContextoOperacion(req: Request, actor: ActorRutaDoc): 'INSTITUCIONAL' | 'PERSONAL' {
    if (actor.contextoOperacion === 'PERSONAL') {
      return 'PERSONAL';
    }
    const rawHeader = req.headers['x-contexto-operacion'];
    if (typeof rawHeader === 'string' && rawHeader.trim().toUpperCase() === 'PERSONAL') {
      return 'PERSONAL';
    }
    return 'INSTITUCIONAL';
  }

  const AREA_DIR_CANONICA = 'a0000000-0000-0000-0000-000000000002';
  const ROLES_NEGOCIO_DOCUMENTAL = ['DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES'];

  async function esTesoreriaCompetenteComoUnidadResponsableTupa(
    db: Pool | PoolClient,
    expedienteId: string,
    actor: ActorRutaDoc,
    areaActualId: string | null | undefined,
    permisoRequerido: AccionPermiso,
  ): Promise<boolean> {
    const roles = actor.roles ?? [];
    const esSoloTesoreria =
      roles.includes('TESORERIA') &&
      !roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r));
    if (!esSoloTesoreria || !actor.unidadOrganicaId || !areaActualId) {
      return false;
    }
    if (actor.unidadOrganicaId !== areaActualId) {
      return false;
    }

    const destinoTupa = await tupaDestinoSvc.resolverDestinoTupa(expedienteId, db);
    if (
      !destinoTupa.vinculadoTupa ||
      !destinoTupa.unidadResponsableId ||
      destinoTupa.unidadResponsableId !== areaActualId
    ) {
      return false;
    }

    if (esModoEstrictoAutorizacion()) {
      const evalPerm = await authSvc.autorizar({
        usuarioId: actor.id,
        rolesDeclarados: [...actor.roles],
        accion: permisoRequerido,
        contextoOperacion: actor.contextoOperacion === 'PERSONAL' ? 'PERSONAL' : 'INSTITUCIONAL',
        recurso: {
          tipo: 'EXPEDIENTE',
          id: expedienteId,
          areaId: areaActualId,
          areaCustodiaActualId: areaActualId,
          requiereCustodia: true,
        },
      });
      return evalPerm.autorizado;
    }
    return true;
  }

  function validarActorNoAdministradoNiPersonal(
    req: Request,
    actor: ActorRutaDoc,
    mensajePersonal: string,
    mensajeAdministrado: string,
    codigoAdministrado?: string,
  ): void {
    const contextoOperacion = resolverContextoOperacion(req, actor);
    if (contextoOperacion === 'PERSONAL') {
      throw new ForbiddenError({
        code: 'CONTEXTO_PERSONAL_SIN_FACULTADES_INSTITUCIONALES',
        detail: mensajePersonal,
      });
    }

    const esAdministrado = actor.roles.some((r) => ['CIUDADANO', 'ESTUDIANTE'].includes(r));
    if (esAdministrado) {
      throw new ForbiddenError({
        ...(codigoAdministrado ? { code: codigoAdministrado } : {}),
        detail: mensajeAdministrado,
      });
    }
  }

  function asegurarSinSoloPoderTecnicoNiFinanciero(
    actor: ActorRutaDoc,
    codigoTesoreria: string = 'ROL_FINANCIERO_SIN_FACULTAD_DOCUMENTAL',
    detailTesoreria: string = 'El rol TESORERIA únicamente gestiona cobros y recibos, sin facultades de tramitación documental.',
  ): void {
    const tieneRolNegocio = actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r));
    const esSoloAdminTecnico =
      actor.roles.some((r) => ['ADMINISTRADOR', 'SUPERADMINISTRADOR', 'SUPER_ADMIN'].includes(r)) &&
      !tieneRolNegocio;
    if (esSoloAdminTecnico) {
      throw new ForbiddenError({
        code: 'PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO',
        detail: 'El perfil técnico administra la plataforma y no confiere autoridad sustantiva sobre expedientes.',
      });
    }

    const esSoloTesoreria = actor.roles.includes('TESORERIA') && !tieneRolNegocio;
    if (esSoloTesoreria) {
      throw new ForbiddenError({
        code: codigoTesoreria,
        detail: detailTesoreria,
      });
    }
  }

  function asegurarNoAutoatencion(
    actor: ActorRutaDoc,
    idPersonaActor: string | null,
    solicitanteId: string | null | undefined,
    detail: string,
  ): void {
    if (
      solicitanteId &&
      ((idPersonaActor && idPersonaActor === solicitanteId) || actor.id === solicitanteId)
    ) {
      throw new ForbiddenError({
        code: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO',
        detail,
      });
    }
  }

  async function asegurarAccesoLecturaDocumentalDerivacion(
    req: Request,
    actor: ActorRutaDoc,
    expedienteId: string,
  ): Promise<void> {
    validarActorNoAdministradoNiPersonal(
      req,
      actor,
      'En contexto personal no dispone de autorización para consultar actuaciones internas.',
      'Los administrados no tienen acceso a documentos ni acuses internos entre áreas.',
    );
    if (actor.esSoloTecnicoSinAccesoExpedientes) {
      throw new ForbiddenError({
        code: 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES',
        detail: 'El perfil técnico administra la plataforma y no confiere acceso al contenido sustantivo de expedientes.',
      });
    }
    const rolesUpper = actor.roles.map((r) => r.toUpperCase());
    const esSoloAdminTech =
      rolesUpper.some((r) => ['ADMINISTRADOR', 'ADMINISTRADOR_SIGD', 'SUPERADMINISTRADOR', 'SUPER_ADMIN'].includes(r)) &&
      !rolesUpper.some((r) => [...ROLES_NEGOCIO_DOCUMENTAL, 'AUDITOR_INSTITUCIONAL', 'AUDITOR'].includes(r));
    if (esSoloAdminTech) {
      throw new ForbiddenError({
        code: 'PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO',
        detail: 'El administrador técnico no tiene acceso automático al contenido de expedientes o proveídos.',
      });
    }
    if (actor.puedeVerExpediente) {
      const puedeVer = await actor.puedeVerExpediente(expedienteId);
      if (!puedeVer) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No cuenta con autorización vigente sobre este expediente para consultar sus actuaciones internas.',
        });
      }
    }
  }

  async function resolverSnapshotSeguro(
    db: Pool | PoolClient,
    actor: ActorRutaDoc,
    areaPreferidaId?: string | null,
  ): Promise<IdentidadInstitucionalSnapshot> {
    try {
      return await resolverIdentidadInstitucionalActor(db, actor.id, actor.roles, areaPreferidaId);
    } catch {
      const rol = actor.roles.find((r) => !['CIUDADANO', 'ESTUDIANTE'].includes(r.toUpperCase())) ?? actor.roles[0] ?? 'PERSONAL';
      return {
        usuarioId: actor.id,
        usuario: actor.id,
        nombreCompleto: actor.id,
        rolCodigo: rol,
        rolNombre: rol,
        cargoCodigo: null,
        cargoNombre: 'Personal Institucional',
        areaId: areaPreferidaId ?? actor.unidadOrganicaId ?? null,
        areaCodigo: null,
        areaNombre: null,
        siglaEmisor: null,
      };
    }
  }

  function construirProveidoDesdeMovimientoDatos(
    movDatos: Record<string, unknown> | null | undefined,
    areaOrigenFallback: string | null,
    areaDestinoFallback: string | null,
  ): Record<string, unknown> | null {
    if (!movDatos || typeof movDatos.documento_interno_id !== 'string') return null;
    return {
      documento_interno_id: movDatos.documento_interno_id,
      tipo_documental_codigo: (movDatos.tipo_documental_codigo as string) || 'PROV',
      plantilla_codigo: 'PROVEIDO_A4_V1',
      numero_documento: (movDatos.numero_documento_sustento as string) ?? null,
      numero_correlativo: (movDatos.correlativo_proveido as number) ?? null,
      anio_fiscal: (movDatos.anio_fiscal_proveido as number) ?? null,
      sigla_emisor: (movDatos.sigla_emisor_proveido as string) ?? null,
      codigo_verificacion: (movDatos.codigo_verificacion_proveido as string) ?? null,
      sha256: (movDatos.sha256_documento_sustento as string) ?? null,
      asunto: (movDatos.asunto_proveido as string) ?? null,
      instruccion: (movDatos.proveido as string) ?? null,
      fecha_emision: (movDatos.fecha_emision_proveido as string) ?? null,
      estado_documento: 'EMITIDO',
      estado_recepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION',
      area_origen_id: (movDatos.areaOrigenId as string) ?? areaOrigenFallback,
      area_destino_id: (movDatos.areaId as string) ?? areaDestinoFallback,
    };
  }

  // ===========================================================================
  // Endpoint: Derivación Documentaria (T-BE-RD-06 / 5G)
  // ===========================================================================
  const handlerDerivar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      // REGLA DE SEGURIDAD (POST-CIERRE): Rechazo canónico e inmediato de asignación embebida
      const rawBody = req.body;
      const tieneAsignacionEmbebida =
        rawBody?.usuario_asignado_id !== undefined ||
        rawBody?.persona_asignada_id !== undefined ||
        (Array.isArray(rawBody?.destinos) &&
          rawBody.destinos.some(
            (d: any) =>
              d && (d.usuario_asignado_id !== undefined || d.persona_asignada_id !== undefined),
          ));

      if (tieneAsignacionEmbebida) {
        throw new ValidationError({
          code: 'ASIGNACION_EMBEBIDA_NO_PERMITIDA',
          message:
            'ASIGNACION_EMBEBIDA_NO_PERMITIDA: La asignación individual de un expediente debe realizarse a través del servicio formal POST /api/v1/expedientes/:id/asignar.',
        });
      }

      const expedienteId = String(req.params.id);
      const datos = DerivarExpedienteSchema.parse(req.body);

      const headerIdem = typeof req.headers['idempotency-key'] === 'string'
        ? req.headers['idempotency-key'].trim()
        : undefined;
      if (headerIdem && datos.clave_idempotencia && headerIdem !== datos.clave_idempotencia) {
        throw new ConflictError({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Conflicto de idempotencia: la cabecera Idempotency-Key no coincide con clave_idempotencia.',
        });
      }
      if (headerIdem && !datos.clave_idempotencia) {
        datos.clave_idempotencia = headerIdem;
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);

        // 1. Validación de Actor, Contexto de Operación y Autorización base sin consultas previas
        const actor = await resolverActor(req);
        if (!actor) {
          throw new UnauthorizedError({ detail: 'Autenticación requerida para derivar el expediente.' });
        }

        validarActorNoAdministradoNiPersonal(
          req,
          actor,
          'En contexto personal el usuario no dispone de facultades para derivar expedientes institucionales.',
          'Los administrados no tienen autorización para derivar expedientes.',
        );

        const esTesoreria =
          actor.roles.includes('TESORERIA') &&
          !actor.roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'MESA_PARTES', 'ESPECIALISTA'].includes(r));

        // 1.0 Gate estricto de rol operativo antes de consultar idempotencia (evita oráculo de claves para roles sin facultad)
        if (!esTesoreria) {
          asegurarSinSoloPoderTecnicoNiFinanciero(
            actor,
            'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
            'El rol TESORERIA no posee facultades para derivar expedientes documentarios.',
          );
          if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
            throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado para derivar expedientes.' });
          }
        }

        let contextoExpPrevia: ContextoExpedienteRutaDoc | null = null;
        let idPersonaActorPrevia: string | null | undefined;

        // 1.1 Idempotencia previa a validación de custodia actual, exigiendo autorización vigente del actor
        if (datos.clave_idempotencia) {
          contextoExpPrevia = await consultarContextoExpediente(expedienteId);
          idPersonaActorPrevia = await resolverIdPersonaActor(actor);

          asegurarNoAutoatencion(
            actor,
            idPersonaActorPrevia,
            contextoExpPrevia.solicitanteId,
            'AUTOATENCION_PROHIBIDA: El solicitante no puede derivar su propio expediente o solicitud personal.',
          );

          if (esTesoreria) {
            const destinoTupaPre = await tupaDestinoSvc.resolverDestinoTupa(expedienteId, cliente);
            const esUnidadTupaTesoreria = Boolean(
              destinoTupaPre.vinculadoTupa &&
              destinoTupaPre.unidadResponsableId &&
              actor.unidadOrganicaId &&
              destinoTupaPre.unidadResponsableId === actor.unidadOrganicaId,
            );
            if (!esUnidadTupaTesoreria) {
              throw new ForbiddenError({
                code: 'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
                detail: 'El rol TESORERIA no posee facultades para derivar expedientes documentarios.',
              });
            }
          }

          const reintentoPrevio = await consultarReintentoIdempotenteDerivacion(
            cliente,
            expedienteId,
            actor.id,
            {
              clave_idempotencia: datos.clave_idempotencia,
              destinos: datos.destinos,
              proveido: datos.proveido,
              generar_proveido_automatico: datos.generar_proveido_automatico,
              documento_interno_id: datos.documento_interno_id ?? null,
              version_documental_esperada: datos.version_documental_esperada ?? null,
              sha256_documento_esperado: datos.sha256_documento_esperado ?? null,
              es_correccion: datos.es_correccion,
              motivo: datos.motivo,
              justificacion_desviacion: datos.justificacion_desviacion ?? null,
            },
          );
          if (reintentoPrevio) {
            const areaOrigenReintento = reintentoPrevio.area_origen_id ?? contextoExpPrevia.areaActualId;
            if (esTesoreria) {
              const tesHabilitadaOrigen = await esTesoreriaCompetenteComoUnidadResponsableTupa(
                cliente,
                expedienteId,
                actor,
                areaOrigenReintento,
                'EXPEDIENTE_DERIVAR',
              );
              if (!tesHabilitadaOrigen) {
                throw new ForbiddenError({
                  code: 'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
                  detail: 'El rol TESORERIA no posee facultades para derivar expedientes documentarios.',
                });
              }
            } else {
              const tieneFacultadOrigen = await verificarFacultadDerivacion(
                cliente,
                actor,
                areaOrigenReintento,
                idPersonaActorPrevia,
              );
              if (!tieneFacultadOrigen) {
                throw new ForbiddenError({
                  code: 'SIN_FACULTAD_DERIVACION',
                  detail: 'No posee facultad explícita ni delegación vigente para derivar este expediente.',
                });
              }
            }

            const perteneceOrigen = await tieneCustodiaEfectiva(cliente, actor, areaOrigenReintento, {
              permitirMesaEnAreaInicial: actor.roles.includes('MESA_PARTES'),
              idPersonaActor: idPersonaActorPrevia,
            });
            if (!perteneceOrigen) {
              throw new ForbiddenError({
                code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
                detail: 'El operador no conserva pertenencia ni encargatura en la unidad de origen de la derivación.',
              });
            }

            const proveidoPrevio = construirProveidoDesdeMovimientoDatos(
              reintentoPrevio.datos,
              reintentoPrevio.area_origen_id,
              reintentoPrevio.area_destino_id,
            );
            await cliente.query('COMMIT');
            res.status(200).json({
              ok: true,
              idempotente: true,
              estado: 'DERIVADO',
              estadoRecepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION',
              areaOrigenId: reintentoPrevio.area_origen_id,
              areaDestinoId: reintentoPrevio.area_destino_id,
              mensaje: 'Derivación idempotente ya registrada previamente sin duplicación.',
              expediente_id: expedienteId,
              expedienteId,
              derivacionId: reintentoPrevio.id_movimiento,
              nuevoEstado: 'DERIVADO',
              ...(proveidoPrevio ? { proveido_emitido: proveidoPrevio } : {}),
            });
            return;
          }
        }

        if (!contextoExpPrevia && esTesoreria) {
          contextoExpPrevia = await consultarContextoExpediente(expedienteId);
        }
        const tesoreriaHabilitadaTupa =
          esTesoreria && contextoExpPrevia
            ? await esTesoreriaCompetenteComoUnidadResponsableTupa(
                cliente,
                expedienteId,
                actor,
                contextoExpPrevia.areaActualId,
                'EXPEDIENTE_DERIVAR',
              )
            : false;

        if (esTesoreria && !tesoreriaHabilitadaTupa) {
          throw new ForbiddenError({
            code: 'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
            detail: 'El rol TESORERIA no posee facultades para derivar expedientes documentarios.',
          });
        }

        // 2. Validación de Gates de Dominio: Requisitos Documentales y Financieros (C3.6.2)
        const elegibilidad = await evaluarElegibilidadDerivacion(cliente, expedienteId);
        if (!elegibilidad.requisitosConformes) {
          throw new ConflictError({
            code: 'REQUISITOS_DOCUMENTALES_PENDIENTES',
            message: 'El expediente cuenta con requisitos documentales obligatorios pendientes de validación o no conformes.',
            detail: `Requisitos documentales obligatorios conformes: ${elegibilidad.totalRequisitosDocumentalesConformes}/${elegibilidad.totalRequisitosDocumentalesObligatorios}.`,
          });
        }
        if (!elegibilidad.pagoConforme) {
          throw new ConflictError({
            code: 'PAGO_PENDIENTE',
            message: 'El expediente requiere pago confirmado antes de continuar.',
            detail: `El trámite exige tasa arancelada de S/ ${elegibilidad.montoRequerido.toFixed(2)} con pago PENDIENTE de confirmación en Tesorería.`,
          });
        }

        const contextoExp = contextoExpPrevia ?? (await consultarContextoExpediente(expedienteId));
        if (!tesoreriaHabilitadaTupa) {
          asegurarSinSoloPoderTecnicoNiFinanciero(
            actor,
            'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
            'El rol TESORERIA no posee facultades para derivar expedientes documentarios.',
          );
        }

        if (!tesoreriaHabilitadaTupa && !actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
          throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado para derivar expedientes.' });
        }

        const idPersonaActor = idPersonaActorPrevia !== undefined ? idPersonaActorPrevia : await resolverIdPersonaActor(actor);

        // Facultad explícita de derivación (ESPECIALISTA requiere perfil EXPEDIENTE_DERIVAR o DELEGACION:DERIVACION)
        const tieneFacultadDerivacion =
          tesoreriaHabilitadaTupa ||
          (await verificarFacultadDerivacion(
            cliente,
            actor,
            contextoExp.areaActualId,
            idPersonaActor,
          ));
        if (!tieneFacultadDerivacion) {
          throw new ForbiddenError({
            code: 'SIN_FACULTAD_DERIVACION',
            detail: 'No posee facultad explícita ni delegación vigente para derivar este expediente.',
          });
        }

        // Regla de Autoatención
        asegurarNoAutoatencion(
          actor,
          idPersonaActor,
          contextoExp.solicitanteId,
          'AUTOATENCION_PROHIBIDA: El solicitante no puede derivar su propio expediente o solicitud personal.',
        );

        // Verificación fail-closed de custodia en el área (o Mesa de Partes en REGISTRADO, o encargatura vigente)
        const tieneCustodia = await tieneCustodiaEfectiva(cliente, actor, contextoExp.areaActualId, {
          permitirMesaEnAreaInicial: contextoExp.estadoActual === 'REGISTRADO',
          idPersonaActor,
        });

        if (!tieneCustodia) {
          throw new ForbiddenError({
            code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
            detail: 'No pertenece al área de custodia actual para derivar el expediente.',
          });
        }

        // 3. Validación de áreas de destino y enrutabilidad operativa
        const idsDestino = datos.destinos.map((d) => d.area_destino_id);
        const mapaEnrutabilidad = await enrutabilidadSvc.evaluarEnrutabilidadAreas(idsDestino, cliente);

        for (const destino of datos.destinos) {
          const evalArea = mapaEnrutabilidad.get(destino.area_destino_id);
          if (!evalArea || !evalArea.existe) {
            throw new NotFoundError({
              detail: `DESTINO_INVALIDO: El área de destino ${destino.area_destino_id} no existe en la estructura orgánica.`,
            });
          }
          if (!evalArea.vigente) {
            throw new DomainError({
              code: 'DESTINO_INACTIVO',
              message: `DESTINO_INACTIVO: El área de destino ${destino.area_destino_id} (${evalArea.nombre ?? ''}) se encuentra inactiva o dada de baja.`,
            });
          }
          if (!evalArea.enrutable) {
            throw new DomainError({
              code: 'AREA_NO_ENRUTABLE',
              message: 'El área seleccionada no cuenta actualmente con personal habilitado para recibir y gestionar expedientes.',
            });
          }
        }

        // 3.1 Verificación de destino TUPA y auditoría de desviaciones manuales
        const destinoTupa = await tupaDestinoSvc.resolverDestinoTupa(expedienteId, cliente);
        const primerDestinoId = datos.destinos[0]?.area_destino_id;
        if (
          destinoTupa.vinculadoTupa &&
          destinoTupa.unidadResponsableId &&
          primerDestinoId &&
          primerDestinoId !== destinoTupa.unidadResponsableId &&
          primerDestinoId !== destinoTupa.unidadResolutivaId
        ) {
          const justificacion = datos.justificacion_desviacion?.trim();
          if (!justificacion || justificacion.length < 10) {
            throw new ValidationError({
              code: 'JUSTIFICACION_DESVIACION_REQUERIDA',
              message: `JUSTIFICACION_DESVIACION_REQUERIDA: El área seleccionada (${primerDestinoId}) difiere de la unidad responsable configurada según TUPA (${destinoTupa.unidadResponsableNombre ?? destinoTupa.unidadResponsableId}). Se requiere una justificación motivada de al menos 10 caracteres.`,
            });
          }

          await insertarEvento(cliente, {
            agregado: 'Expediente',
            tipo_evento: 'DesviacionDestinoTupaRegistrada',
            payload: {
              identidad: { expediente_id: expedienteId },
              contexto: {
                usuario_actor_id: actor.id,
                area_origen_id: contextoExp.areaActualId,
                area_destino_id: primerDestinoId,
              },
              datos_especificos: {
                destino_configurado_id: destinoTupa.unidadResponsableId,
                destino_configurado_nombre: destinoTupa.unidadResponsableNombre,
                destino_seleccionado_id: primerDestinoId,
                codigo_procedimiento: destinoTupa.codigoProcedimiento,
                version_tupa: destinoTupa.versionTupa,
                justificacion,
              },
            },
          });
        }

        // 3.2 Bloqueo estricto contra derivación prematura SDA -> DIR que omita la evaluación técnica
        const requiereEvaluacionIntermedia = Boolean(
          destinoTupa.vinculadoTupa &&
          destinoTupa.unidadResponsableId &&
          destinoTupa.unidadResolutivaId &&
          destinoTupa.unidadResponsableId !== destinoTupa.unidadResolutivaId,
        );
        const esRetornoTecnicoADireccion = Boolean(
          requiereEvaluacionIntermedia &&
          contextoExp.areaActualId === destinoTupa.unidadResponsableId &&
          primerDestinoId === destinoTupa.unidadResolutivaId,
        );
        if (esRetornoTecnicoADireccion) {
          const evidenciaTecnica = await verificarEvidenciaEtapaTecnica(cliente, expedienteId);
          if (!datos.es_correccion) {
            if (!evidenciaTecnica.completada) {
              throw new DomainError({
                code: 'DERIVACION_PREMATURA_EVALUACION_PENDIENTE',
                message: !evidenciaTecnica.tieneAsignacion
                  ? 'No se permite derivar el expediente hacia la unidad resolutiva sin asignación formal y dictamen técnico obligatorio de la unidad responsable TUPA.'
                  : 'No se permite derivar el expediente hacia la unidad resolutiva sin dictamen técnico válido registrado en la unidad responsable TUPA.',
              });
            }
            throw new DomainError({
              code: 'USAR_ENVIO_A_FIRMA',
              message: 'El expediente ya cuenta con evaluación técnica completada. Debe elevarse a Dirección mediante la acción formal "Enviar a Firma".',
            });
          }

          // Derivación correctiva o excepcional legítima: requiere jefatura/secretaría documental (nunca admin técnico sin custodia)
          const tieneAutoridadCorrectiva = actor.roles.some((r) =>
            ['SECRETARIO', 'DIRECTOR'].includes(r),
          );
          if (!tieneAutoridadCorrectiva) {
            throw new ForbiddenError({
              code: 'SIN_FACULTAD_CORRECCION_DERIVACION',
              detail: 'Solo la Secretaría del área o jefatura autorizada puede ejecutar una derivación correctiva o excepcional hacia Dirección.',
            });
          }
          const justificacionCorrectiva = (datos.justificacion_desviacion ?? '').trim();
          if (justificacionCorrectiva.length < 10) {
            throw new ValidationError({
              code: 'JUSTIFICACION_DESVIACION_REQUERIDA',
              message: 'JUSTIFICACION_DESVIACION_REQUERIDA: Toda derivación correctiva o excepcional desde SDA hacia Dirección requiere una justificación motivada de al menos 10 caracteres.',
            });
          }

          await insertarEvento(cliente, {
            agregado: 'Expediente',
            tipo_evento: 'DerivacionCorrectivaExcepcionalRegistrada',
            payload: {
              identidad: { expediente_id: expedienteId },
              contexto: {
                usuario_actor_id: actor.id,
                area_origen_id: contextoExp.areaActualId,
                area_destino_id: primerDestinoId,
              },
              datos_especificos: {
                codigo_procedimiento: destinoTupa.codigoProcedimiento,
                justificacion: justificacionCorrectiva,
                evaluacion_tecnica_completada: evidenciaTecnica.completada,
                tiene_asignacion: evidenciaTecnica.tieneAsignacion,
                tiene_dictamen: evidenciaTecnica.tieneDictamenTecnico,
              },
            },
          });
        }

        // 3.3 Emisión automática de Proveído de Derivación (si aplica) o validación de documento manual
        let docSustento = null;
        let proveidoEmitido: ProveidoEmitidoResumenDto | null = null;
        let persistirStorageProveido: (() => Promise<void>) | null = null;
        let compensarStorageProveido: (() => Promise<void>) | null = null;

        const remitenteSnapshot = await resolverSnapshotSeguro(cliente, actor, contextoExp.areaActualId);
        let areaDestinoSnapshot: {
          areaId: string;
          areaCodigo: string;
          areaNombre: string;
          destinatarioNombre: string | null;
          destinatarioCargo: string | null;
        } | null = null;

        if (primerDestinoId) {
          try {
            areaDestinoSnapshot = await resolverDestinatarioArea(cliente, primerDestinoId);
          } catch {
            areaDestinoSnapshot = null;
          }
        }

        if (datos.generar_proveido_automatico === true && !datos.documento_interno_id) {
          const areaOrigenEfectiva = contextoExp.areaActualId || remitenteSnapshot.areaId;
          if (!areaOrigenEfectiva) {
            throw new DomainError({
              code: 'AREA_ORIGEN_NO_DETERMINADA',
              message: 'No es posible emitir Proveído de Derivación sin unidad orgánica de origen válida.',
            });
          }
          const evalAreaDest = mapaEnrutabilidad.get(primerDestinoId);
          const destinoAuto = areaDestinoSnapshot ?? {
            areaId: primerDestinoId,
            areaCodigo: evalAreaDest?.codigo ?? 'DESTINO',
            areaNombre: evalAreaDest?.nombre ?? 'Unidad Orgánica Destinataria',
            destinatarioNombre: datos.destinatario_nombre ?? null,
            destinatarioCargo: datos.destinatario_cargo ?? null,
          };

          const correlationId = getRequestContext()?.correlation_id ?? randomUUID();
          const emisionProv = await emitirProveidoDerivacionEnTransaccion(cliente, {
            expedienteId,
            actorId: actor.id,
            remitente: remitenteSnapshot,
            areaOrigenId: areaOrigenEfectiva,
            areaDestino: destinoAuto,
            asunto: datos.asunto_proveido,
            instruccion: datos.proveido,
            destinatarioNombre: datos.destinatario_nombre ?? destinoAuto.destinatarioNombre,
            destinatarioCargo: datos.destinatario_cargo ?? destinoAuto.destinatarioCargo,
            claveIdempotenciaBase: datos.clave_idempotencia ?? null,
            correlationId,
          });

          proveidoEmitido = emisionProv.proveido;
          persistirStorageProveido = emisionProv.persistirStorageSeguro;
          compensarStorageProveido = emisionProv.compensarStorage;
          docSustento = {
            documento_interno_id: emisionProv.proveido.documento_interno_id,
            tipo_documental_codigo: 'PROV',
            numero_documento: emisionProv.proveido.numero_documento,
            estado: 'EMITIDO',
            sha256_documento: emisionProv.proveido.sha256,
            version_documental: 1,
            estado_revision: null,
          };
        } else {
          docSustento = await validarSustentoDocumentalParaActuacion(cliente, {
            expedienteId,
            accionRutaDoc: 'DERIVAR',
            areaOrigenId: contextoExp.areaActualId,
            areaDestinoId: primerDestinoId,
            documentoInternoId: datos.documento_interno_id,
            versionDocumentalEsperada: datos.version_documental_esperada ?? null,
            sha256DocumentoEsperado: datos.sha256_documento_esperado ?? null,
          });
        }

        try {
          const resDeriv = await derivarExpediente(cliente, expedienteId, {
            ...datos,
            generar_proveido_automatico:
              datos.generar_proveido_automatico === true && !datos.documento_interno_id,
            documento_sustento_meta: docSustento,
            remitente_snapshot: remitenteSnapshot,
            area_origen_meta: proveidoEmitido
              ? proveidoEmitido.area_origen
              : {
                  id: contextoExp.areaActualId || remitenteSnapshot.areaId,
                  codigo: remitenteSnapshot.areaCodigo,
                  nombre: remitenteSnapshot.areaNombre,
                },
            area_destino_meta: areaDestinoSnapshot
              ? {
                  id: areaDestinoSnapshot.areaId,
                  codigo: areaDestinoSnapshot.areaCodigo,
                  nombre: areaDestinoSnapshot.areaNombre,
                  destinatarioNombre:
                    datos.destinatario_nombre ?? areaDestinoSnapshot.destinatarioNombre,
                  destinatarioCargo:
                    datos.destinatario_cargo ?? areaDestinoSnapshot.destinatarioCargo,
                }
              : null,
            proveido_meta: proveidoEmitido
              ? {
                  codigo_verificacion: proveidoEmitido.codigo_verificacion,
                  asunto: proveidoEmitido.asunto,
                  entrega_id: proveidoEmitido.entrega_id,
                  fecha_emision: proveidoEmitido.fecha_emision,
                  correlativo: proveidoEmitido.numero_correlativo,
                  anio_fiscal: proveidoEmitido.anio_fiscal,
                  sigla_emisor: proveidoEmitido.sigla_emisor,
                }
              : null,
          });

          if (resDeriv.idempotente) {
            await cliente.query('COMMIT');
            res.status(200).json({
              ok: true,
              idempotente: true,
              estado: 'DERIVADO',
              estadoRecepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION',
              areaOrigenId: contextoExp.areaActualId || null,
              areaDestinoId: primerDestinoId || null,
              mensaje: 'Derivación idempotente ya registrada previamente sin duplicación.',
              expediente_id: expedienteId,
              expedienteId,
              derivacionId: resDeriv.movimientoIdExistente ?? expedienteId,
              nuevoEstado: 'DERIVADO',
              documento_sustento: docSustento,
            });
            return;
          }

          if (docSustento && resDeriv.movimientos.length > 0) {
            for (let idx = 0; idx < resDeriv.movimientos.length; idx++) {
              const mov = resDeriv.movimientos[idx];
              await registrarVinculoMovimientoActuacion(cliente, {
                documento: docSustento,
                expedienteId,
                accionRutaDoc: 'DERIVAR',
                movimientoId: mov.movimientoId,
                movimientoFechaHora: mov.fechaHora,
                creadoPor: actor.id,
                claveIdempotencia: datos.clave_idempotencia
                  ? idx === 0
                    ? `vinc:${datos.clave_idempotencia}`
                    : `vinc:${datos.clave_idempotencia}:copia:${idx}`
                  : null,
                observacion: datos.proveido,
              });
            }
          }

          const areaDestinoId = datos.destinos[0]?.area_destino_id;
          let updateRes;
          if (areaDestinoId) {
            updateRes = await cliente.query(
              `UPDATE sigd_tra.expediente
                  SET estado = 'DERIVADO', area_destino_id = $2::uuid
                WHERE expediente_id = $1::uuid
                  AND estado IN ('REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'DERIVADO', 'EN_REVISION')`,
              [expedienteId, areaDestinoId],
            );
          } else {
            updateRes = await cliente.query(
              `UPDATE sigd_tra.expediente
                  SET estado = 'DERIVADO'
                WHERE expediente_id = $1::uuid
                  AND estado IN ('REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'DERIVADO', 'EN_REVISION')`,
              [expedienteId],
            );
          }

          if ((updateRes?.rowCount ?? 0) !== 1) {
            throw new ConflictError({
              code: 'CONCURRENCY_CONFLICT_EXPEDIENTE_MUTATION',
              message: `No se pudo actualizar el estado de expediente ${expedienteId}. Verifique concurrencia o existencia.`,
            });
          }

          // Si el expediente cambia hacia otra área distinta a la de origen, limpiar asignación individual previa en la proyección actual
          if (areaDestinoId && contextoExp.areaActualId && areaDestinoId !== contextoExp.areaActualId) {
            await cliente.query(
              `UPDATE sigd_rut.estado_actual_expediente
                  SET persona_asignada_id = NULL,
                      usuario_asignado_id = NULL
                WHERE expediente_id = $1::uuid`,
              [expedienteId],
            );
          }

          // Si existe workflow activo, avanzar (protegido con SAVEPOINT para no abortar la transacción PG)
          try {
            await cliente.query('SAVEPOINT sp_wf_derivar');
            await workflowSvc.avanzarPasoExpediente(
              expedienteId,
              actor.id,
              areaDestinoId || contextoExp.areaActualId,
              datos.es_correccion ? 'CORRECCION_DERIVACION' : 'DERIVACION',
              datos.proveido,
              cliente,
            );
            await cliente.query('RELEASE SAVEPOINT sp_wf_derivar');
          } catch {
            await rollbackSavepointSeguro(cliente, 'sp_wf_derivar');
          }

          if (persistirStorageProveido) {
            await persistirStorageProveido();
          }

          await cliente.query('COMMIT');

          res.status(200).json({
            ok: true,
            idempotente: false,
            estado: 'DERIVADO',
            estadoRecepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION',
            areaOrigenId: contextoExp.areaActualId || null,
            areaDestinoId: areaDestinoId || null,
            mensaje: 'Derivación procesada y registrada exitosamente. Expediente en tránsito pendiente de recepción formal en el área de destino.',
            expediente_id: expedienteId,
            expedienteId,
            derivacionId: resDeriv.movimientos[0]?.movimientoId ?? expedienteId,
            movimiento_ids: resDeriv.movimientos.map((m) => m.movimientoId),
            nuevoEstado: 'DERIVADO',
            documento_sustento: docSustento,
            ...(proveidoEmitido ? { proveido_emitido: proveidoEmitido } : {}),
          });
        } catch (errInner) {
          if (compensarStorageProveido) {
            await compensarStorageProveido().catch(() => undefined);
          }
          throw errInner;
        }
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/derivar', handlerDerivar);
  router.post('/:id/movimientos/derivar', handlerDerivar);

  // ===========================================================================
  // Endpoint: Pre-enrutamiento y Resolución de Destino TUPA (Fase C3)
  // GET /api/v1/expedientes/:id/destino-tupa
  // ===========================================================================
  router.get('/:id/destino-tupa', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar destino TUPA.' });
      }
      if (actor.puedeVerExpediente && !(await actor.puedeVerExpediente(expedienteId))) {
        throw new ForbiddenError({ detail: 'No cuenta con autorización para consultar el destino TUPA de este expediente.' });
      }

      const destino = await tupaDestinoSvc.resolverDestinoTupa(expedienteId);
      res.status(200).json({
        success: true,
        ok: true,
        datos: {
          expedienteId: destino.expedienteId,
          vinculadoTupa: destino.vinculadoTupa,
          destinoConfigurado: Boolean(destino.unidadResponsableId),
          destinoEnrutable: destino.destinoEnrutable,
          unidadResponsableId: destino.unidadResponsableId,
          unidadResponsableCodigo: destino.unidadResponsableCodigo,
          unidadResponsableNombre: destino.unidadResponsableNombre,
          perfilResponsableId: destino.perfilResponsableId,
          perfilResponsableCodigo: destino.perfilResponsableCodigo,
          perfilResponsableNombre: destino.perfilResponsableNombre,
          unidadReceptoraId: destino.unidadReceptoraId,
          unidadReceptoraCodigo: destino.unidadReceptoraCodigo,
          unidadReceptoraNombre: destino.unidadReceptoraNombre,
          unidadResolutivaId: destino.unidadResolutivaId,
          unidadResolutivaCodigo: destino.unidadResolutivaCodigo,
          unidadResolutivaNombre: destino.unidadResolutivaNombre,
          unidadFinancieraId: destino.unidadFinancieraId,
          unidadFinancieraCodigo: destino.unidadFinancieraCodigo,
          unidadFinancieraNombre: destino.unidadFinancieraNombre,
          procedimientoCodigoRef: destino.codigoProcedimiento,
          versionTupaCodigo: destino.versionTupa,
          motivo: destino.motivoNoEnrutable,
        },
        ...destino,
      });
    } catch (err) {
      next(err);
    }
  });

  // ===========================================================================
  // Endpoints: Derivación Documental Inteligente (Fase 1)
  // ===========================================================================
  router.get('/:id/derivacion-inteligente/contexto', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar el contexto de derivación.' });
      }
      await asegurarAccesoLecturaDocumentalDerivacion(req, actor, expedienteId);
      const contexto = await obtenerContextoDerivacionInteligente(pool, actor, expedienteId);
      await registrarAuditoriaLecturaSiAuditor(pool, actor, expedienteId, 'derivacion_inteligente_contexto', {
        estado_actual: contexto.expediente.estado_actual,
      });
      res.status(200).json(contexto);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/derivacion-inteligente/vista-previa-pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para previsualizar el proveído.' });
      }
      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal el usuario no dispone de facultades para previsualizar proveídos institucionales.',
        'Los administrados no tienen autorización para generar proveídos internos.',
      );
      asegurarSinSoloPoderTecnicoNiFinanciero(
        actor,
        'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
        'El rol TESORERIA no posee facultades para previsualizar proveídos documentarios fuera de sus competencias.',
      );
      if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
        throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado para redactar proveídos de derivación.' });
      }
      const contextoExp = await consultarContextoExpediente(expedienteId);
      const idPersonaActor = await resolverIdPersonaActor(actor);
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoExp.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede generar proveídos sobre su propio expediente.',
      );
      const tieneCustodia = await tieneCustodiaEfectiva(pool, actor, contextoExp.areaActualId, {
        permitirMesaEnAreaInicial: contextoExp.estadoActual === 'REGISTRADO',
        idPersonaActor,
      });
      if (!tieneCustodia) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No pertenece al área de custodia actual para generar la vista previa del proveído.',
        });
      }

      const parsed = VistaPreviaProveidoDerivacionSchema.parse(req.body);
      const { pdfBuffer } = await generarVistaPreviaProveidoPdf(pool, actor, expedienteId, {
        areaDestinoId: parsed.area_destino_id,
        asunto: parsed.asunto_proveido,
        instruccion: parsed.proveido,
        destinatarioNombre: parsed.destinatario_nombre,
        destinatarioCargo: parsed.destinatario_cargo,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="proveido-vista-previa-${expedienteId.slice(0, 8)}.pdf"`);
      res.setHeader('Content-Length', pdfBuffer.length);
      res.setHeader('X-SIGD-Correlativo-Consumido', 'false');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.status(200).send(pdfBuffer);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/derivaciones/:movimientoId/proveido/pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const movimientoId = String(req.params.movimientoId);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar el Proveído de Derivación.' });
      }
      await asegurarAccesoLecturaDocumentalDerivacion(req, actor, expedienteId);

      const resProv = await pool.query<{
        expediente_cut: string;
        tupa_codigo: string | null;
        tupa_nombre: string | null;
        mov_datos: Record<string, unknown> | null;
        doc_id: string;
        numero_documento: string | null;
        anio_fiscal: number | null;
        asunto: string;
        emitido_en: Date | string | null;
        sha256_preliminar: string | null;
        ao_codigo: string;
        ao_nombre: string;
        ad_codigo: string | null;
        ad_nombre: string | null;
        rem_nombre_live: string | null;
        rec_fecha: Date | string | null;
        rec_datos: Record<string, unknown> | null;
        rec_mov_id: string | null;
        rec_area_nombre: string | null;
      }>(
        `SELECT e.codigo_expediente AS expediente_cut,
                COALESCE(tp.codigo_ref, rv.referencia_fila, v.codigo_ref) AS tupa_codigo,
                COALESCE(tp.denominacion, rv.denominacion_original) AS tupa_nombre,
                mt.datos AS mov_datos,
                di.documento_interno_id::text AS doc_id,
                di.numero_documento,
                di.anio_fiscal,
                di.asunto,
                di.emitido_en,
                di.sha256_preliminar,
                ao.codigo AS ao_codigo,
                ao.nombre AS ao_nombre,
                ad.codigo AS ad_codigo,
                ad.nombre AS ad_nombre,
                COALESCE(NULLIF(TRIM(pn.nombre_completo), ''), cu.usuario) AS rem_nombre_live,
                rec.fecha_hora AS rec_fecha,
                rec.datos AS rec_datos,
                rec.id_movimiento::text AS rec_mov_id,
                a_rec.nombre AS rec_area_nombre
           FROM sigd_rut.movimiento_tramite mt
           JOIN sigd_tra.expediente e ON e.expediente_id = mt.expediente_id
      LEFT JOIN sigd_doc.documento_interno_actuacion_vinculo diav
             ON diav.movimiento_id = mt.id_movimiento AND diav.accion_rutadoc = 'DERIVAR'
           JOIN sigd_doc.documento_interno di
             ON di.documento_interno_id = COALESCE(
                  diav.documento_interno_id,
                  CASE
                    WHEN COALESCE(mt.datos->>'documento_interno_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                      THEN (mt.datos->>'documento_interno_id')::uuid
                    ELSE NULL
                  END
                )
           JOIN sigd_org.area ao ON ao.area_id = di.area_emisora_id
      LEFT JOIN sigd_org.area ad ON ad.area_id = di.area_destinataria_id
      LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = di.emitido_por
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
      LEFT JOIN sigd_doc.expediente_tupa_vinculo v
             ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
      LEFT JOIN sigd_doc.tupa_registro_version rv ON rv.registro_version_id = v.registro_version_id
      LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = rv.registro_version_id
      LEFT JOIN LATERAL (
        SELECT r.*
          FROM sigd_rut.movimiento_tramite r
         WHERE r.expediente_id = e.expediente_id
           AND r.evento = 'RECEPCION'
           AND r.estado_nuevo = 'EN_REVISION'
           AND (r.datos->>'movimiento_derivacion_id' = mt.id_movimiento::text OR r.secuencia > mt.secuencia)
         ORDER BY (r.datos->>'movimiento_derivacion_id' = mt.id_movimiento::text) DESC, (r.estado_anterior = 'DERIVADO') DESC, r.secuencia ASC
         LIMIT 1
      ) rec ON TRUE
      LEFT JOIN sigd_org.area a_rec ON a_rec.area_id::text = COALESCE(rec.datos->>'area_recepcion_id', rec.datos->>'areaId')
          WHERE mt.expediente_id = $1::uuid
            AND (mt.id_movimiento = $2::uuid OR di.documento_interno_id = $2::uuid)
          ORDER BY v.vinculado_en DESC NULLS LAST, tp.activo DESC NULLS LAST
          LIMIT 1`,
        [expedienteId, movimientoId],
      );

      if (resProv.rowCount === 0) {
        throw new NotFoundError({ detail: 'No existe un Proveído de Derivación asociado a la actuación indicada.' });
      }
      const p = resProv.rows[0];
      const md = p.mov_datos ?? {};
      await registrarAuditoriaLecturaSiAuditor(pool, actor, expedienteId, 'proveido_derivacion_pdf', {
        movimiento_id: movimientoId,
        documento_interno_id: p.doc_id,
        numero_documento: p.numero_documento,
      });

      const storage = new MemorandoStorageService();
      let pdfBuffer: Buffer | null = null;
      if (p.sha256_preliminar && !p.rec_mov_id) {
        try {
          pdfBuffer = await storage.obtenerPdfPreparado(p.doc_id, p.sha256_preliminar);
        } catch {
          pdfBuffer = null;
        }
      }

      if (!pdfBuffer) {
        const docs = await obtenerDocumentosVinculadosExpediente(pool, expedienteId);
        const recDatos = p.rec_datos ?? {};
        const recFechaIso = p.rec_fecha
          ? p.rec_fecha instanceof Date
            ? p.rec_fecha.toISOString()
            : String(p.rec_fecha)
          : null;
        pdfBuffer = await renderizarProveidoDerivacionA4({
          modo: 'EMITIDO',
          numeroDocumento: p.numero_documento,
          codigoVerificacion:
            (typeof md.codigo_verificacion_proveido === 'string' && md.codigo_verificacion_proveido) ||
            (p.anio_fiscal ? generarCodigoVerificacionProveido(p.anio_fiscal, p.doc_id) : 'SIGD-PROV'),
          expedienteCut: p.expediente_cut,
          procedimientoTupaCodigo: p.tupa_codigo,
          procedimientoTupaNombre: p.tupa_nombre,
          areaRemitenteCodigo: (typeof md.area_origen_codigo === 'string' && md.area_origen_codigo) || p.ao_codigo,
          areaRemitenteNombre: (typeof md.area_origen_nombre === 'string' && md.area_origen_nombre) || p.ao_nombre,
          remitenteNombre:
            (typeof md.remitente_nombre === 'string' && md.remitente_nombre) || p.rem_nombre_live || 'Operador',
          remitenteRol: (typeof md.remitente_rol === 'string' && md.remitente_rol) || 'PERSONAL',
          remitenteCargo: (typeof md.remitente_cargo === 'string' && md.remitente_cargo) || 'Personal Institucional',
          areaDestinatariaCodigo: (typeof md.area_destino_codigo === 'string' && md.area_destino_codigo) || p.ad_codigo || 'DESTINO',
          areaDestinatariaNombre: (typeof md.area_destino_nombre === 'string' && md.area_destino_nombre) || p.ad_nombre || 'Área Destino',
          destinatarioNombre: typeof md.destinatario === 'string' ? md.destinatario : null,
          destinatarioCargo: null,
          fechaEmisionIso: p.emitido_en
            ? p.emitido_en instanceof Date
              ? p.emitido_en.toISOString()
              : String(p.emitido_en)
            : null,
          asunto: p.asunto,
          instruccion: (typeof md.proveido === 'string' && md.proveido) || (typeof md.motivo === 'string' ? md.motivo : ''),
          documentosVinculados: docs.map((d) => ({
            nombreArchivo: d.nombreArchivo,
            tipoDocumental: d.tipoDocumental,
            folios: d.folios,
            sha256: d.sha256,
          })),
          estadoRecepcion: p.rec_mov_id ? 'RECEPCIONADO' : 'EN_TRANSITO_PENDIENTE_RECEPCION',
          recepcionResumen: p.rec_mov_id && recFechaIso
            ? {
                receptorNombre:
                  (typeof recDatos.receptor_nombre === 'string' && recDatos.receptor_nombre) ||
                  (typeof recDatos.usuarioNombre === 'string' && recDatos.usuarioNombre) ||
                  'Personal de destino',
                receptorCargo:
                  (typeof recDatos.receptor_cargo === 'string' && recDatos.receptor_cargo) || 'Personal de recepción',
                receptorRol: (typeof recDatos.receptor_rol === 'string' && recDatos.receptor_rol) || 'PERSONAL',
                areaReceptoraNombre:
                  (typeof recDatos.area_recepcion_nombre === 'string' && recDatos.area_recepcion_nombre) ||
                  p.rec_area_nombre ||
                  p.ad_nombre ||
                  'Unidad Receptora',
                fechaRecepcionIso: recFechaIso,
                codigoAcuse: typeof recDatos.acuse_codigo === 'string' ? recDatos.acuse_codigo : 'ACUSE-INTERNO',
              }
            : null,
        });
      }

      const esDescarga = req.query.descargar === '1' || req.query.descargar === 'true';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${esDescarga ? 'attachment' : 'inline'}; filename="proveido-${p.doc_id.slice(0, 8)}.pdf"`,
      );
      res.setHeader('Content-Length', pdfBuffer.length);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.status(200).send(pdfBuffer);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/derivaciones/:movimientoId/acuse-recepcion', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const movimientoId = String(req.params.movimientoId);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar el acuse de recepción.' });
      }
      await asegurarAccesoLecturaDocumentalDerivacion(req, actor, expedienteId);
      const { acuse } = await construirPdfAcuseRecepcionInterna(pool, expedienteId, movimientoId);
      await registrarAuditoriaLecturaSiAuditor(pool, actor, expedienteId, 'acuse_recepcion_detalle', {
        movimiento_id: movimientoId,
        codigo_acuse: acuse.codigo_acuse,
      });
      res.status(200).json({ ok: true, acuse_recepcion: acuse });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/derivaciones/:movimientoId/acuse-recepcion/pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const movimientoId = String(req.params.movimientoId);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para descargar el acuse de recepción.' });
      }
      await asegurarAccesoLecturaDocumentalDerivacion(req, actor, expedienteId);
      const { pdfBuffer, acuse } = await construirPdfAcuseRecepcionInterna(pool, expedienteId, movimientoId);
      await registrarAuditoriaLecturaSiAuditor(pool, actor, expedienteId, 'acuse_recepcion_pdf', {
        movimiento_id: movimientoId,
        codigo_acuse: acuse.codigo_acuse,
      });
      const esDescarga = req.query.descargar === '1' || req.query.descargar === 'true';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${esDescarga ? 'attachment' : 'inline'}; filename="acuse-${acuse.codigo_acuse}.pdf"`,
      );
      res.setHeader('Content-Length', pdfBuffer.length);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.status(200).send(pdfBuffer);
    } catch (err) {
      next(err);
    }
  });

  // ===========================================================================
  // Endpoint: Recepción en Área de Destino (T-BE-RD-06 / 5G)
  // ===========================================================================
  const handlerRecepcionar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para recepcionar el expediente.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal el usuario no dispone de facultades para recepcionar expedientes.',
        'Los administrados no tienen autorización para recepcionar expedientes.',
      );

      const contextoExp = await consultarContextoExpediente(expedienteId);
      const tesoreriaHabilitadaTupa = await esTesoreriaCompetenteComoUnidadResponsableTupa(
        pool,
        expedienteId,
        actor,
        contextoExp.areaActualId,
        'EXPEDIENTE_RECIBIR',
      );
      if (!tesoreriaHabilitadaTupa) {
        asegurarSinSoloPoderTecnicoNiFinanciero(actor);
        if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
          throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado para recepcionar expedientes.' });
        }
      }

      const idPersonaActor = await resolverIdPersonaActor(actor);

      // Autoatención
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoExp.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede recepcionar su propio expediente personal.',
      );

      // BOLA: Verificar pertenencia al área de destino o encargatura vigente
      const tieneCustodia = await tieneCustodiaEfectiva(pool, actor, contextoExp.areaActualId, {
        idPersonaActor,
      });
      if (!tieneCustodia) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No pertenece al área de destino para recepcionar el expediente.',
        });
      }

      const bodyRecepcion = RecepcionarExpedienteSchema.parse(req.body ?? {});
      const headerIdem =
        typeof req.headers['idempotency-key'] === 'string'
          ? req.headers['idempotency-key'].trim()
          : undefined;
      const correlationId = getRequestContext()?.correlation_id ?? randomUUID();

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);
        const receptorSnapshot = await resolverSnapshotSeguro(cliente, actor, contextoExp.areaActualId);
        const resRec = await recepcionarExpediente(cliente, expedienteId, {
          receptorSnapshot,
          observacionRecepcion: bodyRecepcion?.observacion_recepcion ?? null,
          claveIdempotencia: bodyRecepcion?.clave_idempotencia ?? headerIdem ?? null,
          correlationId,
          registrarAcuse: true,
        });
        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          idempotente: resRec.idempotente,
          mensaje: resRec.idempotente
            ? 'Recepción ya registrada previamente sin duplicación.'
            : 'Expediente recepcionado exitosamente y acuse electrónico generado.',
          expediente_id: expedienteId,
          expedienteId,
          nuevoEstado: resRec.estadoNuevo,
          movimientoId: resRec.movimientoId,
          fechaHora: resRec.fechaHora,
          ...(resRec.acuseRecepcion ? { acuse_recepcion: resRec.acuseRecepcion } : {}),
        });
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/recepcionar', handlerRecepcionar);
  router.post('/:id/movimientos/recepcionar', handlerRecepcionar);

  // ===========================================================================
  // Endpoint: Atención Resolutiva (T-BE-RD-07 / 5G)
  // ===========================================================================
  const handlerAtender = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const datos = AtenderExpedienteSchema.parse(req.body);

      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para atender el expediente.' });
      }

      const contextoOperacion = resolverContextoOperacion(req, actor);
      if (contextoOperacion === 'PERSONAL') {
        throw new ForbiddenError({
          code: 'CONTEXTO_PERSONAL_SIN_FACULTADES_INSTITUCIONALES',
          detail: 'En contexto personal el usuario no dispone de facultades para resolver expedientes.',
        });
      }

      const esAdministrado = actor.roles.some((r) => ['CIUDADANO', 'ESTUDIANTE'].includes(r));
      if (esAdministrado) {
        throw new ForbiddenError({ detail: 'Los administrados no tienen autorización para atender expedientes.' });
      }

      const contextoExp = await consultarContextoExpediente(expedienteId);
      const idPersonaActor = await resolverIdPersonaActor(actor);

      // Autoatención prohibida
      if (
        (idPersonaActor && idPersonaActor === contextoExp.solicitanteId) ||
        actor.id === contextoExp.solicitanteId
      ) {
        throw new ForbiddenError({
          code: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO',
          detail: 'AUTOATENCION_PROHIBIDA: El solicitante no puede resolver o calificar su propio expediente personal.',
        });
      }

      // Poder técnico ≠ Autoridad de negocio
      const esSoloAdminTecnico =
        actor.roles.some((r) => ['ADMINISTRADOR', 'SUPERADMINISTRADOR', 'SUPER_ADMIN'].includes(r)) &&
        !actor.roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'ESPECIALISTA'].includes(r));

      if (esSoloAdminTecnico) {
        throw new ForbiddenError({
          code: 'PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO',
          detail: 'El perfil técnico posee control del sistema y no confiere facultades de resolución sustantiva ni emisión de dictámenes.',
        });
      }

      const tesoreriaHabilitadaTupa = await esTesoreriaCompetenteComoUnidadResponsableTupa(
        pool,
        expedienteId,
        actor,
        contextoExp.areaActualId,
        'EXPEDIENTE_ATENDER',
      );

      const esRolNoAtencion =
        !tesoreriaHabilitadaTupa &&
        actor.roles.some((r) => ['TESORERIA', 'MESA_PARTES'].includes(r)) &&
        !actor.roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'ESPECIALISTA'].includes(r));
      if (
        esRolNoAtencion ||
        (!tesoreriaHabilitadaTupa &&
          !actor.roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'ESPECIALISTA'].includes(r)))
      ) {
        throw new ForbiddenError({
          code: 'ROL_SIN_FACULTAD_ATENCION',
          detail: 'El rol no dispone de facultades para registrar atención técnica o dictamen.',
        });
      }

      // BOLA: Verificar pertenencia al área de custodia, encargatura o asignación nominal activa en BD
      const tieneCustodiaAtencion = await tieneCustodiaEfectiva(pool, actor, contextoExp.areaActualId, {
        idPersonaActor,
        expedienteId,
        permitirAsignadoIndividual: true,
      });
      if (!tieneCustodiaAtencion) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No cuenta con facultades en el área para atender el expediente.',
        });
      }

      // El rol DIRECTOR no emite dictámenes técnicos ordinarios sin asignación formal o perfil técnico
      if (actor.roles.includes('DIRECTOR') && !actor.roles.includes('SECRETARIO')) {
        const asignacionActiva = await asignacionSvc.obtenerAsignacionActiva(expedienteId);
        const esAsignado =
          asignacionActiva &&
          (asignacionActiva.idUsuario === actor.id ||
            (idPersonaActor && asignacionActiva.idPersona === idPersonaActor));
        if (!esAsignado) {
          throw new ForbiddenError({
            code: 'DIRECTOR_SIN_FACULTAD_DICTAMEN',
            detail: 'El rol DIRECTOR no emite dictámenes técnicos ordinarios sin asignación formal o perfil técnico en el expediente.',
          });
        }
      }

      // Regla de Asignación individual:
      // Si el actor opera como ESPECIALISTA, debe ser el especialista asignado formalmente al expediente
      if (actor.roles.includes('ESPECIALISTA') && !actor.roles.includes('SECRETARIO')) {
        const asignacionActiva = await asignacionSvc.obtenerAsignacionActiva(expedienteId);
        if (!asignacionActiva) {
          throw new ForbiddenError({
            code: 'EXPEDIENTE_NO_ASIGNADO_AL_ESPECIALISTA',
            message: 'El expediente no ha sido asignado formalmente a un especialista para su atención técnica.',
          });
        }
        const esAsignado =
          asignacionActiva.idUsuario === actor.id ||
          (idPersonaActor && asignacionActiva.idPersona === idPersonaActor);
        if (!esAsignado) {
          throw new ForbiddenError({
            code: 'EXPEDIENTE_NO_ASIGNADO_AL_ESPECIALISTA',
            message: 'El expediente no se encuentra asignado a este especialista para su atención técnica.',
          });
        }
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);

        const docSustento = await validarSustentoDocumentalParaActuacion(cliente, {
          expedienteId,
          accionRutaDoc: 'ATENDER',
          areaOrigenId: contextoExp.areaActualId,
          documentoInternoId: datos.documento_interno_id ?? null,
        });

        await atenderExpediente(cliente, expedienteId, {
          ...datos,
          actor_roles: actor.roles,
          actor_id_persona: idPersonaActor,
        });

        if (docSustento) {
          await registrarVinculoMovimientoActuacion(cliente, {
            documento: docSustento,
            expedienteId,
            accionRutaDoc: 'ATENDER',
            creadoPor: actor.id,
            observacion: datos.resultado_resumen,
          });
        }

        // Avanzar workflow si existe (protegido con SAVEPOINT)
        try {
          await cliente.query('SAVEPOINT sp_wf_atender');
          await workflowSvc.avanzarPasoExpediente(
            expedienteId,
            actor.id,
            contextoExp.areaActualId,
            'CIERRE',
            datos.resultado_resumen,
            cliente,
          );
          await cliente.query('RELEASE SAVEPOINT sp_wf_atender');
        } catch {
          await rollbackSavepointSeguro(cliente, 'sp_wf_atender');
        }

        const resEstado = await cliente.query<{ estado: string }>(
          `SELECT COALESCE(u.estado_nuevo, e.estado) AS estado
             FROM sigd_tra.expediente e
             LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
            WHERE e.expediente_id = $1::uuid`,
          [expedienteId],
        );
        const estadoFinal = resEstado.rows[0]?.estado || 'EN_REVISION';
        await cliente.query('COMMIT');

        // Notificación fehaciente con PDF del Memorándum en caso de inasistencia / NSP (únicamente señal estructurada explícita)
        const esInasistencia = datos.es_inasistencia_nsp === true;
        if (esInasistencia) {
          try {
            const { generarMemorandumInasistenciaInstitucional } = await import('../docucore/resoluciones.service.js');
            let cvdMemo: string | undefined;
            try {
              const memoPdf = await generarMemorandumInasistenciaInstitucional(
                pool,
                expedienteId,
                actor.id,
                datos.resultado_resumen,
              );
              cvdMemo = memoPdf.cvd;
            } catch (errMemo) {
              console.warn('Aviso: No se pudo generar PDF de Memorándum NSP:', errMemo);
            }

            const expData = await pool.query<{ correo: string | null; codigo: string; dni: string; nombre: string }>(
              `SELECT COALESCE(pn.correo, cu.correo) as correo,
                      e.codigo_expediente as codigo,
                      p.id_documento as dni,
                      COALESCE(pn.nombre_completo, pn.nombres || ' ' || pn.apellidos, p.id_documento) as nombre
                 FROM sigd_tra.expediente e
                 JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
                 LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
                 LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = p.id_persona
                WHERE e.expediente_id = $1::uuid LIMIT 1`,
              [expedienteId],
            );
            const row = expData.rows[0];
            if (row && row.correo && row.correo.includes('@')) {
              const frontendBase = obtenerUrlBasePublica('http://localhost:5173');
              const pdfUrl = cvdMemo
                ? `${frontendBase}/api/v1/validador/cvd/${encodeURIComponent(cvdMemo)}/pdf`
                : undefined;
              void notificadorInstitucional.notificarInasistenciaEvaluacion({
                correo: row.correo,
                nombreSolicitante: row.nombre || 'Administrado',
                cut: row.codigo || expedienteId,
                motivo: datos.resultado_resumen,
                cvd: cvdMemo,
                documentoUrl: pdfUrl,
                trackingUrl: `${frontendBase}/consulta/${encodeURIComponent(row.codigo || '')}?documento=${encodeURIComponent(row.dni || '')}`,
              }).catch((e) => console.warn('Aviso: Fallo al enviar correo NSP:', e));
            }
          } catch {
            // Ignorar error auxiliar de notificación NSP
          }
        }

        res.status(200).json({
          ok: true,
          mensaje: estadoFinal === 'RESUELTO'
            ? 'Atención resolutiva registrada exitosamente.'
            : 'Atención técnica registrada exitosamente.',
          expediente_id: expedienteId,
          expedienteId,
          nuevoEstado: estadoFinal,
        });
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/atender', handlerAtender);
  router.post('/:id/movimientos/atender', handlerAtender);

  // ===========================================================================
  // Endpoint: Envío a Firma (Transición Canónica EN_REVISION -> EN_FIRMA) (5G)
  // ===========================================================================
  const handlerEnviarAFirma = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para enviar a firma.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal el usuario no dispone de facultades institucionales.',
        'Los administrados no tienen autorización para remitir a firma.',
      );

      const esSoloTesoreriaFirma =
        actor.roles.includes('TESORERIA') &&
        !actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r));
      const contextoExpPrevia = esSoloTesoreriaFirma
        ? await consultarContextoExpediente(expedienteId)
        : null;
      const tesoreriaHabilitadaTupa =
        esSoloTesoreriaFirma && contextoExpPrevia
          ? await esTesoreriaCompetenteComoUnidadResponsableTupa(
              pool,
              expedienteId,
              actor,
              contextoExpPrevia.areaActualId,
              'EXPEDIENTE_ATENDER',
            )
          : false;

      if (!tesoreriaHabilitadaTupa) {
        asegurarSinSoloPoderTecnicoNiFinanciero(actor);
      }

      const tieneFacultadDespacho =
        actor.roles.some((r) => ['SECRETARIO', 'DIRECTOR'].includes(r)) || tesoreriaHabilitadaTupa;
      const esEspecialista = actor.roles.includes('ESPECIALISTA');
      if (esEspecialista && !tieneFacultadDespacho) {
        throw new ForbiddenError({
          code: 'ESPECIALISTA_NO_PUEDE_ELEVAR_A_FIRMA',
          detail: 'El especialista técnico emite dictamen o informe, pero no posee facultad de despacho para elevar directamente a firma. La elevación corresponde a la Secretaría o Jefatura de Despacho.',
        });
      }
      if (!tieneFacultadDespacho) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_DESPACHO_FIRMA',
          detail: 'El usuario no posee facultades de secretaría o despacho para remitir expedientes a firma resolutiva.',
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);

        const docSustentoIdRaw =
          typeof req.body?.documento_interno_id === 'string'
            ? req.body.documento_interno_id.trim()
            : null;
        const contextoFirmaExp = await consultarContextoExpediente(expedienteId);
        const docSustento = await validarSustentoDocumentalParaActuacion(cliente, {
          expedienteId,
          accionRutaDoc: 'ENVIAR_A_FIRMA',
          areaOrigenId: contextoFirmaExp.areaActualId,
          documentoInternoId: docSustentoIdRaw,
        });

        const { pendientes: obsInternasPendientes } = await verificarObservacionesInternasPendientes(
          pool,
          expedienteId,
        );
        if (obsInternasPendientes > 0) {
          throw new ConflictError({
            code: 'OBSERVACION_INTERNA_PENDIENTE',
            message: `Existen ${obsInternasPendientes} observación(es) interna(s) pendiente(s) de respuesta y verificación conforme antes de elevar a firma.`,
          });
        }

        const resultado = await enviarAFirmaExpediente(cliente, expedienteId, {
          resultado_resumen: req.body.resultado_resumen || 'Pase formal para emisión y firma de resolución',
          observacion_interna: req.body.observacion_interna,
          actor_unidad_organica_id: actor.unidadOrganicaId,
          actor_roles: actor.roles,
          exigir_custodia: true,
          actor_id: actor.id,
          actor_id_persona: actor.idPersona ?? null,
          documento_sustento_meta: docSustento,
        });

        if (docSustento && resultado.movimiento_id && resultado.fecha_hora) {
          await registrarVinculoMovimientoActuacion(cliente, {
            documento: docSustento,
            expedienteId,
            accionRutaDoc: 'ENVIAR_A_FIRMA',
            movimientoId: resultado.movimiento_id,
            movimientoFechaHora: resultado.fecha_hora,
            creadoPor: actor.id,
            observacion: req.body.resultado_resumen || 'Pase a despacho de firma sustentado',
          });
        }

        // Avanzar workflow a paso firma si existe (protegido con SAVEPOINT)
        try {
          await cliente.query('SAVEPOINT sp_wf_enviar_firma');
          const contextoExp = await consultarContextoExpediente(expedienteId);
          await workflowSvc.avanzarPasoExpediente(
            expedienteId,
            actor.id,
            contextoExp.areaActualId,
            'ENVIAR_A_FIRMA',
            req.body.resultado_resumen || 'Pase a despacho de firma',
            cliente,
          );
          await cliente.query('RELEASE SAVEPOINT sp_wf_enviar_firma');
        } catch {
          await rollbackSavepointSeguro(cliente, 'sp_wf_enviar_firma');
        }

        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          mensaje: 'Expediente remitido a despacho en estado EN_FIRMA exitosamente.',
          expedienteId,
          nuevoEstado: 'EN_FIRMA',
          ...resultado,
        });
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/enviar-a-firma', handlerEnviarAFirma);

  // ===========================================================================
  // Endpoint: Resolución Formal con Firma (Transición Canónica EN_FIRMA -> RESUELTO) (5G)
  // ===========================================================================
  const handlerResolver = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const datos = AtenderExpedienteSchema.parse(req.body);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para resolver el expediente.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal el usuario no dispone de facultades resolutivas.',
        'Los administrados no tienen facultades resolutivas.',
      );

      const contextoExp = await consultarContextoExpediente(expedienteId);

      // REGLA CANÓNICA: Autoridad resolutiva reservada a DIRECTOR / firmante con facultad de firma
      const rolesNoFirmantes = actor.roles.filter(
        (r) => !['ADMINISTRADOR', 'SUPERADMINISTRADOR', 'SUPER_ADMIN'].includes(r),
      );
      const facultad = await verificarFacultadFirma(pool, actor.id, rolesNoFirmantes);
      if (!facultad.puedeFirmar) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_RESOLUTIVA',
          message: 'Acceso denegado: Se requiere cargo o facultad directiva (DIRECTOR) para emitir la resolución del expediente.',
          detail: facultad.motivo ?? 'El rol administrativo o técnico no confiere facultades de resolución institucional.',
        });
      }

      asegurarSinSoloPoderTecnicoNiFinanciero(actor);

      const idPersonaActor = await resolverIdPersonaActor(actor);
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoExp.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede emitir resolución sobre su propio expediente personal.',
      );

      // Custodia fail-closed del área resolutiva
      const tieneCustodiaResol = await tieneCustodiaEfectiva(pool, actor, contextoExp.areaActualId, {
        idPersonaActor,
      });
      if (!tieneCustodiaResol) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No pertenece al área de custodia resolutiva del expediente para emitir la resolución.',
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);

        const { pendientes: obsInternasPendientes } = await verificarObservacionesInternasPendientes(
          pool,
          expedienteId,
        );
        if (obsInternasPendientes > 0) {
          throw new ConflictError({
            code: 'OBSERVACION_INTERNA_PENDIENTE',
            message: `Existen ${obsInternasPendientes} observación(es) interna(s) pendiente(s) de respuesta y verificación conforme antes de resolver el expediente.`,
          });
        }

        const resultado = await resolverExpedienteConFirma(cliente, expedienteId, datos);

        // Si existe flujo certificado en sigd_rut.expediente_flujo_certificado, actualizarlo a ATENDIDO_NOTIFICADO bajo SAVEPOINT
        try {
          await cliente.query('SAVEPOINT sp_flujo_resolver');
          await cliente.query(
            `UPDATE sigd_rut.expediente_flujo_certificado
                SET estado_flujo = CASE WHEN canal_entrega = 'PRESENCIAL' THEN 'LISTO_PARA_ENTREGA' ELSE 'ATENDIDO_NOTIFICADO' END,
                    visto_bueno_direccion = true,
                    visto_bueno_por = $2::uuid,
                    visto_bueno_en = now(),
                    firmado_digital_por = $2::uuid,
                    firmado_digital_en = now(),
                    documento_valido = true,
                    descarga_habilitada = (canal_entrega = 'DIGITAL'),
                    notificado_en = CASE WHEN canal_entrega = 'DIGITAL' THEN now() ELSE notificado_en END,
                    finalizado_en = CASE WHEN canal_entrega = 'DIGITAL' THEN now() ELSE finalizado_en END,
                    actualizado_en = now()
              WHERE expediente_id = $1::uuid`,
            [expedienteId, actor.id],
          );
          await cliente.query('RELEASE SAVEPOINT sp_flujo_resolver');
        } catch {
          await rollbackSavepointSeguro(cliente, 'sp_flujo_resolver');
        }

        // Avanzar workflow a resolución si existe (protegido con SAVEPOINT)
        try {
          await cliente.query('SAVEPOINT sp_wf_resolver');
          const contextoExp = await consultarContextoExpediente(expedienteId);
          await workflowSvc.avanzarPasoExpediente(
            expedienteId,
            actor.id,
            contextoExp.areaActualId,
            'FIRMA',
            datos.resultado_resumen,
            cliente,
          );
          await cliente.query('RELEASE SAVEPOINT sp_wf_resolver');
        } catch {
          await rollbackSavepointSeguro(cliente, 'sp_wf_resolver');
        }

        // Archivado automático clasificado según tipo de trámite, número e historial
        let archivoAutomatico: ClasificacionArchivoAutomatico | null = null;
        if (req.body?.archivar_automaticamente !== false) {
          try {
            await cliente.query('SAVEPOINT sp_auto_archivar');
            const sug = await calcularArchivoAutomaticoExpediente(cliente, expedienteId);
            await archivarExpediente(cliente, expedienteId, {
              estante: sug.estante,
              balda: sug.balda,
              caja: sug.caja,
              observaciones: sug.observaciones,
              archivado_automatico: true,
              codigo_archivo: sug.codigoArchivo,
              serie_codigo: sug.serieCodigo,
              serie_nombre: sug.serieNombre,
              resumen_historial: sug.resumenHistorial,
            });
            await cliente.query('RELEASE SAVEPOINT sp_auto_archivar');
            archivoAutomatico = sug;
          } catch {
            await rollbackSavepointSeguro(cliente, 'sp_auto_archivar');
            archivoAutomatico = null;
          }
        }

        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          mensaje: archivoAutomatico
            ? `Expediente resuelto y archivado automáticamente (${archivoAutomatico.codigoArchivo}).`
            : 'Expediente resuelto formalmente con firma digitalizada/criptográfica válida.',
          expedienteId,
          nuevoEstado: archivoAutomatico ? 'ARCHIVADO' : 'RESUELTO',
          archivoAutomatico,
          ...resultado,
        });
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/resolver', handlerResolver);

  // ===========================================================================
  // Endpoint: Archivado Formal (T-BE-RD-08 / 5G)
  // ===========================================================================
  const handlerArchivar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const datos = ArchivarExpedienteSchema.parse(req.body);

      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para archivar el expediente.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal el usuario no dispone de facultades para archivar expedientes.',
        'Los administrados no tienen autorización para archivar expedientes.',
      );

      const contextoExp = await consultarContextoExpediente(expedienteId);
      asegurarSinSoloPoderTecnicoNiFinanciero(actor);

      const tienePermisoArchivo = actor.roles.some((r) =>
        ['DIRECTOR', 'SECRETARIO', 'MESA_PARTES'].includes(r),
      );
      if (!tienePermisoArchivo) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_ARCHIVO',
          detail: 'No cuenta con rol habilitado para el archivado físico del expediente.',
        });
      }

      const idPersonaActor = await resolverIdPersonaActor(actor);
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoExp.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede archivar su propio expediente personal.',
      );

      const tieneCustodiaArchivo = await tieneCustodiaEfectiva(pool, actor, contextoExp.areaActualId, {
        permitirMesaEnAreaInicial: true,
        idPersonaActor,
      });
      if (!tieneCustodiaArchivo) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No tiene custodia en el área actual del expediente para archivarlo.',
        });
      }

      if (contextoExp.estadoActual !== 'RESUELTO') {
        throw new DomainError({
          code: 'ESTADO_INVALIDO',
          message: `El expediente en estado ${contextoExp.estadoActual} no puede ser archivado. Solo se pueden archivar expedientes en estado RESUELTO.`,
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);

        const prevalidacion = await prevalidacionArchivo(cliente, {
          expedienteId,
          actor,
          contextoOperacion: resolverContextoOperacion(req, actor),
          idPersonaActor,
          dbControl: pool,
        });
        if (!prevalidacion.elegible) {
          const cod = prevalidacion.codigoBloqueoPrincipal ?? 'PREVALIDACION_ARCHIVO_BLOQUEADA';
          const msg =
            prevalidacion.motivoBloqueoPrincipal ??
            'El expediente no cumple todas las condiciones obligatorias para ser archivado.';
          if (
            cod === 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE' ||
            cod === 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE'
          ) {
            throw new AppError({ status: 503, code: cod, message: msg, detail: msg });
          }
          if (
            [
              'BOLA_VIOLATION_CUSTODIA_AJENA',
              'SIN_FACULTAD_ARCHIVO',
              'AUTOATENCION_PROHIBIDA',
              'PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO',
              'CONTEXTO_PERSONAL_SIN_FACULTADES_INSTITUCIONALES',
            ].includes(cod)
          ) {
            throw new ForbiddenError({ code: cod, detail: msg });
          }
          if (cod === 'ESTADO_INVALIDO' || cod === 'ESTADO_CONCLUIDO') {
            throw new DomainError({ code: cod, message: msg });
          }
          throw new ConflictError({ code: cod, message: msg });
        }

        const docSustento = await validarSustentoDocumentalParaActuacion(cliente, {
          expedienteId,
          accionRutaDoc: 'ARCHIVAR',
          areaOrigenId: contextoExp.areaActualId,
          documentoInternoId: datos.documento_interno_id,
          versionDocumentalEsperada: datos.version_documental_esperada ?? null,
          sha256DocumentoEsperado: datos.sha256_documento_esperado ?? null,
        });

        const clasifAuto = await calcularArchivoAutomaticoExpediente(cliente, expedienteId);
        const esAuto = Boolean(datos.archivado_automatico || !datos.estante || !datos.balda || !datos.caja);

        const resArch = await archivarExpediente(cliente, expedienteId, {
          ...datos,
          estante: datos.estante?.trim() || clasifAuto.estante,
          balda: datos.balda?.trim() || clasifAuto.balda,
          caja: datos.caja?.trim() || clasifAuto.caja,
          observaciones: datos.observaciones?.trim() || clasifAuto.observaciones,
          archivado_automatico: esAuto,
          codigo_archivo: datos.codigo_archivo ?? clasifAuto.codigoArchivo,
          serie_codigo: datos.serie_codigo ?? clasifAuto.serieCodigo,
          serie_nombre: datos.serie_nombre ?? clasifAuto.serieNombre,
          resumen_historial: datos.resumen_historial ?? clasifAuto.resumenHistorial,
          documento_sustento_meta: docSustento,
        });

        if (docSustento) {
          await registrarVinculoMovimientoActuacion(cliente, {
            documento: docSustento,
            expedienteId,
            accionRutaDoc: 'ARCHIVAR',
            movimientoId: resArch.movimiento_id,
            movimientoFechaHora: resArch.fecha_hora,
            creadoPor: actor.id,
            observacion:
              datos.observaciones?.trim() || 'Sustento documental opcional asociado al archivamiento del expediente',
          });
        }

        // Avanzar workflow a paso final cierre si existe (protegido con SAVEPOINT)
        try {
          await cliente.query('SAVEPOINT sp_wf_archivar');
          await workflowSvc.avanzarPasoExpediente(
            expedienteId,
            actor.id,
            contextoExp.areaActualId,
            'CIERRE',
            'Archivado formal del expediente',
            cliente,
          );
          await cliente.query('RELEASE SAVEPOINT sp_wf_archivar');
        } catch {
          await rollbackSavepointSeguro(cliente, 'sp_wf_archivar');
        }

        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          mensaje: 'Archivado físico registrado exitosamente.',
          expediente_id: expedienteId,
          expedienteId,
          movimientoId: resArch.movimiento_id,
          nuevoEstado: 'ARCHIVADO',
          documento_sustento: docSustento,
        });
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/archivar', handlerArchivar);
  router.post('/:id/movimientos/archivar', handlerArchivar);

  router.get('/:id/archivo-sugerido', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar la clasificación automática de archivo.' });
      }
      const clasificacion = await calcularArchivoAutomaticoExpediente(pool, expedienteId);
      res.status(200).json(clasificacion);
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id/prevalidacion-archivo', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para prevalidar archivamiento.' });
      }
      if (actor.puedeVerExpediente) {
        const autorizado = await actor.puedeVerExpediente(expedienteId);
        if (!autorizado) {
          throw new ForbiddenError({
            detail: `No tiene autorización para consultar el expediente ${expedienteId}.`,
          });
        }
      }
      const idPersonaActor = await resolverIdPersonaActor(actor);
      const prevalidacion = await prevalidacionArchivo(pool, {
        expedienteId,
        actor,
        contextoOperacion: resolverContextoOperacion(req, actor),
        idPersonaActor,
      });
      res.status(200).json(prevalidacion);
    } catch (error) {
      next(error);
    }
  });

  // ===========================================================================
  // Endpoint: Acumulación de Expedientes (Art. 160 LPAG)
  // ===========================================================================
  const handlerAcumular = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedientePrincipalId = String(req.params.id);
      const accesorioId = req.body.expedienteAccesorioId || (Array.isArray(req.body.conexos) && req.body.conexos[0]?.id) || req.body.accesorioId;
      const actoResolutivo = req.body.actoResolutivo || req.body.motivo || 'Acumulación de expedientes conexos conforme al Art. 160 LPAG';

      if (!accesorioId) {
        throw new ValidationError({
          message: 'Parámetros inválidos para acumulación.',
          invalidParams: [
            { name: 'expedienteAccesorioId', reason: 'Se requiere el identificador del expediente accesorio a acumular.' },
          ],
        });
      }

      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para acumular expedientes.' });
      }

      if (actor.puedeVerExpediente) {
        const [puedePrincipal, puedeAccesorio] = await Promise.all([
          actor.puedeVerExpediente(expedientePrincipalId),
          actor.puedeVerExpediente(accesorioId),
        ]);
        if (!puedePrincipal || !puedeAccesorio) {
          throw new ForbiddenError({
            detail: !puedePrincipal
              ? `No tiene autorización sobre el expediente principal ${expedientePrincipalId}.`
              : `No tiene autorización sobre el expediente accesorio ${accesorioId}.`,
          });
        }
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal el usuario no dispone de facultades para acumular expedientes.',
        'Los administrados no tienen autorización para acumular expedientes.',
      );

      const [contextoPrincipal, contextoAccesorio] = await Promise.all([
        consultarContextoExpediente(expedientePrincipalId),
        consultarContextoExpediente(accesorioId),
      ]);

      asegurarSinSoloPoderTecnicoNiFinanciero(actor);
      if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_ACUMULACION',
          detail: 'No cuenta con rol operativo autorizado para acumular expedientes.',
        });
      }

      const idPersonaActor = await resolverIdPersonaActor(actor);
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoPrincipal.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede acumular su propio expediente personal.',
      );
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoAccesorio.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede acumular su propio expediente personal.',
      );

      const tieneCustodiaPrincipal = await tieneCustodiaEfectiva(
        pool,
        actor,
        contextoPrincipal.areaActualId,
        { permitirMesaEnAreaInicial: true, idPersonaActor },
      );
      if (!tieneCustodiaPrincipal) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No pertenece al área de custodia del expediente principal para acumular expedientes.',
        });
      }

      if (contextoPrincipal.estadoActual === 'ARCHIVADO' || contextoAccesorio.estadoActual === 'ARCHIVADO') {
        throw new DomainError({
          code: 'ESTADO_INVALIDO',
          message: 'No se pueden acumular expedientes que ya se encuentran en estado ARCHIVADO.',
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedientePrincipalId);
        const resultado = await cliente.query<{ id_acumulacion: string }>(
          'SELECT sigd_tra.acumular_expediente($1::uuid, $2::uuid, $3::text) AS id_acumulacion',
          [expedientePrincipalId, accesorioId, actoResolutivo],
        );
        const idAcumulacion = resultado.rows[0]?.id_acumulacion;

        await insertarEvento(cliente, {
          agregado: 'Expediente',
          tipo_evento: 'ExpedienteAcumulado',
          payload: {
            expediente_principal_id: expedientePrincipalId,
            expediente_accesorio_id: accesorioId,
            acto_resolutivo: actoResolutivo,
            id_acumulacion: idAcumulacion,
          },
        });

        await cliente.query('COMMIT');

        res.status(200).json({
          ok: true,
          mensaje: 'Expediente acumulado formalmente según Art. 160 LPAG.',
          idAcumulacion,
          expedientePrincipalId,
          expedienteAccesorioId: accesorioId,
        });
      } catch (error: any) {
        await cliente.query('ROLLBACK').catch(() => {});
        if (error?.code === '02000') {
          throw new NotFoundError({ detail: error.message || 'Expediente principal o accesorio no encontrado.' });
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/acumular', handlerAcumular);
  router.post('/:id/movimientos/acumular', handlerAcumular);

  // ===========================================================================
  // Endpoint: Observación Formal de Requisitos / Trámite (5G)
  // ===========================================================================
  const handlerObservar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const motivo = req.body.motivo || req.body.observacion || 'Expediente observado por requisitos pendientes';

      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para observar el expediente.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal el usuario no dispone de facultades para registrar observaciones institucionales.',
        'Los administrados no tienen autorización para observar expedientes.',
      );

      const contextoExp = await consultarContextoExpediente(expedienteId);
      asegurarSinSoloPoderTecnicoNiFinanciero(actor);
      if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
        throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado para observar expedientes.' });
      }

      const idPersonaActor = await resolverIdPersonaActor(actor);

      // Autoatención
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoExp.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede auto-observar su propio expediente.',
      );

      // Custodia fail-closed por área (incluye Mesa de Partes en EN_CALIFICACION o encargatura vigente)
      const tieneCustodiaObs = await tieneCustodiaEfectiva(pool, actor, contextoExp.areaActualId, {
        permitirMesaEnAreaInicial: contextoExp.estadoActual === 'EN_CALIFICACION',
        idPersonaActor,
      });

      if (!tieneCustodiaObs) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No tiene custodia sobre el expediente para registrar observaciones.',
        });
      }

      // Validación FSM canónica: únicamente EN_CALIFICACION y EN_REVISION
      const estadosPermitidosObservacion = ['EN_CALIFICACION', 'EN_REVISION'];
      if (!estadosPermitidosObservacion.includes(contextoExp.estadoActual)) {
        throw new DomainError({
          code: 'ESTADO_INVALIDO',
          message: `El expediente en estado ${contextoExp.estadoActual} no puede ser observado.`,
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);
        await observarExpediente(cliente, expedienteId, motivo, {
          personaId: idPersonaActor ?? undefined,
          requisitosAfectados: req.body.requisitosAfectados,
          areaId: (contextoExp.areaActualId || actor.unidadOrganicaId) ?? undefined,
        });
        await cliente.query('COMMIT');

        res.status(200).json({
          ok: true,
          mensaje: 'Observación registrada exitosamente.',
          expedienteId,
          motivo,
          estado: 'OBSERVADO',
          slaPaused: true,
        });
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/observar', handlerObservar);
  router.post('/:id/movimientos/observar', handlerObservar);

  // ===========================================================================
  // Endpoint: Subsanación de Observación (5G)
  // ===========================================================================
  const handlerSubsanar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para subsanar el expediente.' });
      }

      const motivoCrudo: unknown = req.body?.motivo ?? req.body?.detalle;
      const motivo = typeof motivoCrudo === 'string' ? motivoCrudo.trim() : '';
      if (motivo.length < 3) {
        throw new ValidationError({
          invalidParams: [{ name: 'motivo', reason: 'La subsanación requiere un motivo de al menos tres caracteres.' }],
        });
      }

      const contextoExp = await consultarContextoExpediente(expedienteId);
      const idPersonaActor = await resolverIdPersonaActor(actor);

      // Solo titular del expediente o personal de Mesa de Partes en contexto institucional con custodia en ventanilla/área
      const esTitular = Boolean(
        contextoExp.solicitanteId &&
          ((idPersonaActor && idPersonaActor === contextoExp.solicitanteId) ||
            actor.id === contextoExp.solicitanteId),
      );

      if (!esTitular) {
        const contextoOperacion = resolverContextoOperacion(req, actor);
        if (contextoOperacion === 'PERSONAL') {
          throw new ForbiddenError({
            code: 'CONTEXTO_PERSONAL_SIN_FACULTADES_INSTITUCIONALES',
            detail: 'Solo el titular administrado o personal de Mesa de Partes en contexto institucional puede subsanar el expediente.',
          });
        }
        asegurarSinSoloPoderTecnicoNiFinanciero(actor);

        const esMesaConCustodia =
          actor.roles.includes('MESA_PARTES') &&
          (await tieneCustodiaEfectiva(pool, actor, contextoExp.areaActualId, {
            permitirMesaEnAreaInicial: true,
            idPersonaActor,
          }));
        if (!esMesaConCustodia) {
          throw new ForbiddenError({
            code: 'SIN_FACULTAD_SUBSANACION',
            detail: 'Solo el titular administrado o personal de Mesa de Partes puede subsanar el expediente.',
          });
        }
      }

      if (contextoExp.estadoActual !== 'OBSERVADO') {
        throw new DomainError({
          code: 'ESTADO_INVALIDO',
          message: `Solo se pueden subsanar expedientes en estado OBSERVADO (actual: ${contextoExp.estadoActual}).`,
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);
        const resultadoSubsanacion = await subsanarExpediente(cliente, expedienteId, motivo, {
          personaId: idPersonaActor ?? undefined,
          usuarioActorId: actor.id,
          canalSubsanacion: esTitular ? 'CUENTA_AUTENTICADA' : 'VENTANILLA_MESA_PARTES',
        });
        await cliente.query('COMMIT');

        res.status(200).json({
          ok: true,
          mensaje: 'Subsanación registrada exitosamente. Pendiente de inicio de revisión institucional.',
          expedienteId,
          motivo,
          numeroConstancia: resultadoSubsanacion.numeroConstancia,
          movimientoId: resultadoSubsanacion.movimientoId,
          estado: 'SUBSANADO',
          estadoRutaDoc: 'SUBSANADO',
          pestana: 'EN_TRAMITE',
        });
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/subsanar', handlerSubsanar);
  router.post('/:id/movimientos/subsanar', handlerSubsanar);

  // ===========================================================================
  // Endpoint: Iniciar Revisión Formal tras Subsanación (C3.6.2 / RutaDoc FSM)
  // ===========================================================================
  const handlerIniciarRevision = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const motivo = req.body?.motivo ? String(req.body.motivo).trim() : undefined;

      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para iniciar revisión.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal el usuario no dispone de facultades para iniciar revisión de expedientes.',
        'Los administrados no tienen autorización para iniciar revisión de expedientes.',
        'ADMINISTRADO_NO_AUTORIZADO',
      );

      const contextoExp = await consultarContextoExpediente(expedienteId);
      asegurarSinSoloPoderTecnicoNiFinanciero(actor);
      if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
        throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado para iniciar revisión.' });
      }

      const idPersonaActor = await resolverIdPersonaActor(actor);

      // Autoatención prohibida
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoExp.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede iniciar revisión de su propio expediente personal.',
      );

      // Validar estado actual FSM
      if (contextoExp.estadoActual !== 'SUBSANADO') {
        throw new DomainError({
          code: 'ESTADO_INVALIDO',
          message: `Solo se puede iniciar revisión de expedientes en estado SUBSANADO (actual: ${contextoExp.estadoActual}).`,
        });
      }

      // BOLA / Custodia fail-closed sin bypass de DIRECTOR ni ADMINISTRADOR
      const tieneCustodiaInicioRev = await tieneCustodiaEfectiva(pool, actor, contextoExp.areaActualId, {
        permitirMesaEnAreaInicial: true,
        idPersonaActor,
      });
      if (!tieneCustodiaInicioRev) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No pertenece al área responsable ni cuenta con custodia del expediente para iniciar la revisión.',
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);
        const { movimientoId } = await iniciarRevisionExpediente(cliente, expedienteId, motivo);
        await new ExpedienteObservacionService(cliente as any)
          .marcarEnRevisionPorExpediente(expedienteId, cliente)
          .catch(() => undefined);
        await cliente.query('COMMIT');

        res.status(200).json({
          ok: true,
          mensaje: 'Revisión formal del expediente iniciada exitosamente.',
          expediente_id: expedienteId,
          expedienteId,
          movimientoId,
          estado: 'EN_REVISION',
          estadoRutaDoc: 'EN_REVISION',
          nuevoEstado: 'EN_REVISION',
        });
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/iniciar-revision', handlerIniciarRevision);
  router.post('/:id/movimientos/iniciar-revision', handlerIniciarRevision);

  // Endpoint de Calificación / Validación de Evidencia de Requisito
  router.post('/:id/requisitos/:idRequisito/calificar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const idRequisito = String(req.params.idRequisito);
      const { estadoValidacion, observacion } = req.body ?? {};

      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para calificar requisitos.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal el usuario no dispone de facultades para calificar requisitos.',
        'Los administrados no tienen autorización para calificar requisitos.',
      );

      if (!['VALIDADO', 'OBSERVADO'].includes(estadoValidacion)) {
        throw new ValidationError({
          invalidParams: [{ name: 'estadoValidacion', reason: 'Debe ser VALIDADO u OBSERVADO.' }],
        });
      }

      const contextoExp = await consultarContextoExpediente(expedienteId);
      asegurarSinSoloPoderTecnicoNiFinanciero(actor);
      if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
        throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado para calificar requisitos.' });
      }

      const idPersonaActor = await resolverIdPersonaActor(actor);
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoExp.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede calificar requisitos de su propio expediente personal.',
      );

      const tieneCustodiaCalif = await tieneCustodiaEfectiva(pool, actor, contextoExp.areaActualId, {
        permitirMesaEnAreaInicial: true,
        idPersonaActor,
      });
      if (!tieneCustodiaCalif) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No pertenece al área de custodia del expediente para calificar requisitos.',
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const { rows: evRows } = await cliente.query<{ id_evidencia: string }>(`
          SELECT id_evidencia
            FROM sigd_doc.expediente_evidencia_requisito
           WHERE expediente_id = $1::uuid AND id_requisito = $2::uuid
           ORDER BY creado_en DESC
           LIMIT 1
        `, [expedienteId, idRequisito]);

        if (evRows.length > 0) {
          await cliente.query(`
            UPDATE sigd_doc.expediente_evidencia_requisito
               SET estado_validacion = $1,
                   observacion = COALESCE($2, observacion),
                   validado_por = $3::uuid,
                   validado_en = now()
             WHERE id_evidencia = $4::uuid
          `, [estadoValidacion, observacion ?? null, actor.id, evRows[0].id_evidencia]);
        } else {
          const { rows: expRows } = await cliente.query<{ solicitante_id: string }>(`
            SELECT solicitante_id FROM sigd_tra.expediente WHERE expediente_id = $1::uuid
          `, [expedienteId]);

          if (expRows.length > 0) {
            await cliente.query(`
              INSERT INTO sigd_doc.expediente_evidencia_requisito (
                expediente_id, id_requisito, tipo_evidencia, id_persona, id_usuario,
                canal, estado_validacion, observacion, validado_por, validado_en
              ) VALUES (
                $1::uuid, $2::uuid, 'DOCUMENTO', $3::uuid, $4::uuid,
                'PRESENCIAL', $5, $6, $4::uuid, now()
              )
            `, [
              expedienteId,
              idRequisito,
              expRows[0].solicitante_id,
              actor.id,
              estadoValidacion,
              observacion ?? null,
            ]);
          }
        }
        await cliente.query('COMMIT');

        res.status(200).json({
          ok: true,
          mensaje: `Requisito ${estadoValidacion === 'VALIDADO' ? 'conformado' : 'observado'} exitosamente.`,
          expedienteId,
          idRequisito,
          estadoValidacion,
        });
      } catch (err) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  // Endpoint de Consulta Centralizada de Elegibilidad de Derivación
  router.get('/:id/elegibilidad-derivacion', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar elegibilidad.' });
      }
      if (actor.puedeVerExpediente && !(await actor.puedeVerExpediente(expedienteId))) {
        throw new ForbiddenError({ detail: 'No cuenta con autorización para consultar la elegibilidad de este expediente.' });
      }
      const elegibilidad = await evaluarElegibilidadDerivacion(pool, expedienteId);
      res.status(200).json(elegibilidad);
    } catch (error) {
      next(error);
    }
  });

  // ===========================================================================
  // Endpoints: Asignación Operativa Individual (5G)
  // ===========================================================================
  router.post('/:id/asignar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para asignar expediente.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal no se pueden asignar expedientes a funcionarios.',
        'Los administrados no tienen autorización para asignar expedientes.',
      );

      const contextoExp = await consultarContextoExpediente(expedienteId);
      const idPersonaActor = await resolverIdPersonaActor(actor);

      const esSecretario = actor.roles.includes('SECRETARIO');
      const esDirector = actor.roles.includes('DIRECTOR');
      let tieneEncargatura = false;
      if (esDirector) {
        tieneEncargatura = await verificarEncargaturaDespacho(pool, actor.id, contextoExp.areaActualId, idPersonaActor);
      }

      if (!esSecretario && !tieneEncargatura) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_ASIGNACION',
          message: esDirector
            ? 'El rol DIRECTOR no posee facultad de asignación ordinaria de especialistas sin una encargatura o delegación vigente en el área de custodia.'
            : 'Solo el Secretario del área con custodia o funcionario con encargatura/delegación vigente posee facultades para asignar expedientes.',
        });
      }

      asegurarSinSoloPoderTecnicoNiFinanciero(actor);
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoExp.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede gestionar asignaciones de su propio expediente personal.',
      );

      if (!tieneEncargatura && (!actor.unidadOrganicaId || actor.unidadOrganicaId !== contextoExp.areaActualId)) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No pertenece al área de custodia del expediente para gestionar asignaciones.',
        });
      }

      const { idPersona, idUsuario, motivo } = req.body;
      if (!idPersona || !idUsuario || !motivo) {
        throw new ValidationError({
          message: 'Se requieren idPersona, idUsuario y motivo para realizar la asignación operativa.',
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);

        const asignacion = await asignacionSvc.asignarExpediente(
          {
            expedienteId,
            idPersona,
            idUsuario,
            motivo,
            asignadoPorUsuarioId: actor.id,
          },
          cliente,
        );

        // Avanzar workflow a paso de asignación si existe (protegido con SAVEPOINT)
        try {
          await cliente.query('SAVEPOINT sp_wf_asignar');
          const contextoExp = await consultarContextoExpediente(expedienteId);
          await workflowSvc.avanzarPasoExpediente(
            expedienteId,
            actor.id,
            contextoExp.areaActualId,
            'ASIGNACION',
            motivo,
            cliente,
          );
          await cliente.query('RELEASE SAVEPOINT sp_wf_asignar');
        } catch {
          await rollbackSavepointSeguro(cliente, 'sp_wf_asignar');
        }

        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          mensaje: 'Expediente asignado exitosamente al funcionario.',
          asignacion,
        });
      } catch (err) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/desasignar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para desasignar expediente.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal no se pueden desasignar expedientes.',
        'Los administrados no tienen autorización para desasignar expedientes.',
      );

      const contextoExp = await consultarContextoExpediente(expedienteId);
      asegurarSinSoloPoderTecnicoNiFinanciero(actor);
      const idPersonaActor = await resolverIdPersonaActor(actor);
      asegurarNoAutoatencion(
        actor,
        idPersonaActor,
        contextoExp.solicitanteId,
        'AUTOATENCION_PROHIBIDA: El solicitante no puede gestionar asignaciones de su propio expediente personal.',
      );

      const esSecretario = actor.roles.includes('SECRETARIO');
      const esDirector = actor.roles.includes('DIRECTOR');
      let tieneEncargatura = false;
      if (esDirector) {
        tieneEncargatura = await verificarEncargaturaDespacho(pool, actor.id, contextoExp.areaActualId, idPersonaActor);
      }

      if (!esSecretario && !tieneEncargatura) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_ASIGNACION',
          message: esDirector
            ? 'El rol DIRECTOR no posee facultad de asignación ordinaria de especialistas sin una encargatura o delegación vigente en el área de custodia.'
            : 'Solo el Secretario del área con custodia o funcionario con encargatura/delegación vigente posee facultades para desasignar expedientes.',
        });
      }

      if (!tieneEncargatura && (!actor.unidadOrganicaId || actor.unidadOrganicaId !== contextoExp.areaActualId)) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No pertenece al área de custodia del expediente para gestionar asignaciones.',
        });
      }

      const motivo = req.body?.motivo || 'Desasignación operativa por reubicación o cese';

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);
        await asignacionSvc.desasignarExpediente(expedienteId, actor.id, motivo, cliente);
        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          mensaje: 'Expediente desasignado exitosamente. La custodia continúa en el área institucional.',
        });
      } catch (err) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id/asignacion', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar asignaciones.' });
      }
      if (actor.puedeVerExpediente) {
        const autorizado = await actor.puedeVerExpediente(expedienteId);
        if (!autorizado) {
          throw new ForbiddenError({
            detail: `No tiene autorización para ver la asignación del expediente ${expedienteId}.`,
          });
        }
      }
      const activaRaw = await asignacionSvc.obtenerAsignacionActiva(expedienteId);
      const historialRaw = await asignacionSvc.listarHistorialAsignaciones(expedienteId);
      const contextoOperacion = resolverContextoOperacion(req, actor);
      const idPersonaActor = await resolverIdPersonaActor(actor);
      const contextoExp = await consultarContextoExpediente(expedienteId);
      const esTitularPropio = Boolean(
        (idPersonaActor && idPersonaActor === contextoExp.solicitanteId) ||
          actor.id === contextoExp.solicitanteId,
      );
      const puedeVerNombreAsignado =
        contextoOperacion === 'INSTITUCIONAL' &&
        !esTitularPropio &&
        actor.roles.some((r) =>
          ['DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES', 'TESORERIA', 'ADMINISTRADOR', 'SUPERADMINISTRADOR'].includes(r),
        );

      const sanitizarAsignacion = <T extends Record<string, any> | null>(item: T): T => {
        if (!item || puedeVerNombreAsignado) return item;
        const { nombreCompleto: _nc, personaNombre: _pn, usuario: _u, ...rest } = item;
        return rest as T;
      };

      const activa = sanitizarAsignacion(activaRaw);
      const historial = historialRaw.map((h) => sanitizarAsignacion(h));
      const candidatos = puedeVerNombreAsignado
        ? await asignacionSvc.listarCandidatosAsignacion(expedienteId)
        : [];
      res.status(200).json({
        ok: true,
        activa,
        historial,
        candidatos,
      });
    } catch (error) {
      next(error);
    }
  });

  // ===========================================================================
  // Endpoints: Observaciones y Trazabilidad Estructurada (5G)
  // ===========================================================================
  router.get('/:id/observaciones', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar observaciones.' });
      }
      if (actor.puedeVerExpediente) {
        const autorizado = await actor.puedeVerExpediente(expedienteId);
        if (!autorizado) {
          throw new ForbiddenError({
            detail: `No tiene autorización para ver las observaciones del expediente ${expedienteId}.`,
          });
        }
      }
      const observaciones = await observacionSvc.listarObservacionesPorExpediente(expedienteId);
      res.status(200).json({
        ok: true,
        observaciones,
        total: observaciones.length,
      });
    } catch (error) {
      next(error);
    }
  });

  // ===========================================================================
  // Endpoints: Motor de Workflow Versionado (5G)
  // ===========================================================================
  router.get('/:id/workflow', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar workflow.' });
      }
      if (actor.puedeVerExpediente) {
        const autorizado = await actor.puedeVerExpediente(expedienteId);
        if (!autorizado) {
          throw new ForbiddenError({
            detail: `No tiene autorización para ver el workflow del expediente ${expedienteId}.`,
          });
        }
      }
      const instancia = await workflowSvc.obtenerInstanciaPorExpediente(expedienteId);
      res.status(200).json({
        ok: true,
        instancia,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/workflows/definiciones', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para registrar workflow.' });
      }
      const esAdmin = actor.roles.some((r) => ['ADMINISTRADOR', 'DIRECTOR'].includes(r));
      if (!esAdmin) {
        throw new ForbiddenError({ detail: 'Se requiere rol directivo o administrativo para definir workflows.' });
      }

      const definicion = await workflowSvc.registrarDefinicion(req.body);
      res.status(201).json({
        ok: true,
        mensaje: 'Definición de workflow registrada exitosamente.',
        definicion,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/workflows/versiones', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para versionar workflow.' });
      }
      const esAdmin = actor.roles.some((r) => ['ADMINISTRADOR', 'DIRECTOR'].includes(r));
      if (!esAdmin) {
        throw new ForbiddenError({ detail: 'Se requiere rol directivo o administrativo para versionar workflows.' });
      }

      const version = await workflowSvc.registrarVersion(req.body);
      res.status(201).json({
        ok: true,
        mensaje: 'Versión de workflow registrada exitosamente.',
        version,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/workflows/asociar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para asociar workflow.' });
      }
      const esAdmin = actor.roles.some((r) => ['ADMINISTRADOR', 'DIRECTOR'].includes(r));
      if (!esAdmin) {
        throw new ForbiddenError({ detail: 'Se requiere rol directivo o administrativo para asociar workflows.' });
      }

      const { idProcedimiento, idVersionWorkflow } = req.body;
      if (!idProcedimiento || !idVersionWorkflow) {
        throw new ValidationError({ message: 'Se requieren idProcedimiento e idVersionWorkflow.' });
      }

      await workflowSvc.asociarWorkflowAProcedimiento(idProcedimiento, idVersionWorkflow);
      res.status(200).json({
        ok: true,
        mensaje: 'Workflow versionado asociado exitosamente al procedimiento.',
      });
    } catch (error) {
      next(error);
    }
  });

  // ===========================================================================
  // Endpoint: Consulta de Acumulaciones (Art. 160 LPAG)
  // ===========================================================================
  const handlerListarAcumulaciones = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (actor?.puedeVerExpediente) {
        const autorizado = await actor.puedeVerExpediente(expedienteId);
        if (!autorizado) {
          throw new ForbiddenError({
            detail: `No tiene autorización para ver las acumulaciones del expediente ${expedienteId}.`,
          });
        }
      }

      const resultado = await pool.query(`
        SELECT
          a.id_acumulacion,
          a.expediente_principal,
          ep.codigo_expediente AS codigo_principal,
          a.expediente_accesorio,
          ea.codigo_expediente AS codigo_accesorio,
          a.acto_resolutivo,
          a.estado,
          a.fecha_acumulacion,
          a.fecha_desacumulacion
        FROM sigd_tra.expediente_acumulacion a
        JOIN sigd_tra.expediente ep ON ep.expediente_id = a.expediente_principal
        JOIN sigd_tra.expediente ea ON ea.expediente_id = a.expediente_accesorio
        WHERE (a.expediente_principal = $1::uuid OR a.expediente_accesorio = $1::uuid)
          AND a.estado = 'ACUMULADO'
        ORDER BY a.fecha_acumulacion DESC
      `, [expedienteId]);

      res.status(200).json({
        ok: true,
        acumulaciones: resultado.rows,
        total: resultado.rowCount,
      });
    } catch (error) {
      next(error);
    }
  };

  router.get('/:id/acumulaciones', handlerListarAcumulaciones);
  router.get('/:id/movimientos/acumulaciones', handlerListarAcumulaciones);

  // ===========================================================================
  // Bloque 6A-4 — Observaciones Internas, Devolución Controlada y Respuestas
  // (Circuito B entre unidades institucionales; no altera subsanación ciudadana C)
  // ===========================================================================
  async function validarBaseOperativaInstitucional(
    req: Request,
    expedienteId: string,
    mensajePersonal: string,
    mensajeAdmin: string,
    mensajeAutoatencion: string,
    clienteOrPool: Pool | PoolClient,
  ): Promise<{
    actor: ActorRutaDoc;
    contextoExp: ContextoExpedienteRutaDoc;
    idPersonaActor: string | null;
    esTesoreria: boolean;
    tesoreriaHabilitadaTupa: boolean;
  }> {
    const actor = await resolverActor(req);
    if (!actor) {
      throw new UnauthorizedError({ detail: 'Autenticación requerida para ejecutar esta actuación interna.' });
    }
    validarActorNoAdministradoNiPersonal(req, actor, mensajePersonal, mensajeAdmin);

    const esTesoreria =
      actor.roles.includes('TESORERIA') &&
      !actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r));
    if (!esTesoreria) {
      asegurarSinSoloPoderTecnicoNiFinanciero(
        actor,
        'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
        'El rol TESORERIA no posee facultades documentarias fuera de su unidad responsable TUPA.',
      );
      if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
        throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado.' });
      }
    }

    const contextoExp = await consultarContextoExpediente(expedienteId);
    const idPersonaActor = await resolverIdPersonaActor(actor);
    asegurarNoAutoatencion(actor, idPersonaActor, contextoExp.solicitanteId, mensajeAutoatencion);

    const tesoreriaHabilitadaTupa = esTesoreria
      ? await esTesoreriaCompetenteComoUnidadResponsableTupa(
          clienteOrPool,
          expedienteId,
          actor,
          contextoExp.areaActualId,
          'EXPEDIENTE_DERIVAR',
        )
      : false;
    if (esTesoreria && !tesoreriaHabilitadaTupa) {
      throw new ForbiddenError({
        code: 'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
        detail: 'El rol TESORERIA no posee competencia sobre este expediente.',
      });
    }

    return { actor, contextoExp, idPersonaActor, esTesoreria, tesoreriaHabilitadaTupa };
  }

  router.get('/:id/observaciones-internas', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para consultar observaciones internas.' });
      }
      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal no puede consultar observaciones internas institucionales.',
        'Los administrados no tienen acceso a observaciones internas entre unidades.',
      );
      if (actor.puedeVerExpediente) {
        const autorizado = await actor.puedeVerExpediente(expedienteId);
        if (!autorizado) {
          throw new ForbiddenError({
            detail: `No tiene autorización para consultar las observaciones internas del expediente ${expedienteId}.`,
          });
        }
      }

      const contextoExp = await consultarContextoExpediente(expedienteId);
      const [observaciones, rutasDevolucion, notifRes] = await Promise.all([
        listarObservacionesInternasExpediente(pool, expedienteId),
        evaluarRutasDevolucionPermitidas(pool, expedienteId, contextoExp.areaActualId, enrutabilidadSvc, tupaDestinoSvc),
        pool
          .query<{
            id: string;
            asunto: string;
            tipo_acto: string;
            cut: string | null;
            estado: string;
            fecha_deposito: Date | string;
            fecha_lectura: Date | string | null;
            cuerpo: any;
          }>(
            `SELECT id::text, asunto, tipo_acto, cut, estado, fecha_deposito, fecha_lectura, cuerpo
               FROM sigd_auth.notificacion_casilla
              WHERE usuario_id = $1::uuid
                AND referencia = $2
                AND tipo_acto = ANY($3::text[])
              ORDER BY fecha_deposito DESC
              LIMIT 20`,
            [actor.id, expedienteId, [...TIPOS_ACTO_CASILLERO_INTERNO_RUTADOC]],
          )
          .catch(() => ({ rows: [] as any[] })),
      ]);

      res.status(200).json({
        ok: true,
        observaciones,
        total: observaciones.length,
        rutasDevolucion,
        notificacionesInternas: notifRes.rows.map((n) => ({
          id: n.id,
          asunto: n.asunto,
          tipoActo: n.tipo_acto,
          cut: n.cut ?? null,
          estado: n.estado,
          fechaDeposito:
            typeof n.fecha_deposito === 'string' ? n.fecha_deposito : n.fecha_deposito.toISOString(),
          fechaLectura:
            n.fecha_lectura == null
              ? null
              : typeof n.fecha_lectura === 'string'
                ? n.fecha_lectura
                : n.fecha_lectura.toISOString(),
          cuerpo: typeof n.cuerpo === 'object' && n.cuerpo ? n.cuerpo : {},
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  const handlerRegistrarObsInterna = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const datos = RegistrarObservacionInternaSchema.parse(req.body ?? {});
      const headerIdem =
        typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : undefined;
      if (headerIdem && datos.clave_idempotencia && headerIdem !== datos.clave_idempotencia) {
        throw new ConflictError({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Conflicto de idempotencia: Idempotency-Key difiere de clave_idempotencia.',
        });
      }
      if (headerIdem && !datos.clave_idempotencia) {
        datos.clave_idempotencia = headerIdem;
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);

        const { actor, contextoExp, idPersonaActor } = await validarBaseOperativaInstitucional(
          req,
          expedienteId,
          'En contexto personal no puede registrar observaciones internas.',
          'Los administrados no tienen autorización para registrar observaciones internas.',
          'AUTOATENCION_PROHIBIDA: El solicitante no puede observar internamente su propio expediente.',
          cliente,
        );

        const tieneCustodia = await tieneCustodiaEfectiva(cliente, actor, contextoExp.areaActualId, {
          permitirMesaEnAreaInicial: contextoExp.estadoActual === 'EN_CALIFICACION',
          idPersonaActor,
        });
        if (!tieneCustodia) {
          throw new ForbiddenError({
            code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
            detail: 'No tiene custodia vigente del expediente para registrar observaciones internas.',
          });
        }

        const resExpCut = await cliente.query<{ codigo_expediente: string }>(
          `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
          [expedienteId],
        );
        const cut = resExpCut.rows[0]?.codigo_expediente ?? expedienteId;

        const out = await registrarObservacionInterna(cliente, {
          expedienteId,
          cut,
          estadoActual: contextoExp.estadoActual,
          areaActualId: contextoExp.areaActualId,
          usuarioActorId: actor.id,
          personaActorId: idPersonaActor ?? actor.id,
          datos,
          enrutabilidadSvc,
          tupaDestinoSvc,
        });

        await cliente.query('COMMIT');
        res.status(out.idempotente ? 200 : 201).json({
          ok: true,
          idempotente: out.idempotente,
          observacion: out.observacion,
          mensaje: out.idempotente
            ? 'Observación interna idempotente recuperada sin duplicación.'
            : 'Observación interna registrada exitosamente.',
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };
  router.post('/:id/observaciones-internas', handlerRegistrarObsInterna);
  router.post('/:id/movimientos/observaciones-internas', handlerRegistrarObsInterna);

  const handlerDevolverExpediente = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const datos = DevolverExpedienteSchema.parse(req.body ?? {});
      const headerIdem =
        typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : undefined;
      if (headerIdem && datos.clave_idempotencia && headerIdem !== datos.clave_idempotencia) {
        throw new ConflictError({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Conflicto de idempotencia: Idempotency-Key difiere de clave_idempotencia.',
        });
      }
      if (headerIdem && !datos.clave_idempotencia) {
        datos.clave_idempotencia = headerIdem;
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);

        const actor = await resolverActor(req);
        if (!actor) {
          throw new UnauthorizedError({ detail: 'Autenticación requerida para devolver el expediente.' });
        }
        validarActorNoAdministradoNiPersonal(
          req,
          actor,
          'En contexto personal el usuario no dispone de facultades para devolver expedientes.',
          'Los administrados no tienen autorización para devolver expedientes.',
        );
        const esTesoreria =
          actor.roles.includes('TESORERIA') &&
          !actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r));
        if (!esTesoreria) {
          asegurarSinSoloPoderTecnicoNiFinanciero(
            actor,
            'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
            'El rol TESORERIA no posee facultades para devolver expedientes documentarios.',
          );
          if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
            throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado para devolver expedientes.' });
          }
        }

        const contextoExp = await consultarContextoExpediente(expedienteId);
        const idPersonaActor = await resolverIdPersonaActor(actor);
        asegurarNoAutoatencion(
          actor,
          idPersonaActor,
          contextoExp.solicitanteId,
          'AUTOATENCION_PROHIBIDA: El solicitante no puede devolver su propio expediente personal.',
        );

        if (esTesoreria) {
          const destinoTupaPre = await tupaDestinoSvc.resolverDestinoTupa(expedienteId, cliente);
          if (
            !destinoTupaPre.vinculadoTupa ||
            !actor.unidadOrganicaId ||
            destinoTupaPre.unidadResponsableId !== actor.unidadOrganicaId
          ) {
            throw new ForbiddenError({
              code: 'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
              detail: 'El rol TESORERIA no posee competencia para devolver este expediente.',
            });
          }
        }

        // Reintento idempotente seguro tras transferencia de custodia por devolución
        if (datos.clave_idempotencia) {
          const retry = await consultarReintentoIdempotenteDevolucion(cliente, expedienteId, actor.id, {
            clave_idempotencia: datos.clave_idempotencia,
            area_destino_id: datos.area_destino_id,
            motivo: datos.motivo,
            observacion_interna_id: datos.observacion_interna_id ?? null,
            documento_interno_id: datos.documento_interno_id ?? null,
            version_documental_esperada: datos.version_documental_esperada ?? null,
            sha256_documento_esperado: datos.sha256_documento_esperado ?? null,
          });
          if (retry) {
            const areaOrigenRetry = retry.area_origen_id ?? contextoExp.areaActualId;
            if (esTesoreria) {
              const okTes = await esTesoreriaCompetenteComoUnidadResponsableTupa(
                cliente,
                expedienteId,
                actor,
                areaOrigenRetry,
                'EXPEDIENTE_DERIVAR',
              );
              if (!okTes) {
                throw new ForbiddenError({
                  code: 'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
                  detail: 'El rol TESORERIA no posee facultades para devolver expedientes documentarios.',
                });
              }
            } else {
              const okFac = await verificarFacultadDerivacion(cliente, actor, areaOrigenRetry, idPersonaActor);
              if (!okFac) {
                throw new ForbiddenError({
                  code: 'SIN_FACULTAD_DERIVACION',
                  detail: 'No posee facultad explícita ni delegación vigente para devolver este expediente.',
                });
              }
            }
            const okPert = await tieneCustodiaEfectiva(cliente, actor, areaOrigenRetry, {
              permitirMesaEnAreaInicial: actor.roles.includes('MESA_PARTES'),
              idPersonaActor,
            });
            if (!okPert) {
              throw new ForbiddenError({
                code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
                detail: 'El operador no conserva pertenencia en la unidad que ejecutó la devolución.',
              });
            }

            await cliente.query('COMMIT');
            res.status(200).json({
              ok: true,
              idempotente: true,
              estado: 'DERIVADO',
              estadoRecepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION',
              areaOrigenId: retry.area_origen_id,
              areaDestinoId: retry.area_destino_id,
              movimientoId: retry.id_movimiento,
              observacionInternaId: retry.observacion_interna_id,
              expedienteId,
              nuevoEstado: 'DERIVADO',
              mensaje: 'Devolución controlada idempotente ya registrada previamente sin duplicación.',
            });
            return;
          }
        }

        const tesOkActual = esTesoreria
          ? await esTesoreriaCompetenteComoUnidadResponsableTupa(
              cliente,
              expedienteId,
              actor,
              contextoExp.areaActualId,
              'EXPEDIENTE_DERIVAR',
            )
          : false;
        if (esTesoreria && !tesOkActual) {
          throw new ForbiddenError({
            code: 'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
            detail: 'El rol TESORERIA no posee competencia en la custodia actual.',
          });
        }

        const tieneFacultad =
          tesOkActual ||
          (await verificarFacultadDerivacion(cliente, actor, contextoExp.areaActualId, idPersonaActor));
        if (!tieneFacultad) {
          throw new ForbiddenError({
            code: 'SIN_FACULTAD_DERIVACION',
            detail: 'No posee facultad explícita ni delegación vigente para devolver este expediente.',
          });
        }

        const tieneCustodia = await tieneCustodiaEfectiva(cliente, actor, contextoExp.areaActualId, {
          idPersonaActor,
        });
        if (!tieneCustodia) {
          throw new ForbiddenError({
            code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
            detail: 'No pertenece al área de custodia actual para devolver el expediente.',
          });
        }

        const resExpCut = await cliente.query<{ codigo_expediente: string }>(
          `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
          [expedienteId],
        );
        const cut = resExpCut.rows[0]?.codigo_expediente ?? expedienteId;

        const out = await devolverExpedienteControlado(cliente, {
          expedienteId,
          cut,
          estadoActual: contextoExp.estadoActual,
          areaActualId: contextoExp.areaActualId,
          usuarioActorId: actor.id,
          personaActorId: idPersonaActor ?? actor.id,
          datos,
          enrutabilidadSvc,
          tupaDestinoSvc,
        });

        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          idempotente: out.idempotente,
          estado: 'DERIVADO',
          estadoRecepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION',
          areaOrigenId: out.areaOrigenId,
          areaDestinoId: out.areaDestinoId,
          movimientoId: out.movimientoId,
          observacionInterna: out.observacionInterna,
          observacionInternaId: out.observacionInterna?.observacionInternaId ?? null,
          documento_sustento: out.documentoSustento,
          expedienteId,
          nuevoEstado: 'DERIVADO',
          mensaje: 'Devolución controlada registrada exitosamente hacia la unidad remitente inmediata.',
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };
  router.post('/:id/devolver', handlerDevolverExpediente);
  router.post('/:id/movimientos/devolver', handlerDevolverExpediente);

  router.post(
    '/:id/observaciones-internas/:obsId/responder',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const expedienteId = String(req.params.id);
        const observacionId = String(req.params.obsId);
        const datos = ResponderObservacionInternaSchema.parse(req.body ?? {});
        const headerIdem =
          typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : undefined;
        if (headerIdem && datos.clave_idempotencia && headerIdem !== datos.clave_idempotencia) {
          throw new ConflictError({
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Conflicto de idempotencia: Idempotency-Key difiere de clave_idempotencia.',
          });
        }
        if (headerIdem && !datos.clave_idempotencia) {
          datos.clave_idempotencia = headerIdem;
        }

        const cliente = await pool.connect();
        try {
          await cliente.query('BEGIN');
          await bloquearExpedienteRutaDoc(cliente, expedienteId);

          const actor = await resolverActor(req);
          if (!actor) {
            throw new UnauthorizedError({ detail: 'Autenticación requerida para responder observación interna.' });
          }
          validarActorNoAdministradoNiPersonal(
            req,
            actor,
            'En contexto personal no puede responder observaciones internas institucionales.',
            'Los administrados no pueden responder observaciones internas entre unidades; utilice su canal de subsanación ciudadana.',
          );
          const esTesoreria =
            actor.roles.includes('TESORERIA') &&
            !actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r));
          if (!esTesoreria) {
            asegurarSinSoloPoderTecnicoNiFinanciero(
              actor,
              'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
              'El rol TESORERIA no posee facultades documentarias fuera de su unidad competente.',
            );
            if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
              throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado.' });
            }
          }

          const contextoExp = await consultarContextoExpediente(expedienteId);
          const idPersonaActor = await resolverIdPersonaActor(actor);
          asegurarNoAutoatencion(
            actor,
            idPersonaActor,
            contextoExp.solicitanteId,
            'AUTOATENCION_PROHIBIDA: El solicitante no puede responder observaciones internas de su propio expediente.',
          );

          const resObsTarget = await cliente.query<{ area_destino_id: string }>(
            `SELECT area_destino_id::text
               FROM sigd_rut.observacion_interna_expediente
              WHERE observacion_interna_id = $1::uuid AND expediente_id = $2::uuid`,
            [observacionId, expedienteId],
          );
          if ((resObsTarget.rowCount ?? 0) === 0) {
            throw new NotFoundError({ detail: 'Observación interna no encontrada para este expediente.' });
          }
          const areaObservadaId = resObsTarget.rows[0].area_destino_id;

          if (esTesoreria) {
            const okTes = await esTesoreriaCompetenteComoUnidadResponsableTupa(
              cliente,
              expedienteId,
              actor,
              areaObservadaId,
              'EXPEDIENTE_DERIVAR',
            );
            if (!okTes) {
              throw new ForbiddenError({
                code: 'ROL_FINANCIERO_SIN_FACULTAD_DERIVAR',
                detail: 'El rol TESORERIA no posee competencia sobre la unidad observada.',
              });
            }
          }

          const tienePertenenciaDestino = await tieneCustodiaEfectiva(cliente, actor, areaObservadaId, {
            permitirMesaEnAreaInicial: false,
            idPersonaActor,
          });
          const resExpCut = await cliente.query<{ codigo_expediente: string }>(
            `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
            [expedienteId],
          );
          const cut = resExpCut.rows[0]?.codigo_expediente ?? expedienteId;

          const out = await responderObservacionInterna(cliente, {
            expedienteId,
            cut,
            estadoActual: contextoExp.estadoActual,
            areaActualId: contextoExp.areaActualId,
            observacionId,
            usuarioActorId: actor.id,
            personaActorId: idPersonaActor ?? actor.id,
            actorUnidadOrganicaId: actor.unidadOrganicaId,
            tienePertenenciaDestino,
            datos,
          });

          await cliente.query('COMMIT');
          res.status(200).json({
            ok: true,
            idempotente: out.idempotente,
            observacion: out.observacion,
            mensaje: out.idempotente
              ? 'Respuesta interna idempotente recuperada sin duplicación.'
              : 'Respuesta interna registrada. Pendiente de verificación por la unidad observadora.',
          });
        } catch (error) {
          await cliente.query('ROLLBACK').catch(() => undefined);
          throw error;
        } finally {
          cliente.release();
        }
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:id/observaciones-internas/:obsId/verificar',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const expedienteId = String(req.params.id);
        const observacionId = String(req.params.obsId);
        const datos = VerificarObservacionInternaSchema.parse(req.body ?? {});
        const headerIdem =
          typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : undefined;
        if (headerIdem && datos.clave_idempotencia && headerIdem !== datos.clave_idempotencia) {
          throw new ConflictError({
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Conflicto de idempotencia: Idempotency-Key difiere de clave_idempotencia.',
          });
        }
        if (headerIdem && !datos.clave_idempotencia) {
          datos.clave_idempotencia = headerIdem;
        }

        const cliente = await pool.connect();
        try {
          await cliente.query('BEGIN');
          await bloquearExpedienteRutaDoc(cliente, expedienteId);

          const actor = await resolverActor(req);
          if (!actor) {
            throw new UnauthorizedError({ detail: 'Autenticación requerida para verificar la corrección.' });
          }
          validarActorNoAdministradoNiPersonal(
            req,
            actor,
            'En contexto personal no puede verificar observaciones internas.',
            'Los administrados no tienen autorización para verificar observaciones internas.',
          );
          asegurarSinSoloPoderTecnicoNiFinanciero(actor);
          if (!actor.roles.some((r) => ROLES_NEGOCIO_DOCUMENTAL.includes(r))) {
            throw new ForbiddenError({ detail: 'No cuenta con rol operativo habilitado.' });
          }

          const contextoExp = await consultarContextoExpediente(expedienteId);
          const idPersonaActor = await resolverIdPersonaActor(actor);
          asegurarNoAutoatencion(
            actor,
            idPersonaActor,
            contextoExp.solicitanteId,
            'AUTOATENCION_PROHIBIDA: El solicitante no puede verificar observaciones internas de su expediente.',
          );

          const resObsOrig = await cliente.query<{ area_emisora_id: string }>(
            `SELECT area_emisora_id::text
               FROM sigd_rut.observacion_interna_expediente
              WHERE observacion_interna_id = $1::uuid AND expediente_id = $2::uuid`,
            [observacionId, expedienteId],
          );
          if ((resObsOrig.rowCount ?? 0) === 0) {
            throw new NotFoundError({ detail: 'Observación interna no encontrada para este expediente.' });
          }
          const areaEmisoraId = resObsOrig.rows[0].area_emisora_id;
          const tienePertenenciaEmisora = await tieneCustodiaEfectiva(cliente, actor, areaEmisoraId, {
            permitirMesaEnAreaInicial: false,
            idPersonaActor,
          });

          const resExpCut = await cliente.query<{ codigo_expediente: string }>(
            `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
            [expedienteId],
          );
          const cut = resExpCut.rows[0]?.codigo_expediente ?? expedienteId;

          const out = await verificarObservacionInterna(cliente, {
            expedienteId,
            cut,
            observacionId,
            usuarioActorId: actor.id,
            personaActorId: idPersonaActor ?? actor.id,
            tienePertenenciaEmisora,
            datos,
          });

          await cliente.query('COMMIT');
          res.status(200).json({
            ok: true,
            idempotente: out.idempotente,
            observacion: out.observacion,
            mensaje:
              datos.resultado === 'CONFORME'
                ? 'Corrección interna verificada como conforme.'
                : 'Corrección interna rechazada; la observación permanece abierta.',
          });
        } catch (error) {
          await cliente.query('ROLLBACK').catch(() => undefined);
          throw error;
        } finally {
          cliente.release();
        }
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/:id/notificaciones-internas/:notifId/leida',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await resolverActor(req);
        if (!actor) {
          throw new UnauthorizedError({ detail: 'Autenticación requerida.' });
        }
        validarActorNoAdministradoNiPersonal(
          req,
          actor,
          'No disponible en contexto personal.',
          'No disponible para administrados.',
        );
        const upd = await pool.query(
          `UPDATE sigd_auth.notificacion_casilla
              SET estado = 'LEIDO',
                  fecha_lectura = COALESCE(fecha_lectura, now())
            WHERE id = $1::uuid
              AND usuario_id = $2::uuid
              AND referencia = $3
              AND tipo_acto = ANY($4::text[])`,
          [
            String(req.params.notifId),
            actor.id,
            String(req.params.id),
            [...TIPOS_ACTO_CASILLERO_INTERNO_RUTADOC],
          ],
        );
        if ((upd.rowCount ?? 0) === 0) {
          throw new NotFoundError({ detail: 'Notificación interna no encontrada.' });
        }
        res.status(200).json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  // ===========================================================================
  // Endpoint: Notificación y Entrega al Solicitante por Mesa de Partes
  // ===========================================================================
  const handlerNotificarEntrega = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para notificar y entregar expediente.' });
      }

      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal no puede notificar entregas institucionales.',
        'Los administrados no pueden notificar entregas institucionales.',
      );

      const tieneRolNotificacion = actor.roles.some((r) =>
        ['MESA_PARTES', 'DIRECTOR', 'ADMINISTRADOR', 'SECRETARIO'].includes(r),
      );
      if (!tieneRolNotificacion) {
        throw new ForbiddenError({
          code: 'ROL_NO_AUTORIZADO_ENTREGA',
          message: 'Solo el personal de Mesa de Partes o Dirección está autorizado para notificar y entregar el documento oficial.',
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await bloquearExpedienteRutaDoc(cliente, expedienteId);

        const expRes = await cliente.query<{
          expediente_id: string;
          codigo_expediente: string;
          solicitante_id: string;
          dni_solicitante: string | null;
          nombre_solicitante: string;
          correo: string | null;
          asunto: string;
        }>(
          `SELECT e.expediente_id::text AS expediente_id,
                  e.codigo_expediente,
                  e.solicitante_id::text AS solicitante_id,
                  p.id_documento AS dni_solicitante,
                  COALESCE(pn.nombre_completo, pn.nombres || ' ' || pn.apellidos, p.id_documento) AS nombre_solicitante,
                  COALESCE(pn.correo, cu.correo) AS correo,
                  COALESCE(t.asunto, tp.denominacion, 'Trámite Documentario') AS asunto
             FROM sigd_tra.expediente e
             JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
             LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
             LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = p.id_persona
             LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
             LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
             LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
            WHERE e.expediente_id = $1::uuid
            LIMIT 1`,
          [expedienteId],
        );

        if (expRes.rowCount === 0) {
          throw new NotFoundError({ detail: 'Expediente no encontrado.' });
        }

        const exp = expRes.rows[0];
        const firmaRes = await cliente.query<{
          cvd: string | null;
          documento_id: string;
          nombre_archivo: string;
          s3_key: string;
        }>(
          `SELECT f.cvd, a.documento_adjunto_id::text AS documento_id, a.nombre_archivo, a.s3_key
             FROM sigd_doc.firma_digital_documento f
             JOIN sigd_doc.documento_adjunto a ON a.documento_adjunto_id = f.documento_id
            WHERE (a.expediente_id = $1::uuid OR a.expediente_tra_id = $1::uuid)
              AND f.estado = 'FIRMADO_DIGITALMENTE'
            ORDER BY f.fecha_registro DESC
            LIMIT 1`,
          [expedienteId],
        );

        const firma = firmaRes.rows[0];
        const entregableRes = await cliente.query<{
          documento_id: string;
          nombre_archivo: string;
          s3_key: string;
        }>(
          `SELECT documento_adjunto_id::text AS documento_id, nombre_archivo, s3_key
             FROM sigd_doc.documento_adjunto
            WHERE (expediente_tra_id = $1::uuid OR expediente_id = $1::uuid)
              AND (s3_key LIKE 'entregables/%' OR s3_key LIKE 'resoluciones/certificados-escaneados/%')
            ORDER BY creado_en DESC
            LIMIT 1`,
          [expedienteId],
        );
        const entregable = entregableRes.rows[0];
        const documentoEntrega = entregable ?? firma;
        const cvd = firma?.cvd || 'CVD-2026-OFICIAL';
        const frontendBase = obtenerUrlBasePublica('http://localhost:5173');
        const trackingUrl = `${frontendBase}/consulta/${encodeURIComponent(exp.codigo_expediente)}`;

        await cliente.query(
          `UPDATE sigd_rut.estado_actual_expediente
              SET estado_nuevo = 'RESUELTO',
                  evento = 'NOTIFICACION_Y_ENTREGA',
                  fecha_hora = now()
            WHERE expediente_id = $1::uuid`,
          [expedienteId],
        );

        try {
          await cliente.query('SAVEPOINT sp_flujo_notificar');
          await cliente.query(
            `UPDATE sigd_rut.expediente_flujo_certificado
                SET estado_flujo = 'ATENDIDO_NOTIFICADO',
                    descarga_habilitada = true,
                    documento_valido = true,
                    notificado_en = now(),
                    finalizado_en = now(),
                    actualizado_en = now()
              WHERE expediente_id = $1::uuid`,
            [expedienteId],
          );
          await cliente.query('RELEASE SAVEPOINT sp_flujo_notificar');
        } catch {
          await rollbackSavepointSeguro(cliente, 'sp_flujo_notificar');
        }

        await insertarEvento(cliente, {
          agregado: 'Expediente',
          tipo_evento: 'ExpedienteAtendido',
          payload: {
            cut: exp.codigo_expediente,
            persona_id: exp.solicitante_id,
            expediente_id: expedienteId,
            documento_id: documentoEntrega?.documento_id ?? null,
            cvd,
            asunto: `Notificación y Entrega Oficial: ${exp.codigo_expediente} — ${exp.asunto}`,
            tipo_acto: 'RESOLUCION',
            subtipo: 'ATENDIDO_NOTIFICADO',
            resultado_resumen: `Documento oficial notificado y entregado formalmente al solicitante (${exp.nombre_solicitante}) por Mesa de Partes.`,
            documento_url: documentoEntrega?.s3_key ?? null,
            identidad: {
              expediente_id: expedienteId,
              codigo_expediente: exp.codigo_expediente,
              persona_id: exp.solicitante_id,
            },
            contexto: { usuario_actor_id: actor.id },
          },
        });

        await cliente.query('COMMIT');

        if (exp.correo && exp.correo.includes('@')) {
          const pdfDirectUrl = `${frontendBase}/api/v1/validador/cvd/${encodeURIComponent(cvd)}/pdf`;
          let adjuntosCert: Array<{ nombreArchivo: string; contenidoBuffer: Buffer; mimeType?: string }> = [];
          try {
            const { generarCertificadoOficialIestpSuizaBuffer } = await import('../docucore/resoluciones.service.js');
            let calificacionVerificada: string | null = null;
            try {
              const flujoRes = await pool.query<{
                idioma: string | null;
                nota_evaluacion: string | null;
                nivel_mcer: string | null;
                resultado_evaluacion: string | null;
              }>(
                `SELECT idioma, nota_evaluacion::text, nivel_mcer, resultado_evaluacion
                   FROM sigd_rut.expediente_flujo_certificado
                  WHERE expediente_id = $1::uuid
                  LIMIT 1`,
                [expedienteId],
              );
              const f = flujoRes.rows[0];
              if (f?.resultado_evaluacion === 'APROBADO' && f.nota_evaluacion) {
                calificacionVerificada = `${f.idioma || 'IDIOMA'}: NOTA ${f.nota_evaluacion}${f.nivel_mcer ? ` · NIVEL ${f.nivel_mcer}` : ''} (REGISTRO ACADÉMICO)`;
              }
            } catch {
              calificacionVerificada = null;
            }
            const bufCert = await generarCertificadoOficialIestpSuizaBuffer({
              codigoExpediente: exp.codigo_expediente,
              numeroResolucion: `RD-${new Date().getFullYear()}-${exp.codigo_expediente.slice(-6)}`,
              cvd,
              nombreProcedimiento: exp.asunto,
              solicitanteNombre: exp.nombre_solicitante,
              solicitanteTipoDoc: 'DNI',
              solicitanteNumDoc: exp.dni_solicitante || '',
              autoridadNombre: 'DIRECCIÓN GENERAL — IESTP "SUIZA"',
              autoridadDni: '',
              calificacionVerificada,
              esDemostrativo: true,
              portalPublico: frontendBase,
            });
            adjuntosCert = [
              {
                nombreArchivo: `Documento_Oficial_IESTP_Suiza_${exp.codigo_expediente}.pdf`,
                contenidoBuffer: bufCert,
                mimeType: 'application/pdf',
              },
            ];
          } catch {
            adjuntosCert = [];
          }

          void notificadorInstitucional
            .notificarEntregaCertificado({
              correo: exp.correo,
              nombreSolicitante: exp.nombre_solicitante,
              cut: exp.codigo_expediente,
              denominacionTupa: exp.asunto,
              cvd,
              documentoUrl: pdfDirectUrl,
              trackingUrl,
              adjuntos: adjuntosCert,
            })
            .catch((err) => {
              console.warn('[AVISO] No se pudo enviar el correo de entrega:', err);
            });
        }

        res.status(200).json({
          ok: true,
          mensaje: 'Documento oficial notificado y entregado exitosamente al administrado.',
          expedienteId,
          cut: exp.codigo_expediente,
          correoDestino: exp.correo,
          cvd,
          nuevoEstado: 'ATENDIDO_NOTIFICADO',
        });
      } catch (error) {
        try {
          await cliente.query('ROLLBACK');
        } catch {
          // Ignorar fallo de rollback
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/notificar-entrega', handlerNotificarEntrega);
  router.post('/:id/notificar-usuario', handlerNotificarEntrega);

  const EntregableEscaneadoSchema = z.object({
    pdf_escaneado_b64: z.string().trim().min(100, 'pdf_escaneado_b64 debe contener un PDF escaneado válido en Base64.'),
    nombre_archivo: z.string().trim().min(3).max(200).optional(),
    descripcion: z.string().trim().max(500).optional(),
  });

  router.post('/:id/entregable-escaneado', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = z.string().uuid().parse(req.params.id);
      const actor = await resolverActor(req);
      if (!actor) {
        throw new UnauthorizedError({ detail: 'Autenticación requerida para adjuntar documentos oficiales escaneados.' });
      }
      validarActorNoAdministradoNiPersonal(
        req,
        actor,
        'En contexto personal no puede adjuntar documentos oficiales institucionales.',
        'Los administrados externos no pueden adjuntar entregables oficiales.',
      );

      const tieneRolAutorizado = actor.roles.some((r) =>
        ['DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES', 'ADMINISTRADOR'].includes(r),
      );
      if (!tieneRolAutorizado) {
        throw new ForbiddenError({
          code: 'ROL_NO_AUTORIZADO_ENTREGABLE',
          message: 'No posee permisos institucionales para adjuntar el documento oficial escaneado.',
        });
      }

      const bodyParsed = EntregableEscaneadoSchema.safeParse(req.body ?? {});
      if (!bodyParsed.success) {
        throw new ValidationError({
          message: bodyParsed.error.issues[0]?.message || 'Datos inválidos para documento oficial escaneado.',
          invalidParams: bodyParsed.error.issues.map((i) => ({
            name: i.path.join('.') || 'body',
            reason: i.message,
          })),
        });
      }

      const pdfValidado = decodificarValidarPdfEscaneadoB64(bodyParsed.data.pdf_escaneado_b64, 'pdf_escaneado_b64');

      const expRes = await pool.query<{ expediente_id: string; codigo_expediente: string }>(
        `SELECT expediente_id::text, codigo_expediente
           FROM sigd_tra.expediente
          WHERE expediente_id = $1::uuid
          LIMIT 1`,
        [expedienteId],
      );
      if (expRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Expediente no encontrado.' });
      }
      const exp = expRes.rows[0];

      const rawNombre = (bodyParsed.data.nombre_archivo ?? `Documento_Oficial_Escaneado_${exp.codigo_expediente}.pdf`).trim();
      const baseLimpio = rawNombre.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+|_+$/g, '') || `Documento_Oficial_${exp.codigo_expediente}`;
      const nombreArchivo = baseLimpio.toLowerCase().endsWith('.pdf') ? baseLimpio : `${baseLimpio}.pdf`;

      const documentoId = randomUUID();
      const s3KeyDestino = `entregables/${expedienteId}/${documentoId}.pdf`;
      const subido = await documentoStorageService.subirDocumentoPdf({
        s3Key: s3KeyDestino,
        buffer: pdfValidado.buffer,
      });

      const resTipo = await pool.query<{ tipo_documental_id: string }>(
        `SELECT tipo_documental_id::text
           FROM sigd_doc.tipo_documento
          WHERE vigente = true
          ORDER BY CASE WHEN codigo IN ('CERT', 'CERT_ESTUDIOS', 'CONSTANCIA', 'RD', 'RES') THEN 0 ELSE 1 END,
                   nombre ASC
          LIMIT 1`,
      );
      const tipoDocumentalId = resTipo.rows[0]?.tipo_documental_id ?? 'a373f0c7-8d3e-4328-aec1-78409b539131';

      await pool.query(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id,
           expediente_tra_id,
           tipo_documental_id,
           nombre_archivo,
           s3_bucket,
           s3_key,
           sha256,
           tamano_bytes,
           mime_type,
           subido_por,
           id_requisito
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 'application/pdf', $9::uuid, NULL
         )`,
        [
          documentoId,
          expedienteId,
          tipoDocumentalId,
          nombreArchivo,
          subido.s3Bucket,
          subido.s3Key,
          subido.sha256,
          subido.tamanoBytes,
          actor.id,
        ],
      );

      res.status(201).json({
        ok: true,
        documentoId,
        nombreArchivo,
        s3Key: subido.s3Key,
        sha256: subido.sha256,
        tamanoBytes: subido.tamanoBytes,
      });
    } catch (error) {
      next(error);
    }
  });

  async function construirActorOperativoSuiza(req: Request) {
    const actor = await resolverActor(req);
    if (!actor) {
      throw new UnauthorizedError({ detail: 'Autenticación requerida para ejecutar esta actuación institucional.' });
    }
    const contextoOperacion = resolverContextoOperacion(req, actor);
    if (contextoOperacion === 'PERSONAL') {
      throw new ForbiddenError({
        code: 'CONTEXTO_PERSONAL_SIN_FACULTADES_INSTITUCIONALES',
        detail: 'Debe operar en contexto institucional para ejecutar este acto.',
      });
    }
    if (actor.roles.some((r) => ['CIUDADANO', 'ESTUDIANTE'].includes(r))) {
      throw new ForbiddenError({ detail: 'Los administrados externos no poseen autorización para esta acción interna.' });
    }
    let nombreCompleto = 'Responsable Institucional IESTP Suiza';
    try {
      const nRes = await pool.query<{ nombre: string }>(
        `SELECT COALESCE(pn.nombre_completo, cu.usuario) AS nombre
           FROM sigd_auth.cuenta_usuario cu
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          WHERE cu.id_usuario = $1::uuid LIMIT 1`,
        [actor.id],
      );
      if (nRes.rows[0]?.nombre) nombreCompleto = nRes.rows[0].nombre;
    } catch {
      // ignore
    }
    return {
      idUsuario: actor.id,
      nombreCompleto,
      areaId: actor.unidadOrganicaId,
      roles: actor.roles,
    };
  }

  router.post('/:id/emitir-papeleta-salida', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorOp = await construirActorOperativoSuiza(req);
      const resultado = await flujosSuizaSvc.emitirPapeletaSalidaBienProductivo(
        String(req.params.id),
        actorOp,
        typeof req.body?.observaciones === 'string' ? req.body.observaciones : undefined,
      );
      res.status(200).json(resultado);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/confirmar-salida-vigilancia', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorOp = await construirActorOperativoSuiza(req);
      const resultado = await flujosSuizaSvc.confirmarSalidaVigilanciaBienProductivo(
        String(req.params.id),
        actorOp,
        typeof req.body?.observaciones === 'string' ? req.body.observaciones : undefined,
      );
      res.status(200).json(resultado);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/atender-abastecimiento', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorOp = await construirActorOperativoSuiza(req);
      const resultado = await flujosSuizaSvc.atenderAbastecimientoConPecosa(
        String(req.params.id),
        actorOp,
        typeof req.body?.observaciones === 'string' ? req.body.observaciones : undefined,
      );
      res.status(200).json(resultado);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/cerrar-interarea', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actorOp = await construirActorOperativoSuiza(req);
      const resultado = await flujosSuizaSvc.cerrarTramiteInterareaGeneral(
        String(req.params.id),
        actorOp,
        typeof req.body?.resumen === 'string' ? req.body.resumen : 'Trámite interno atendido conforme.',
      );
      res.status(200).json(resultado);
    } catch (err) {
      next(err);
    }
  });

  // Flujo de negocio detallado Certificado de Idiomas (extensible a otros trámites documentarios)
  router.use(crearRouterFlujoCertificado(pool, actorProviderEfectivo, authSvc));

  return router;
}
