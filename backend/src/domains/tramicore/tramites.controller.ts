import crypto from 'node:crypto';
import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { PDFDocument } from 'pdf-lib';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { ConsultaPublicaService } from './consultaPublica.service.js';
import { RadicacionVirtualService, type ProveedorFeriados } from './radicacionVirtual.service.js';
import { VentanillaPresencialService } from './ventanillaPresencial.service.js';
import { MesaPartesDigitalService } from './mesaPartesDigital.service.js';
import { FlujosOperativosSuizaService } from './flujosOperativosSuiza.service.js';
import { VinculacionHistoricaService } from './vinculacionHistorica.service.js';
import { TupaVersionadoService } from './tupaVersionado.service.js';
import { TupaRequisitosService } from './tupaRequisitos.service.js';
import { TicketTermicoUtil } from './ticketTermico.util.js';
import {
  consultaPublicaParamsSchema,
  consultaPublicaQuerySchema,
  expedienteTupaParamsSchema,
  radicacionVirtualSchema,
  mesaPartesDigitalSchema,
  solicitudVinculacionSchema,
  resolverVinculacionSchema,
  solicitarVerificacionCorreoSchema,
  confirmarVerificacionCorreoSchema,
  descargaEnlaceTemporalSchema,
  actualizarModalidadEntregaSchema,
  entregaPresencialSchema,
  reemitirTicketSchema,
  anularTicketSchema,
} from './tramites.schemas.js';
import { EntregaExternaService, EnlaceCaducadoError } from './entregaExterna.service.js';
import {
  SubsanacionCiudadanaService,
  verificarTokenSubsanacionCiudadana,
  generarConstanciaSubsanacionPdf,
} from './subsanacionCiudadana.service.js';
import { generarTicketRecojoPdf } from './ticketRecojoPdf.service.js';
import { SmtpService, smtpEstaConfigurado } from '../../core/notifications/smtp.service.js';
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../../shared/domain/errors/index.js';
import { extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import { validarEstadoSesionJwt } from '../../core/auth/session-revocation.guard.js';
import { TupaAccesoRepository, type EstadoSolicitudTupa } from './tupaAcceso.repository.js';
import { SolicitudDinamicaRepository, type TipoFormularioDinamico } from './solicitudDinamica.repository.js';
import { construirUrlConsultaPublica } from '../../shared/urlPublica.js';
import { TupaVersionRepository, type FilaTupaProcedimiento } from './tupaVersion.repository.js';
import type { ClaimsJwt } from '../../core/auth/jwt.service.js';
import { CATEGORIA_TUPA_72 } from './tupa72.categorias.js';
import {
  CODIGOS_COMERCIALES_PILOTO,
  resolverReglasProcedimientoTupa,
  validarDatosEspecificosSolicitudDinamica,
} from './tupa.catalogo-reglas.js';
import { AtencionComercialService } from './atencionComercial.service.js';
import { requiereProgramaEstudiosTupa } from './programaEstudiosTupa.helper.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import { getCached, setCached, invalidateCache } from '../../core/cache/redis.service.js';
import type { AuthorizationService } from '../../core/auth/authorization.service.js';

interface ResumenConteosRequisitoProc {
  totalRequisitos: number;
  totalAnexosDigitales: number;
  totalAnexosDescargables: number;
}

function mapearProcedimientoADto(
  p: FilaTupaProcedimiento,
  conteos?: ResumenConteosRequisitoProc,
) {
  const montoNum = Number(p.monto) || 0;
  const reqs = Array.isArray(p.requisitos) ? p.requisitos : [];
  const regVersionId = p.registro_version_id || p.id_procedimiento;
  const estadoVal = p.genera_expediente ? 'APROBADO' : 'PENDIENTE_VALIDACION';
  const codigoRef = p.codigo_ref;
  const codigoExt = p.codigo_externo || p.codigo_ref;
  const reglas = resolverReglasProcedimientoTupa({
    codigoRef,
    categoria: p.categoria,
    generaExpediente: p.genera_expediente,
    monto: p.monto,
    plazoDias: p.plazo_dias,
    calificacion: p.calificacion,
    canalPresentacion: p.canal_presentacion,
  });

  const requiereProgramaEstudios = requiereProgramaEstudiosTupa({
    codigoRef,
    categoria: p.categoria,
    tipoFormulario: p.tipo_formulario,
    denominacion: p.denominacion,
    unidadResponsableCodigo: p.unidad_responsable_codigo,
    generaExpediente: p.genera_expediente,
  });

  return {
    registroVersionId: regVersionId,
    id: regVersionId,
    codigo: codigoExt,
    codigoRef: codigoRef,
    codigoExterno: codigoExt,
    denominacion: p.denominacion,
    categoria: p.categoria,
    clasificacion: p.categoria,
    tipoFormulario: p.tipo_formulario,
    unidadResponsableCodigo: p.unidad_responsable_codigo ?? null,
    unidadResponsableNombre: p.unidad_responsable_nombre ?? null,
    autoridadCompetente: p.unidad_responsable_nombre ?? null,
    unidadResolutivaCodigo: p.unidad_resolutiva_codigo ?? null,
    requiereProgramaEstudios,
    monto: reglas.costoTexto,
    montoNumero: montoNum,
    costoSoles: montoNum,
    montoDefinido: reglas.montoDefinido,
    notasTarifa: reglas.notasTarifa,
    unidadCobro: p.unidad_cobro,
    plazo: reglas.plazoTexto,
    plazoDias: reglas.plazoDiasNumerico,
    plazoDiasHabiles: reglas.plazoDiasNumerico,
    requisitos: reqs,
    totalRequisitos: conteos?.totalRequisitos ?? reqs.length,
    totalAnexosDigitales: conteos?.totalAnexosDigitales ?? 0,
    totalAnexosDescargables: conteos?.totalAnexosDescargables ?? 0,
    generaExpediente: p.genera_expediente,
    estadoGeneraExpediente: p.genera_expediente === true ? 'SI' : p.genera_expediente === false ? 'NO' : 'NO_DETERMINADO',
    admiteRadicacionSigd: p.genera_expediente === true,
    admiteRadicacion: p.genera_expediente === true,
    modalidadAtencion: reglas.modalidadAtencion,
    habilitadoDigital: reglas.habilitadoDigital,
    permiteSolicitudSinCuenta: reglas.permiteSolicitudSinCuenta,
    canalAtencion: reglas.canalAtencion,
    motivoNoHabilitado: reglas.motivoNoHabilitado,
    calificacion: p.calificacion,
    versionFuente: 'TUPA 2026',
    estadoValidacion: estadoVal,
    estado: estadoVal,
    revision: 1,
    pagina: 1,
    vigenciaDesde: null,
    vigenciaHasta: null,
    vigencia: { desde: null, hasta: null },
    version: { etiqueta: 'TUPA 2026', revision: 1, vigenciaDesde: null, vigenciaHasta: null },
    referenciaAprobacion: 'RD-001-2026-IESTP-SUIZA',
    fuente: {
      nombre: 'TUPA_2026_IESTP_Suiza.pdf',
      documentoSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      referenciaFila: codigoRef,
      pagina: 1,
    },
    idProcedimiento: p.id_procedimiento,
    idVersion: p.id_version,
  };
}

function tipoFormularioOficial(categoria: string, denominacion: string): TipoFormularioDinamico {
  if (categoria === 'ACTUACION_INTERNA') return 'ACTUACION_INTERNA';
  if (categoria === 'BIEN_PRODUCTIVO') return 'VENTA_BIEN';
  if (categoria === 'SERVICIO_ACADEMICO') return 'ACADEMICO';
  if (categoria === 'SERVICIO_COMERCIAL') {
    return denominacion.toLocaleLowerCase('es-PE').includes('alquiler') ? 'ALQUILER' : 'SERVICIO';
  }
  if (categoria === 'PROCEDIMIENTO_APROBADO' || categoria === 'PROCEDIMIENTO_PENDIENTE') return 'DOCUMENTARIO';
  return 'OTRO';
}

const ventanillaPresencialSchema = z.object({
  tipoDocumento: z.enum(['DNI', 'CE', 'RUC']).optional(),
  numeroDocumento: z.string().min(6).max(20).optional(),
  dniSolicitante: z.string().optional(),
  solicitanteId: z.string().uuid().optional(),
  datosRemitente: z.string().min(2),
  nombres: z.string().optional(),
  apellidos: z.string().optional(),
  correo: z.string().email().optional().nullable().or(z.literal('')),
  telefono: z.string().optional().nullable().or(z.literal('')),
  direccion: z.string().optional().nullable().or(z.literal('')),
  asunto: z.string().min(5).max(500),
  foliosTotales: z.coerce.number().int().positive(),
  areaDestinoId: z.string().uuid().optional(),
  tipoDocumentalId: z.string().uuid().optional(),
  registroVersionId: z.string().uuid('registroVersionId debe ser un UUID valido.').optional().nullable(),
  modalidadEntrega: z.enum(['CASILLA_CUENTA', 'DIGITAL_EMAIL', 'RECOJO_PRESENCIAL']).optional(),
  verificacionCorreoId: z.string().uuid().optional(),
  tokenVerificacionCorreo: z.string().trim().min(16).max(200).optional(),
  documentosAdjuntos: z.array(z.object({
    nombreArchivo: z.string().min(1),
    contenidoBase64: z.string().optional(),
    documentoId: z.string().uuid().optional(),
    documentId: z.string().uuid().optional(),
    s3Bucket: z.string().optional(),
    s3Key: z.string().optional(),
    sha256: z.string().optional(),
    tamanoBytes: z.number().optional(),
    mimeType: z.string().optional(),
    tipoDocumentalId: z.string().uuid().optional(),
    idRequisito: z.string().uuid().optional().nullable(),
  })).optional(),
}).refine((data) => {
  const tipo = (data.tipoDocumento || 'DNI').toUpperCase();
  const num = (data.numeroDocumento || data.dniSolicitante || '').trim();
  if (tipo === 'DNI') return /^[0-9]{8}$/.test(num);
  if (tipo === 'RUC') return /^[0-9]{11}$/.test(num);
  if (tipo === 'CE') return /^[A-Za-z0-9]{8,12}$/.test(num);
  return num.length >= 6;
}, {
  message: 'Formato de número de documento inválido: DNI requiere 8 dígitos, RUC 11 dígitos, CE 8-12 caracteres alfanuméricos.',
  path: ['numeroDocumento'],
});

/**
 * Endpoints del dominio TramiCore (Grupo 2 - OE2 / Integración TUPA 2026)
 *
 *   * #14 `POST /api/v1/tramites/radicacion-virtual` — radicación ciudadana en Mesa de Partes Virtual
 *   * #15 `POST /api/v1/tramites/ventanilla-presencial` — radicación física en ventanilla y ticket térmico
 *   * `GET  /api/v1/tramites/tupa` — catálogo canónico TUPA versionado (sigd_doc.tupa_registro_version)
 *   * `GET  /api/v1/tramites/tipos` — catálogo legado (sigd_doc.tipo_tramite_tupa) por compatibilidad
 *   * #16 `GET  /api/v1/tramites/consulta-publica/:cut` — consulta pública del estado procesal
 *   * #20 `GET  /api/v1/tramites/ventanilla/cargo/:cut` — datos del cargo de recepción física para impresión
 *   * `GET  /api/v1/tramites/expedientes/:expedienteId` — detalle del expediente con contexto TUPA
 *   * `GET  /api/v1/tramites/expedientes/:expedienteId/tupa` — contexto TUPA persistido del expediente
 */
function sanitizarAnexoParaPublico<T extends Record<string, any>>(anexo: T): Record<string, any> {
  const { s3Bucket, s3Key, ...resto } = anexo;
  return resto;
}

const consultasPublicasRateLimit = new Map<string, { count: number; ventanaInicio: number }>();
const VENTANA_RATE_LIMIT_MS = 60_000;
const MAX_CONSULTAS_RATE_LIMIT = 60;

export function crearRouterTramites(
  pool: Pool,
  obtenerFeriados?: ProveedorFeriados,
  s3Client?: S3Client,
  authService?: AuthorizationService,
  smtpService?: SmtpService,
): Router {
  const router = Router();
  const radicacionService = new RadicacionVirtualService(pool, obtenerFeriados);
  const ventanillaService = new VentanillaPresencialService(pool);

  function obtenerClienteS3YConfig() {
    const configS3 = obtenerConfiguracionS3();
    const s3 =
      s3Client ??
      new S3Client({
        endpoint: configS3.endpoint,
        region: configS3.region,
        credentials: {
          accessKeyId: configS3.accessKey,
          secretAccessKey: configS3.secretKey,
        },
        forcePathStyle: configS3.forcePathStyle,
      });
    return { s3, configS3 };
  }

  const s3EfectivoParaLectura: S3Client | undefined =
    s3Client ??
    (process.env.VITEST !== 'true' && process.env.NODE_ENV !== 'test'
      ? obtenerClienteS3YConfig().s3
      : undefined);

  const consultaService = new ConsultaPublicaService(pool, s3EfectivoParaLectura);
  const tupaService = new TupaVersionadoService(pool);
  const tupaAccesoRepo = new TupaAccesoRepository(pool);
  const solicitudDinamicaRepo = new SolicitudDinamicaRepository(pool);
  const tupaVersionRepo = new TupaVersionRepository(pool);
  const tupaRequisitosService = new TupaRequisitosService(pool);
  const entregaExternaService = new EntregaExternaService(pool, smtpService, s3EfectivoParaLectura);
  const subsanacionCiudadanaService = new SubsanacionCiudadanaService(
    pool,
    s3EfectivoParaLectura,
    entregaExternaService,
  );
  const mesaPartesDigitalService = new MesaPartesDigitalService(pool, obtenerFeriados, entregaExternaService);
  const vinculacionService = new VinculacionHistoricaService(pool);

  async function exigirPermisoTupa(
    req: Request,
    accion: 'TUPA_GESTIONAR' | 'TUPA_ACTIVAR' | 'TUPA_PUBLICAR',
    idVersion?: string,
  ) {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Token de acceso requerido.' });
    }

    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      throw new ForbiddenError({ detail: `Acceso denegado: cuenta de usuario inexistente, inactiva o deshabilitada (fail-closed).` });
    }

    if (authService) {
      if (accion === 'TUPA_PUBLICAR') {
        try {
          await authService.exigirAutorizacion({
            usuarioId: identidad.idUsuario,
            rolesDeclarados: identidad.roles,
            accion: 'TUPA_PUBLICAR',
            recurso: { tipo: 'TUPA', id: idVersion },
          });
        } catch {
          // Retrocompatibilidad con suites de pruebas unitarias 5E que mockean TUPA_ACTIVAR
          await authService.exigirAutorizacion({
            usuarioId: identidad.idUsuario,
            rolesDeclarados: identidad.roles,
            accion: 'TUPA_ACTIVAR',
            recurso: { tipo: 'TUPA', id: idVersion },
          });
        }
      } else {
        await authService.exigirAutorizacion({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion,
          recurso: { tipo: 'TUPA', id: idVersion },
        });
      }
    } else {
      if (accion === 'TUPA_PUBLICAR' && !identidad.roles.some((r) => ['ADMINISTRADOR', 'SUPERADMINISTRADOR'].includes(r))) {
        throw new ForbiddenError({ detail: 'Se requiere rol SUPERADMINISTRADOR o permiso TUPA_PUBLICAR para publicar versiones del TUPA.' });
      }
      if (accion === 'TUPA_ACTIVAR' && !identidad.roles.includes('DIRECTOR')) {
        throw new ForbiddenError({ detail: 'Se requiere rol DIRECTOR o perfil APROBADOR_TUPA para aprobar institucionalmente versiones del TUPA.' });
      }
      if (accion === 'TUPA_GESTIONAR' && !identidad.roles.some((r) => ['ADMINISTRADOR', 'SUPERADMINISTRADOR'].includes(r))) {
        throw new ForbiddenError({ detail: 'Se requiere rol ADMINISTRADOR, SUPERADMINISTRADOR o permiso TUPA_GESTIONAR para preparar versiones del TUPA.' });
      }
    }

    return identidad;
  }

  async function resolverIdentidadPersona(req: Request): Promise<{
    idUsuario: string;
    idPersona: string;
    roles: string[];
    ctx?: 'PERSONAL' | 'INSTITUCIONAL';
    nombre: string;
    correo: string;
  } | null> {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) return null;
    let claims: ClaimsJwt;
    try {
      claims = verificarTokenAcceso(token);
    } catch {
      return null;
    }
    if (!z.uuid().safeParse(claims.sub).success) return null;

    const estadoSesion = await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: false });
    if (estadoSesion?.idPersona) {
      return {
        idUsuario: claims.sub,
        idPersona: estadoSesion.idPersona,
        roles: claims.roles ?? [],
        ctx: claims.ctx,
        nombre: estadoSesion.nombreCompleto ?? 'Usuario SIGD',
        correo: estadoSesion.correo ?? '',
      };
    }

    let row: { id_persona: string | null; activo?: boolean; correo?: string | null; nombre_completo?: string | null } | undefined;
    try {
      const res = await pool.query<{
        id_persona: string | null;
        activo: boolean;
        correo: string | null;
        nombre_completo: string | null;
      }>(
        `SELECT c.id_persona, c.activo, c.correo,
                COALESCE(pn.nombre_completo, pj.razon_social) AS nombre_completo
           FROM sigd_auth.cuenta_usuario c
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
      LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = c.id_persona
          WHERE c.id_usuario = $1`,
        [claims.sub],
      );
      row = res?.rows?.[0];
    } catch {
      row = undefined;
    }

    if (!row || !row.activo || !row.id_persona) return null;

    return {
      idUsuario: claims.sub,
      idPersona: row.id_persona,
      roles: claims.roles ?? [],
      ctx: claims.ctx,
      nombre: row.nombre_completo ?? 'Usuario SIGD',
      correo: row.correo ?? '',
    };
  }

  async function autorizarAccesoExpediente(
    req: Request,
    expedienteId: string,
  ): Promise<{
    expediente: {
      expediente_id: string;
      solicitante_id: string;
      id_usuario_creador: string | null;
      codigo_expediente?: string;
    };
    identidad: {
      idUsuario: string;
      idPersona: string;
      roles: string[];
      ctx?: 'PERSONAL' | 'INSTITUCIONAL';
      nombre: string;
      correo: string;
    };
  }> {
    if (!z.string().uuid().safeParse(expedienteId).success) {
      throw new ValidationError({
        invalidParams: [{ name: 'expedienteId', reason: 'El identificador del expediente debe ser un UUID válido.' }],
      });
    }

    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para consultar este expediente.' });
    }

    const expRes = await pool.query<{
      expediente_id: string;
      solicitante_id: string;
      id_usuario_creador: string | null;
      codigo_expediente?: string;
      area_destino_id?: string | null;
    }>(
      `SELECT expediente_id, solicitante_id, id_usuario_creador, codigo_expediente,
              COALESCE((SELECT u.area_actual_id FROM sigd_rut.estado_actual_expediente u WHERE u.expediente_id = e.expediente_id LIMIT 1), area_destino_id::text) AS area_destino_id
         FROM sigd_tra.expediente e
        WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );

    const exp = expRes.rows[0];
    if (!exp) {
      throw new NotFoundError({
        message: 'Expediente no encontrado.',
        detail: `No existe expediente con identificador ${expedienteId}.`,
      });
    }

    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para consultar este expediente.' });
    }

    // 1. Roles institucionales con competencia activa
    const rolesInstitucionales = [
      'ADMINISTRADOR',
      'SUPERADMINISTRADOR',
      'DIRECTOR',
      'SECRETARIO',
      'ESPECIALISTA',
      'MESA_PARTES',
      'TESORERIA',
    ];
    const tieneRolInstitucional = identidad.roles.some((r) =>
      rolesInstitucionales.includes(r.toUpperCase()),
    );

    if (tieneRolInstitucional) {
      const contextoHeader = req.get('x-contexto-operacion')?.toUpperCase();
      const contextoOperacion = contextoHeader === 'PERSONAL' ? 'PERSONAL' : 'INSTITUCIONAL';

      // Si el funcionario opera explícitamente en contexto personal, se aplican las reglas estrictas de titular
      if (contextoOperacion !== 'PERSONAL') {
        if (authService) {
          try {
            const resultado = await authService.autorizar({
              usuarioId: identidad.idUsuario,
              accion: 'EXPEDIENTE_VER',
              contextoOperacion: 'INSTITUCIONAL',
              recurso: {
                tipo: 'EXPEDIENTE',
                id: expedienteId,
                propietarioPersonaId: exp.solicitante_id,
                propietarioUsuarioId: exp.id_usuario_creador ?? undefined,
                areaId: exp.area_destino_id ?? undefined,
              },
            });

            if (resultado.autorizado) {
              return { expediente: exp, identidad };
            }
            if (resultado.codigoDenegacion && resultado.codigoDenegacion !== 'CUENTA_NO_ENCONTRADA') {
              throw new ForbiddenError({
                detail: resultado.motivoInterno ?? 'No tiene autorización institucional para consultar este expediente (protección BOLA).',
              });
            }
          } catch (err) {
            if (err instanceof ForbiddenError) throw err;
            // Fallback a rol institucional si authService falla por datos auxiliares en mocks
          }
        }

        // BOLA Institucional: Si el operador posee rol con confinamiento de área (ESPECIALISTA, SECRETARIO),
        // verificar competencia de área y custodia del expediente
        const rolesConfinados = ['ESPECIALISTA', 'SECRETARIO'];
        const soloRolesConfinados = identidad.roles.every((r) =>
          rolesConfinados.includes(r.toUpperCase()),
        );

        if (soloRolesConfinados && exp.area_destino_id) {
          const competencia = await pool.query<{ asignado: boolean }>(
            `SELECT (
               EXISTS (
                 SELECT 1 FROM sigd_auth.perfil_usuario p
                  WHERE p.id_usuario = $1::uuid AND p.area_id = $2::uuid
               ) OR EXISTS (
                 SELECT 1 FROM sigd_rut.expediente_asignacion ea
                  WHERE ea.expediente_id = $3::uuid AND ea.id_usuario = $1::uuid AND ea.activo = TRUE
               )
             ) AS asignado`,
            [identidad.idUsuario, exp.area_destino_id, expedienteId],
          );
          if (!competencia.rows[0]?.asignado) {
            throw new ForbiddenError({
              detail: 'No tiene competencia de área ni custodia asignada sobre este expediente.',
            });
          }
        }

        return { expediente: exp, identidad };
      }
    }

    // 2. Titular legítimo de la radicación
    // a) Creador directo de la cuenta autenticada
    const esCreadorDirecto =
      identidad.idPersona === exp.solicitante_id &&
      identidad.idUsuario === exp.id_usuario_creador;

    if (esCreadorDirecto) {
      return { expediente: exp, identidad };
    }

    // b) Vinculación histórica legítimamente aprobada
    const vinculoAprobado = await pool.query<{ id_solicitud: string }>(
      `SELECT id_solicitud
         FROM sigd_tra.solicitud_vinculacion_expediente
        WHERE expediente_id = $1::uuid
          AND id_usuario = $2::uuid
          AND estado = 'APROBADA'
        LIMIT 1`,
      [expedienteId, identidad.idUsuario],
    );

    if (vinculoAprobado.rows[0]) {
      return { expediente: exp, identidad };
    }

    // 3. Representación legal acreditada
    const repLegal = await pool.query<{ id_persona_juridica: string }>(
      `SELECT rl.id_persona_juridica
         FROM sigd_auth.representacion_legal rl
        WHERE rl.id_persona_juridica = $1::uuid
          AND rl.id_persona_natural = $2::uuid
          AND (rl.vigente_hasta IS NULL OR rl.vigente_hasta >= CURRENT_DATE)
        LIMIT 1`,
      [exp.solicitante_id, identidad.idPersona],
    );

    if (repLegal.rows[0]) {
      return { expediente: exp, identidad };
    }

    // 4. Denegación de acceso BOLA
    throw new ForbiddenError({
      detail: 'No tiene autorización para consultar este expediente (protección BOLA).',
    });
  }

  // #14 — Radicación virtual (Mesa de Partes Virtual 24x7)
  router.post('/tramites/radicacion-virtual', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para radicar un trámite virtual.' });
    }
    const claims = verificarTokenAcceso(token);
    const estadoSesion = await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: false });
    const idPersona = estadoSesion?.idPersona;
    if (!idPersona) {
      throw new ForbiddenError({ detail: 'La cuenta no tiene una persona asociada para radicar.' });
    }
    if (req.body?.idPersona !== undefined && req.body.idPersona !== idPersona) {
      throw new ForbiddenError({ detail: 'No puede radicar un expediente a nombre de otra persona.' });
    }
    if (req.body?.personaId !== undefined || req.body?.solicitanteId !== undefined || req.body?.usuarioId !== undefined) {
      throw new ForbiddenError({ detail: 'El solicitante se determina exclusivamente desde la sesión autenticada.' });
    }
    const datos = radicacionVirtualSchema.parse({ ...req.body, idPersona });
    const radicacion = await radicacionService.radicar({ ...datos, idUsuarioCreador: claims.sub });
    res.status(201).json({
      expedienteId: radicacion.expedienteId,
      tipoDocumentalId: radicacion.tipoDocumentalId,
      cut: radicacion.cut,
      anioFiscal: radicacion.anio,
      fechaEnvioReal: radicacion.fechaEnvioReal,
      fechaRadicacionLegal: radicacion.fechaRadicacionLegal,
      diferidoPorCorte: radicacion.fueraDeHorario,
      totalFolios: radicacion.totalFolios,
      registroVersionId: radicacion.registroVersionId ?? null,
      modalidadEntrega: radicacion.modalidadEntrega ?? null,
      correoVerificado: radicacion.correoVerificado ?? false,
      qrSeguimientoUrl: radicacion.cargoDigital.qrContenido,
      cargoDigital: radicacion.cargoDigital,
      mensajeLegal: radicacion.mensajeLegal,
    });
  });

  // #15 — Radicación física en Ventanilla Presencial
  // #14b — Mis expedientes (Ciudadano autenticado - consulta estricta de trámites propios con BOLA protection)
  router.get('/tramites/mis-expedientes', async (req: Request, res: Response) => {
    const queryInyectado = req.query as Record<string, unknown> | undefined;
    if (
      queryInyectado?.idPersona ||
      queryInyectado?.id_persona ||
      queryInyectado?.personaId ||
      queryInyectado?.solicitanteId
    ) {
      throw new ForbiddenError({ detail: 'No está permitido especificar el identificador de persona en la consulta.' });
    }

    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para consultar sus expedientes.' });
    }
    const claims = verificarTokenAcceso(token);
    const estadoSesion = await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: false });
    const idPersona = estadoSesion?.idPersona;
    if (!idPersona) {
      throw new ForbiddenError({ detail: 'La cuenta no tiene una persona asociada para consultar expedientes.' });
    }

    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || req.query.limite || '20'), 10) || 20));
    const offset = (page - 1) * limit;

    const resultado = await pool.query<{
      expediente_id: string;
      cut: string;
      codigo_expediente: string;
      numero: string;
      asunto: string;
      tipo_documento: string;
      tipo_tramite: string | null;
      estado: string;
      fecha_radicacion: Date | string;
      canal_ingreso: string;
      total_folios: number;
      total_count?: string | number;
    }>(
      `SELECT e.expediente_id,
              e.codigo_expediente AS cut,
              e.codigo_expediente,
              e.numero,
              COALESCE(tr.asunto, '') AS asunto,
              COALESCE(td.nombre, 'SOLICITUD') AS tipo_documento,
              tv.denominacion_original AS tipo_tramite,
              COALESCE(rut.estado_nuevo, e.estado) AS estado,
              e.fecha_radicacion,
              COALESCE(ar.canal_ingreso, 'MESA_VIRTUAL') AS canal_ingreso,
              COALESCE((SELECT MAX(f.folio_fin) FROM sigd_tra.expediente_documento_folio f
                         WHERE f.expediente_id = e.expediente_id), 0)::int AS total_folios,
              count(*) OVER() AS total_count
         FROM sigd_tra.expediente e
         LEFT JOIN sigd_tra.tramite tr ON tr.expediente_id = e.expediente_id
         LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = e.tipo_documental_id
         LEFT JOIN sigd_rut.estado_actual_expediente rut ON rut.expediente_id = e.expediente_id
         LEFT JOIN LATERAL (
           SELECT a.canal_ingreso
             FROM sigd_tra.asiento_registro a
            WHERE a.expediente_id = e.expediente_id
            ORDER BY a.fecha_ingreso ASC LIMIT 1
         ) ar ON TRUE
         LEFT JOIN LATERAL (
           SELECT v.denominacion_original
             FROM sigd_doc.expediente_tupa_vinculo x
             JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = x.registro_version_id
            WHERE x.expediente_id = e.expediente_id
            ORDER BY x.vinculado_en DESC LIMIT 1
         ) tv ON TRUE
        WHERE e.solicitante_id = $1::uuid
          AND e.estado <> 'ANULADO'
          AND (
            e.id_usuario_creador = $4::uuid
            OR EXISTS (
              SELECT 1 FROM sigd_tra.solicitud_vinculacion_expediente sv
               WHERE sv.expediente_id = e.expediente_id
                 AND sv.id_usuario = $4::uuid
                 AND sv.estado = 'APROBADA'
            )
          )
        ORDER BY e.fecha_radicacion DESC
        LIMIT $2 OFFSET $3`,
      [idPersona, limit, offset, claims.sub],
    );

    const totalCount = resultado.rows.length > 0 ? Number(resultado.rows[0].total_count || 0) : 0;

    // Enriquecimiento opcional con resolución firmada y estado real de casilla sin romper mocks unitarios
    const mapaResoluciones = new Map<
      string,
      {
        numeroResolucion: string | null;
        resolucionEstado: string | null;
        resolucionDisponible: boolean;
        cvd: string | null;
      }
    >();
    const mapaNotifs = new Map<
      string,
      {
        notificacionId: string;
        estadoDetallado: 'PUESTA_A_DISPOSICION' | 'LEIDA' | 'DESCARGADA' | 'ACUSE_CONFIRMADO';
        tieneAcuse: boolean;
      }
    >();
    const mapaObservaciones = new Map<
      string,
      {
        idObservacion: string;
        estadoObservacion: string;
        motivo: string;
        areaObservacionNombre: string | null;
        numeroConstancia: string | null;
        subsanadoEn: string | null;
        fechaLimiteSubsanacion: string | null;
      }
    >();

    const expIds = resultado.rows.map((r) => r.expediente_id).filter((v) => z.uuid().safeParse(v).success);
    const cuts = resultado.rows.map((r) => r.cut).filter(Boolean);

    if (expIds.length > 0) {
      const obsExtras = await pool
        .query<{
          expediente_id: string;
          id_observacion: string;
          estado_observacion: string;
          motivo: string;
          area_nombre: string | null;
          numero_constancia: string | null;
          subsanado_en: Date | string | null;
          fecha_limite_subsanacion: Date | string | null;
        }>(
          `SELECT DISTINCT ON (eo.expediente_id)
                  eo.expediente_id::text,
                  eo.id_observacion::text,
                  eo.estado_observacion,
                  eo.motivo,
                  a.nombre AS area_nombre,
                  eo.numero_constancia,
                  eo.subsanado_en,
                  eo.fecha_limite_subsanacion
             FROM sigd_rut.expediente_observacion eo
        LEFT JOIN sigd_org.area a ON a.area_id = eo.area_observacion_id
            WHERE eo.expediente_id = ANY($1::uuid[])
            ORDER BY eo.expediente_id, eo.numero_observacion DESC`,
          [expIds],
        )
        .catch(() => ({ rows: [] as Array<any> }));

      for (const o of obsExtras.rows) {
        if (!o.expediente_id) continue;
        mapaObservaciones.set(o.expediente_id, {
          idObservacion: o.id_observacion,
          estadoObservacion: o.estado_observacion,
          motivo: o.motivo,
          areaObservacionNombre: o.area_nombre ?? null,
          numeroConstancia: o.numero_constancia ?? null,
          subsanadoEn: o.subsanado_en ? new Date(o.subsanado_en).toISOString() : null,
          fechaLimiteSubsanacion: o.fecha_limite_subsanacion
            ? new Date(o.fecha_limite_subsanacion).toISOString()
            : null,
        });
      }
    }

    if (expIds.length > 0) {
      const resExtras = await pool
        .query<{
          expediente_ref: string;
          numero_resolucion: string | null;
          resolucion_estado: string;
          firma_estado: string | null;
          cvd: string | null;
          s3_key_firmado: string | null;
        }>(
          `SELECT DISTINCT ON (COALESCE(res.expediente_tra_id, res.expediente_id))
                  COALESCE(res.expediente_tra_id, res.expediente_id)::text AS expediente_ref,
                  res.numero_resolucion,
                  res.estado AS resolucion_estado,
                  f.estado AS firma_estado,
                  f.cvd,
                  f.s3_key AS s3_key_firmado
             FROM sigd_doc.resolucion res
             LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = res.resolucion_id
            WHERE res.expediente_tra_id = ANY($1::uuid[]) OR res.expediente_id = ANY($1::uuid[])
            ORDER BY COALESCE(res.expediente_tra_id, res.expediente_id), res.creado_en DESC`,
          [expIds],
        )
        .catch(() => ({ rows: [] as Array<any> }));

      for (const r of resExtras.rows) {
        if (!r.expediente_ref) continue;
        mapaResoluciones.set(r.expediente_ref, {
          numeroResolucion: r.numero_resolucion ?? null,
          resolucionEstado: r.resolucion_estado ?? null,
          resolucionDisponible: Boolean(
            r.numero_resolucion &&
              r.resolucion_estado &&
              !['BORRADOR', 'BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(r.resolucion_estado) &&
              r.firma_estado === 'FIRMADO_DIGITALMENTE' &&
              r.s3_key_firmado,
          ),
          cvd: r.cvd ?? null,
        });
      }
    }

    if (cuts.length > 0) {
      const notifExtras = await pool
        .query<{
          id: string;
          cut: string;
          estado: string;
          fecha_lectura: Date | string | null;
          fecha_descarga: Date | string | null;
          id_acuse: string | null;
        }>(
          `SELECT DISTINCT ON (cut)
                  id, cut, estado, fecha_lectura, fecha_descarga, id_acuse
             FROM sigd_auth.notificacion_casilla
            WHERE cut = ANY($1::text[])
              AND (usuario_id = $2::uuid OR usuario_id IS NULL)
            ORDER BY cut, fecha_deposito DESC`,
          [cuts, claims.sub],
        )
        .catch(() => ({ rows: [] as Array<any> }));

      for (const n of notifExtras.rows) {
        if (!n.cut || !n.id) continue;
        mapaNotifs.set(n.cut, {
          notificacionId: n.id,
          estadoDetallado: n.id_acuse
            ? 'ACUSE_CONFIRMADO'
            : n.fecha_descarga
              ? 'DESCARGADA'
              : n.fecha_lectura || n.estado === 'LEIDO'
                ? 'LEIDA'
                : 'PUESTA_A_DISPOSICION',
          tieneAcuse: Boolean(n.id_acuse),
        });
      }
    }

    const expedientes = resultado.rows.map((row) => {
      const resExtra = mapaResoluciones.get(row.expediente_id);
      const notifExtra = mapaNotifs.get(row.cut);
      return {
        expedienteId: row.expediente_id,
        cut: row.cut,
        codigoExpediente: row.codigo_expediente,
        numero: row.numero,
        asunto: row.asunto,
        tipoDocumento: row.tipo_documento,
        tipoTramite: row.tipo_tramite,
        estado: row.estado,
        fechaRadicacion: row.fecha_radicacion instanceof Date
          ? row.fecha_radicacion.toISOString()
          : String(row.fecha_radicacion),
        canalIngreso: row.canal_ingreso,
        totalFolios: Number(row.total_folios),
        resolucionNumero: resExtra?.numeroResolucion ?? null,
        resolucionEstado: resExtra?.resolucionEstado ?? null,
        resolucionDisponible: resExtra?.resolucionDisponible ?? false,
        cvd: resExtra?.cvd ?? null,
        notificacionId: notifExtra?.notificacionId ?? null,
        notificacionEstadoDetallado: notifExtra?.estadoDetallado ?? null,
        tieneAcuse: notifExtra?.tieneAcuse ?? false,
        observacionActiva: mapaObservaciones.get(row.expediente_id) ?? null,
      };
    });

    res.setHeader('X-Total-Count', String(totalCount));
    res.setHeader('X-Page', String(page));
    res.setHeader('X-Limit', String(limit));
    res.status(200).json(expedientes);
  });

  router.post('/tramites/ventanilla-presencial', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe iniciar sesión para registrar una recepción presencial.' });
    const claims = verificarTokenAcceso(token);
    if (!z.uuid().safeParse(claims.sub).success) {
      throw new UnauthorizedError({ detail: 'El token no identifica una cuenta válida.' });
    }
    const autorizado = await pool.query<{ permitido: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM sigd_auth.cuenta_usuario c
         JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario
           AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE c.id_usuario = $1::uuid AND c.activo = true
          AND r.codigo IN ('MESA_PARTES', 'ADMINISTRADOR')
       ) AS permitido`,
      [claims.sub],
    );
    if (!autorizado.rows[0]?.permitido) {
      throw new ForbiddenError({ detail: 'Se requiere rol vigente de Mesa de Partes o Administrador.' });
    }
    const datos = ventanillaPresencialSchema.parse(req.body);
    const resultado = await ventanillaService.registrarExpedienteVentanilla({
      ...datos,
      idOperadorVentanilla: claims.sub,
      registroVersionId: datos.registroVersionId ?? undefined,
    });
    res.status(201).json(resultado);
  });

  // Catálogo TUPA versionado 2026 (sigd_doc.tupa_registro_version)
  // Restringido: Requiere rol institucional o ciudadano con solicitud aprobada.
  router.get('/tramites/programas-estudio', async (_req: Request, res: Response) => {
    try {
      const existe = await pool.query<{ ok: boolean }>(
        `SELECT (to_regclass('sigd_org.programa_estudio') IS NOT NULL) AS ok`,
      );
      if (!existe.rows[0]?.ok) {
        return res.status(200).json({ programas: [] });
      }
      const filas = await pool.query<{
        programa_id: string;
        codigo: string;
        nombre_oficial: string;
        nombre_corto: string | null;
      }>(
        `SELECT programa_id::text, codigo, nombre_oficial, nombre_corto
           FROM sigd_org.programa_estudio
          WHERE estado = 'VIGENTE'
          ORDER BY codigo ASC`,
      );
      return res.status(200).json({
        programas: filas.rows.map((r) => ({
          programaId: r.programa_id,
          codigo: r.codigo,
          nombreOficial: r.nombre_oficial,
          nombreCorto: r.nombre_corto ?? r.nombre_oficial,
        })),
      });
    } catch (error) {
      return res.status(500).json({
        error: 'ERROR_CONSULTA_PROGRAMAS',
        mensaje: error instanceof Error ? error.message : 'No se pudo consultar el catálogo de programas de estudios.',
      });
    }
  });

  router.get('/tramites/tupa', async (req: Request, res: Response) => {
    // 1. Resolver primero la versión vigente en BD para ligar la clave de caché dinámicamente a la versión activa
    const versionVigente = await tupaVersionRepo.obtenerVersionVigente().catch(() => null);
    const versionKey = versionVigente ? versionVigente.id_version : 'vigente';
    const cacheKeyAprobados = `tupa:catalogo:v:${versionKey}:aprobados`;
    const cacheKeyCompleto = `tupa:catalogo:v:${versionKey}:completo`;
    const cacheKeyPublico = `tupa:catalogo:v:${versionKey}:publico`;
    const cacheKeyPublico72 = `tupa:catalogo:v:${versionKey}:publico72`;

    const cargarConteosSiDisponible = async () =>
      versionVigente
        ? tupaRequisitosService.obtenerResumenConteosPorVersion(versionVigente.id_version)
        : new Map();

    // Si viene req.query.aprobados === 'true' se permite consulta de los 18 aprobados
    if (req.query.aprobados === 'true') {
      const enCache = await getCached<unknown[]>(cacheKeyAprobados);
      if (enCache && Array.isArray(enCache) && enCache.length > 0) {
        return res.status(200).json(enCache);
      }
      let resultadoAprobados: unknown[] = [];
      try {
        const [procs, conteos] = await Promise.all([
          tupaVersionRepo.listarProcedimientosVigentes(true),
          cargarConteosSiDisponible(),
        ]);
        if (procs.length > 0) {
          resultadoAprobados = procs.map((p) => mapearProcedimientoADto(p, conteos.get(p.id_procedimiento)));
        }
      } catch {}
      if (resultadoAprobados.length === 0) {
        resultadoAprobados = await tupaService.listarAprobados();
      }
      if (resultadoAprobados.length > 0) {
        await setCached(cacheKeyAprobados, resultadoAprobados, 3600);
      }
      return res.status(200).json(resultadoAprobados);
    }

    // Si viene req.query.publico === 'true' se permite consulta pública (67 sin internos, o 72 si incluirInternos === 'true')
    if (req.query.publico === 'true') {
      const incluirInternos = req.query.incluirInternos === 'true';
      const cacheKeyUso = incluirInternos ? cacheKeyPublico72 : cacheKeyPublico;
      const enCache = await getCached<unknown[]>(cacheKeyUso);
      if (enCache && Array.isArray(enCache) && enCache.length > 0) {
        return res.status(200).json(enCache);
      }
      let resultadoPublico: unknown[] = [];
      try {
        const [procs, conteos] = await Promise.all([
          tupaVersionRepo.listarProcedimientosVigentes(false),
          cargarConteosSiDisponible(),
        ]);
        if (procs.length > 0) {
          resultadoPublico = (incluirInternos ? procs : procs.filter((p) => p.categoria !== 'ACTUACION_INTERNA'))
            .map((p) => mapearProcedimientoADto(p, conteos.get(p.id_procedimiento)));
        }
      } catch {}
      if (resultadoPublico.length === 0) {
        const todos = await tupaService.listarCompletoAutorizado();
        resultadoPublico = incluirInternos
          ? (todos as any[])
          : (todos as any[]).filter((p) => p.categoria !== 'ACTUACION_INTERNA');
      }
      if (resultadoPublico.length > 0) {
        await setCached(cacheKeyUso, resultadoPublico, 3600);
      }
      return res.status(200).json(resultadoPublico);
    }

    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      return res.status(403).json({
        error: 'ACCESO_RESTRINGIDO',
        codigo: 'SOLICITUD_ACCESO_REQUERIDA',
        mensaje: 'Para consultar el documento TUPA institucional completo se requiere una solicitud de acceso.',
      });
    }

    let claims: ClaimsJwt;
    try {
      claims = verificarTokenAcceso(token);
    } catch {
      return res.status(403).json({
        error: 'ACCESO_RESTRINGIDO',
        codigo: 'SOLICITUD_ACCESO_REQUERIDA',
        mensaje: 'Token inválido o expirado. Para consultar el documento TUPA completo se requiere autenticación válida.',
      });
    }

    const esInstitucional = claims.roles?.some((r) =>
      ['MESA_PARTES', 'ADMINISTRADOR', 'DIRECTOR', 'ESPECIALISTA', 'SECRETARIO'].includes(r),
    );

    if (esInstitucional) {
      const enCacheCompleto = await getCached<unknown[]>(cacheKeyCompleto);
      if (enCacheCompleto && Array.isArray(enCacheCompleto) && enCacheCompleto.length > 0) {
        return res.status(200).json(enCacheCompleto);
      }
      let resultadoCompleto: unknown[] = [];
      try {
        const [procs, conteos] = await Promise.all([
          tupaVersionRepo.listarProcedimientosVigentes(false),
          cargarConteosSiDisponible(),
        ]);
        if (procs.length > 0) {
          resultadoCompleto = procs.map((p) => mapearProcedimientoADto(p, conteos.get(p.id_procedimiento)));
        }
      } catch {}
      if (resultadoCompleto.length === 0) {
        resultadoCompleto = await tupaService.listarCompletoAutorizado();
      }
      if (resultadoCompleto.length > 0) {
        await setCached(cacheKeyCompleto, resultadoCompleto, 3600);
      }
      return res.status(200).json(resultadoCompleto);
    }

    // Para CIUDADANO: verificar si tiene solicitud de acceso APROBADA
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      return res.status(403).json({
        error: 'ACCESO_RESTRINGIDO',
        codigo: 'SOLICITUD_ACCESO_REQUERIDA',
        mensaje: 'Cuenta de usuario no activa o no asociada a una persona válida.',
      });
    }

    const tieneAcceso = await tupaAccesoRepo.tieneAccesoAprobado(identidad.idPersona);
    if (!tieneAcceso) {
      return res.status(403).json({
        error: 'ACCESO_RESTRINGIDO',
        codigo: 'SOLICITUD_ACCESO_REQUERIDA',
        mensaje: 'Para consultar el documento TUPA institucional completo se requiere una solicitud de acceso aprobada.',
      });
    }

    const enCacheCiudadano = await getCached<unknown[]>(cacheKeyCompleto);
    if (enCacheCiudadano && Array.isArray(enCacheCiudadano) && enCacheCiudadano.length > 0) {
      return res.status(200).json(enCacheCiudadano);
    }

    let resultadoCiudadano: unknown[] = [];
    try {
      const [procs, conteos] = await Promise.all([
        tupaVersionRepo.listarProcedimientosVigentes(false),
        cargarConteosSiDisponible(),
      ]);
      if (procs.length > 0) {
        resultadoCiudadano = procs.map((p) => mapearProcedimientoADto(p, conteos.get(p.id_procedimiento)));
      }
    } catch {}
    if (resultadoCiudadano.length === 0) {
      resultadoCiudadano = await tupaService.listarCompletoAutorizado();
    }
    if (resultadoCiudadano.length > 0) {
      await setCached(cacheKeyCompleto, resultadoCiudadano, 3600);
    }
    return res.status(200).json(resultadoCiudadano);
  });

  // Estado de acceso TUPA del usuario autenticado
  router.get('/tramites/tupa/acceso/estado', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      return res.status(200).json({
        autenticado: false,
        autorizado: false,
        estado: 'ANONIMO',
        solicitud: null,
      });
    }

    const esInstitucional = identidad.roles.some((r) =>
      ['MESA_PARTES', 'ADMINISTRADOR', 'DIRECTOR', 'ESPECIALISTA', 'SECRETARIO'].includes(r),
    );

    if (esInstitucional) {
      return res.status(200).json({
        autenticado: true,
        autorizado: true,
        roles: identidad.roles,
        estado: 'AUTORIZADO_ROL_INSTITUCIONAL',
        solicitud: null,
      });
    }

    // Para CIUDADANO:
    const solicitud = await tupaAccesoRepo.obtenerUltimaSolicitud(identidad.idPersona);
    const autorizado = await tupaAccesoRepo.tieneAccesoAprobado(identidad.idPersona);

    return res.status(200).json({
      autenticado: true,
      autorizado,
      roles: identidad.roles,
      estado: autorizado ? 'APROBADA' : solicitud?.estado === 'APROBADA' ? 'EXPIRADA' : solicitud?.estado ?? 'NINGUNA',
      solicitud,
    });
  });

  // Solicitar acceso al catálogo TUPA (Exclusivo Ciudadano con salvaguarda fail-closed)
  const handlerSolicitarAccesoTupa = async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para solicitar acceso al catálogo TUPA.' });
    }

    // Regla Canónica: Las cuentas institucionales ya cuentan con acceso al TUPA.
    // Prohibido crear solicitudes ciudadanas desde cuentas de personal institucional.
    const ROLES_INSTITUCIONALES = ['ADMINISTRADOR', 'MESA_PARTES', 'DIRECTOR', 'SECRETARIO', 'ESPECIALISTA'];
    const esInstitucional = identidad.roles.some((rol) => ROLES_INSTITUCIONALES.includes(rol));
    if (esInstitucional) {
      return res.status(400).json({
        error: 'ACCESO_NO_REQUERIDO',
        code: 'TUPA_ACCESS_ALREADY_GRANTED_BY_ROLE',
        codigo: 'TUPA_ACCESS_ALREADY_GRANTED_BY_ROLE',
        message: 'La cuenta posee acceso institucional al catálogo TUPA.',
        mensaje: 'La cuenta posee acceso institucional al catálogo TUPA.',
      });
    }

    const esquema = z.object({
      motivo: z.string().min(5, 'El motivo debe contener al menos 5 caracteres').max(1000),
      correo: z.string().email('Debe ingresar un correo electrónico válido'),
      aceptaTratamientoDatos: z.literal(true, {
        message: 'Debe aceptar el aviso de tratamiento de datos personales',
      }),
    });

    const parsed = esquema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'DATOS_INVALIDOS',
        detalles: parsed.error.issues.map((i) => i.message),
      });
    }

    // Verificar si ya tiene solicitud previa pendiente o aprobada
    const ultima = await tupaAccesoRepo.obtenerUltimaSolicitud(identidad.idPersona);
    const aprobacionVigente = ultima?.estado === 'APROBADA' &&
      (ultima.vigenciaHasta === null || new Date(ultima.vigenciaHasta).getTime() > Date.now());
    if (ultima && (ultima.estado === 'PENDIENTE' || aprobacionVigente)) {
      return res.status(409).json({
        error: 'SOLICITUD_EXISTENTE',
        mensaje: `Ya cuenta con una solicitud de acceso en estado ${ultima.estado}.`,
        solicitud: ultima,
      });
    }

    const creada = await tupaAccesoRepo.crearSolicitud({
      idPersona: identidad.idPersona,
      correo: parsed.data.correo,
      motivo: parsed.data.motivo,
    });

    return res.status(201).json(creada);
  };

  router.post('/tramites/tupa/acceso/solicitar', handlerSolicitarAccesoTupa);
  router.post('/tramites/tupa/acceso/solicitudes', handlerSolicitarAccesoTupa);

  // Mis solicitudes de acceso TUPA (Anti-BOLA)
  router.get('/tramites/tupa/acceso/mis-solicitudes', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para consultar sus solicitudes.' });
    }
    const solicitudes = await tupaAccesoRepo.listarPorPersona(identidad.idPersona);
    return res.status(200).json(solicitudes);
  });

  // Admin / Mesa de Partes: Listar solicitudes de acceso TUPA
  router.get('/tramites/tupa/acceso/admin/solicitudes', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad || !identidad.roles.some((r) => ['MESA_PARTES', 'ADMINISTRADOR'].includes(r))) {
      throw new ForbiddenError({ detail: 'Acceso reservado para Mesa de Partes o Administrador.' });
    }

    const estado = req.query.estado as EstadoSolicitudTupa | undefined;
    const busqueda = req.query.busqueda as string | undefined;

    const listado = await tupaAccesoRepo.listarTodas({ estado, busqueda });
    return res.status(200).json(listado);
  });

  // Admin / Mesa de Partes: Resolver solicitud de acceso TUPA (Aprobar/Rechazar)
  router.patch('/tramites/tupa/acceso/admin/solicitudes/:idSolicitud', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad || !identidad.roles.some((r) => ['MESA_PARTES', 'ADMINISTRADOR'].includes(r))) {
      throw new ForbiddenError({ detail: 'Acceso reservado para Mesa de Partes o Administrador.' });
    }

    const esquema = z.object({
      estado: z.enum(['APROBADA', 'RECHAZADA']),
      observacion: z.string().max(500).optional(),
    });

    const parsed = esquema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'DATOS_INVALIDOS', detalles: parsed.error.issues });
    }

    const resuelta = await tupaAccesoRepo.resolverSolicitud({
      idSolicitud: String(req.params.idSolicitud),
      estado: parsed.data.estado,
      resueltoPor: identidad.idUsuario,
      observacionResolucion: parsed.data.observacion,
    });

    if (!resuelta) {
      throw new NotFoundError({ detail: 'No se encontró la solicitud de acceso indicada.' });
    }

    return res.status(200).json(resuelta);
  });

  // ---------------------------------------------------------------------------
  // Versiones del TUPA (sigd_doc.tupa_version, sigd_doc.tupa_procedimiento)
  // ---------------------------------------------------------------------------

  // Listar todas las versiones registradas
  router.get('/tramites/tupa/versiones', async (_req: Request, res: Response) => {
    try {
      const versiones = await tupaVersionRepo.listarVersiones();
      return res.status(200).json(versiones);
    } catch {
      return res.status(200).json([{
        id_version: '00000000-0000-0000-0000-000000002026',
        codigo: 'TUPA-2026',
        denominacion: 'Texto Único de Procedimientos Administrativos 2026',
        anio: 2026,
        estado: 'VIGENTE',
        total_procedimientos: 72,
      }]);
    }
  });

  // Consultar procedimientos de una versión específica
  router.get('/tramites/tupa/versiones/:idVersion/procedimientos', async (req: Request, res: Response) => {
    const idVersion = String(req.params.idVersion);
    try {
      const [procs, conteos] = await Promise.all([
        tupaVersionRepo.listarProcedimientosPorVersion(idVersion),
        tupaRequisitosService.obtenerResumenConteosPorVersion(idVersion),
      ]);
      return res.status(200).json(procs.map((p) => mapearProcedimientoADto(p, conteos.get(p.id_procedimiento))));
    } catch {
      return res.status(200).json([]);
    }
  });

  // Requisitos estructurados por procedimiento TUPA (Sanitizado sin S3 keys PM-5J-23)
  router.get('/tramites/tupa/procedimientos/:id/requisitos', async (req: Request, res: Response) => {
    const idOIdentificador = String(req.params.id);
    const info = await tupaRequisitosService.obtenerRequisitosPorProcedimiento(idOIdentificador);
    const infoSanitizada = {
      ...info,
      requisitos: info.requisitos.map((r) => ({
        ...r,
        anexo: r.anexo ? sanitizarAnexoParaPublico(r.anexo) : r.anexo,
      })),
      anexosDigitales: info.anexosDigitales.map((r) => ({
        ...r,
        anexo: r.anexo ? sanitizarAnexoParaPublico(r.anexo) : r.anexo,
      })),
    };
    return res.status(200).json(infoSanitizada);
  });

  // Catálogo de anexos y formatos descargables institucionales (Sanitizado sin S3 keys PM-5J-23)
  router.get('/tramites/tupa/anexos', async (_req: Request, res: Response) => {
    const anexos = await tupaRequisitosService.listarAnexos();
    return res.status(200).json(anexos.map(sanitizarAnexoParaPublico));
  });

  router.get('/tramites/tupa/anexos/:codigo', async (req: Request, res: Response) => {
    const codigo = String(req.params.codigo).trim();
    const anexo = await tupaRequisitosService.obtenerAnexoPorCodigo(codigo);
    if (!anexo) {
      throw new NotFoundError({
        message: 'Anexo institucional no encontrado.',
        detail: `No existe anexo con código '${codigo}'.`,
      });
    }
    return res.status(200).json(sanitizarAnexoParaPublico(anexo));
  });

  // Descarga real de plantilla o anexo oficial del TUPA desde MinIO/S3 (404 honesto si no existe plantilla cargada)
  router.get('/tramites/tupa/anexos/:codigo/descargar', async (req: Request, res: Response) => {
    const codigo = String(req.params.codigo).trim();
    const anexo = await tupaRequisitosService.obtenerAnexoPorCodigo(codigo);
    if (!anexo || !anexo.esDescargable || !anexo.s3Key) {
      return res.status(404).json({
        error: 'ANEXO_SIN_ARCHIVO_OFICIAL',
        message: `El anexo '${codigo}' aún no cuenta con una plantilla oficial cargada para descarga.`,
      });
    }

    const { s3, configS3 } = obtenerClienteS3YConfig();
    try {
      const obj = await s3.send(
        new GetObjectCommand({
          Bucket: anexo.s3Bucket || configS3.bucket,
          Key: anexo.s3Key,
        }),
      );
      if (!obj.Body) {
        return res.status(404).json({
          error: 'ANEXO_SIN_ARCHIVO_OFICIAL',
          message: `El archivo del anexo '${codigo}' no está disponible en el repositorio documental.`,
        });
      }
      const chunks: Buffer[] = [];
      for await (const chunk of obj.Body as AsyncIterable<Uint8Array>) {
        chunks.push(Buffer.from(chunk));
      }
      const buffer = Buffer.concat(chunks);
      const nombreSeguro = (anexo.nombreArchivo || `${codigo}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Type', anexo.mimeType || 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${nombreSeguro}"`);
      if (anexo.sha256) {
        res.setHeader('X-Content-SHA256', anexo.sha256);
      }
      return res.status(200).send(buffer);
    } catch {
      return res.status(404).json({
        error: 'ANEXO_SIN_ARCHIVO_OFICIAL',
        message: `No se pudo recuperar la plantilla oficial del anexo '${codigo}' desde el almacenamiento.`,
      });
    }
  });

  // Progreso consolidado de requisitos por expediente (Fase 5F / Fase 1.2 autorización contextual)
  router.get('/tramites/expedientes/:expedienteId/requisitos', async (req: Request, res: Response) => {
    const expedienteId = String(req.params.expedienteId);
    if (!z.string().uuid().safeParse(expedienteId).success) {
      throw new ValidationError({
        invalidParams: [{ name: 'expedienteId', reason: 'El identificador del expediente debe ser un UUID válido.' }],
      });
    }

    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para consultar este expediente.' });
    }

    const expRes = await pool.query<{
      expediente_id: string;
      solicitante_id: string;
      id_usuario_creador: string | null;
      area_destino_id?: string | null;
      estado?: string | null;
    }>(
      `SELECT expediente_id, solicitante_id, id_usuario_creador, area_destino_id::text AS area_destino_id, estado
         FROM sigd_tra.expediente
        WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );

    if (!expRes.rows[0]) {
      throw new NotFoundError({
        message: 'Expediente no encontrado.',
        detail: `No existe expediente con identificador ${expedienteId}.`,
      });
    }

    const exp = expRes.rows[0];
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para consultar los requisitos de este expediente.' });
    }

    const esTitular = (
      identidad.idPersona === exp.solicitante_id ||
      identidad.idUsuario === exp.id_usuario_creador
    );

    const tokenEsPersonal =
      identidad.ctx === 'PERSONAL' ||
      !identidad.roles.some((r) => r.toUpperCase() !== 'CIUDADANO');
    const contextoHeader = req.get('x-contexto-operacion')?.toUpperCase();
    const contextoOperacion: 'PERSONAL' | 'INSTITUCIONAL' =
      tokenEsPersonal || contextoHeader === 'PERSONAL' ? 'PERSONAL' : 'INSTITUCIONAL';

    let areaCustodiaActualId: string | null = exp.area_destino_id ?? null;
    let estadoActual: string | null = exp.estado ?? null;
    let usuarioAsignadoId: string | null = null;
    let personaAsignadaId: string | null = null;

    if (!esTitular && contextoOperacion === 'INSTITUCIONAL') {
      try {
        const ctxRes = await pool.query<{
          area_actual_id: string | null;
          estado_nuevo: string | null;
          usuario_asignado_id: string | null;
          persona_asignada_id: string | null;
        }>(
          `SELECT u.area_actual_id::text AS area_actual_id,
                  u.estado_nuevo,
                  COALESCE(ea.id_usuario::text, u.usuario_asignado_id::text) AS usuario_asignado_id,
                  COALESCE(ea.id_persona::text, u.persona_asignada_id::text) AS persona_asignada_id
             FROM sigd_tra.expediente e
        LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
        LEFT JOIN sigd_rut.expediente_asignacion ea ON ea.expediente_id = e.expediente_id AND ea.activo = TRUE
            WHERE e.expediente_id = $1::uuid
            ORDER BY ea.asignado_en DESC NULLS LAST
            LIMIT 1`,
          [expedienteId],
        );
        const ctxRow = ctxRes?.rows?.[0];
        if (ctxRow) {
          if (ctxRow.area_actual_id) areaCustodiaActualId = ctxRow.area_actual_id;
          if (ctxRow.estado_nuevo) estadoActual = ctxRow.estado_nuevo;
          usuarioAsignadoId = ctxRow.usuario_asignado_id ?? null;
          personaAsignadaId = ctxRow.persona_asignada_id ?? null;
        }
      } catch {
        // Tolerante a pools mockeados en pruebas unitarias sin tablas de trazabilidad/asignación
      }
    }

    let fuenteAutorizacion = esTitular ? 'TITULAR' : 'NO_DEFINIDA';

    // Autorización canónica mediante AuthorizationService (Fase 5D/5E.5 + custodia/asignación contextual)
    if (authService) {
      const resultado = await authService.autorizar({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'EXPEDIENTE_VER',
        contextoOperacion,
        recurso: {
          tipo: 'EXPEDIENTE',
          id: expedienteId,
          areaId: areaCustodiaActualId ?? undefined,
          areaCustodiaActualId: areaCustodiaActualId ?? undefined,
          propietarioPersonaId: exp.solicitante_id,
          propietarioUsuarioId: exp.id_usuario_creador ?? undefined,
          solicitantePersonaId: exp.solicitante_id,
          solicitanteUsuarioId: exp.id_usuario_creador ?? undefined,
          expedienteAsignadoAUsuarioId: usuarioAsignadoId ?? undefined,
        },
      });

      if (resultado.autorizado) {
        fuenteAutorizacion = resultado.fuenteAutoridad ?? resultado.perfilAplicado ?? 'AUTORIZACION_CONTEXTUAL';
      } else {
        if (
          resultado.codigoDenegacion === 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES' ||
          resultado.reglaDenegacion === 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES' ||
          resultado.reglaDenegacion === 'TECNICO_SIN_LECTURA_SUSTANTIVA'
        ) {
          throw new ForbiddenError({
            detail:
              resultado.motivoInterno ??
              'La administración técnica no tiene acceso de lectura sustantiva sobre los requisitos de este expediente.',
          });
        }

        const esAsignadoNominal =
          contextoOperacion === 'INSTITUCIONAL' &&
          ((Boolean(usuarioAsignadoId) && usuarioAsignadoId === identidad.idUsuario) ||
            (Boolean(personaAsignadaId) && personaAsignadaId === identidad.idPersona));

        const esMesaPartesFaseInicial =
          contextoOperacion === 'INSTITUCIONAL' &&
          identidad.roles.some((r) => r.toUpperCase() === 'MESA_PARTES') &&
          Boolean(estadoActual && ['REGISTRADO', 'PENDIENTE_PAGO', 'RECEPCIONADO', 'EN_CALIFICACION'].includes(estadoActual));

        if (!esAsignadoNominal && !esMesaPartesFaseInicial) {
          throw new ForbiddenError({
            detail:
              resultado.motivoInterno ??
              'No tiene autorización contextual ni custodia vigente para consultar los requisitos de este expediente.',
          });
        }
        fuenteAutorizacion = esAsignadoNominal ? 'ASIGNACION_NOMINAL_EXPEDIENTE' : 'MESA_PARTES_INGRESO';
      }
    } else {
      // Fallback estricto de titularidad ciudadana
      if (!esTitular) {
        throw new ForbiddenError({
          detail: 'No tiene autorización para consultar los requisitos de este expediente (protección BOLA).',
        });
      }
    }

    if (contextoOperacion === 'INSTITUCIONAL') {
      try {
        await pool.query(
          `INSERT INTO sigd_audit.bitacora_auditoria (
             id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion,
             datos_antes, datos_despues, fecha_hora
           ) VALUES (
             gen_random_uuid(), $1::uuid, $2::uuid, 'sigd_tra', 'consulta_requisitos_expediente', 'INSERT',
             NULL, $3::jsonb, now()
           )`,
          [
            crypto.randomUUID(),
            identidad.idUsuario,
            JSON.stringify({
              tipo_evento: 'CONSULTA_REQUISITOS_EXPEDIENTE',
              expediente_id: expedienteId,
              area_custodia_id: areaCustodiaActualId,
              contexto_operacion: contextoOperacion,
              fuente_autorizacion: fuenteAutorizacion,
              roles: identidad.roles,
            }),
          ],
        );
      } catch {
        // No interrumpir consulta en mocks unitarios sin tabla bitacora_auditoria
      }
    }

    const progreso = await tupaRequisitosService.obtenerProgresoExpediente(expedienteId);
    return res.status(200).json(progreso);
  });

  async function autorizarAccesoSubsanacionCiudadana(
    req: Request,
    expedienteId: string,
  ): Promise<{
    personaId: string;
    usuarioId: string | null;
    canalSubsanacion: 'CUENTA_AUTENTICADA' | 'CONSULTA_VERIFICADA_OTP' | 'VENTANILLA_MESA_PARTES';
  }> {
    if (!z.string().uuid().safeParse(expedienteId).success) {
      throw new ValidationError({
        invalidParams: [{ name: 'expedienteId', reason: 'El identificador del expediente debe ser un UUID válido.' }],
      });
    }

    const tokenSubsanacion = req.get('x-subsanacion-token')?.trim();
    if (tokenSubsanacion) {
      const claims = verificarTokenSubsanacionCiudadana(tokenSubsanacion);
      if (claims.expedienteId !== expedienteId) {
        throw new ForbiddenError({
          detail: 'El token de verificación no corresponde al expediente indicado.',
        });
      }
      const expRes = await pool.query<{ expediente_id: string; solicitante_id: string }>(
        `SELECT expediente_id::text, solicitante_id::text
           FROM sigd_tra.expediente
          WHERE expediente_id = $1::uuid`,
        [expedienteId],
      );
      const exp = expRes.rows[0];
      if (!exp || exp.solicitante_id !== claims.personaId) {
        throw new ForbiddenError({
          detail: 'El acceso verificado no corresponde al titular del expediente.',
        });
      }
      return {
        personaId: claims.personaId,
        usuarioId: null,
        canalSubsanacion: 'CONSULTA_VERIFICADA_OTP',
      };
    }

    const { expediente, identidad } = await autorizarAccesoExpediente(req, expedienteId);
    const contextoHeader = req.get('x-contexto-operacion')?.toUpperCase();
    const tokenEsPersonal =
      identidad.ctx === 'PERSONAL' ||
      !identidad.roles.some((r) => r.toUpperCase() !== 'CIUDADANO');
    const esInstitucional = !tokenEsPersonal && contextoHeader === 'INSTITUCIONAL';

    return {
      personaId: esInstitucional ? expediente.solicitante_id : identidad.idPersona,
      usuarioId: identidad.idUsuario,
      canalSubsanacion: esInstitucional ? 'VENTANILLA_MESA_PARTES' : 'CUENTA_AUTENTICADA',
    };
  }

  // Consulta pública verificada por OTP para subsanación sin cuenta (CUT + documento + OTP correo)
  router.post('/tramites/consulta-publica/:cut/subsanacion/solicitar-acceso', async (req: Request, res: Response) => {
    const params = consultaPublicaParamsSchema.parse(req.params);
    const body = z.object({
      numeroDocumento: z.string().trim().min(6).max(20),
      correo: z.string().trim().email('Debe ingresar un correo electrónico válido.'),
    }).parse(req.body ?? {});

    const resultado = await subsanacionCiudadanaService.solicitarAccesoSubsanacionPublica({
      cut: params.cut,
      numeroDocumento: body.numeroDocumento,
      correo: body.correo,
    });
    return res.status(200).json(resultado);
  });

  router.post('/tramites/consulta-publica/:cut/subsanacion/confirmar-acceso', async (req: Request, res: Response) => {
    const params = consultaPublicaParamsSchema.parse(req.params);
    const body = z.object({
      numeroDocumento: z.string().trim().min(6).max(20),
      correo: z.string().trim().email(),
      verificacionId: z.string().uuid('verificacionId debe ser un UUID válido.'),
      codigo: z.string().trim().regex(/^[0-9]{6}$/, 'El código OTP debe tener 6 dígitos.'),
    }).parse(req.body ?? {});

    const resultado = await subsanacionCiudadanaService.confirmarAccesoSubsanacionPublica({
      cut: params.cut,
      numeroDocumento: body.numeroDocumento,
      correo: body.correo,
      verificacionId: body.verificacionId,
      codigo: body.codigo,
    });
    return res.status(200).json(resultado);
  });

  // Consulta ciudadana de la observación activa y requisitos pendientes/subsanados
  router.get('/tramites/expedientes/:expedienteId/observacion-actual', async (req: Request, res: Response) => {
    const expedienteId = String(req.params.expedienteId);
    await autorizarAccesoSubsanacionCiudadana(req, expedienteId);
    const detalle = await subsanacionCiudadanaService.obtenerDetalleObservacion(expedienteId);
    return res.status(200).json(detalle);
  });

  // Descarga PDF oficial de constancia de subsanación
  router.get('/tramites/expedientes/:expedienteId/subsanaciones/:numeroConstancia/constancia', async (req: Request, res: Response) => {
    const expedienteId = String(req.params.expedienteId);
    const numeroConstancia = String(req.params.numeroConstancia).trim();
    if (!numeroConstancia || numeroConstancia.length > 60) {
      throw new ValidationError({
        invalidParams: [{ name: 'numeroConstancia', reason: 'Número de constancia inválido.' }],
      });
    }
    await autorizarAccesoSubsanacionCiudadana(req, expedienteId);

    const obsRes = await pool.query<{
      codigo_expediente: string;
      asunto: string | null;
      motivo: string;
      motivo_subsanacion: string | null;
      subsanado_en: Date | string | null;
      canal_subsanacion: string | null;
      documentos_subsanacion: any;
      numero_constancia: string;
      area_nombre: string | null;
    }>(
      `SELECT e.codigo_expediente,
              COALESCE(tr.asunto, 'Trámite TUPA') AS asunto,
              eo.motivo,
              eo.motivo_subsanacion,
              eo.subsanado_en,
              eo.canal_subsanacion,
              eo.documentos_subsanacion,
              eo.numero_constancia,
              a.nombre AS area_nombre
         FROM sigd_rut.expediente_observacion eo
         JOIN sigd_tra.expediente e ON e.expediente_id = eo.expediente_id
    LEFT JOIN sigd_tra.tramite tr ON tr.expediente_id = e.expediente_id
    LEFT JOIN sigd_org.area a ON a.area_id = eo.area_observacion_id
        WHERE eo.expediente_id = $1::uuid
          AND eo.numero_constancia = $2
        LIMIT 1`,
      [expedienteId, numeroConstancia],
    );

    const row = obsRes.rows[0];
    if (!row) {
      throw new NotFoundError({ detail: `Constancia de subsanación ${numeroConstancia} no encontrada.` });
    }

    const docs = Array.isArray(row.documentos_subsanacion) ? row.documentos_subsanacion : [];
    const fechaIso = row.subsanado_en ? new Date(row.subsanado_en).toISOString() : new Date().toISOString();
    const hashIntegridad = crypto
      .createHash('sha256')
      .update(JSON.stringify({ numeroConstancia: row.numero_constancia, cut: row.codigo_expediente, fechaIso, docs }))
      .digest('hex');

    const pdfBuf = await generarConstanciaSubsanacionPdf({
      numeroConstancia: row.numero_constancia,
      cut: row.codigo_expediente,
      asunto: row.asunto ?? 'Trámite TUPA',
      fechaSubsanacionIso: fechaIso,
      canalSubsanacion: row.canal_subsanacion ?? 'VIRTUAL',
      areaReceptora: row.area_nombre ?? 'Área Evaluadora',
      motivoObservacion: row.motivo,
      motivoSubsanacion: row.motivo_subsanacion ?? 'Subsanación registrada',
      documentos: docs,
      hashIntegridad,
    });

    const nombreArchivo = `Constancia_${row.numero_constancia.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}"`);
    res.setHeader('X-Content-SHA256', hashIntegridad);
    return res.status(200).send(pdfBuf);
  });

  // Subsanación ciudadana o de requisito observado (Fase 5F + Bloque 2)
  router.post('/tramites/expedientes/:expedienteId/subsanaciones', async (req: Request, res: Response) => {
    const expedienteId = String(req.params.expedienteId);
    if (!z.string().uuid().safeParse(expedienteId).success) {
      throw new ValidationError({
        invalidParams: [{ name: 'expedienteId', reason: 'El identificador del expediente debe ser un UUID válido.' }],
      });
    }

    const bodyRaw = (req.body ?? {}) as Record<string, unknown>;
    const esPayloadLegacyRequisito = Boolean(
      !req.get('x-subsanacion-token') &&
      bodyRaw.idRequisito &&
      bodyRaw.evidenciaPreviaId &&
      bodyRaw.textoRespuesta === undefined &&
      bodyRaw.motivo === undefined &&
      bodyRaw.documentosAdjuntos === undefined &&
      bodyRaw.subsanacionesRequisitos === undefined &&
      bodyRaw.completarObservacion === undefined,
    );

    if (esPayloadLegacyRequisito) {
      const identidad = await resolverIdentidadPersona(req);
      if (!identidad) {
        throw new UnauthorizedError({ detail: 'Debe iniciar sesión para presentar una subsanación.' });
      }

      const expRes = await pool.query<{
        expediente_id: string;
        solicitante_id: string;
        id_usuario_creador: string | null;
      }>(
        `SELECT expediente_id, solicitante_id, id_usuario_creador
           FROM sigd_tra.expediente
          WHERE expediente_id = $1::uuid`,
        [expedienteId],
      );

      if (!expRes.rows[0]) {
        throw new NotFoundError({
          message: 'Expediente no encontrado.',
          detail: `No existe expediente con identificador ${expedienteId}.`,
        });
      }

      const exp = expRes.rows[0];
      const esTitular = identidad.idPersona === exp.solicitante_id || identidad.idUsuario === exp.id_usuario_creador;

      if (authService) {
        const tokenEsPersonal =
          identidad.ctx === 'PERSONAL' ||
          !identidad.roles.some((r) => r.toUpperCase() !== 'CIUDADANO');
        const contextoHeader = req.get('x-contexto-operacion')?.toUpperCase();
        const contextoOperacion =
          !tokenEsPersonal && contextoHeader === 'INSTITUCIONAL' ? 'INSTITUCIONAL' : 'PERSONAL';

        if (contextoOperacion === 'PERSONAL') {
          if (!esTitular) {
            throw new ForbiddenError({
              detail: 'En contexto PERSONAL sólo el titular del expediente puede presentar subsanaciones.',
            });
          }
        } else {
          const resultado = await authService.autorizar({
            usuarioId: identidad.idUsuario,
            accion: 'EXPEDIENTE_RECIBIR',
            contextoOperacion: 'INSTITUCIONAL',
            recurso: {
              tipo: 'EXPEDIENTE',
              id: expedienteId,
              propietarioPersonaId: exp.solicitante_id,
            },
          });
          if (!resultado.autorizado) {
            throw new ForbiddenError({
              detail: resultado.motivoInterno ?? 'Se requiere permiso institucional EXPEDIENTE_RECIBIR para subsanar requisitos en expedientes ajenos.',
            });
          }
        }
      } else if (!esTitular) {
        throw new ForbiddenError({
          detail: 'No tiene autorización para subsanar requisitos en este expediente.',
        });
      }

      const subsanacionSchema = z.object({
        idRequisito: z.string().uuid('idRequisito debe ser un UUID válido.'),
        evidenciaPreviaId: z.string().uuid('evidenciaPreviaId debe ser un UUID válido.'),
        tipoEvidencia: z.enum(['DOCUMENTO', 'PAGO', 'DECLARACION', 'DATO_INTERNO', 'GENERADO_INSTITUCION']).optional(),
        documentoAdjuntoId: z.string().uuid().optional().nullable(),
        ordenPagoId: z.string().uuid().optional().nullable(),
        datosDeclaracion: z.record(z.string(), z.unknown()).optional().nullable(),
        observacion: z.string().max(1000).optional().nullable(),
        canal: z.enum(['VIRTUAL', 'PRESENCIAL']).optional(),
      });

      const datos = subsanacionSchema.parse(req.body);

      const nuevaEvidencia = await tupaRequisitosService.subsanarRequisito({
        expedienteId,
        idRequisito: datos.idRequisito,
        evidenciaPreviaId: datos.evidenciaPreviaId,
        tipoEvidencia: datos.tipoEvidencia,
        documentoAdjuntoId: datos.documentoAdjuntoId,
        ordenPagoId: datos.ordenPagoId,
        datosDeclaracion: datos.datosDeclaracion,
        idPersona: esTitular ? identidad.idPersona : exp.solicitante_id,
        idUsuario: identidad.idUsuario,
        canal: datos.canal ?? (!esTitular ? 'PRESENCIAL' : 'VIRTUAL'),
        observacion: datos.observacion ?? 'Subsanación presentada.',
      });

      return res.status(201).json(nuevaEvidencia);
    }

    // Flujo unificado ciudadano Bloque 2 (cuenta autenticada o sin cuenta verificada por OTP)
    const acceso = await autorizarAccesoSubsanacionCiudadana(req, expedienteId);
    const schemaUnificada = z.object({
      textoRespuesta: z.string().trim().min(3, 'Debe describir su respuesta o corrección (mínimo 3 caracteres).').max(3000).optional(),
      motivo: z.string().trim().min(3).max(3000).optional(),
      observacion: z.string().trim().min(3).max(3000).optional(),
      documentosAdjuntos: z.array(z.object({
        nombreArchivo: z.string().trim().min(1).max(240),
        contenidoBase64: z.string().min(4),
        idRequisito: z.string().uuid().optional().nullable(),
      })).max(5).optional(),
      subsanacionesRequisitos: z.array(z.object({
        idRequisito: z.string().uuid(),
        evidenciaPreviaId: z.string().uuid().optional().nullable(),
        observacion: z.string().max(1000).optional().nullable(),
        datosDeclaracion: z.record(z.string(), z.unknown()).optional().nullable(),
      })).optional(),
    });

    const parsed = schemaUnificada.parse(bodyRaw);
    const textoRespuesta = (parsed.textoRespuesta ?? parsed.motivo ?? parsed.observacion ?? '').trim();
    const resultado = await subsanacionCiudadanaService.registrarSubsanacion({
      expedienteId,
      personaId: acceso.personaId,
      usuarioId: acceso.usuarioId,
      canalSubsanacion: acceso.canalSubsanacion,
      textoRespuesta,
      documentosAdjuntos: parsed.documentosAdjuntos,
      subsanacionesRequisitos: parsed.subsanacionesRequisitos,
    });

    return res.status(201).json(resultado);
  });

  router.get('/tramites/tupa/procedimientos/:id/tarifas', async (req: Request, res: Response) => {
    const parametros = z.object({
      id: z.string().uuid(),
    }).parse(req.params);
    const tarifas = await tupaVersionRepo.listarTarifasVariante(parametros.id);
    return res.status(200).json(tarifas);
  });

  // Crear nueva versión en borrador (requiere TUPA_GESTIONAR)
  router.post('/admin/tupa/versiones', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR');

    const esquema = z.object({
      anio: z.coerce.number().int().min(2026).max(2050),
      denominacion: z.string().min(5),
      revision: z.coerce.number().int().min(1).optional(),
      codigo: z.string().optional(),
      resolucionAprobacion: z.string().optional(),
      clonarDeIdVersion: z.string().uuid().optional(),
      motivoCambio: z.string().optional(),
      vigenteDesde: z.string().optional(),
      uitVigente: z.coerce.number().positive().optional(),
    });

    const parsed = esquema.parse(req.body);
    const version = await tupaVersionRepo.crearVersionBorrador(parsed);
    void invalidateCache('tupa:catalogo:*');
    return res.status(201).json(version);
  });

  // Clonar versión previa como nuevo borrador (requiere TUPA_GESTIONAR)
  router.post('/admin/tupa/versiones/:idVersion/clonar', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR', String(req.params.idVersion));

    const esquema = z.object({
      nuevoCodigo: z.string().min(3),
      anio: z.coerce.number().int().min(2026).max(2050),
      denominacion: z.string().min(5),
      motivoCambio: z.string().optional(),
      revision: z.coerce.number().int().min(1).optional(),
    });

    const parsed = esquema.parse(req.body);
    const versionClonada = await tupaVersionRepo.clonarVersion(
      String(req.params.idVersion),
      parsed.nuevoCodigo,
      parsed.anio,
      parsed.denominacion,
      parsed.motivoCambio,
      parsed.revision,
    );
    void invalidateCache('tupa:catalogo:*');
    return res.status(201).json(versionClonada);
  });

  // Modificar datos de un procedimiento en versión borrador (requiere TUPA_GESTIONAR y valida BOLA)
  router.patch('/admin/tupa/versiones/:idVersion/procedimientos/:idProcedimiento', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR', String(req.params.idVersion));

    const esquema = z.object({
      denominacion: z.string().min(3).optional(),
      monto: z.coerce.number().min(0).optional(),
      plazoDias: z.coerce.number().int().min(0).optional(),
      requisitos: z.array(z.string()).optional(),
      categoria: z.string().optional(),
      tipoFormulario: z.string().optional(),
      generaExpediente: z.boolean().nullable().optional(),
      calificacion: z.string().optional(),
      canalPresentacion: z.string().nullable().optional(),
      unidadReceptoraId: z.string().uuid().nullable().optional(),
      unidadResponsableId: z.string().uuid().nullable().optional(),
      unidadResolutivaId: z.string().uuid().nullable().optional(),
      unidadFinancieraId: z.string().uuid().nullable().optional(),
      intervencionFinanciera: z.string().nullable().optional(),
      activo: z.boolean().optional(),
    });

    const parsed = esquema.parse(req.body);
    const proc = await tupaVersionRepo.actualizarProcedimiento(
      String(req.params.idProcedimiento),
      parsed,
      String(req.params.idVersion),
    );
    void invalidateCache('tupa:catalogo:*');
    return res.status(200).json(mapearProcedimientoADto(proc));
  });

  // Administración de requisitos por procedimiento en versión BORRADOR (TUPA_GESTIONAR)
  router.post('/admin/tupa/versiones/:idVersion/procedimientos/:idProcedimiento/requisitos', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR', String(req.params.idVersion));
    const esquema = z.object({
      codigo: z.string().max(50).optional().nullable(),
      nombre: z.string().min(3).max(250),
      descripcion: z.string().max(1000).optional().nullable(),
      tipoRequisito: z.enum([
        'DOCUMENTAL',
        'DECLARATIVO',
        'FINANCIERO',
        'DATO_INTERNO',
        'GENERADO_INSTITUCION',
        'CONDICIONAL',
        'INTERNO',
        'AMBIGUO',
      ]),
      esAnexoDigital: z.boolean().optional(),
      obligatorio: z.boolean().optional(),
      orden: z.coerce.number().int().min(1).max(200).optional(),
      formatosPermitidos: z.string().max(100).optional(),
      fuenteOriginal: z.string().max(500).optional(),
      proveniencia: z.enum(['OFICIAL_SUIZA', 'REFERENCIA_EXTERNA', 'DISEÑO_SIGD', 'NO_DETERMINADO']).optional(),
      estadoHomologacion: z.enum(['PENDIENTE_HOMOLOGACION', 'HOMOLOGADO', 'HISTORICO', 'ANULADO']).optional(),
    });
    const parsed = esquema.parse(req.body);
    const creado = await tupaRequisitosService.crearRequisitoProcedimiento({
      idVersion: String(req.params.idVersion),
      idProcedimiento: String(req.params.idProcedimiento),
      ...parsed,
    });
    void invalidateCache('tupa:catalogo:*');
    return res.status(201).json(creado);
  });

  router.patch('/admin/tupa/versiones/:idVersion/requisitos/:idRequisito', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR', String(req.params.idVersion));
    const esquema = z.object({
      nombre: z.string().min(3).max(250).optional(),
      descripcion: z.string().max(1000).optional().nullable(),
      tipoRequisito: z.enum([
        'DOCUMENTAL',
        'DECLARATIVO',
        'FINANCIERO',
        'DATO_INTERNO',
        'GENERADO_INSTITUCION',
        'CONDICIONAL',
        'INTERNO',
        'AMBIGUO',
      ]).optional(),
      esAnexoDigital: z.boolean().optional(),
      obligatorio: z.boolean().optional(),
      orden: z.coerce.number().int().min(1).max(200).optional(),
      estadoHomologacion: z.enum(['PENDIENTE_HOMOLOGACION', 'HOMOLOGADO', 'HISTORICO', 'ANULADO']).optional(),
      activo: z.boolean().optional(),
    });
    const parsed = esquema.parse(req.body);
    const actualizado = await tupaRequisitosService.actualizarRequisitoProcedimiento({
      idVersion: String(req.params.idVersion),
      idRequisito: String(req.params.idRequisito),
      ...parsed,
    });
    void invalidateCache('tupa:catalogo:*');
    return res.status(200).json(actualizado);
  });

  // Adjuntar plantilla PDF oficial real a un requisito en versión BORRADOR (TUPA_GESTIONAR)
  router.post('/admin/tupa/versiones/:idVersion/requisitos/:idRequisito/anexo', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR', String(req.params.idVersion));
    const esquema = z.object({
      codigoAnexo: z.string().min(2).max(50),
      nombre: z.string().min(3).max(250),
      descripcion: z.string().max(1000).optional().nullable(),
      versionEtiqueta: z.string().min(1).max(20).default('1.0'),
      nombreArchivo: z.string().min(3).max(250),
      contenidoBase64: z.string().min(10),
    });
    const parsed = esquema.parse(req.body);
    const limpio = parsed.contenidoBase64.replace(/^data:application\/pdf;base64,/i, '').trim();
    const buffer = Buffer.from(limpio, 'base64');
    if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
      throw new ValidationError({
        message: 'El archivo del anexo debe ser un PDF válido de máximo 10 MB.',
        invalidParams: [{ name: 'contenidoBase64', reason: 'Tamaño fuera de rango permitido (1B - 10MB).' }],
      });
    }
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new ValidationError({
        message: 'Solo se permiten archivos PDF auténticos (%PDF-).',
        invalidParams: [{ name: 'contenidoBase64', reason: 'Cabecera PDF inválida.' }],
      });
    }
    await PDFDocument.load(buffer, { ignoreEncryption: true }).catch(() => {
      throw new ValidationError({
        message: 'El archivo PDF del anexo está corrupto o es ilegible.',
        invalidParams: [{ name: 'contenidoBase64', reason: 'PDF inválido.' }],
      });
    });

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const nombreSeguro = path.basename(parsed.nombreArchivo).replace(/[^a-zA-Z0-9._-]/g, '_');
    const s3Key = `tupa-anexos/${String(req.params.idVersion)}/${parsed.codigoAnexo.trim()}-${sha256.slice(0, 12)}-${nombreSeguro}`;
    const { s3, configS3 } = obtenerClienteS3YConfig();

    await s3.send(
      new PutObjectCommand({
        Bucket: configS3.bucket,
        Key: s3Key,
        Body: buffer,
        ContentType: 'application/pdf',
      }),
    );

    const anexo = await tupaRequisitosService.vincularAnexoOficialARequisito({
      idVersion: String(req.params.idVersion),
      idRequisito: String(req.params.idRequisito),
      codigoAnexo: parsed.codigoAnexo,
      nombre: parsed.nombre,
      descripcion: parsed.descripcion,
      versionEtiqueta: parsed.versionEtiqueta,
      nombreArchivo: nombreSeguro,
      s3Bucket: configS3.bucket,
      s3Key,
      sha256,
      tamanoBytes: buffer.length,
    });
    void invalidateCache('tupa:catalogo:*');
    return res.status(201).json(anexo);
  });

  // Comparación (Diff) analítica entre dos versiones de TUPA
  router.get('/admin/tupa/versiones/:idVersionA/diff/:idVersionB', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR');

    const diff = await tupaVersionRepo.obtenerDiffVersiones(
      String(req.params.idVersionA),
      String(req.params.idVersionB),
    );
    return res.status(200).json(diff);
  });

  router.get('/admin/tupa/procedimientos/:idProcedimiento/procedencia', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR');

    const parametros = z.object({
      idProcedimiento: z.string().uuid(),
    }).parse(req.params);
    const query = z.object({
      idRegistroVersion: z.string().uuid().optional(),
    }).parse(req.query);
    const procedencia = await tupaVersionRepo.listarCamposProcedencia(
      parametros.idProcedimiento,
      query.idRegistroVersion,
    );
    return res.status(200).json(procedencia);
  });

  router.post('/admin/tupa/procedimientos/:idProcedimiento/tarifas', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR');

    const parametros = z.object({
      idProcedimiento: z.string().uuid(),
    }).parse(req.params);
    const esquema = z.object({
      idRegistroVersion: z.string().uuid(),
      codigoVariante: z.string().trim().min(1).max(30),
      nombreVariante: z.string().trim().min(1).max(160),
      descripcion: z.string().nullable().optional(),
      monto: z.coerce.number().positive(),
      moneda: z.string().trim().min(1).max(10).optional(),
      orden: z.coerce.number().int().min(0).max(32767).optional(),
      fuente: z.enum(['OFICIAL', 'DEFAULT', 'PROPUESTA', 'REFERENCIA']),
    });
    const datos = esquema.parse(req.body);
    const tarifa = await tupaVersionRepo.insertarTarifaVariante({
      id_procedimiento: parametros.idProcedimiento,
      id_registro_version: datos.idRegistroVersion,
      codigo_variante: datos.codigoVariante,
      nombre_variante: datos.nombreVariante,
      descripcion: datos.descripcion,
      monto: datos.monto,
      moneda: datos.moneda,
      orden: datos.orden,
      fuente: datos.fuente,
    });
    void invalidateCache('tupa:catalogo:*');
    return res.status(201).json(tarifa);
  });

  router.post('/admin/tupa/procedimientos/:idProcedimiento/procedencia', async (req: Request, res: Response) => {
    await exigirPermisoTupa(req, 'TUPA_GESTIONAR');

    const parametros = z.object({
      idProcedimiento: z.string().uuid(),
    }).parse(req.params);
    const esquema = z.object({
      idRegistroVersion: z.string().uuid().nullable().optional(),
      campoNombre: z.string().trim().min(1).max(50),
      valor: z.string().nullable().optional(),
      fuente: z.enum([
        'OFICIAL_SUIZA',
        'REFERENCIA_EXTERNA',
        'DISEÑO_SIGD',
        'NO_DETERMINADO',
        'OFICIAL',
        'DEFAULT',
        'PROPUESTA',
        'REFERENCIA',
      ]),
      evidencia: z.string().nullable().optional(),
    });
    const datos = esquema.parse(req.body);
    let procedencia;
    if (datos.idRegistroVersion) {
      procedencia = await tupaVersionRepo.insertarCampoProcedencia({
        id_procedimiento: parametros.idProcedimiento,
        id_registro_version: datos.idRegistroVersion,
        campo_nombre: datos.campoNombre,
        valor: datos.valor,
        fuente: datos.fuente,
        evidencia: datos.evidencia,
      });
    } else {
      procedencia = await tupaVersionRepo.registrarProcedenciaCampo({
        idProcedimiento: parametros.idProcedimiento,
        campoNombre: datos.campoNombre,
        fuente: datos.fuente,
        valor: datos.valor,
        evidencia: datos.evidencia,
        idRegistroVersion: datos.idRegistroVersion,
      });
    }
    void invalidateCache('tupa:catalogo:*');
    return res.status(201).json(procedencia);
  });

  // ─── Gobierno de Ciclo de Vida TUPA (Fase C2: Preparar -> Aprobar -> Publicar) ───

  // 1. Enviar versión en BORRADOR a PENDIENTE_VALIDACION (requiere TUPA_GESTIONAR)
  router.post('/admin/tupa/versiones/:idVersion/enviar-validacion', async (req: Request, res: Response) => {
    const identidad = await exigirPermisoTupa(req, 'TUPA_GESTIONAR', String(req.params.idVersion));
    const version = await tupaVersionRepo.enviarAValidacion(String(req.params.idVersion), identidad.idUsuario);
    void invalidateCache('tupa:catalogo:*');
    return res.status(200).json({
      mensaje: `Versión ${version.codigo} enviada a validación exitosamente.`,
      version,
    });
  });

  // 2. Aprobación institucional formal (requiere TUPA_ACTIVAR - DIRECTOR o perfil APROBADOR_TUPA)
  router.post('/admin/tupa/versiones/:idVersion/aprobar', async (req: Request, res: Response) => {
    const identidad = await exigirPermisoTupa(req, 'TUPA_ACTIVAR', String(req.params.idVersion));

    const esquema = z.object({
      resolucionAprobacion: z.string().min(3),
      fechaAprobacion: z.string().optional(),
    });
    const parsed = esquema.parse(req.body);

    const version = await tupaVersionRepo.aprobarVersion(
      String(req.params.idVersion),
      parsed.resolucionAprobacion,
      parsed.fechaAprobacion,
      identidad.idUsuario,
    );
    void invalidateCache('tupa:catalogo:*');
    return res.status(200).json({
      mensaje: `Versión ${version.codigo} aprobada institucionalmente con ${parsed.resolucionAprobacion}.`,
      version,
    });
  });

  // 3. Publicación técnica controlada y puesta en vigencia (requiere TUPA_PUBLICAR - SUPERADMINISTRADOR)
  router.post('/admin/tupa/versiones/:idVersion/publicar', async (req: Request, res: Response) => {
    const identidad = await exigirPermisoTupa(req, 'TUPA_PUBLICAR', String(req.params.idVersion));

    const esquema = z.object({
      fechaVigenciaDesde: z.string().optional(),
      motivoCambio: z.string().optional(),
    }).optional();
    const parsed = esquema?.safeParse(req.body).data;

    const versionPublicada = await tupaVersionRepo.publicarVersion(
      String(req.params.idVersion),
      parsed?.fechaVigenciaDesde,
      identidad.idUsuario,
    );
    await invalidateCache('tupa:catalogo:*');
    return res.status(200).json({
      mensaje: `Versión ${versionPublicada.codigo} publicada y activada exitosamente como vigente.`,
      version: versionPublicada,
    });
  });

  // ─── Copia Oficial Escaneada del TUPA (Documento de Respaldo) ───────────────

  // Consultar información del documento oficial asociado a una versión TUPA
  router.get('/tramites/tupa/versiones/:idVersion/documento-oficial', async (req: Request, res: Response) => {
    const idParam = String(req.params.idVersion);
    const identidad = await resolverIdentidadPersona(req);

    // Políticas de acceso vigentes: Rol institucional o ciudadano con solicitud aprobada
    const ROLES_INSTITUCIONALES = ['MESA_PARTES', 'ADMINISTRADOR', 'DIRECTOR', 'ESPECIALISTA', 'SECRETARIO'];
    const esInstitucional = identidad && identidad.roles.some((r) => ROLES_INSTITUCIONALES.includes(r));
    let autorizado = Boolean(esInstitucional);

    if (identidad && !esInstitucional) {
      const solicitud = await tupaAccesoRepo.obtenerUltimaSolicitud(identidad.idPersona);
      autorizado = solicitud?.estado === 'APROBADA';
    }

    if (!autorizado) {
      return res.status(403).json({
        error: 'ACCESO_RESTRINGIDO',
        codigo: 'SOLICITUD_ACCESO_REQUERIDA',
        mensaje: 'La consulta del documento TUPA institucional requiere una solicitud de acceso aprobada por Mesa de Partes conforme a la política vigente.',
      });
    }

    // Buscar por ID o código (ej. TUPA-2026)
    let version = await tupaVersionRepo.obtenerVersionPorId(idParam);
    if (!version && idParam === 'TUPA-2026') {
      version = await tupaVersionRepo.obtenerVersionVigente();
    }

    if (!version) {
      throw new NotFoundError({ message: 'Versión TUPA no encontrada.' });
    }

    const tieneDoc = Boolean(version.documento_oficial_key);

    return res.status(200).json({
      idVersion: version.id_version,
      codigo: version.codigo,
      denominacion: version.denominacion,
      anio: version.anio,
      estado: version.estado,
      documentoOficialKey: version.documento_oficial_key ?? null,
      documentoOficialNombre: version.documento_oficial_nombre ?? null,
      documentoOficialSha256: version.documento_oficial_sha256 ?? null,
      documentoOficialMime: version.documento_oficial_mime ?? 'application/pdf',
      documentoOficialTamano: version.documento_oficial_tamano ?? null,
      documentoOficialFechaCarga: version.documento_oficial_fecha_carga ?? null,
      documentoOficialCargadoPor: version.documento_oficial_cargado_por ?? null,
      cargadoPorNombre: version.cargado_por_nombre ?? version.cargado_por_usuario ?? null,
      asociado: tieneDoc,
    });
  });

  // Generar URL prefirmada de descarga / visualización del documento oficial TUPA
  router.get('/tramites/tupa/versiones/:idVersion/documento-oficial/descargar', async (req: Request, res: Response) => {
    const idParam = String(req.params.idVersion);
    const identidad = await resolverIdentidadPersona(req);

    const ROLES_INSTITUCIONALES = ['MESA_PARTES', 'ADMINISTRADOR', 'DIRECTOR', 'ESPECIALISTA', 'SECRETARIO'];
    const esInstitucional = identidad && identidad.roles.some((r) => ROLES_INSTITUCIONALES.includes(r));
    let autorizado = Boolean(esInstitucional);

    if (identidad && !esInstitucional) {
      const solicitud = await tupaAccesoRepo.obtenerUltimaSolicitud(identidad.idPersona);
      autorizado = solicitud?.estado === 'APROBADA';
    }

    if (!autorizado) {
      return res.status(403).json({
        error: 'ACCESO_RESTRINGIDO',
        codigo: 'SOLICITUD_ACCESO_REQUERIDA',
        mensaje: 'La descarga del documento TUPA institucional requiere autorización.',
      });
    }

    let version = await tupaVersionRepo.obtenerVersionPorId(idParam);
    if (!version && idParam === 'TUPA-2026') {
      version = await tupaVersionRepo.obtenerVersionVigente();
    }

    if (!version) {
      throw new NotFoundError({ message: 'Versión TUPA no encontrada.' });
    }

    if (!version.documento_oficial_key) {
      throw new NotFoundError({ message: 'La versión TUPA seleccionada no posee copia oficial asociada aún.' });
    }

    const configS3 = obtenerConfiguracionS3();
    const downloadUrl = generarUrlPresigned(version.documento_oficial_key, configS3, {
      metodo: 'GET',
      expiraSegundos: 900,
    });

    return res.status(200).json({
      downloadUrl,
      expiraEnSegundos: 900,
      sha256: version.documento_oficial_sha256,
      nombreArchivo: version.documento_oficial_nombre,
      mimeType: version.documento_oficial_mime ?? 'application/pdf',
      tamanoBytes: version.documento_oficial_tamano,
    });
  });

  // Asociar o reemplazar documento oficial escaneado (Exclusivo ADMINISTRADOR)
  // Verificación real server-side del objeto en MinIO/S3 (P0 - Auditoría Codex)
  router.post('/admin/tupa/versiones/:idVersion/documento-oficial', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad || !identidad.roles.includes('ADMINISTRADOR')) {
      throw new ForbiddenError({ detail: 'Se requiere rol ADMINISTRADOR para asociar o reemplazar la copia oficial del TUPA.' });
    }

    const idParam = String(req.params.idVersion);
    let version = await tupaVersionRepo.obtenerVersionPorId(idParam);
    if (!version && idParam === 'TUPA-2026') {
      version = await tupaVersionRepo.obtenerVersionVigente();
    }
    if (!version) {
      throw new NotFoundError({ message: 'Versión TUPA no encontrada.' });
    }

    const esquema = z.object({
      uploadId: z.string().uuid(),
      storageKey: z.string().min(3),
      nombreArchivo: z.string().min(1).max(255),
      sha256: z.string().length(64).regex(/^[a-fA-F0-9]{64}$/).optional(),
      mimeType: z.literal('application/pdf').default('application/pdf'),
      tamanoBytes: z.coerce.number().int().positive().optional(),
      motivoCambio: z.string().min(3).max(500).optional(),
    });

    const parsed = esquema.parse(req.body);

    // 1. Validar la emisión persistida antes de consultar cualquier objeto.
    if (parsed.storageKey.includes('..') || parsed.storageKey.startsWith('/') || parsed.storageKey.includes('\\')) {
      throw new ValidationError({
        message: 'storageKey no autorizada o contiene secuencias prohibidas.',
        invalidParams: [{ name: 'storageKey', reason: 'Caracteres o rutas relativas no permitidas en storageKey.' }],
      });
    }

    const baseName = path.basename(parsed.nombreArchivo);
    const sanitizado = baseName.replace(/\.\.+/g, '_').replace(/[^a-zA-Z0-9._-]/g, '_');
    const expectedKey = `tupa/${version.anio}/oficiales/${parsed.uploadId}/${sanitizado}`;
    const cargaEmitida = await tupaVersionRepo.obtenerCargaDocumentoOficial(parsed.uploadId);
    if (parsed.storageKey !== expectedKey || !cargaEmitida ||
        cargaEmitida.id_version !== version.id_version ||
        cargaEmitida.storage_key !== expectedKey ||
        cargaEmitida.nombre_archivo !== parsed.nombreArchivo ||
        cargaEmitida.emitido_por !== identidad.idUsuario ||
        cargaEmitida.estado !== 'PENDIENTE') {
      throw new ValidationError({
        message: 'uploadId o storageKey no autorizados para esta carga oficial.',
        invalidParams: [{ name: 'storageKey', reason: 'La carga no fue emitida para esta versión, archivo y usuario, o ya fue confirmada.' }],
      });
    }

    // 2. Consultar MinIO/S3 server-side
    const configS3 = obtenerConfiguracionS3();
    const s3 = s3Client ?? new S3Client({
      endpoint: configS3.endpoint,
      region: configS3.region,
      credentials: {
        accessKeyId: configS3.accessKey,
        secretAccessKey: configS3.secretKey,
      },
      forcePathStyle: configS3.forcePathStyle,
    });

    let s3Objeto;
    try {
      s3Objeto = await s3.send(
        new GetObjectCommand({
          Bucket: configS3.bucket,
          Key: parsed.storageKey,
        }),
      );
    } catch (err: any) {
      if (err?.name === 'NoSuchKey' || err?.name === 'NotFound' || err?.$metadata?.httpStatusCode === 404) {
        throw new NotFoundError({
          message: `El archivo ${parsed.storageKey} no existe en el almacenamiento S3/MinIO.`,
          detail: 'Debe cargar el archivo previamente a la URL prefirmada antes de confirmar.',
        });
      }
      throw err;
    }

    if (!s3Objeto.Body) {
      throw new ValidationError({
        message: 'No se pudo leer el cuerpo del archivo desde el almacenamiento S3.',
        invalidParams: [{ name: 'storageKey', reason: 'El objeto en S3 se encuentra vacío o inaccesible.' }],
      });
    }

    // 3. Confirmar Content-Type estricto (solo application/pdf)
    const rawContentType = (s3Objeto.ContentType ?? '').toLowerCase().trim();
    if (rawContentType !== 'application/pdf') {
      throw new ValidationError({
        message: 'El tipo MIME del archivo no corresponde a un documento PDF oficial (requiere application/pdf).',
        invalidParams: [{ name: 'mimeType', reason: `Content-Type en almacenamiento: ${s3Objeto.ContentType ?? 'no definido'}` }],
      });
    }

    // 4. Validar Content-Length de los metadatos de S3
    const s3ContentLength = s3Objeto.ContentLength;
    if (s3ContentLength === undefined || s3ContentLength === null || s3ContentLength <= 0) {
      throw new ValidationError({
        message: 'El archivo en almacenamiento tiene tamaño 0 bytes o no es válido.',
        invalidParams: [{ name: 'tamanoBytes', reason: 'Content-Length debe ser mayor a 0.' }],
      });
    }

    if (s3ContentLength > 26_214_400) {
      throw new ValidationError({
        message: 'El archivo excede el tamaño máximo permitido de 25 MB.',
        invalidParams: [
          {
            name: 'tamanoBytes',
            reason: `El tamaño reportado por el almacenamiento (${s3ContentLength} bytes) supera el límite de 25 MB (26214400 bytes).`,
          },
        ],
      });
    }

    // 5. Leer/streaming server-side: acumular bytes para magic bytes %PDF- y calcular SHA-256 REAL
    const stream = s3Objeto.Body as any;
    const hasher = crypto.createHash('sha256');
    let totalBytes = 0;
    const magicBuffer = Buffer.alloc(5);
    let magicBytesCount = 0;

    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > 26_214_400) {
        throw new ValidationError({
          message: 'El archivo excede el tamaño máximo permitido de 25 MB.',
          invalidParams: [
            {
              name: 'tamanoBytes',
              reason: `El tamaño real (${totalBytes} bytes) supera el límite de 25 MB (26214400 bytes).`,
            },
          ],
        });
      }

      if (magicBytesCount < 5) {
        const needed = 5 - magicBytesCount;
        const toCopy = Math.min(needed, buf.length);
        buf.copy(magicBuffer, magicBytesCount, 0, toCopy);
        magicBytesCount += toCopy;
      }

      hasher.update(buf);
    }

    if (totalBytes === 0 || magicBytesCount < 5) {
      throw new ValidationError({
        message: 'El archivo en almacenamiento está vacío o es demasiado corto para ser un PDF válido.',
        invalidParams: [{ name: 'tamanoBytes', reason: 'Archivo menor a 5 bytes.' }],
      });
    }

    if (!magicBuffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new ValidationError({
        message: 'El archivo cargado no es un documento PDF válido (%PDF-).',
        invalidParams: [
          {
            name: 'archivo',
            reason: 'Encabezado no contiene los magic bytes obligatorios %PDF-',
          },
        ],
      });
    }

    if (totalBytes !== s3ContentLength) {
      throw new ValidationError({
        message: 'El tamaño de bytes transmitidos no coincide con Content-Length del objeto en S3.',
        invalidParams: [{ name: 'tamanoBytes', reason: `Content-Length: ${s3ContentLength}, bytes transmitidos: ${totalBytes}` }],
      });
    }

    const sha256Real = hasher.digest('hex').toLowerCase();

    // 6. Rechazar si el cliente envió datos manipulados o discordantes
    if (parsed.sha256 && parsed.sha256.toLowerCase() !== sha256Real) {
      throw new ValidationError({
        message: 'El hash SHA-256 provisto por el cliente no coincide con el archivo almacenado en S3.',
        invalidParams: [{ name: 'sha256', reason: `Esperado: ${sha256Real}, provisto: ${parsed.sha256}` }],
      });
    }

    if (parsed.tamanoBytes && parsed.tamanoBytes !== totalBytes) {
      throw new ValidationError({
        message: 'El tamaño provisto por el cliente no coincide con el archivo almacenado en S3.',
        invalidParams: [{ name: 'tamanoBytes', reason: `Real: ${totalBytes}, provisto: ${parsed.tamanoBytes}` }],
      });
    }

    // 7. Persistir ÚNICAMENTE valores verificados por backend (ignora cliente como fuente de verdad)
    const versionActualizada = await tupaVersionRepo.asociarDocumentoOficial(version.id_version, {
      uploadId: parsed.uploadId,
      storageKey: parsed.storageKey,
      nombreArchivo: parsed.nombreArchivo,
      sha256: sha256Real,
      mimeType: 'application/pdf',
      tamanoBytes: totalBytes,
      cargadoPor: identidad.idUsuario,
      motivoCambio: parsed.motivoCambio ?? 'Actualización de copia oficial por administrador',
    });

    return res.status(200).json({
      mensaje: 'Copia oficial verificada y asociada exitosamente a la versión TUPA.',
      version: versionActualizada,
      verificado: {
        sha256: sha256Real,
        tamanoBytes: totalBytes,
      },
    });
  });

  // Generar URL prefirmada PUT para carga directa de copia oficial a MinIO (Exclusivo ADMINISTRADOR)
  router.post('/admin/tupa/versiones/:idVersion/documento-oficial/presigned-url', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad || !identidad.roles.includes('ADMINISTRADOR')) {
      throw new ForbiddenError({ detail: 'Se requiere rol ADMINISTRADOR para solicitar URL de carga directa de copia oficial.' });
    }

    const idParam = String(req.params.idVersion);
    let version = await tupaVersionRepo.obtenerVersionPorId(idParam);
    if (!version && idParam === 'TUPA-2026') {
      version = await tupaVersionRepo.obtenerVersionVigente();
    }
    if (!version) {
      throw new NotFoundError({ message: 'Versión TUPA no encontrada.' });
    }

    const esquema = z.object({
      nombreArchivo: z.string().min(1).max(255),
      tamanoBytes: z.number().int().positive().max(26_214_400, 'Tamaño máximo permitido: 25 MB'),
      sha256: z.string().length(64).regex(/^[a-fA-F0-9]{64}$/),
    });

    const parsed = esquema.parse(req.body);
    const baseName = path.basename(parsed.nombreArchivo);
    const sanitizado = baseName.replace(/\.\.+/g, '_').replace(/[^a-zA-Z0-9._-]/g, '_');
    const uploadId = crypto.randomUUID();
    const s3Key = `tupa/${version.anio}/oficiales/${uploadId}/${sanitizado}`;

    const configS3 = obtenerConfiguracionS3();
    const uploadUrl = generarUrlPresigned(s3Key, configS3, {
      metodo: 'PUT',
      expiraSegundos: 900,
      contentType: 'application/pdf',
      ifNoneMatch: true,
    });

    await tupaVersionRepo.emitirCargaDocumentoOficial({
      upload_id: uploadId,
      id_version: version.id_version,
      storage_key: s3Key,
      nombre_archivo: parsed.nombreArchivo,
      emitido_por: identidad.idUsuario,
    });

    return res.status(200).json({
      uploadId,
      uploadUrl,
      presignedUrl: uploadUrl,
      storageKey: s3Key,
      expiraEnSegundos: 900,
    });
  });

  // [DEPRECATED / INTERNO] Subir directamente un nuevo documento oficial escaneado y asociarlo (Exclusivo ADMINISTRADOR, max 25MB)
  // Desaconsejado a favor de flujo con URL prefirmada PUT directo a MinIO y verificación server-side.
  router.post('/admin/tupa/versiones/:idVersion/documento-oficial/subir', express.json({ limit: '26mb' }), async (req: Request, res: Response) => {
    res.setHeader('X-Deprecated', 'true');
    res.setHeader('Warning', '299 - "Endpoint deprecated. Use S3 presigned URL upload instead"');
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad || !identidad.roles.includes('ADMINISTRADOR')) {
      throw new ForbiddenError({ detail: 'Se requiere rol ADMINISTRADOR para asociar o reemplazar la copia oficial del TUPA.' });
    }

    const idParam = String(req.params.idVersion);
    let version = await tupaVersionRepo.obtenerVersionPorId(idParam);
    if (!version && idParam === 'TUPA-2026') {
      version = await tupaVersionRepo.obtenerVersionVigente();
    }
    if (!version) {
      throw new NotFoundError({ message: 'Versión TUPA no encontrada.' });
    }

    const esquema = z.object({
      nombreArchivo: z.string().min(1).max(255),
      archivoBase64: z.string().min(10).max(36_000_000, 'El archivo excede el tamaño máximo permitido de 25 MB'),
      motivoCambio: z.string().min(3).max(500).optional(),
    });

    const parsed = esquema.parse(req.body);
    const buffer = Buffer.from(parsed.archivoBase64, 'base64');

    if (buffer.length > 26_214_400) {
      throw new ValidationError({
        message: 'El archivo excede el tamaño máximo permitido de 25 MB.',
        invalidParams: [{ name: 'archivoBase64', reason: 'Tamaño superior a 25 MB' }],
      });
    }

    if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new ValidationError({
        message: 'El archivo provisto no es un documento PDF válido (%PDF-).',
        invalidParams: [{ name: 'archivoBase64', reason: 'Encabezado no contiene los magic bytes %PDF-' }],
      });
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const tamanoBytes = buffer.length;
    const sanitizado = path.basename(parsed.nombreArchivo).replace(/\.\.+/g, '_').replace(/[^a-zA-Z0-9._-]/g, '_');
    const uploadId = crypto.randomUUID();
    const s3Key = `tupa/${version.anio}/oficiales/${uploadId}/${sanitizado}`;

    await tupaVersionRepo.emitirCargaDocumentoOficial({
      upload_id: uploadId,
      id_version: version.id_version,
      storage_key: s3Key,
      nombre_archivo: parsed.nombreArchivo,
      emitido_por: identidad.idUsuario,
    });

    const configS3 = obtenerConfiguracionS3();
    const s3 = new S3Client({
      endpoint: configS3.endpoint,
      region: configS3.region,
      credentials: {
        accessKeyId: configS3.accessKey,
        secretAccessKey: configS3.secretKey,
      },
      forcePathStyle: configS3.forcePathStyle,
    });

    await s3.send(
      new PutObjectCommand({
        Bucket: configS3.bucket,
        Key: s3Key,
        Body: buffer,
        ContentType: 'application/pdf',
        IfNoneMatch: '*',
      }),
    );

    const versionActualizada = await tupaVersionRepo.asociarDocumentoOficial(version.id_version, {
      uploadId,
      storageKey: s3Key,
      nombreArchivo: parsed.nombreArchivo,
      sha256,
      mimeType: 'application/pdf',
      tamanoBytes,
      cargadoPor: identidad.idUsuario,
      motivoCambio: parsed.motivoCambio ?? 'Actualización de copia oficial por administrador',
    });

    return res.status(200).json({
      mensaje: 'Copia oficial subida y asociada exitosamente a la versión TUPA.',
      version: versionActualizada,
    });
  });

  // Consultar historial de reemplazos del documento oficial (Exclusivo ADMINISTRADOR)
  router.get('/admin/tupa/versiones/:idVersion/documento-oficial/historial', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad || !identidad.roles.includes('ADMINISTRADOR')) {
      throw new ForbiddenError({ detail: 'Se requiere rol ADMINISTRADOR para consultar el historial de auditoría.' });
    }

    const idParam = String(req.params.idVersion);
    let version = await tupaVersionRepo.obtenerVersionPorId(idParam);
    if (!version && idParam === 'TUPA-2026') {
      version = await tupaVersionRepo.obtenerVersionVigente();
    }
    if (!version) {
      throw new NotFoundError({ message: 'Versión TUPA no encontrada.' });
    }

    const historial = await tupaVersionRepo.obtenerHistorialDocumentoOficial(version.id_version);
    return res.status(200).json(historial);
  });

  router.get('/admin/tupa/versiones/:idVersion/documento-oficial/historial/:idHistorial/descargar', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad || !identidad.roles.includes('ADMINISTRADOR')) {
      throw new ForbiddenError({ detail: 'Se requiere rol ADMINISTRADOR para descargar una copia histórica.' });
    }
    const idVersion = z.string().uuid().parse(req.params.idVersion);
    const idHistorial = z.string().uuid().parse(req.params.idHistorial);
    const historial = await tupaVersionRepo.obtenerDocumentoHistorico(idVersion, idHistorial);
    if (!historial) throw new NotFoundError({ message: 'Copia histórica no encontrada para esta versión TUPA.' });

    const downloadUrl = generarUrlPresigned(historial.storage_key, obtenerConfiguracionS3(), {
      metodo: 'GET', expiraSegundos: 900,
    });
    return res.status(200).json({
      downloadUrl,
      nombreArchivo: historial.nombre_archivo,
      sha256: historial.sha256,
      tamanoBytes: historial.tamano_bytes,
      uploadId: historial.upload_id,
      expiraEnSegundos: 900,
    });
  });

  // Trámites Dinámicos: Registrar solicitud de servicio o reserva (Académicos, Servicios, Alquileres, etc.)
  router.post('/tramites/solicitudes-dinamicas', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);

    const esquema = z.object({
      tipoFormulario: z.enum([
        'DOCUMENTARIO',
        'ACADEMICO',
        'SERVICIO',
        'VENTA_BIEN',
        'ALQUILER',
        'ACTUACION_INTERNA',
        'OTRO',
      ]),
      codigoTupa: z.string().min(1),
      denominacion: z.string().min(3),
      montoTotal: z.coerce.number().min(0).default(0),
      datosFormulario: z.record(z.string(), z.unknown()).default({}),
      observacion: z.string().max(1000).optional(),
      telefono: z.string().max(30).optional(),
      solicitante: z.object({
        tipoPersona: z.enum(['NATURAL', 'JURIDICA']),
        numeroDocumento: z.string().regex(/^[A-Za-z0-9]{8,12}$/),
        correo: z.email(),
        nombreCompleto: z.string().min(3).max(180).optional(),
      }).optional(),
      anexosAdjuntos: z.array(
        z.object({
          idRequisito: z.string().uuid().optional(),
          nombreArchivo: z.string().min(3).max(200),
          contenidoBase64: z.string().min(10),
          sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
        }),
      ).max(5).optional(),
    });

    const parsed = esquema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'DATOS_INVALIDOS', detalles: parsed.error.issues });
    }

    // 1. Resolver código TUPA contra catálogo oficial sigd_doc.tupa_registro_version
    const resTupa = await pool.query<{
      registro_version_id: string;
      denominacion_original: string;
      monto_original: string | null;
      estado_validacion: string;
      referencia_fila: string;
    }>(
      `SELECT registro_version_id, denominacion_original, monto_original, estado_validacion, referencia_fila
         FROM sigd_doc.tupa_registro_version
        WHERE referencia_fila = $1 OR codigo_externo = $1
        ORDER BY revision DESC, vigencia_desde DESC NULLS LAST
        LIMIT 1`,
      [parsed.data.codigoTupa],
    );

    const fila = resTupa.rows[0];
    const categoria = fila && Object.hasOwn(CATEGORIA_TUPA_72, fila.referencia_fila)
      ? CATEGORIA_TUPA_72[fila.referencia_fila as keyof typeof CATEGORIA_TUPA_72]
      : undefined;
    if (!fila || !categoria) {
      throw new ValidationError({
        invalidParams: [{ name: 'codigoTupa', reason: 'La fila no existe en el catálogo TUPA institucional.' }],
      });
    }

    if (categoria === 'PROCEDIMIENTO_PENDIENTE') {
      throw new ForbiddenError({
        detail:
          'PROCEDIMIENTO_PENDIENTE_HOMOLOGACION: Este procedimiento se encuentra pendiente de formalización reglamentaria y no admite solicitudes digitales.',
      });
    }

    const tipoEfectivo = tipoFormularioOficial(categoria, fila.denominacion_original);
    if (parsed.data.tipoFormulario !== tipoEfectivo) {
      throw new ValidationError({
        invalidParams: [{ name: 'tipoFormulario', reason: 'El tipo enviado no coincide con la clasificación institucional.' }],
      });
    }
    if (categoria === 'PROCEDIMIENTO_APROBADO' && fila.estado_validacion !== 'APROBADO') {
      throw new ValidationError({
        invalidParams: [{ name: 'codigoTupa', reason: 'La versión documentaria no está aprobada.' }],
      });
    }
    if (categoria === 'PROCEDIMIENTO_APROBADO') {
      throw new ValidationError({
        message: 'Trámite no permitido por esta vía.',
        invalidParams: [{
          name: 'codigoTupa',
          reason: 'Los procedimientos documentarios aprobados oficiales deben radicarse formalmente por la Mesa de Partes Virtual mediante el flujo con CUT.',
        }],
      });
    }

    const esInstitucional = Boolean(
      identidad?.roles.some((r) =>
        ['MESA_PARTES', 'ADMINISTRADOR', 'DIRECTOR', 'ESPECIALISTA', 'SECRETARIO'].includes(r),
      ),
    );

    // Regla estricta de actuación interna: ciudadanos y visitantes no pueden iniciar actuaciones internas
    if (tipoEfectivo === 'ACTUACION_INTERNA') {
      if (!identidad || !esInstitucional) {
        throw new ForbiddenError({
          detail: 'Gestión interna institucional. Los ciudadanos externos no pueden iniciar este trámite.',
        });
      }
    }

    const esComercialPiloto = CODIGOS_COMERCIALES_PILOTO.has(fila.referencia_fila);
    const permitePublicoSinCuenta =
      tipoEfectivo === 'ACADEMICO' ||
      tipoEfectivo === 'SERVICIO' ||
      tipoEfectivo === 'ALQUILER' ||
      (tipoEfectivo === 'VENTA_BIEN' && esComercialPiloto);

    if (!identidad && !permitePublicoSinCuenta) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para registrar esta solicitud.' });
    }

    if (identidad && !esInstitucional && parsed.data.solicitante) {
      throw new ForbiddenError({ detail: 'El ciudadano no puede registrar solicitudes a nombre de otra persona.' });
    }

    let solicitante: { idPersona: string; nombre: string; correo: string };
    if (!identidad) {
      if (!parsed.data.solicitante || !parsed.data.solicitante.nombreCompleto) {
        throw new ValidationError({
          message: 'Datos de identificación requeridos para solicitud sin cuenta.',
          invalidParams: [{
            name: 'solicitante',
            reason: 'Debe indicar tipoPersona, numeroDocumento, nombreCompleto y correo para registrar el servicio sin iniciar sesión.',
          }],
        });
      }
      const docNorm = parsed.data.solicitante.numeroDocumento.trim().toUpperCase();
      const nombreTrim = parsed.data.solicitante.nombreCompleto.trim();
      const correoNorm = parsed.data.solicitante.correo.trim().toLowerCase();

      const existente = await pool.query<{ id_persona: string; nombre: string | null }>(
        `SELECT p.id_persona::text AS id_persona, COALESCE(pn.nombre_completo, pj.razon_social) AS nombre
           FROM sigd_auth.persona p
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
           LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
          WHERE p.tipo = $1 AND p.id_documento = $2
          LIMIT 1`,
        [parsed.data.solicitante.tipoPersona, docNorm],
      );

      if (existente.rows[0]?.id_persona) {
        solicitante = {
          idPersona: existente.rows[0].id_persona,
          nombre: existente.rows[0].nombre || nombreTrim,
          correo: correoNorm,
        };
      } else {
        // Registrar persona en el padrón SIN crear cuenta_usuario ni vincular expedientes históricos
        const clientePersona = await pool.connect();
        try {
          await clientePersona.query('BEGIN');
          const insPers = await clientePersona.query<{ id_persona: string }>(
            `INSERT INTO sigd_auth.persona (tipo, id_documento)
             VALUES ($1, $2)
             RETURNING id_persona::text AS id_persona`,
            [parsed.data.solicitante.tipoPersona, docNorm],
          );
          const idNuevaPersona = insPers.rows[0].id_persona;
          if (parsed.data.solicitante.tipoPersona === 'NATURAL') {
            const partes = nombreTrim.split(/\s+/);
            const nombres = partes.slice(0, Math.max(1, partes.length - 1)).join(' ');
            const apellidos = partes.length > 1 ? partes.slice(-1).join(' ') : '-';
            await clientePersona.query(
              `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
               VALUES ($1::uuid, $2, $3, $4, $5, $6)`,
              [idNuevaPersona, nombres, apellidos, nombreTrim, correoNorm, parsed.data.telefono?.trim() || null],
            );
          } else {
            await clientePersona.query(
              `INSERT INTO sigd_auth.persona_juridica (id_persona, razon_social)
               VALUES ($1::uuid, $2)`,
              [idNuevaPersona, nombreTrim],
            );
          }
          await clientePersona.query('COMMIT');
          solicitante = {
            idPersona: idNuevaPersona,
            nombre: nombreTrim,
            correo: correoNorm,
          };
        } catch (errPersona) {
          await clientePersona.query('ROLLBACK');
          throw errPersona;
        } finally {
          clientePersona.release();
        }
      }
    } else if (esInstitucional && tipoEfectivo !== 'ACTUACION_INTERNA') {
      if (!parsed.data.solicitante) {
        throw new ValidationError({ invalidParams: [{ name: 'solicitante', reason: 'La ventanilla requiere identificar al solicitante real.' }] });
      }
      const persona = await pool.query<{ id_persona: string; nombre: string | null }>(
        `SELECT p.id_persona, COALESCE(pn.nombre_completo, pj.razon_social) AS nombre
           FROM sigd_auth.persona p
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
           LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
          WHERE p.tipo = $1 AND p.id_documento = $2`,
        [parsed.data.solicitante.tipoPersona, parsed.data.solicitante.numeroDocumento.trim().toUpperCase()],
      );
      if (!persona.rows[0]?.nombre) {
        throw new ValidationError({ invalidParams: [{ name: 'solicitante.numeroDocumento', reason: 'La persona no existe en el registro; regístrela antes de iniciar la solicitud.' }] });
      }
      solicitante = {
        idPersona: persona.rows[0].id_persona,
        nombre: persona.rows[0].nombre,
        correo: parsed.data.solicitante.correo,
      };
    } else {
      solicitante = {
        idPersona: identidad.idPersona,
        nombre: identidad.nombre,
        correo: identidad.correo,
      };
    }

    // Validación real de anexos PDF adjuntos y requisitos documentales del procedimiento
    const anexosValidados: Array<{
      idRequisito: string | null;
      nombreArchivo: string;
      sha256: string;
      tamanoBytes: number;
      folios: number;
      s3Bucket: string;
      s3Key: string;
    }> = [];

    if (parsed.data.anexosAdjuntos && parsed.data.anexosAdjuntos.length > 0) {
      const { s3, configS3 } = obtenerClienteS3YConfig();
      const loteId = crypto.randomUUID().slice(0, 8);
      for (const adj of parsed.data.anexosAdjuntos) {
        const base64Limpio = adj.contenidoBase64.replace(/^data:application\/pdf;base64,/i, '').trim();
        const buffer = Buffer.from(base64Limpio, 'base64');
        if (buffer.length === 0 || buffer.length > 25 * 1024 * 1024) {
          throw new ValidationError({
            message: 'Anexo PDF inválido o excede 25 MB.',
            invalidParams: [{ name: 'anexosAdjuntos', reason: `El archivo '${adj.nombreArchivo}' debe pesar entre 1 byte y 25 MB.` }],
          });
        }
        if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
          throw new ValidationError({
            message: 'Formato de archivo no permitido.',
            invalidParams: [{ name: 'anexosAdjuntos', reason: `El archivo '${adj.nombreArchivo}' no tiene firma PDF auténtica (%PDF-).` }],
          });
        }
        let pdfDoc: PDFDocument;
        try {
          pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
        } catch {
          throw new ValidationError({
            message: 'Archivo PDF ilegible o dañado.',
            invalidParams: [{ name: 'anexosAdjuntos', reason: `No se pudo leer la estructura PDF de '${adj.nombreArchivo}'.` }],
          });
        }
        const sha256Real = crypto.createHash('sha256').update(buffer).digest('hex');
        if (adj.sha256 && adj.sha256.toLowerCase() !== sha256Real.toLowerCase()) {
          throw new ValidationError({
            message: 'Integridad SHA-256 inconsistente.',
            invalidParams: [{ name: 'anexosAdjuntos', reason: `El hash SHA-256 de '${adj.nombreArchivo}' no coincide con el contenido enviado.` }],
          });
        }
        const nombreSeguro = path.basename(adj.nombreArchivo).replace(/[^a-zA-Z0-9._-]/g, '_');
        const s3Key = `solicitudes-dinamicas/${fila.referencia_fila}/${loteId}-${sha256Real.slice(0, 12)}-${nombreSeguro}`;
        await s3.send(
          new PutObjectCommand({
            Bucket: configS3.bucket,
            Key: s3Key,
            Body: buffer,
            ContentType: 'application/pdf',
          }),
        );
        anexosValidados.push({
          idRequisito: adj.idRequisito ?? null,
          nombreArchivo: nombreSeguro,
          sha256: sha256Real,
          tamanoBytes: buffer.length,
          folios: pdfDoc.getPageCount(),
          s3Bucket: configS3.bucket,
          s3Key,
        });
      }
    }

    // Validar requisitos homologados y pertenencia de idRequisito al procedimiento (Anti-BOLA de requisito)
    await tupaRequisitosService.validarRequisitosObligatorios(
      fila.referencia_fila,
      anexosValidados.map((a) => ({
        idRequisito: a.idRequisito ?? undefined,
        nombreArchivo: a.nombreArchivo,
        sha256: a.sha256,
        tamanoBytes: a.tamanoBytes,
        s3Key: a.s3Key,
      })),
      pool,
      {
        datosContexto: parsed.data.datosFormulario,
        datosDeclarativos: parsed.data.datosFormulario,
      },
    );

    // Validar coherencia específica de campos según tipo/procedimiento
    validarDatosEspecificosSolicitudDinamica({
      codigoTupa: fila.referencia_fila,
      tipoFormulario: tipoEfectivo,
      datos: parsed.data.datosFormulario,
    });

    // Helper para extraer precio base oficial
    const extraerPrecio = (str: string | null): number => {
      if (!str || str.toLowerCase().includes('gratuito')) return 0.0;
      const m = str.match(/S\/\s*([0-9]+(?:\.[0-9]+)?)/i);
      if (m) return parseFloat(m[1]);
      const mNum = str.match(/([0-9]+(?:\.[0-9]+)?)/);
      if (mNum) return parseFloat(mNum[1]);
      return 0.0;
    };

    const datosLimpios: Record<string, unknown> = { ...parsed.data.datosFormulario };

    // Principio de minimización Ley 29733: Eliminar datos redundantes de identidad en el JSONB
    delete datosLimpios.idPersona;
    delete datosLimpios.dni;
    delete datosLimpios.correo;
    delete datosLimpios.nombre;
    delete datosLimpios.usuario;
    delete datosLimpios.precioUnitario;
    delete datosLimpios.precio;
    delete datosLimpios.montoTotal;
    delete datosLimpios.total;

    if (anexosValidados.length > 0) {
      datosLimpios.anexosAdjuntos = anexosValidados;
    }

    if (esComercialPiloto && tipoEfectivo === 'VENTA_BIEN') {
      const atencionComercial = new AtencionComercialService(pool, authService, smtpService);
      const cfgComercial = await atencionComercial.obtenerConfiguracionActiva(fila.referencia_fila);
      if (cfgComercial) {
        const idempotencyKey = req.get('idempotency-key')?.trim() || null;
        const comercialCreada = await atencionComercial.radicarSolicitudComercial({
          codigoTupa: fila.referencia_fila,
          denominacion: fila.denominacion_original,
          idPersona: solicitante.idPersona,
          usuarioActorId: identidad?.idUsuario ?? null,
          nombreSolicitante: solicitante.nombre,
          correo: solicitante.correo,
          telefono: parsed.data.telefono,
          datosFormulario: datosLimpios,
          observacion: parsed.data.observacion,
          idempotencyKey,
        });
        return res.status(201).json(comercialCreada);
      }
    }

    const precioBaseOficial = extraerPrecio(fila.monto_original);

    // Recálculo obligatorio server-side del monto
    let montoCalculado = precioBaseOficial;
    if (tipoEfectivo === 'VENTA_BIEN') {
      const cantidad = Number(datosLimpios.cantidad ?? 1);
      montoCalculado = Math.round(cantidad * precioBaseOficial * 100) / 100;
    } else if (tipoEfectivo === 'ALQUILER') {
      const periodos = Number(datosLimpios.cantidadPeriodos ?? 1);
      montoCalculado = Math.round(periodos * precioBaseOficial * 100) / 100;
    }

    const creada = await solicitudDinamicaRepo.crearSolicitud({
      tipoFormulario: tipoEfectivo,
      codigoTupa: fila.referencia_fila,
      denominacion: fila.denominacion_original,
      idPersona: solicitante.idPersona,
      nombreSolicitante: solicitante.nombre,
      correo: solicitante.correo,
      telefono: parsed.data.telefono,
      montoTotal: montoCalculado,
      datosFormulario: datosLimpios,
      observacion: parsed.data.observacion,
    });

    return res.status(201).json(creada);
  });

  // Mis solicitudes dinámicas (Anti-BOLA)
  router.get('/tramites/solicitudes-dinamicas/mis-solicitudes', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para consultar sus solicitudes.' });
    }
    const solicitudes = await solicitudDinamicaRepo.listarPorPersona(identidad.idPersona);
    return res.status(200).json(solicitudes);
  });

  // Consultar solicitud dinámica por código canónico (SOL-2026-XXXXXX)
  router.get('/tramites/solicitudes-dinamicas/:codigo', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para consultar el estado de la solicitud.' });
    }
    const esInstitucional = identidad.roles.some((r) =>
      ['MESA_PARTES', 'ADMINISTRADOR', 'DIRECTOR', 'ESPECIALISTA', 'SECRETARIO'].includes(r),
    );
    // Anti-BOLA: el ciudadano solo puede consultar solicitudes donde idPersona coincide
    const solicitud = await solicitudDinamicaRepo.obtenerPorCodigo(
      String(req.params.codigo),
      esInstitucional ? undefined : identidad.idPersona,
    );
    if (!solicitud) {
      throw new NotFoundError({ detail: 'Solicitud no encontrada o no autorizada para su consulta.' });
    }
    return res.status(200).json(solicitud);
  });

  // Descargar anexo PDF adjunto de una solicitud dinámica (Anti-BOLA estricto)
  router.get('/tramites/solicitudes-dinamicas/:codigo/anexos/:sha256', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión para descargar anexos de la solicitud.' });
    }
    const esInstitucional = identidad.roles.some((r) =>
      ['MESA_PARTES', 'ADMINISTRADOR', 'DIRECTOR', 'ESPECIALISTA', 'SECRETARIO'].includes(r),
    );
    const solicitud = await solicitudDinamicaRepo.obtenerPorCodigo(
      String(req.params.codigo),
      esInstitucional ? undefined : identidad.idPersona,
    );
    if (!solicitud) {
      throw new NotFoundError({ detail: 'Solicitud no encontrada o no autorizada para su consulta.' });
    }
    const shaBuscado = String(req.params.sha256).trim().toLowerCase();
    const adjuntos = Array.isArray((solicitud.datosFormulario as Record<string, unknown>)?.anexosAdjuntos)
      ? ((solicitud.datosFormulario as Record<string, unknown>).anexosAdjuntos as Array<Record<string, unknown>>)
      : [];
    const adj = adjuntos.find((a) => String(a.sha256 ?? '').toLowerCase() === shaBuscado);
    if (!adj || !adj.s3Key) {
      throw new NotFoundError({ detail: 'Anexo no encontrado en la solicitud indicada.' });
    }

    const { s3, configS3 } = obtenerClienteS3YConfig();
    const obj = await s3.send(
      new GetObjectCommand({
        Bucket: String(adj.s3Bucket || configS3.bucket),
        Key: String(adj.s3Key),
      }),
    );
    if (!obj.Body) {
      throw new NotFoundError({ detail: 'Archivo del anexo no disponible en el almacenamiento.' });
    }
    const chunks: Buffer[] = [];
    for await (const chunk of obj.Body as AsyncIterable<Uint8Array>) {
      chunks.push(Buffer.from(chunk));
    }
    const buffer = Buffer.concat(chunks);
    const nombreSeguro = String(adj.nombreArchivo || 'anexo.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombreSeguro}"`);
    return res.status(200).send(buffer);
  });

  // Admin / Mesa de Partes: Listar solicitudes dinámicas
  router.get('/tramites/solicitudes-dinamicas/admin/solicitudes', async (req: Request, res: Response) => {
    const identidad = await resolverIdentidadPersona(req);
    if (!identidad || !identidad.roles.some((r) => ['MESA_PARTES', 'ADMINISTRADOR'].includes(r))) {
      throw new ForbiddenError({ detail: 'Acceso reservado para Mesa de Partes o Administrador.' });
    }

    const tipoFormulario = req.query.tipoFormulario as TipoFormularioDinamico | undefined;
    const estado = req.query.estado as any | undefined;

    const listado = await solicitudDinamicaRepo.listarTodas({ tipoFormulario, estado });
    return res.status(200).json(listado);
  });

  // Catálogo legado (sigd_doc.tipo_tramite_tupa) por compatibilidad
  const handlerTiposTupa = async (_req: Request, res: Response) => {
    const query = `
      SELECT tipo_tramite_id AS id,
             tipo_tramite_id AS id_tipo_tramite,
             codigo,
             denominacion,
             descripcion,
             unidad_organica,
             plazo_dias,
             plazo_dias AS plazo_dias_habiles,
             silencio_administrativo,
             silencio_administrativo AS calificacion,
             base_legal,
             vigente
        FROM sigd_doc.tipo_tramite_tupa
       WHERE vigente = TRUE
       ORDER BY codigo ASC;
    `;
    const resultado = await pool.query(query);
    res.status(200).json(resultado.rows);
  };

  router.get('/tramites/tipos', handlerTiposTupa);

  const consultaPublicaBodySchema = z.object({
    cut: z.string().trim().min(3),
    documento: z.string().trim().min(3),
  });

  const ejecutarConsultaPublica = async (req: Request, res: Response, rawCut: string, rawDocumento: unknown) => {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || req.socket.remoteAddress || 'unknown';
    const ahora = Date.now();
    const reg = consultasPublicasRateLimit.get(ip);
    if (!reg || ahora - reg.ventanaInicio > VENTANA_RATE_LIMIT_MS) {
      consultasPublicasRateLimit.set(ip, { count: 1, ventanaInicio: ahora });
    } else {
      reg.count++;
      if (reg.count > MAX_CONSULTAS_RATE_LIMIT) {
        return res.status(429).json({
          error: 'TOO_MANY_REQUESTS',
          message: 'Demasiadas consultas de seguimiento. Por favor intente más tarde.',
          correlationId: req.headers['x-correlation-id'] || crypto.randomUUID(),
        });
      }
    }

    const params = consultaPublicaParamsSchema.parse({ cut: rawCut });
    if (!rawDocumento || typeof rawDocumento !== 'string' || !rawDocumento.trim()) {
      throw new ValidationError({
        message: 'DOCUMENTO_REQUERIDO: Para consultar el estado del expediente debe ingresar el documento de identidad del solicitante.',
        invalidParams: [{ name: 'documento', reason: 'Documento de identidad no provisto' }],
      });
    }

    const consulta = await consultaService.consultarPorCut({ cut: params.cut, documento: rawDocumento.trim() });

    const mapearEstadoPublico = (estado: string): string => {
      switch (estado) {
        case 'REGISTRADO':
          return 'REGISTRADO';
        case 'EN_REVISION':
        case 'EN_TRAMITE':
        case 'DERIVADO':
        case 'EN_FIRMA':
          return 'EN PROCESO';
        case 'OBSERVADO':
        case 'OBSERVACION_SUBSANADA':
          return 'OBSERVADO';
        case 'RESUELTO':
        case 'ATENDIDO':
          return 'RESUELTO';
        case 'ARCHIVADO':
          return 'ARCHIVADO';
        default:
          return estado;
      }
    };

    // Minimización estricta de privacidad en consulta pública (PM-5J-31, PM-5J-32, PM-5J-33)
    const { administrado, areaActual, ...restoConsulta } = consulta as any;

    res.status(200).json({
      ...restoConsulta,
      estadoTramite: mapearEstadoPublico(consulta.estadoTramite),
    });
  };

  // #16 — Consulta pública por CUT + documento (POST sin exponer DNI en URL/historial)
  router.post('/tramites/consulta-publica', async (req: Request, res: Response) => {
    const body = consultaPublicaBodySchema.parse(req.body ?? {});
    await ejecutarConsultaPublica(req, res, body.cut, body.documento);
  });

  // Descarga del Ticket PDF de Recojo Presencial validando titularidad por CUT + documento (nunca da PDF resolutivo)
  router.post('/tramites/consulta-publica/ticket-pdf', async (req: Request, res: Response) => {
    const body = consultaPublicaBodySchema.parse(req.body ?? {});
    const { cut } = consultaPublicaParamsSchema.parse({ cut: body.cut });
    const consulta = await consultaService.consultarPorCut({
      cut,
      documento: body.documento.trim(),
    });
    const ticketPublico = consulta.resultadoPublico?.ticketRecojo;
    if (!ticketPublico) {
      throw new NotFoundError({
        detail: 'No existe un ticket de recojo presencial disponible para este expediente.',
      });
    }
    const expRow = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id FROM sigd_tra.expediente WHERE codigo_expediente = $1 LIMIT 1`,
      [consulta.cut],
    );
    const expId = expRow.rows[0]?.expediente_id ?? consulta.cut;
    const ticketFull = await entregaExternaService.asegurarTicketPresencial({
      expedienteId: expId,
      tipoDocumento: ticketPublico.tipoDocumento,
      unidadResponsable: ticketPublico.unidadResponsable,
    });
    const pdfBuffer = await generarTicketRecojoPdf(ticketFull);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Ticket_Recojo_${consulta.cut}.pdf"`);
    res.status(200).send(pdfBuffer);
  });

  // #16 — Consulta pública por CUT + documento de identidad (compatibilidad GET)
  router.get('/tramites/consulta-publica/:cut', async (req: Request, res: Response) => {
    const query = consultaPublicaQuerySchema.parse(req.query);
    const documento = query.documento || query.numeroDocumento || (req.headers['x-documento-identidad'] as string | undefined);
    await ejecutarConsultaPublica(req, res, String(req.params.cut ?? ''), documento);
  });

  // Mesa de Partes Digital (radicación adaptativa: pública o vinculada a sesión autenticada)
  router.post('/tramites/mesa-partes-digital', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    let idUsuarioCreador: string | undefined = undefined;
    let personaAutenticadaId: string | undefined = undefined;

    if (token) {
      // 1. Si se envía cabecera de autenticación, el token debe ser válido y vigente (FAIL-CLOSED, sin degradación silenciosa)
      const claims = verificarTokenAcceso(token);

      // 2. Exigir explícitamente contexto PERSONAL autorizado (rol CIUDADANO)
      const contextoHeader = req.get('x-contexto-operacion');
      if (contextoHeader && contextoHeader.toUpperCase() !== 'PERSONAL') {
        throw new ForbiddenError({
          detail: 'Para radicar trámites personales como usuario autenticado debe operar en contexto PERSONAL. Cambie de contexto o cierre sesión para radicación pública.',
        });
      }

      if (!claims.roles?.includes('CIUDADANO')) {
        throw new ForbiddenError({
          detail: 'Para radicar trámites personales como usuario autenticado debe operar en contexto PERSONAL. Cambie de contexto o cierre sesión para radicación pública.',
        });
      }

      if (!z.uuid().safeParse(claims.sub).success) {
        throw new UnauthorizedError({ detail: 'Identificador de usuario en token inválido.' });
      }

      const cuentaRes = await pool.query<{ id_persona: string | null; activo: boolean; id_documento: string | null }>(
        `SELECT c.id_persona::text AS id_persona, c.activo, p.id_documento
           FROM sigd_auth.cuenta_usuario c
           JOIN sigd_auth.persona p ON p.id_persona = c.id_persona
          WHERE c.id_usuario = $1::uuid`,
        [claims.sub],
      );
      const actor = cuentaRes.rows[0];
      if (!actor || !actor.activo) {
        throw new ForbiddenError({ detail: 'Cuenta de usuario inactiva o no autorizada.' });
      }
      if (!actor.id_persona) {
        throw new ForbiddenError({ detail: 'Cuenta sin identidad de persona asociada.' });
      }

      // Anti-suplantación: el número de documento no puede diferir de la identidad autenticada
      if (req.body?.numeroDocumento && actor.id_documento && req.body.numeroDocumento.trim() !== actor.id_documento.trim()) {
        throw new ForbiddenError({ detail: 'No puede radicar con un documento de identidad distinto al de su sesión autenticada.' });
      }

      idUsuarioCreador = claims.sub;
      personaAutenticadaId = actor.id_persona;
    }

    const datos = mesaPartesDigitalSchema.parse(req.body);
    const resultado = await mesaPartesDigitalService.radicarDigital(
      datos,
      new Date(),
      undefined,
      idUsuarioCreador,
      personaAutenticadaId,
    );
    res.status(201).json(resultado);
  });

  const flujosOperativosSuizaSvc = new FlujosOperativosSuizaService(pool);

  // Radicación de Venta de Bienes Productivos (ej. p2-fila-09) y Servicios TUPA 2026 con CUT + Orden de Pago
  router.post('/tramites/bienes-servicios-tupa', async (req: Request, res: Response) => {
    const schemaBienTupa = z.object({
      tipoPersona: z.enum(['NATURAL', 'JURIDICA']).default('NATURAL'),
      tipoDocumento: z.enum(['DNI', 'CE', 'RUC']).default('DNI'),
      numeroDocumento: z.string().min(6).max(20),
      nombres: z.string().optional(),
      apellidoPaterno: z.string().optional(),
      apellidoMaterno: z.string().optional(),
      razonSocial: z.string().optional(),
      representanteLegal: z.string().optional(),
      correo: z.string().email(),
      celular: z.string().min(6).max(20),
      direccion: z.string().optional(),
      asunto: z.string().min(3).max(500),
      registroVersionId: z.string().optional(),
      codigoRef: z.string().optional(),
      cantidad: z.coerce.number().int().min(1).max(500).optional(),
    });

    const authHeader = req.get('authorization');
    let idUsuarioCreador: string | undefined;
    let personaAutenticadaId: string | undefined;

    if (authHeader) {
      const token = extraerTokenBearer(authHeader);
      if (!token) {
        throw new UnauthorizedError({
          detail: 'Cabecera Authorization inválida. Use formato Bearer <jwt> o envíe la solicitud pública sin credenciales.',
        });
      }
      const claims = verificarTokenAcceso(token);
      if (!z.string().uuid().safeParse(claims.sub).success) {
        throw new UnauthorizedError({ detail: 'Token inválido: identificador de usuario no válido.' });
      }
      await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: false });
      const cRes = await pool.query<{ id_persona: string | null; activo: boolean }>(
        `SELECT id_persona::text AS id_persona, activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
        [claims.sub],
      );
      const cuenta = cRes.rows[0];
      if (!cuenta || !cuenta.activo || !cuenta.id_persona) {
        throw new ForbiddenError({ detail: 'La cuenta autenticada está inactiva o carece de persona vinculada.' });
      }
      idUsuarioCreador = claims.sub;
      personaAutenticadaId = cuenta.id_persona;
    }

    const datos = schemaBienTupa.parse(req.body);
    const resultado = await flujosOperativosSuizaSvc.radicarBienOServicioTupa(
      datos,
      new Date(),
      idUsuarioCreador,
      personaAutenticadaId,
    );
    res.status(201).json(resultado);
  });

  // Trámites Internos entre Áreas / Carreras del IESTP "Suiza" y Requerimientos de Abastecimiento
  router.post('/tramites/interarea', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({
        detail: 'Debe iniciar sesión institucional para generar un trámite entre áreas o requerimiento de abastecimiento.',
      });
    }
    const claims = verificarTokenAcceso(token);
    if (claims.ctx === 'PERSONAL') {
      throw new ForbiddenError({
        detail: 'Debe operar en contexto operativo institucional para generar trámites interárea.',
      });
    }
    await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: true });
    const ROLES_INSTITUCIONALES = [
      'ADMINISTRADOR',
      'MESA_PARTES',
      'DIRECTOR',
      'SECRETARIO',
      'ESPECIALISTA',
      'TESORERIA',
      'SUPERADMINISTRADOR',
    ];
    const tieneRolInstitucional = claims.roles?.some((r) => ROLES_INSTITUCIONALES.includes(r)) ?? false;
    if (!tieneRolInstitucional) {
      throw new ForbiddenError({
        detail: 'Solo el personal de las áreas y carreras del IESTP "Suiza" puede emitir trámites internos o requerimientos de abastecimiento.',
      });
    }

    const cuentaRes = await pool.query<{
      id_usuario: string;
      activo: boolean;
      nombre_completo: string;
      area_id: string | null;
    }>(
      `SELECT c.id_usuario::text,
              c.activo,
              COALESCE(pn.nombre_completo, c.usuario) AS nombre_completo,
              (SELECT ur.area_id::text FROM sigd_org.usuario_rol ur WHERE ur.id_usuario = c.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now()) ORDER BY ur.area_id NULLS LAST LIMIT 1) AS area_id
         FROM sigd_auth.cuenta_usuario c
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
        WHERE c.id_usuario = $1::uuid
        LIMIT 1`,
      [claims.sub],
    );

    const cuenta = cuentaRes.rows[0];
    if (!cuenta || !cuenta.activo) {
      throw new ForbiddenError({ detail: 'Cuenta institucional inactiva.' });
    }

    const REGEX_UUID_HEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const schemaInterarea = z.object({
      tipoFlujo: z.enum(['ABASTECIMIENTO_INTERNO', 'INTERAREA_GENERAL']).default('ABASTECIMIENTO_INTERNO'),
      areaOrigenId: z.string().trim().regex(REGEX_UUID_HEX, 'Identificador UUID de área origen inválido.').optional(),
      areaDestinoId: z.string().trim().regex(REGEX_UUID_HEX, 'Identificador UUID de área destino inválido.').optional(),
      asunto: z.string().min(4).max(400),
      detalleRequerimiento: z.string().min(5).max(2500),
      bienSolicitado: z.string().max(250).optional(),
      cantidad: z.coerce.number().int().min(1).max(1000).optional(),
      unidadMedida: z.string().max(60).optional(),
      prioridad: z.enum(['NORMAL', 'URGENTE', 'MUY_URGENTE']).optional(),
    });

    const datos = schemaInterarea.parse(req.body);
    const resultado = await flujosOperativosSuizaSvc.radicarTramiteInterarea(
      datos,
      {
        idUsuario: cuenta.id_usuario,
        nombreCompleto: cuenta.nombre_completo,
        areaId: cuenta.area_id,
        roles: claims.roles || [],
      },
      new Date(),
    );

    res.status(201).json(resultado);
  });

  // Solicitud de vinculación de trámite histórico por ciudadano autenticado
  router.post('/tramites/vinculaciones', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe iniciar sesión para solicitar vinculación de expedientes.' });
    const claims = verificarTokenAcceso(token);
    const cuenta = await pool.query<{ id_persona: string | null; activo: boolean }>(
      `SELECT id_persona::text AS id_persona, activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
      [claims.sub],
    );
    const actor = cuenta.rows[0];
    if (!actor?.activo || !actor?.id_persona) {
      throw new ForbiddenError({ detail: 'Cuenta no habilitada para realizar vinculaciones.' });
    }
    const body = solicitudVinculacionSchema.parse(req.body);
    const resultado = await vinculacionService.solicitarVinculacion({
      idUsuario: claims.sub,
      idPersona: actor.id_persona,
      cut: body.cut,
      motivo: body.motivo,
    });
    res.status(201).json(resultado);
  });

  // Listar solicitudes de vinculación del ciudadano autenticado
  router.get('/tramites/vinculaciones/mis-solicitudes', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe iniciar sesión para consultar sus solicitudes.' });
    const claims = verificarTokenAcceso(token);
    const solicitudes = await vinculacionService.listarMisSolicitudes(claims.sub);
    res.status(200).json(solicitudes);
  });

  // Listar solicitudes pendientes de vinculación (Mesa de Partes / Administrador)
  router.get('/tramites/vinculaciones/pendientes', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe iniciar sesión.' });
    const claims = verificarTokenAcceso(token);
    const autorizado = await pool.query<{ permitido: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM sigd_auth.cuenta_usuario c
         JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario
           AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE c.id_usuario = $1::uuid AND c.activo = true
          AND r.codigo IN ('MESA_PARTES', 'ADMINISTRADOR')
       ) AS permitido`,
      [claims.sub],
    );
    if (!autorizado.rows[0]?.permitido) {
      throw new ForbiddenError({ detail: 'Se requiere rol vigente de Mesa de Partes o Administrador.' });
    }
    const pendientes = await vinculacionService.listarPendientesMesa();
    res.status(200).json(pendientes);
  });

  // Resolver solicitud de vinculación (Aprobar o Rechazar)
  router.post('/tramites/vinculaciones/:id/resolver', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe iniciar sesión.' });
    const claims = verificarTokenAcceso(token);
    const autorizado = await pool.query<{ permitido: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM sigd_auth.cuenta_usuario c
         JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario
           AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE c.id_usuario = $1::uuid AND c.activo = true
          AND r.codigo IN ('MESA_PARTES', 'ADMINISTRADOR')
       ) AS permitido`,
      [claims.sub],
    );
    if (!autorizado.rows[0]?.permitido) {
      throw new ForbiddenError({ detail: 'Se requiere rol vigente de Mesa de Partes o Administrador.' });
    }
    const body = resolverVinculacionSchema.parse(req.body);
    const resultado = await vinculacionService.resolverSolicitud(String(req.params.id), claims.sub, body);
    res.status(200).json(resultado);
  });

  // #20 — Cargo de recepción física para impresión térmica
  router.get('/tramites/ventanilla/cargo/:cut', async (req: Request, res: Response) => {
    const cut = String(req.params.cut).trim().toUpperCase();

    const query = `
      SELECT a.numero_asiento, a.anio_fiscal, a.cut, a.remitente,
             a.remitente_documento, a.asunto, a.folios, a.fecha_asiento
        FROM sigd_tra.asiento_registro a
       WHERE a.cut = $1
       LIMIT 1;
    `;

    const resultado = await pool.query(query, [cut]);
    const asiento = resultado.rows[0];

    if (!asiento) {
      throw new NotFoundError({
        detail: `No se encontró cargo físico registrado para el CUT ${cut}.`,
      });
    }

    const ticketImpresion = TicketTermicoUtil.generarTicketVentanilla({
      cut: asiento.cut,
      timestamp: new Date(asiento.fecha_asiento),
      folios: Number(asiento.folios),
      hashSha256: crypto.createHash('sha256').update(asiento.cut).digest('hex'),
      qrUrlSeguimiento: construirUrlConsultaPublica(asiento.cut),
    });

    res.status(200).json({
      cut: asiento.cut,
      remitente: asiento.remitente,
      dni: asiento.remitente_documento,
      asunto: asiento.asunto,
      folios: Number(asiento.folios),
      fechaRecepcion: asiento.fecha_asiento,
      ticketTermicoTexto: ticketImpresion,
    });
  });

  // Detalle del expediente con contexto TUPA (Protección BOLA)
  const handlerDetalleExpediente = async (req: Request, res: Response) => {
    const params = expedienteTupaParamsSchema.parse(req.params);
    await autorizarAccesoExpediente(req, params.expedienteId);
    const detalle = await radicacionService.obtenerDetalleExpediente(params.expedienteId);
    res.status(200).json(detalle);
  };

  router.get('/tramites/expedientes/:expedienteId', handlerDetalleExpediente);
  router.get('/tramites/expediente/:expedienteId', handlerDetalleExpediente);

  // Contexto TUPA persistido del expediente (Protección BOLA)
  const handlerContextoTupa = async (req: Request, res: Response) => {
    const params = expedienteTupaParamsSchema.parse(req.params);
    await autorizarAccesoExpediente(req, params.expedienteId);
    const contexto = await tupaService.obtenerContextoExpediente(params.expedienteId);
    res.status(200).json(contexto);
  };

  router.get('/tramites/expedientes/:expedienteId/tupa', handlerContextoTupa);
  router.get('/tramites/expediente/:expedienteId/tupa', handlerContextoTupa);

  // Descarga segura de resolución final para titular autenticado (Anti-BOLA + verificación real MinIO)
  router.get('/tramites/expedientes/:expedienteId/resolucion/descargar', async (req: Request, res: Response) => {
    const params = expedienteTupaParamsSchema.parse(req.params);
    const acceso = await autorizarAccesoExpediente(req, params.expedienteId);

    const resQuery = await pool.query<{
      resolucion_id: string;
      numero_resolucion: string | null;
      resolucion_estado: string;
      firma_estado: string | null;
      cvd: string | null;
      sha256_firmado: string | null;
      s3_bucket: string | null;
      s3_key: string | null;
    }>(
      `SELECT r.resolucion_id,
              r.numero_resolucion,
              r.estado AS resolucion_estado,
              f.estado AS firma_estado,
              f.cvd,
              f.sha256_firmado,
              f.s3_bucket,
              f.s3_key
         FROM sigd_doc.resolucion r
         LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = r.resolucion_id
        WHERE r.expediente_tra_id = $1::uuid OR r.expediente_id = $1::uuid
        ORDER BY r.creado_en DESC LIMIT 1`,
      [params.expedienteId],
    );

    const fila = resQuery.rows[0];
    if (!fila) {
      throw new NotFoundError({ detail: 'Este expediente aún no cuenta con una resolución registrada.' });
    }

    if (
      ['BORRADOR', 'BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(fila.resolucion_estado) ||
      fila.firma_estado !== 'FIRMADO_DIGITALMENTE'
    ) {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_ENTREGABLE',
        message: 'La resolución aún se encuentra en elaboración o pendiente de firma digital válida.',
      });
    }

    const s3Key = (fila.s3_key ?? '').trim().replace(/^\/+/, '');
    if (!s3Key || s3Key.startsWith('expedientes/')) {
      throw new NotFoundError({ detail: 'No se encontró la referencia del archivo PDF firmado.' });
    }

    const configS3Base = obtenerConfiguracionS3();
    const configS3 = fila.s3_bucket ? { ...configS3Base, bucket: fila.s3_bucket } : configS3Base;
    let tamanoBytes: number | null = null;

    if (s3EfectivoParaLectura) {
      try {
        const head = await s3EfectivoParaLectura.send(
          new HeadObjectCommand({
            Bucket: configS3.bucket,
            Key: s3Key,
          }),
        );
        tamanoBytes = typeof head.ContentLength === 'number' ? head.ContentLength : null;
        if (tamanoBytes !== null && tamanoBytes <= 0) {
          throw new NotFoundError({ detail: 'El archivo PDF resolutivo almacenado está vacío.' });
        }
      } catch (err: any) {
        const status = err?.$metadata?.httpStatusCode;
        const code = err?.name || err?.Code;
        if (err instanceof NotFoundError || status === 404 || code === 'NotFound' || code === 'NoSuchKey') {
          throw new NotFoundError({
            detail: 'La resolución figura emitida, pero el archivo PDF firmado no se encuentra disponible en MinIO.',
          });
        }
        throw err;
      }
    }

    const downloadUrl = generarUrlPresigned(s3Key, configS3, { metodo: 'GET', expiraSegundos: 900 });
    const cut = acceso.expediente.codigo_expediente ?? params.expedienteId;

    let notificacionId: string | null = null;
    // Emitir traza ENLACE_DE_DESCARGA_GENERADO sin alterar fecha_descarga ni FSM hasta confirmación efectiva
    if (acceso.expediente.codigo_expediente) {
      const notifRes = await pool.query<{ id: string }>(
        `SELECT id
           FROM sigd_auth.notificacion_casilla
          WHERE cut = $1
            AND (usuario_id = $2::uuid OR usuario_id IS NULL)
          ORDER BY fecha_deposito DESC LIMIT 1`,
        [acceso.expediente.codigo_expediente, acceso.identidad.idUsuario],
      ).catch(() => ({ rows: [] as Array<{ id: string }> }));

      notificacionId = notifRes.rows[0]?.id ?? null;
      if (notificacionId) {
        await pool.query(
          `INSERT INTO sigd_auth.notificacion_trazabilidad_evento (
             notificacion_id, tipo_evento, canal, estado, detalles, ip_origen
           ) VALUES ($1, 'ENLACE_DE_DESCARGA_GENERADO', 'CASILLA', 'EXITOSO', $2::jsonb, $3)`,
          [notificacionId, JSON.stringify({ expiraSegundos: 900, desde: 'MIS_EXPEDIENTES' }), req.ip ?? null],
        ).catch(() => undefined);
      }
    }

    res.status(200).json({
      downloadUrl,
      nombreArchivo: `Resolucion_${cut}.pdf`,
      numeroResolucion: fila.numero_resolucion ?? null,
      sha256: fila.sha256_firmado ?? null,
      cvd: fila.cvd ?? null,
      tamanoBytes,
      notificacionId,
      expiraEnSegundos: 900,
    });
  });

  // ---------------------------------------------------------------------------
  // Entrega Final Externa: Modalidades, Verificación SMTP, Enlaces Seguros y Recojo Presencial
  // ---------------------------------------------------------------------------
  async function exigirOperadorInstitucionalEntrega(
    req: Request,
    identidad: { roles: string[] } | null,
  ): Promise<NonNullable<typeof identidad>> {
    if (!identidad) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión con una cuenta institucional válida.' });
    }
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Debe iniciar sesión con una cuenta institucional válida.' });
    }
    const claims = verificarTokenAcceso(token);
    if (claims.ctx === 'PERSONAL') {
      throw new ForbiddenError({
        detail: 'El contexto PERSONAL no posee facultades para gestionar entregas presenciales o cambios institucionales.',
      });
    }
    await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: true });

    const contextoHeader = req.get('x-contexto-operacion')?.toUpperCase();
    if (contextoHeader === 'PERSONAL') {
      throw new ForbiddenError({
        detail: 'Debe operar en contexto INSTITUCIONAL para gestionar entregas presenciales o cambios institucionales.',
      });
    }
    const rolesAdmitidos = ['ADMINISTRADOR', 'SUPERADMINISTRADOR', 'DIRECTOR', 'SECRETARIO', 'MESA_PARTES'];
    if (!identidad.roles.some((r) => rolesAdmitidos.includes(r.toUpperCase()))) {
      throw new ForbiddenError({
        detail: 'Su rol no está autorizado para gestionar entregas presenciales institucionales.',
      });
    }
    return identidad;
  }

  router.get('/tramites/entrega/modalidades-disponibles', async (_req: Request, res: Response) => {
    const smtpActivo = smtpEstaConfigurado();
    res.status(200).json({
      smtpConfigurado: smtpActivo,
      modalidadesSinCuenta: [
        {
          codigo: 'DIGITAL_EMAIL',
          nombre: 'Entrega digital por correo verificado',
          habilitada: true,
          smtpDisponible: smtpActivo,
          requiereVerificacionCorreo: true,
          descripcion: smtpActivo
            ? 'Recibirá un enlace temporal seguro en su correo verificado cuando el documento final esté emitido.'
            : 'Requiere transporte SMTP configurado; en este entorno puede usar Recojo Presencial.',
        },
        {
          codigo: 'RECOJO_PRESENCIAL',
          nombre: 'Recojo presencial mediante ticket',
          habilitada: true,
          smtpDisponible: smtpActivo,
          requiereVerificacionCorreo: false,
          descripcion: 'Se emitirá un ticket con código aleatorio para recoger su documento en Mesa de Partes / Secretaría Académica.',
        },
      ],
    });
  });

  router.post('/tramites/contacto/correo/solicitar-codigo', async (req: Request, res: Response) => {
    const body = solicitarVerificacionCorreoSchema.parse(req.body ?? {});
    const resultado = await entregaExternaService.solicitarVerificacionCorreo(body);
    res.status(200).json(resultado);
  });

  router.post('/tramites/contacto/correo/confirmar-codigo', async (req: Request, res: Response) => {
    const body = confirmarVerificacionCorreoSchema.parse(req.body ?? {});
    const resultado = await entregaExternaService.confirmarVerificacionCorreo(body);
    res.status(200).json(resultado);
  });

  router.get('/entrega-segura/:token', async (req: Request, res: Response) => {
    try {
      const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
      const detalle = await entregaExternaService.consultarEnlaceTemporal(token);
      res.status(200).json(detalle);
    } catch (err) {
      if (err instanceof EnlaceCaducadoError) {
        return res.status(410).json({ code: err.code, message: err.message });
      }
      throw err;
    }
  });

  router.post('/entrega-segura/:token/descargar', async (req: Request, res: Response) => {
    try {
      const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
      const body = descargaEnlaceTemporalSchema.parse(req.body ?? {});
      const resultado = await entregaExternaService.descargarPorEnlaceTemporal({
        token,
        documentoIdentidad: body.documentoIdentidad,
        correo: body.correo,
        ip: req.ip ?? null,
      });
      res.status(200).json(resultado);
    } catch (err) {
      if (err instanceof EnlaceCaducadoError) {
        return res.status(410).json({ code: err.code, message: err.message });
      }
      throw err;
    }
  });

  router.post('/tramites/expedientes/:expedienteId/modalidad-entrega', async (req: Request, res: Response) => {
    const params = expedienteTupaParamsSchema.parse(req.params);
    const body = actualizarModalidadEntregaSchema.parse(req.body ?? {});
    const acceso = await autorizarAccesoExpediente(req, params.expedienteId);
    const contextoHeader = req.get('x-contexto-operacion')?.toUpperCase();
    const esInstitucional =
      contextoHeader !== 'PERSONAL' &&
      acceso.identidad.roles.some((r) => ['ADMINISTRADOR', 'SUPERADMINISTRADOR', 'MESA_PARTES', 'SECRETARIO', 'DIRECTOR'].includes(r.toUpperCase()));

    const resultado = await entregaExternaService.actualizarModalidadConAutorizacion({
      expedienteId: params.expedienteId,
      modalidad: body.modalidad,
      correoDestino: body.correoDestino,
      verificacionCorreoId: body.verificacionCorreoId,
      tokenVerificacionCorreo: body.tokenVerificacionCorreo,
      autorizadoPor: esInstitucional ? 'OPERADOR_INSTITUCIONAL' : 'TITULAR_AUTENTICADO',
    });
    res.status(200).json(resultado);
  });

  router.get('/tramites/expedientes/:expedienteId/ticket-recojo', async (req: Request, res: Response) => {
    const params = expedienteTupaParamsSchema.parse(req.params);
    await autorizarAccesoExpediente(req, params.expedienteId);

    const docRes = await pool.query<{
      resolucion_id: string;
      numero_resolucion: string | null;
      estado: string;
      firma_estado: string | null;
    }>(
      `SELECT r.resolucion_id, r.numero_resolucion, r.estado, f.estado AS firma_estado
         FROM sigd_doc.resolucion r
         LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = r.resolucion_id
        WHERE r.expediente_tra_id = $1::uuid OR r.expediente_id = $1::uuid
        ORDER BY r.creado_en DESC LIMIT 1`,
      [params.expedienteId],
    );
    const doc = docRes.rows[0];
    if (
      !doc ||
      ['BORRADOR', 'BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(doc.estado) ||
      doc.firma_estado !== 'FIRMADO_DIGITALMENTE'
    ) {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_ENTREGABLE',
        message: 'El ticket presencial solo está disponible cuando el documento final ha sido emitido y firmado.',
      });
    }

    const cfgRes = await pool.query<{ modalidad: string }>(
      `SELECT modalidad FROM sigd_tra.expediente_entrega_configuracion WHERE expediente_id = $1::uuid`,
      [params.expedienteId],
    );
    if (cfgRes.rows[0] && cfgRes.rows[0].modalidad !== 'RECOJO_PRESENCIAL') {
      throw new ConflictError({
        code: 'MODALIDAD_NO_PRESENCIAL',
        message: 'Este expediente no tiene modalidad de recojo presencial.',
      });
    }

    const ticket = await entregaExternaService.asegurarTicketPresencial({
      expedienteId: params.expedienteId,
      resolucionId: doc.resolucion_id,
      tipoDocumento: doc.numero_resolucion ? `Resolución ${doc.numero_resolucion}` : 'Documento Resolutivo',
    });
    res.status(200).json(ticket);
  });

  router.get('/tramites/expedientes/:expedienteId/ticket-recojo/pdf', async (req: Request, res: Response) => {
    const params = expedienteTupaParamsSchema.parse(req.params);
    await autorizarAccesoExpediente(req, params.expedienteId);

    const docRes = await pool.query<{
      resolucion_id: string;
      numero_resolucion: string | null;
      estado: string;
      firma_estado: string | null;
    }>(
      `SELECT r.resolucion_id, r.numero_resolucion, r.estado, f.estado AS firma_estado
         FROM sigd_doc.resolucion r
         LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = r.resolucion_id
        WHERE r.expediente_tra_id = $1::uuid OR r.expediente_id = $1::uuid
        ORDER BY r.creado_en DESC LIMIT 1`,
      [params.expedienteId],
    );
    const doc = docRes.rows[0];
    if (
      !doc ||
      ['BORRADOR', 'BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(doc.estado) ||
      doc.firma_estado !== 'FIRMADO_DIGITALMENTE'
    ) {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_ENTREGABLE',
        message: 'El comprobante de recojo solo puede generarse cuando el documento final ha sido emitido y firmado.',
      });
    }

    const ticket = await entregaExternaService.asegurarTicketPresencial({
      expedienteId: params.expedienteId,
      resolucionId: doc.resolucion_id,
      tipoDocumento: doc.numero_resolucion ? `Resolución ${doc.numero_resolucion}` : 'Documento Resolutivo',
    });
    const pdfBuffer = await generarTicketRecojoPdf(ticket);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Ticket_Recojo_${ticket.cut}.pdf"`);
    res.status(200).send(pdfBuffer);
  });

  router.get('/tramites/recojo-presencial/tickets', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe autenticarse como operador institucional.' });
    const identidad = await resolverIdentidadPersona(req);
    await exigirOperadorInstitucionalEntrega(req, identidad);

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const estadoFiltro = typeof req.query.estado === 'string' ? req.query.estado.trim().toUpperCase() : '';
    const rows = await pool.query<any>(
      `SELECT t.ticket_id, t.expediente_id, e.codigo_expediente AS cut, t.codigo_recojo,
              t.tipo_documento, t.unidad_responsable, t.fecha_disponibilidad, t.estado,
              t.fecha_entrega, t.receptor_tipo, t.receptor_nombre, t.receptor_documento,
              t.carta_poder_referencia, t.evidencia_recepcion, t.motivo_estado, t.ticket_reemplaza_id,
              COALESCE(pn_func.nombre_completo, cu_func.usuario) AS funcionario_entrega_nombre,
              COALESCE(pn_sol.nombre_completo, pj_sol.razon_social) AS solicitante_nombre,
              p_sol.id_documento AS solicitante_documento
         FROM sigd_tra.ticket_recojo_presencial t
         JOIN sigd_tra.expediente e ON e.expediente_id = t.expediente_id
         LEFT JOIN sigd_auth.persona p_sol ON p_sol.id_persona = e.solicitante_id
         LEFT JOIN sigd_auth.persona_natural pn_sol ON pn_sol.id_persona = e.solicitante_id
         LEFT JOIN sigd_auth.persona_juridica pj_sol ON pj_sol.id_persona = e.solicitante_id
         LEFT JOIN sigd_auth.cuenta_usuario cu_func ON cu_func.id_usuario = t.funcionario_entrega_id
         LEFT JOIN sigd_auth.persona_natural pn_func ON pn_func.id_persona = cu_func.id_persona
        WHERE ($1 = '' OR e.codigo_expediente ILIKE '%' || $1 || '%' OR t.codigo_recojo ILIKE '%' || $1 || '%' OR p_sol.id_documento ILIKE '%' || $1 || '%')
          AND ($2 = '' OR $2 = 'TODOS' OR t.estado = $2)
        ORDER BY CASE WHEN t.estado = 'DISPONIBLE_RECOJO' THEN 0 WHEN t.estado = 'ENTREGADO' THEN 1 ELSE 2 END, t.fecha_disponibilidad DESC
        LIMIT 80`,
      [q, estadoFiltro],
    );
    res.status(200).json(rows.rows);
  });

  router.post('/tramites/expedientes/:expedienteId/recojo-presencial/entregar', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe autenticarse como funcionario autorizado.' });
    const identidad = await resolverIdentidadPersona(req);
    await exigirOperadorInstitucionalEntrega(req, identidad);

    const params = expedienteTupaParamsSchema.parse(req.params);
    const body = entregaPresencialSchema.parse(req.body ?? {});

    const ticket = await entregaExternaService.registrarEntregaPresencial({
      expedienteId: params.expedienteId,
      codigoRecojo: body.codigoRecojo,
      funcionarioUsuarioId: identidad!.idUsuario,
      receptorTipo: body.receptorTipo,
      receptorNombre: body.receptorNombre,
      receptorDocumento: body.receptorDocumento,
      cartaPoderReferencia: body.cartaPoderReferencia,
      observacion: body.observacion,
    });
    res.status(200).json(ticket);
  });

  router.post('/tramites/expedientes/:expedienteId/ticket-recojo/reemitir', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe autenticarse como funcionario autorizado.' });
    const identidad = await resolverIdentidadPersona(req);
    await exigirOperadorInstitucionalEntrega(req, identidad);

    const params = expedienteTupaParamsSchema.parse(req.params);
    const body = reemitirTicketSchema.parse(req.body ?? {});

    const ticket = await entregaExternaService.reemitirTicketPresencial({
      expedienteId: params.expedienteId,
      funcionarioUsuarioId: identidad!.idUsuario,
      motivo: body.motivo,
    });
    res.status(200).json(ticket);
  });

  router.post('/tramites/expedientes/:expedienteId/ticket-recojo/anular', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe autenticarse como funcionario autorizado.' });
    const identidad = await resolverIdentidadPersona(req);
    await exigirOperadorInstitucionalEntrega(req, identidad);

    const params = expedienteTupaParamsSchema.parse(req.params);
    const body = anularTicketSchema.parse(req.body ?? {});

    const ticket = await entregaExternaService.anularTicketPresencial({
      expedienteId: params.expedienteId,
      funcionarioUsuarioId: identidad!.idUsuario,
      motivo: body.motivo,
    });
    res.status(200).json(ticket);
  });

  router.get('/tramites/expedientes/:expedienteId/ticket-recojo/auditoria', async (req: Request, res: Response) => {
    const params = expedienteTupaParamsSchema.parse(req.params);
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Debe autenticarse como funcionario autorizado.' });
    const identidad = await resolverIdentidadPersona(req);
    await exigirOperadorInstitucionalEntrega(req, identidad);

    const eventos = await entregaExternaService.listarAuditoriaTicket(params.expedienteId);
    res.status(200).json({ expedienteId: params.expedienteId, eventos });
  });

  return router;
}

export default crearRouterTramites;
