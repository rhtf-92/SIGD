/**
-- =============================================================================
-- Servicio Central de Autorización Contextual (Fase 5D)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Autor     : Geric (B_GERIC)
-- Marco     : Modelo Canónico de Autorización Contextual, Scopes y Segregación SIGD 2026
-- =============================================================================
*/

import type { Pool } from 'pg';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { AuthorizationRepository } from './authorization.repository.js';
import type {
  AccionPermiso,
  AsignacionPerfilOperativo,
  AuditoriaRbacEvento,
  CategoriaPermisoUi,
  ContextoAutorizacion,
  EncargaturaEvaluadaResumen,
  InformePermisosEfectivos,
  PerfilOperativoCatalogo,
  PerfilOperativoDetalle,
  PermisoCatalogoDetalle,
  PermisoEfectivoDetalle,
  ResultadoAutorizacion,
  ResultadoComparacionAutorizacion,
  ScopeOperativo,
  SolicitudAutorizacion,
  UnidadOrganicaDetalle,
  UsuarioAsociadoPerfil,
} from './authorization.types.js';

const PERFILES_SISTEMA_INMUTABLES = new Set<string>([
  'ADMINISTRADOR_SIGD',
  'APROBADOR_DIRECCION',
  'GESTOR_RECEPCION_DOCUMENTAL',
  'GESTOR_AREA_ACADEMICA',
  'GESTOR_ADMINISTRATIVO',
  'GESTOR_TESORERIA',
  'AUTORIZADOR_DEVOLUCION',
  'GESTOR_TUPA',
  'APROBADOR_TUPA',
  'COORDINADOR_UNIDAD',
  'SUBDIRECTOR_ACADEMICO',
  'AUDITOR_INSTITUCIONAL',
  'CIUDADANO_PORTAL',
]);

const PERMISOS_CRITICOS_RESTRINGIDOS_ARBOL = new Set<string>([
  'DOCUMENTO_FIRMAR',
  'FIRMA_FIRMAR',
  'DOCUMENTO_EMITIR',
  'DOCUMENTO_ANULAR',
  'EXPEDIENTE_RESOLVER',
  'EXPEDIENTE_REVERTIR',
  'ROLES_GESTIONAR',
  'PERFILES_GESTIONAR',
  'PERMISOS_GESTIONAR',
  'CONFIGURACION_GLOBAL_GESTIONAR',
  'TUPA_PUBLICAR',
  'TUPA_ACTIVAR',
  'DEVOLUCION_AUTORIZAR',
  'DEVOLUCION_EJECUTAR',
]);

function mapearCategoriaUiPermiso(codigo: string, categoriaBd: string): CategoriaPermisoUi {
  const c = codigo.toUpperCase();
  const cat = categoriaBd.toUpperCase();
  if (c === 'DOCUMENTO_FIRMAR' || c === 'FIRMA_FIRMAR' || c === 'DOCUMENTO_PREPARAR_FIRMA') {
    return 'Firma';
  }
  if (cat === 'EXPEDIENTES' || c.startsWith('EXPEDIENTE_')) return 'Expedientes';
  if (cat === 'DOCUCORE' || c.startsWith('DOCUMENTO_')) return 'Documentos';
  if (cat === 'TESORERIA' || c.startsWith('PAGO_') || c.startsWith('DEVOLUCION_')) return 'Tesorería';
  if (cat === 'AUDITORIA' || c.includes('AUDITORIA') || c === 'REPORTE_LEER' || c === 'PERMISO_COMPARAR_VER') {
    return 'Auditoría';
  }
  if (cat === 'PORTAL_CIUDADANO' || c.startsWith('CIUDADANO_')) return 'Portal ciudadano';
  return 'Administración';
}

const ALIAS_PERMISOS: Readonly<Record<string, readonly AccionPermiso[]>> = {
  DOCUMENTO_FIRMAR: ['DOCUMENTO_FIRMAR', 'FIRMA_FIRMAR'],
  FIRMA_FIRMAR: ['FIRMA_FIRMAR', 'DOCUMENTO_FIRMAR'],
  EXPEDIENTE_VER: ['EXPEDIENTE_VER', 'EXPEDIENTE_LEER'],
  EXPEDIENTE_LEER: ['EXPEDIENTE_LEER', 'EXPEDIENTE_VER'],
  TUPA_PUBLICAR: ['TUPA_PUBLICAR', 'TUPA_ACTIVAR'],
  TUPA_ACTIVAR: ['TUPA_ACTIVAR', 'TUPA_PUBLICAR'],
};

const ACCIONES_FIRMA_O_RESOLUCION = new Set<AccionPermiso>([
  'DOCUMENTO_FIRMAR',
  'FIRMA_FIRMAR',
  'DOCUMENTO_EMITIR',
  'EXPEDIENTE_RESOLVER',
]);

const ACCIONES_MUTADORAS_EXPEDIENTE = new Set<AccionPermiso>([
  'EXPEDIENTE_RECIBIR',
  'EXPEDIENTE_OBSERVAR',
  'EXPEDIENTE_CALIFICAR',
  'EXPEDIENTE_DERIVAR',
  'EXPEDIENTE_ATENDER',
  'EXPEDIENTE_RESOLVER',
  'EXPEDIENTE_ARCHIVAR',
  'EXPEDIENTE_REVERTIR',
]);

const ACCIONES_SOLO_LECTURA = new Set<AccionPermiso>([
  'EXPEDIENTE_VER',
  'EXPEDIENTE_LEER',
  'DOCUMENTO_VER',
  'PAGO_VER',
  'REPORTE_LEER',
  'AUDITORIA_GLOBAL_VER',
  'PERMISO_COMPARAR_VER',
  'CIUDADANO_EXPEDIENTE_VER',
]);

const REGEX_UUID_HEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ACCIONES_POR_ASIGNACION_NOMINAL = new Set<AccionPermiso>([
  'EXPEDIENTE_VER',
  'EXPEDIENTE_LEER',
  'EXPEDIENTE_ATENDER',
  'EXPEDIENTE_CALIFICAR',
]);

export function expandirAccionesEquivalentes(accion: AccionPermiso): readonly AccionPermiso[] {
  return ALIAS_PERMISOS[accion] ?? [accion];
}

/**
 * Determina si el modo estricto RBAC-02 (sin puente heredado) está habilitado.
 * Salvaguarda fail-safe: JAMÁS se activa si DATABASE_URL apunta a `sigd_prueba`.
 */
export function esModoEstrictoAutorizacion(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.RBAC_STRICT_MODE ?? '').trim().toLowerCase() === 'true';
  if (!flag) return false;

  const dbUrl = (env.DATABASE_URL ?? '').trim();
  if (dbUrl) {
    try {
      const dbName = decodeURIComponent(new URL(dbUrl).pathname.replace(/^\/+/, '').split('/')[0] ?? '').trim().toLowerCase();
      if (dbName === 'sigd_prueba' || dbName === 'sigd_prod' || dbName === 'sigd_produccion') {
        console.warn('[RBAC-02] RBAC_STRICT_MODE ignorado por salvaguarda sobre base operativa/histórica.');
        return false;
      }
    } catch {
      // Continuar solo si no hay URL parseable
    }
  }
  return true;
}

export class AuthorizationService {
  private readonly repository: AuthorizationRepository;
  private readonly discrepanciasRecientes: ResultadoComparacionAutorizacion[] = [];

  constructor(private readonly pool: Pool) {
    this.repository = new AuthorizationRepository(pool);
  }

  /**
   * Resuelve el contexto completo e integral de autoridad de un usuario en un momento dado.
   * Valida en tiempo real: Cuenta -> Persona -> Vínculos -> Asignaciones -> Responsabilidades -> Perfiles.
   */
  async resolverContextoAutorizacion(
    usuarioId: string,
    fechaReferencia: Date = new Date(),
  ): Promise<ContextoAutorizacion> {
    const cuenta = await this.repository.obtenerCuentaPorId(usuarioId);
    if (!cuenta) {
      throw new NotFoundError({
        message: 'Cuenta de usuario no encontrada.',
        detail: `No existe cuenta registrada con id ${usuarioId}.`,
      });
    }

    const persona = await this.repository.obtenerPersonaPorCuenta(usuarioId);
    const vinculos = await this.repository.listarVinculosUsuario(usuarioId, fechaReferencia);
    const asignaciones = await this.repository.listarAsignacionesUsuario(usuarioId, fechaReferencia);
    const responsabilidades = await this.repository.listarResponsabilidadesUsuario(
      usuarioId,
      fechaReferencia,
    );
    const perfiles = await this.repository.listarPerfilesAsignadosUsuario(
      usuarioId,
      fechaReferencia,
    );

    // Obtener roles canónicos activos desde sigd_org.usuario_rol
    const { rows: rolesRows } = await this.pool.query<{ codigo: string }>(
      `SELECT r.codigo
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE ur.id_usuario = $1::uuid
          AND ur.vigente_desde <= $2::timestamptz
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > $2::timestamptz)`,
      [usuarioId, fechaReferencia.toISOString()],
    );
    const rolesCanonicos = rolesRows.map((r) => r.codigo.toUpperCase());

    return {
      cuenta,
      persona,
      vinculos,
      asignaciones,
      responsabilidadesTemporales: responsabilidades,
      perfilesOperativos: perfiles,
      rolesCanonicos,
    };
  }

  /**
   * Motor de decisión central: Evalúa si un actor está facultado para ejecutar una acción
   * sobre un recurso específico bajo su contexto y reglas de segregación vigentes.
   * FAIL-CLOSED: Si no se puede demostrar la autorización, deniega deterministamente.
   */
  async autorizar(solicitud: SolicitudAutorizacion): Promise<ResultadoAutorizacion> {
    const fecha = solicitud.fechaReferencia ?? new Date();

    // 1. Resolver contexto integral del usuario
    let contexto: ContextoAutorizacion;
    try {
      contexto = await this.resolverContextoAutorizacion(solicitud.usuarioId, fecha);
    } catch {
      return {
        autorizado: false,
        codigoDenegacion: 'CUENTA_NO_ENCONTRADA',
        motivoInterno: 'La cuenta de usuario no existe o no pudo ser resuelta.',
      };
    }

    // 2. Control de cuenta habilitada: Cuentas deshabilitadas NO autorizan nuevas acciones
    if (!contexto.cuenta.activo) {
      return {
        autorizado: false,
        codigoDenegacion: 'CUENTA_DESHABILITADA',
        motivoInterno: 'La cuenta de usuario se encuentra deshabilitada.',
      };
    }

    const { recurso, accion } = solicitud;
    const contextoOperacion = solicitud.contextoOperacion ?? 'INSTITUCIONAL';

    // 2.1 CONTEXTO PERSONAL: Trámites personales y consulta ciudadana sin facultades institucionales (FAIL-CLOSED)
    if (contextoOperacion === 'PERSONAL') {
      // En contexto personal sólo se autorizan consultas de recursos propios (BOLA)
      if (accion === 'EXPEDIENTE_VER' || accion === 'PAGO_VER') {
        if (!recurso) return { autorizado: false, codigoDenegacion: 'RECURSO_REQUERIDO' };
        const esPropioPersona =
          Boolean(recurso.propietarioPersonaId) &&
          recurso.propietarioPersonaId === contexto.persona?.idPersona;
        const esPropioUsuario =
          Boolean(recurso.propietarioUsuarioId) &&
          recurso.propietarioUsuarioId === contexto.cuenta.idUsuario;
        if (esPropioPersona || esPropioUsuario) {
          return {
            autorizado: true,
            perfilAplicado: 'CONTEXTO_PERSONAL:CIUDADANO',
            scopeAplicado: 'PROPIO',
          };
        }
        return {
          autorizado: false,
          codigoDenegacion: 'BOLA_VIOLATION_RECURSO_AJENO',
          motivoInterno: 'El administrado solo puede consultar recursos propios en contexto PERSONAL.',
        };
      }

      // Cualquier otra acción institucional queda estrictamente bloqueada por diseño fail-closed
      return {
        autorizado: false,
        codigoDenegacion: 'CONTEXTO_PERSONAL_SIN_FACULTADES_INSTITUCIONALES',
        motivoInterno:
          'En contexto PERSONAL el usuario únicamente dispone de facultades ciudadanas sobre sus propios trámites. Las acciones institucionales están bloqueadas.',
      };
    }

    // 3. REGLAS DE SEGREGACIÓN DE FUNCIONES (Segregación y Autoaprobación)

    // 3.1 Prohibición de Autoaprobación (SOLICITANTE ≠ AUTORIZADOR)
    const prohibirAutoaprobacion =
      solicitud.reglasSegregacion?.prohibirAutoaprobacion === true ||
      accion === 'DEVOLUCION_AUTORIZAR' ||
      accion === 'EXPEDIENTE_RESOLVER';

    if (prohibirAutoaprobacion && recurso) {
      const solicitanteId = recurso.solicitanteUsuarioId;
      const solicitantePersonaId = recurso.solicitantePersonaId;
      if (
        (solicitanteId && solicitanteId === solicitud.usuarioId) ||
        (solicitantePersonaId &&
          contexto.persona &&
          solicitantePersonaId === contexto.persona.idPersona)
      ) {
        return {
          autorizado: false,
          codigoDenegacion: 'AUTOAPROBACION_PROHIBIDA',
          motivoInterno:
            'Principio de Segregación: El solicitante no puede ser el autorizador de su propio trámite o devolución.',
        };
      }
    }

    // 3.2 Conflicto de Interés: Prohibición de actuar institucionalmente sobre expediente propio
    const accionesInstitucionalesSobreExpediente: AccionPermiso[] = [
      'EXPEDIENTE_RECIBIR',
      'EXPEDIENTE_OBSERVAR',
      'EXPEDIENTE_CALIFICAR',
      'EXPEDIENTE_DERIVAR',
      'EXPEDIENTE_ATENDER',
      'EXPEDIENTE_RESOLVER',
      'FIRMA_FIRMAR',
      'DEVOLUCION_AUTORIZAR',
    ];

    if (accionesInstitucionalesSobreExpediente.includes(accion) && recurso) {
      const solicitanteId = recurso.solicitanteUsuarioId;
      const solicitantePersonaId = recurso.solicitantePersonaId;
      const esExpedientePropio =
        (solicitanteId && solicitanteId === solicitud.usuarioId) ||
        (solicitantePersonaId &&
          contexto.persona &&
          solicitantePersonaId === contexto.persona.idPersona);

      if (esExpedientePropio) {
        return {
          autorizado: false,
          codigoDenegacion: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO',
          motivoInterno:
            'Conflicto de interés detectado: Un funcionario no puede auto-recibir, auto-observar, auto-calificar, auto-derivar, auto-resolver ni auto-firmar su propio expediente o solicitud personal.',
        };
      }
    }

    // 3.2 Segregación en Devoluciones (AUTORIZADOR ≠ EJECUTOR)
    if (accion === 'DEVOLUCION_EJECUTAR' && recurso) {
      if (recurso.autorizadorUsuarioId && recurso.autorizadorUsuarioId === solicitud.usuarioId) {
        return {
          autorizado: false,
          codigoDenegacion: 'SEGREGACION_FUNCIONES_VIOLADA',
          motivoInterno:
            'Principio de Segregación: Quien autorizó documentalmente la devolución no puede ejecutar materialmente el desembolso.',
        };
      }
    }

    // 4. REGLA: PODER TÉCNICO ≠ AUTORIDAD SUSTANTIVA DE NEGOCIO
    // ADMINISTRADOR y SUPERADMINISTRADOR poseen control técnico y no confieren facultades de resolución, firma ni tramitación
    const esSoloAdminTecnico =
      (contexto.rolesCanonicos.includes('ADMINISTRADOR') ||
        contexto.rolesCanonicos.includes('SUPERADMINISTRADOR') ||
        contexto.perfilesOperativos.some((p) => p.perfilCodigo === 'ADMINISTRADOR_SIGD')) &&
      !contexto.rolesCanonicos.some((r) => ['DIRECTOR', 'MESA_PARTES', 'TESORERIA', 'SECRETARIO', 'ESPECIALISTA'].includes(r)) &&
      !contexto.perfilesOperativos.some((p) =>
        [
          'APROBADOR_DIRECCION',
          'SUBDIRECTOR_ACADEMICO',
          'COORDINADOR_UNIDAD',
          'GESTOR_RECEPCION_DOCUMENTAL',
          'GESTOR_AREA_ACADEMICA',
          'GESTOR_ADMINISTRATIVO',
          'GESTOR_TESORERIA',
          'AUTORIZADOR_DEVOLUCION',
          'AUDITOR_INSTITUCIONAL',
        ].includes(p.perfilCodigo),
      );

    const accionesExclusivasNegocio: AccionPermiso[] = [
      'EXPEDIENTE_RESOLVER',
      'EXPEDIENTE_RADICAR',
      'EXPEDIENTE_RECIBIR',
      'EXPEDIENTE_CALIFICAR',
      'EXPEDIENTE_DERIVAR',
      'EXPEDIENTE_OBSERVAR',
      'EXPEDIENTE_ATENDER',
      'EXPEDIENTE_ARCHIVAR',
      'EXPEDIENTE_REVERTIR',
      'DOCUMENTO_REDACTAR',
      'DOCUMENTO_VINCULAR_EXPEDIENTE',
      'DOCUMENTO_PREPARAR_FIRMA',
      'DOCUMENTO_FIRMAR',
      'FIRMA_FIRMAR',
      'DOCUMENTO_EMITIR',
      'DOCUMENTO_RECEPCIONAR',
      'DOCUMENTO_ACUSAR',
      'DOCUMENTO_ANULAR',
      'DEVOLUCION_AUTORIZAR',
      'DEVOLUCION_EJECUTAR',
      'PAGO_REGISTRAR',
      'PAGO_VALIDAR',
      'TUPA_ACTIVAR',
    ];

    if (esSoloAdminTecnico && accionesExclusivasNegocio.includes(accion)) {
      return {
        autorizado: false,
        codigoDenegacion: 'PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO',
        modeloEvaluado: 'REGLA_SEGREGACION',
        reglaDenegacion: 'SEPARACION_TECNICO_NEGOCIO',
        motivoInterno:
          'Los roles de administración técnica (ADMINISTRADOR / SUPERADMINISTRADOR / ADMINISTRADOR_SIGD) poseen control técnico y no confieren facultades de negocio, firma o tramitación.',
      };
    }

    // 4.1 REGLA: AUDITOR_INSTITUCIONAL estrictamente solo lectura
    const tieneAuditor = contexto.perfilesOperativos.some((p) => p.perfilCodigo === 'AUDITOR_INSTITUCIONAL');
    const tieneOtroPerfilMutador = contexto.perfilesOperativos.some(
      (p) => p.perfilCodigo !== 'AUDITOR_INSTITUCIONAL',
    );
    if (tieneAuditor && !tieneOtroPerfilMutador && !ACCIONES_SOLO_LECTURA.has(accion)) {
      return {
        autorizado: false,
        codigoDenegacion: 'PERFIL_SOLO_LECTURA_AUDITORIA',
        modeloEvaluado: 'REGLA_SEGREGACION',
        reglaDenegacion: 'AUDITOR_SOLO_LECTURA',
        motivoInterno: 'El perfil AUDITOR_INSTITUCIONAL es estrictamente de solo lectura y no puede mutar expedientes, documentos, pagos ni configuraciones.',
      };
    }

    const modoEstricto = solicitud.modoEstricto ?? esModoEstrictoAutorizacion();

    // En modo estricto, el admin técnico tampoco puede leer expedientes/documentos de negocio
    if (modoEstricto && esSoloAdminTecnico && ['EXPEDIENTE_VER', 'EXPEDIENTE_LEER', 'DOCUMENTO_VER'].includes(accion)) {
      return {
        autorizado: false,
        codigoDenegacion: 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES',
        modeloEvaluado: 'REGLA_SEGREGACION',
        reglaDenegacion: 'TECNICO_SIN_LECTURA_SUSTANTIVA',
        motivoInterno: 'En modo estricto RBAC-02 la administración técnica no accede a expedientes ni borradores documentales.',
      };
    }

    // 5. MODELO NUEVO CONTEXTUAL (Responsabilidades temporales + Perfiles + Scope + Custodia)
    const resultadoNuevo = await this.evaluarModeloNuevoContextual(contexto, accion, recurso, fecha);
    if (resultadoNuevo.autorizado) {
      if (solicitud.registrarComparacion) {
        const rolesDisp = Array.from(new Set([...contexto.rolesCanonicos, ...(solicitud.rolesDeclarados ?? [])]));
        const puenteComp = await this.evaluarPuenteRbac(rolesDisp, accion, recurso, contexto);
        if (puenteComp.autorizado !== resultadoNuevo.autorizado) {
          this.registrarDiscrepanciaSinPii(accion, contextoOperacion, recurso, resultadoNuevo, puenteComp);
        }
      }
      return resultadoNuevo;
    }

    // 6. En modo estricto (exclusivo laboratorio), NUNCA cae al puente RBAC heredado
    const rolesDisponibles = Array.from(
      new Set([...contexto.rolesCanonicos, ...(solicitud.rolesDeclarados ?? [])]),
    );
    const rbacBridgeResult = await this.evaluarPuenteRbac(rolesDisponibles, accion, recurso, contexto);

    if (modoEstricto) {
      if (rbacBridgeResult.autorizado) {
        this.registrarDiscrepanciaSinPii(accion, contextoOperacion, recurso, resultadoNuevo, rbacBridgeResult);
      }
      return resultadoNuevo;
    }

    // 7. MODO DUAL TRANSITORIO: Comparar y registrar discrepancias si el puente heredado autoriza
    if (rbacBridgeResult.autorizado) {
      this.registrarDiscrepanciaSinPii(accion, contextoOperacion, recurso, resultadoNuevo, rbacBridgeResult);
      return {
        ...rbacBridgeResult,
        modeloEvaluado: 'PUENTE_RBAC',
        fuenteAutoridad: rbacBridgeResult.perfilAplicado,
      };
    }

    // 8. FAIL-CLOSED DEFAULT: Denegar deterministamente (preservar codigoDenegacion 'ACCESO_DENEGADO' para compatibilidad dual)
    return {
      autorizado: false,
      codigoDenegacion: 'ACCESO_DENEGADO',
      modeloEvaluado: 'NUEVO_CONTEXTUAL',
      reglaDenegacion: resultadoNuevo.reglaDenegacion ?? resultadoNuevo.codigoDenegacion ?? 'DENEGACION_POR_DEFECTO',
      motivoInterno:
        resultadoNuevo.motivoInterno ?? `No se demostró autoridad suficiente para la acción ${accion}.`,
    };
  }

  private registrarDiscrepanciaSinPii(
    accion: AccionPermiso,
    contextoOperacion: 'PERSONAL' | 'INSTITUCIONAL',
    recurso: SolicitudAutorizacion['recurso'],
    nuevo: ResultadoAutorizacion,
    antiguo: ResultadoAutorizacion,
  ): void {
    const entrada: ResultadoComparacionAutorizacion = {
      accion,
      contextoOperacion,
      recursoTipo: recurso?.tipo ?? null,
      areaId: recurso?.areaId ?? recurso?.areaCustodiaActualId ?? null,
      decisionNueva: {
        autorizado: nuevo.autorizado,
        codigoDenegacion: nuevo.codigoDenegacion,
        perfilAplicado: nuevo.perfilAplicado,
        scopeAplicado: nuevo.scopeAplicado,
      },
      decisionAntigua: {
        autorizado: antiguo.autorizado,
        codigoDenegacion: antiguo.codigoDenegacion,
        perfilAplicado: antiguo.perfilAplicado,
        scopeAplicado: antiguo.scopeAplicado,
      },
      hayDiscrepancia: nuevo.autorizado !== antiguo.autorizado,
      resumenDiscrepanciaSinPii: `accion=${accion} nuevo=${nuevo.autorizado}(${nuevo.perfilAplicado ?? nuevo.codigoDenegacion ?? 'DENY'}) vs puente=${antiguo.autorizado}(${antiguo.perfilAplicado ?? antiguo.codigoDenegacion ?? 'DENY'})`,
    };
    this.discrepanciasRecientes.unshift(entrada);
    if (this.discrepanciasRecientes.length > 50) {
      this.discrepanciasRecientes.pop();
    }
    console.info(`[RBAC-COMPARE] ${entrada.resumenDiscrepanciaSinPii}`);
  }

  private async verificarAsignacionNominalEnBd(
    recurso: SolicitudAutorizacion['recurso'],
    contexto: ContextoAutorizacion,
  ): Promise<boolean> {
    if (!recurso || recurso.tipo !== 'EXPEDIENTE' || !recurso.id || !REGEX_UUID_HEX.test(recurso.id)) {
      return false;
    }
    const idUsuario = contexto.cuenta.idUsuario;
    const idPersona = contexto.persona?.idPersona ?? null;

    // Verificar directamente en sigd_rut.expediente_asignacion (BD) que el actor
    // posee la asignación nominal activa; jamás confiar en un ID enviado desde frontend.
    try {
      const res = await this.pool.query<{ id_usuario: string | null; id_persona: string | null }>(
        `SELECT id_usuario::text AS id_usuario, id_persona::text AS id_persona
           FROM sigd_rut.expediente_asignacion
          WHERE expediente_id = $1::uuid
            AND activo = true
          ORDER BY asignado_en DESC
          LIMIT 1`,
        [recurso.id],
      );
      if (!res.rows || res.rows.length === 0) {
        return false;
      }
      const asignacion = res.rows[0];
      return (
        asignacion.id_usuario === idUsuario ||
        Boolean(idPersona && asignacion.id_persona === idPersona)
      );
    } catch {
      return false;
    }
  }

  /**
   * Evalúa exclusivamente el modelo contextual nuevo (sin puente RBAC antiguo).
   */
  private async evaluarModeloNuevoContextual(
    contexto: ContextoAutorizacion,
    accion: AccionPermiso,
    recurso: SolicitudAutorizacion['recurso'],
    fechaReferencia: Date,
  ): Promise<ResultadoAutorizacion> {
    const equivalentes = expandirAccionesEquivalentes(accion);
    const areaObjetivo = recurso?.areaCustodiaActualId ?? recurso?.areaId;
    const esAccionPorAsignacion = ACCIONES_POR_ASIGNACION_NOMINAL.has(accion);
    const tieneAsignacionNominalBd = esAccionPorAsignacion
      ? await this.verificarAsignacionNominalEnBd(recurso, contexto)
      : false;

    // A. Validación estricta de custodia física del expediente cuando se informa custodia actual
    if (
      recurso &&
      (recurso.areaCustodiaActualId || recurso.requiereCustodia) &&
      ACCIONES_MUTADORAS_EXPEDIENTE.has(accion)
    ) {
      if (!recurso.areaCustodiaActualId) {
        return {
          autorizado: false,
          codigoDenegacion: 'SIN_CUSTODIA_EXPEDIENTE',
          modeloEvaluado: 'CUSTODIA',
          reglaDenegacion: 'CUSTODIA_REQUERIDA_NO_DETERMINADA',
          custodiaValidada: false,
          motivoInterno: 'La operación requiere acreditar custodia orgánica vigente del expediente.',
        };
      }
      const tienePertenenciaCustodia =
        contexto.asignaciones.some((a) => a.areaId === recurso.areaCustodiaActualId) ||
        contexto.responsabilidadesTemporales.some((r) => r.areaId === recurso.areaCustodiaActualId) ||
        contexto.perfilesOperativos.some(
          (p) =>
            p.areaId === recurso.areaCustodiaActualId ||
            p.scope === 'INSTITUCIONAL',
        ) ||
        (esAccionPorAsignacion && tieneAsignacionNominalBd);
      if (!tienePertenenciaCustodia) {
        return {
          autorizado: false,
          codigoDenegacion: 'SIN_CUSTODIA_EXPEDIENTE',
          modeloEvaluado: 'CUSTODIA',
          reglaDenegacion: 'CUSTODIA_EN_OTRA_UNIDAD',
          custodiaValidada: false,
          motivoInterno: 'El expediente se encuentra bajo custodia de otra unidad orgánica.',
        };
      }
    }

    // B. Responsabilidades temporales vigentes (ENCARGATURA / SUPLENCIA / DELEGACION)
    for (const resp of contexto.responsabilidadesTemporales) {
      if (areaObjetivo && resp.areaId !== areaObjetivo) {
        continue;
      }
      const alcance = (resp.alcance ?? {}) as {
        tipoActuacion?: string;
        facultaFirma?: boolean;
        facultaResolver?: boolean;
        permisos?: string[];
      };

      const act = (alcance.tipoActuacion ?? '').toUpperCase();
      const cubreAccion =
        (Array.isArray(alcance.permisos) && equivalentes.some((eq) => alcance.permisos!.includes(eq))) ||
        ((accion === 'FIRMA_FIRMAR' || accion === 'DOCUMENTO_FIRMAR') &&
          (act === 'FIRMA' || alcance.facultaFirma === true)) ||
        (accion === 'EXPEDIENTE_RESOLVER' && alcance.facultaResolver === true) ||
        (act === 'DERIVACION' && accion === 'EXPEDIENTE_DERIVAR') ||
        (act === 'RECEPCION' && accion === 'EXPEDIENTE_RECIBIR') ||
        (act === 'ATENCION' && accion === 'EXPEDIENTE_ATENDER');

      if (cubreAccion) {
        return {
          autorizado: true,
          perfilAplicado: `DELEGACION:${resp.tipo}`,
          fuenteAutoridad: `RESPONSABILIDAD_TEMPORAL:${resp.idResponsabilidad}`,
          scopeAplicado: 'AREA',
          modeloEvaluado: 'NUEVO_CONTEXTUAL',
          custodiaValidada: Boolean(recurso?.areaCustodiaActualId),
        };
      }
    }

    // C. Perfiles operativos vigentes con permisos M62/M63 + evaluación de Scope (sin herencia de firma/resolución)
    const perfilesConPermiso = contexto.perfilesOperativos.filter((p) =>
      equivalentes.some((eq) => p.permisos.includes(eq)),
    );

    if (perfilesConPermiso.length === 0) {
      return {
        autorizado: false,
        codigoDenegacion: 'SIN_PERFIL_CON_PERMISO',
        modeloEvaluado: 'NUEVO_CONTEXTUAL',
        reglaDenegacion: 'NINGUN_PERFIL_VIGENTE_CONCEDE_PERMISO',
        motivoInterno: `El usuario no tiene ningún perfil operativo vigente que incluya '${accion}' (ni por vínculo institucional ni por cargo histórico).`,
      };
    }

    let ultimoMotivoScope = 'Alcance (scope) insuficiente para la unidad del recurso.';
    let ultimaReglaScope = 'ALCANCE_INSUFICIENTE';

    for (const perfil of perfilesConPermiso) {
      const scopeCheck = await this.evaluarScope(perfil.scope, perfil.areaId, recurso, contexto, accion);
      if (scopeCheck.autorizado) {
        return {
          autorizado: true,
          perfilAplicado: perfil.perfilCodigo,
          fuenteAutoridad: `PERFIL_OPERATIVO:${perfil.idAsignacionPerfil}`,
          scopeAplicado: perfil.scope,
          modeloEvaluado: 'NUEVO_CONTEXTUAL',
          custodiaValidada: Boolean(recurso?.areaCustodiaActualId),
        };
      }
      if (
        (perfil.scope === 'AREA' || perfil.scope === 'SUBARBOL') &&
        esAccionPorAsignacion &&
        tieneAsignacionNominalBd
      ) {
        return {
          autorizado: true,
          perfilAplicado: perfil.perfilCodigo,
          fuenteAutoridad: `ASIGNACION_NOMINAL_BD:${perfil.idAsignacionPerfil}`,
          scopeAplicado: 'EXPEDIENTE_ASIGNADO',
          modeloEvaluado: 'NUEVO_CONTEXTUAL',
          custodiaValidada: true,
        };
      }
      if (scopeCheck.motivo) ultimoMotivoScope = scopeCheck.motivo;
      if (scopeCheck.regla) ultimaReglaScope = scopeCheck.regla;
    }

    // D. Si es una firma con perfil que tiene DOCUMENTO_FIRMAR, verificar además facultad_despacho cuando exista área
    void fechaReferencia;

    return {
      autorizado: false,
      codigoDenegacion: ultimaReglaScope === 'JERARQUIA_NO_HEREDA_FIRMA_NI_RESOLUCION'
        ? 'JERARQUIA_NO_HEREDA_FIRMA_NI_RESOLUCION'
        : 'FUERA_DE_ALCANCE_UNIDAD',
      modeloEvaluado: 'NUEVO_CONTEXTUAL',
      reglaDenegacion: ultimaReglaScope,
      motivoInterno: ultimoMotivoScope,
    };
  }

  /**
   * Compara deterministamente la decisión del modelo antiguo (puente RBAC) vs el modelo nuevo contextual
   * para un usuario, acción y recurso dado, sin modificar el estado ni exponer datos personales.
   */
  async compararModelosAutorizacion(
    solicitud: SolicitudAutorizacion,
    opciones: { auditar?: boolean } = {},
  ): Promise<ResultadoComparacionAutorizacion> {
    const fecha = solicitud.fechaReferencia ?? new Date();
    const contexto = await this.resolverContextoAutorizacion(solicitud.usuarioId, fecha);
    const contextoOperacion = solicitud.contextoOperacion ?? 'INSTITUCIONAL';

    const decisionNueva = await this.autorizar({
      ...solicitud,
      modoEstricto: true,
      registrarComparacion: false,
    });

    const rolesDisponibles = Array.from(
      new Set([...contexto.rolesCanonicos, ...(solicitud.rolesDeclarados ?? [])]),
    );
    const puente = await this.evaluarPuenteRbac(
      rolesDisponibles,
      solicitud.accion,
      solicitud.recurso,
      contexto,
    );

    const comparacion: ResultadoComparacionAutorizacion = {
      accion: solicitud.accion,
      contextoOperacion,
      recursoTipo: solicitud.recurso?.tipo ?? null,
      areaId: solicitud.recurso?.areaId ?? solicitud.recurso?.areaCustodiaActualId ?? null,
      decisionNueva: {
        autorizado: decisionNueva.autorizado,
        codigoDenegacion: decisionNueva.codigoDenegacion,
        perfilAplicado: decisionNueva.perfilAplicado,
        scopeAplicado: decisionNueva.scopeAplicado,
      },
      decisionAntigua: {
        autorizado: puente.autorizado,
        codigoDenegacion: puente.codigoDenegacion,
        perfilAplicado: puente.perfilAplicado,
        scopeAplicado: puente.scopeAplicado,
      },
      hayDiscrepancia: decisionNueva.autorizado !== puente.autorizado,
      resumenDiscrepanciaSinPii:
        decisionNueva.autorizado !== puente.autorizado
          ? `Discrepancia en ${solicitud.accion}: nuevo=${decisionNueva.autorizado} vs puente=${puente.autorizado}`
          : null,
    };

    if (comparacion.hayDiscrepancia) {
      this.discrepanciasRecientes.unshift(comparacion);
      if (this.discrepanciasRecientes.length > 50) this.discrepanciasRecientes.pop();
    }
    if (opciones.auditar) {
      await this.repository.registrarComparacionAuditada(comparacion, solicitud.usuarioId).catch(() => undefined);
    }
    return comparacion;
  }

  /**
   * Servicio central de diagnóstico RBAC-02/03: responde qué permisos efectivos tiene
   * el usuario, de qué perfil o asignación provienen, en qué unidad aplican, vigencia,
   * encargaturas vigentes/vencidas y competencia de firma. No dispara comparaciones
   * automáticas salvo petición explícita (`incluirComparacion: true`).
   */
  async obtenerPermisosEfectivos(
    usuarioId: string,
    fechaReferencia: Date = new Date(),
    opciones: { incluirComparacion?: boolean } = {},
  ): Promise<InformePermisosEfectivos> {
    const contexto = await this.resolverContextoAutorizacion(usuarioId, fechaReferencia);
    const [historialResp, competenciasDespacho] = await Promise.all([
      this.repository.listarHistorialResponsabilidadesUsuario(usuarioId).catch(() => []),
      this.repository.listarCompetenciasDespachoUsuario(usuarioId, fechaReferencia).catch(() => []),
    ]);

    const areaIds = [
      ...contexto.perfilesOperativos.map((p) => p.areaId).filter((x): x is string => Boolean(x)),
      ...historialResp.map((r) => r.areaId),
      ...competenciasDespacho.map((c) => c.areaId).filter((x): x is string => Boolean(x)),
    ];
    const mapaAreas = await this.repository.listarCodigosAreas(areaIds).catch(() => new Map<string, string>());

    const permisosEfectivos: PermisoEfectivoDetalle[] = [];
    for (const perfil of contexto.perfilesOperativos) {
      const areaCodigo = perfil.areaId ? (mapaAreas.get(perfil.areaId) ?? null) : null;
      for (const perm of perfil.permisos) {
        const requiereCustodia = ACCIONES_MUTADORAS_EXPEDIENTE.has(perm);
        const esDoc = perm.startsWith('DOCUMENTO_') || perm === 'FIRMA_FIRMAR';
        permisosEfectivos.push({
          permiso: perm,
          origen: 'PERFIL_OPERATIVO',
          origenId: perfil.idAsignacionPerfil,
          origenCodigo: perfil.perfilCodigo,
          areaId: perfil.areaId,
          areaCodigo,
          scope: perfil.scope,
          vigenteDesde: perfil.vigenteDesde,
          vigenteHasta: perfil.vigenteHasta,
          vigente: true,
          restriccionCustodia: requiereCustodia,
          competenciaDocumental: esDoc ? `UNIDAD:${areaCodigo ?? perfil.scope}` : null,
        });
      }
    }

    for (const resp of contexto.responsabilidadesTemporales) {
      const areaCodigo = mapaAreas.get(resp.areaId) ?? null;
      const alcance = (resp.alcance ?? {}) as { permisos?: string[]; facultaFirma?: boolean; tipoActuacion?: string };
      const permsResp = new Set<string>(Array.isArray(alcance.permisos) ? alcance.permisos : []);
      if (alcance.facultaFirma || alcance.tipoActuacion?.toUpperCase() === 'FIRMA') {
        permsResp.add('DOCUMENTO_FIRMAR');
      }
      for (const perm of permsResp) {
        permisosEfectivos.push({
          permiso: perm,
          origen: 'RESPONSABILIDAD_TEMPORAL',
          origenId: resp.idResponsabilidad,
          origenCodigo: resp.tipo,
          areaId: resp.areaId,
          areaCodigo,
          scope: 'AREA',
          vigenteDesde: resp.vigenteDesde,
          vigenteHasta: resp.vigenteHasta,
          vigente: true,
          restriccionCustodia: ACCIONES_MUTADORAS_EXPEDIENTE.has(perm),
          competenciaDocumental: perm.startsWith('DOCUMENTO_') ? `ENCARGATURA:${areaCodigo ?? resp.areaId}` : null,
        });
      }
    }

    const encargaturas: EncargaturaEvaluadaResumen[] = historialResp.map((r) => {
      const inicioMs = new Date(r.vigenteDesde).getTime();
      const finMs = r.vigenteHasta ? new Date(r.vigenteHasta).getTime() : null;
      const refMs = fechaReferencia.getTime();
      let motivoInvalidez: string | null = null;
      if (r.estado !== 'ACTIVO') {
        motivoInvalidez = `Estado ${r.estado}`;
      } else if (inicioMs > refMs) {
        motivoInvalidez = 'Aún no inicia vigencia';
      } else if (finMs !== null && finMs <= refMs) {
        motivoInvalidez = 'Encargatura vencida por fecha_fin';
      }
      return {
        idResponsabilidad: r.idResponsabilidad,
        tipo: r.tipo,
        areaId: r.areaId,
        areaCodigo: r.areaCodigo,
        estado: r.estado,
        vigenteDesde: r.vigenteDesde,
        vigenteHasta: r.vigenteHasta,
        vigenteEnCorte: motivoInvalidez === null,
        motivoInvalidez,
      };
    });

    const competenciasFirmaPorArea = competenciasDespacho.map((c) => ({
      areaId: c.areaId,
      areaCodigo: c.areaCodigo ?? (c.areaId ? (mapaAreas.get(c.areaId) ?? null) : null),
      fuente: c.fuente,
      tipoResolucion: c.tipoResolucion,
      vigente: c.vigente,
    }));

    // Solo ejecutar comparación automática si fue solicitada explícitamente (evita disparos por renderizado)
    const discrepanciasVsPuente: ResultadoComparacionAutorizacion[] = [];
    if (opciones.incluirComparacion) {
      const accionesClave: AccionPermiso[] = [
        'EXPEDIENTE_VER',
        'EXPEDIENTE_RESOLVER',
        'DOCUMENTO_REDACTAR',
        'DOCUMENTO_FIRMAR',
        'PAGO_REGISTRAR',
      ];
      for (const acc of accionesClave) {
        const cmp = await this.compararModelosAutorizacion({
          usuarioId,
          accion: acc,
          fechaReferencia,
        });
        if (cmp.hayDiscrepancia) discrepanciasVsPuente.push(cmp);
      }
    }

    return {
      usuarioId,
      cuentaActiva: contexto.cuenta.activo,
      fechaCorte: fechaReferencia.toISOString(),
      modoEstrictoActivo: esModoEstrictoAutorizacion(),
      vinculosActivosSinPermisoAutomatico: contexto.vinculos.map((v) => ({
        codigoTipo: v.codigoTipo,
        estado: v.estado,
      })),
      asignacionesCargo: contexto.asignaciones.map((a) => ({
        cargoCodigo: a.cargoCodigo,
        areaId: a.areaId,
        areaCodigo: a.areaCodigo,
        vigenteDesde: a.vigenteDesde,
        vigenteHasta: a.vigenteHasta,
      })),
      encargaturas,
      competenciasFirmaPorArea,
      permisosEfectivos,
      discrepanciasVsPuente,
    };
  }

  /**
   * Ejecuta la evaluación de autorización y arroja ForbiddenError con fail-closed si es denegado.
   */
  async exigirAutorizacion(solicitud: SolicitudAutorizacion): Promise<ResultadoAutorizacion> {
    const resultado = await this.autorizar(solicitud);
    if (!resultado.autorizado) {
      throw new ForbiddenError({
        message: 'No autorizado para realizar esta acción.',
        detail: resultado.motivoInterno ?? 'Acceso denegado por política de autorización contextual.',
      });
    }
    return resultado;
  }

  /**
   * Evalúa el confinamiento de alcance (Scope) para un perfil operativo.
   */
  private async evaluarScope(
    scope: ScopeOperativo,
    perfilAreaId: string | null,
    recurso: SolicitudAutorizacion['recurso'],
    contexto: ContextoAutorizacion,
    accion?: AccionPermiso,
  ): Promise<{ autorizado: boolean; motivo?: string; regla?: string }> {
    const areaObjetivo = recurso?.areaCustodiaActualId ?? recurso?.areaId;

    switch (scope) {
      case 'GLOBAL_TECNICO':
        if (
          accion &&
          ![
            'ADMIN_USUARIOS',
            'CUENTA_GESTIONAR',
            'ORGANIZACION_GESTIONAR',
            'ROLES_GESTIONAR',
            'PERFILES_GESTIONAR',
            'PERMISOS_GESTIONAR',
            'CONFIGURACION_GLOBAL_GESTIONAR',
            'AUDITORIA_GLOBAL_VER',
            'PERMISO_COMPARAR_VER',
            'TUPA_GESTIONAR',
            'REPORTE_LEER',
          ].includes(accion)
        ) {
          return {
            autorizado: false,
            regla: 'TECNICO_SIN_NEGOCIO',
            motivo: 'El alcance GLOBAL_TECNICO está restringido a gobierno técnico.',
          };
        }
        return { autorizado: true };

      case 'INSTITUCIONAL':
        return { autorizado: true };

      case 'PROPIO': {
        if (!recurso) {
          return { autorizado: false, regla: 'RECURSO_REQUERIDO', motivo: 'Recurso no provisto para scope PROPIO' };
        }
        const esPropietarioPersona =
          Boolean(recurso.propietarioPersonaId) &&
          recurso.propietarioPersonaId === contexto.persona?.idPersona;
        const esPropietarioUsuario =
          Boolean(recurso.propietarioUsuarioId) &&
          recurso.propietarioUsuarioId === contexto.cuenta.idUsuario;
        if (esPropietarioPersona || esPropietarioUsuario) {
          return { autorizado: true };
        }
        return {
          autorizado: false,
          regla: 'BOLA_PROPIO',
          motivo: 'BOLA: El recurso no pertenece al usuario autenticado.',
        };
      }

      case 'EXPEDIENTE_ASIGNADO': {
        if (!recurso) return { autorizado: false, regla: 'RECURSO_REQUERIDO', motivo: 'Recurso no provisto' };
        if (recurso.expedienteAsignadoAUsuarioId === contexto.cuenta.idUsuario) {
          return { autorizado: true };
        }
        return {
          autorizado: false,
          regla: 'SIN_ASIGNACION_NOMINATIVA',
          motivo: 'El expediente no está asignado nominativamente al usuario.',
        };
      }

      case 'AREA': {
        if (!areaObjetivo) {
          if (recurso?.tipo === 'EXPEDIENTE') {
            return {
              autorizado: false,
              regla: 'EXPEDIENTE_SIN_UNIDAD_EN_CUSTODIA',
              motivo: 'El expediente aún no está asignado ni en custodia de la unidad orgánica del usuario.',
            };
          }
          return {
            autorizado: Boolean(perfilAreaId || contexto.asignaciones.length > 0),
            regla: 'AREA_NO_ADSCRIPTA',
          };
        }
        if (perfilAreaId && perfilAreaId === areaObjetivo) {
          return { autorizado: true };
        }
        if (!perfilAreaId) {
          const tieneAsignacionArea = contexto.asignaciones.some((a) => a.areaId === areaObjetivo);
          const tieneRespArea = contexto.responsabilidadesTemporales.some((r) => r.areaId === areaObjetivo);
          if (tieneAsignacionArea || tieneRespArea) {
            return { autorizado: true };
          }
        }
        return {
          autorizado: false,
          regla: 'FUERA_DE_UNIDAD',
          motivo: 'No cuenta con asignación vigente en la unidad orgánica requerida.',
        };
      }

      case 'SUBARBOL': {
        if (!areaObjetivo || !perfilAreaId) {
          return {
            autorizado: false,
            regla: 'SUBARBOL_INCOMPLETO',
            motivo: 'Se requiere área base y área destino para evaluar SUBARBOL.',
          };
        }
        // REGLA RBAC-02: La jerarquía SUBARBOL NUNCA concede firma ni resolución automática sobre unidades subordinadas
        if (accion && ACCIONES_FIRMA_O_RESOLUCION.has(accion) && areaObjetivo !== perfilAreaId) {
          return {
            autorizado: false,
            regla: 'JERARQUIA_NO_HEREDA_FIRMA_NI_RESOLUCION',
            motivo:
              'La jerarquía organizacional (SUBARBOL) no concede automáticamente firma ni resolución sobre áreas subordinadas.',
          };
        }
        const esHijo = await this.repository.verificarJerarquiaSubarbol(perfilAreaId, areaObjetivo);
        return {
          autorizado: esHijo,
          regla: esHijo ? undefined : 'FUERA_DE_SUBARBOL',
          motivo: esHijo ? undefined : 'Área fuera del subárbol de competencia',
        };
      }

      default:
        return { autorizado: false, regla: 'SCOPE_DESCONOCIDO', motivo: 'Scope no reconocido' };
    }
  }

  obtenerDiscrepanciasRecientes(): ResultadoComparacionAutorizacion[] {
    return [...this.discrepanciasRecientes];
  }

  /**
   * Evalúa el puente de compatibilidad con roles RBAC canónicos durante la fase transitoria.
   */
  private async evaluarPuenteRbac(
    roles: string[],
    accion: AccionPermiso,
    recurso: SolicitudAutorizacion['recurso'],
    contexto: ContextoAutorizacion,
  ): Promise<ResultadoAutorizacion> {
    // SUPERADMINISTRADOR: gobierno técnico global, seguridad, roles, permisos y publicación controlada TUPA
    if (roles.includes('SUPERADMINISTRADOR')) {
      const accionesSuperAdminPermitidas: AccionPermiso[] = [
        'ROLES_GESTIONAR',
        'PERMISOS_GESTIONAR',
        'PERFILES_GESTIONAR',
        'CONFIGURACION_GLOBAL_GESTIONAR',
        'AUDITORIA_GLOBAL_VER',
        'TUPA_PUBLICAR',
        'TUPA_GESTIONAR',
        'CUENTA_GESTIONAR',
        'ADMIN_USUARIOS',
        'ORGANIZACION_GESTIONAR',
        'EXPEDIENTE_VER',
        'REPORTE_LEER',
        'PAGO_VER',
      ];
      if (accionesSuperAdminPermitidas.includes(accion)) {
        return { autorizado: true, perfilAplicado: 'RBAC_BRIDGE:SUPERADMINISTRADOR', scopeAplicado: 'GLOBAL_TECNICO' };
      }
    }

    // ADMINISTRADOR: gestión técnica y administrativa (ORGANIZACION_GESTIONAR requiere perfil ADMINISTRADOR_SIGD)
    if (roles.includes('ADMINISTRADOR')) {
      const accionesAdminPermitidas: AccionPermiso[] = [
        'CUENTA_GESTIONAR',
        'ADMIN_USUARIOS',
        'EXPEDIENTE_VER',
        'REPORTE_LEER',
        'PAGO_VER',
        'TUPA_GESTIONAR',
      ];
      if (accionesAdminPermitidas.includes(accion)) {
        return { autorizado: true, perfilAplicado: 'RBAC_BRIDGE:ADMINISTRADOR', scopeAplicado: 'GLOBAL_TECNICO' };
      }
    }

    // DIRECTOR: dirección general, aprobación institucional y firma
    if (roles.includes('DIRECTOR')) {
      const accionesDirector: AccionPermiso[] = [
        'EXPEDIENTE_VER',
        'EXPEDIENTE_DERIVAR',
        'EXPEDIENTE_RESOLVER',
        'FIRMA_FIRMAR',
        'REPORTE_LEER',
      ];
      if (accionesDirector.includes(accion)) {
        return { autorizado: true, perfilAplicado: 'RBAC_BRIDGE:DIRECTOR', scopeAplicado: 'INSTITUCIONAL' };
      }
    }

    // MESA_PARTES: recepción, radicación, derivación documental (DEVOLUCION_AUTORIZAR requiere AUTORIZADOR_DEVOLUCION)
    if (roles.includes('MESA_PARTES')) {
      const accionesMesa: AccionPermiso[] = [
        'EXPEDIENTE_VER',
        'EXPEDIENTE_RECIBIR',
        'EXPEDIENTE_DERIVAR',
        'EXPEDIENTE_OBSERVAR',
        'PAGO_REGISTRAR',
        'DEVOLUCION_REVISAR',
      ];
      if (accionesMesa.includes(accion)) {
        return { autorizado: true, perfilAplicado: 'RBAC_BRIDGE:MESA_PARTES', scopeAplicado: 'INSTITUCIONAL' };
      }
    }

    // TESORERIA: gestión financiera (DEVOLUCION_EJECUTAR requiere perfil operativo GESTOR_TESORERIA)
    if (roles.includes('TESORERIA')) {
      const accionesTesoreria: AccionPermiso[] = [
        'PAGO_VER',
        'PAGO_REGISTRAR',
        'DEVOLUCION_REVISAR',
        'REPORTE_LEER',
      ];
      if (accionesTesoreria.includes(accion)) {
        return { autorizado: true, perfilAplicado: 'RBAC_BRIDGE:TESORERIA', scopeAplicado: 'INSTITUCIONAL' };
      }
    }

    // SECRETARIO: gestión integral de despacho y derivación en su área
    if (roles.includes('SECRETARIO')) {
      const accionesSecretario: AccionPermiso[] = [
        'EXPEDIENTE_VER',
        'EXPEDIENTE_RECIBIR',
        'EXPEDIENTE_DERIVAR',
        'EXPEDIENTE_OBSERVAR',
        'EXPEDIENTE_ATENDER',
      ];
      if (accionesSecretario.includes(accion)) {
        if (recurso?.areaId) {
          const tieneArea =
            contexto.asignaciones.some((a) => a.areaId === recurso.areaId) ||
            contexto.responsabilidadesTemporales.some((r) => r.areaId === recurso.areaId);
          if (!tieneArea) {
            return {
              autorizado: false,
              codigoDenegacion: 'AREA_NO_COINCIDENTE',
              motivoInterno: 'El operador no pertenece a la unidad del expediente.',
            };
          }
        }
        return { autorizado: true, perfilAplicado: 'RBAC_BRIDGE:SECRETARIO', scopeAplicado: 'AREA' };
      }
    }

    // ESPECIALISTA: evaluación técnica y atención en su área (derivar requiere perfil operativo o delegación vigente)
    if (roles.includes('ESPECIALISTA')) {
      const accionesEspecialista: AccionPermiso[] = [
        'EXPEDIENTE_VER',
        'EXPEDIENTE_RECIBIR',
        'EXPEDIENTE_OBSERVAR',
        'EXPEDIENTE_ATENDER',
      ];
      if (accionesEspecialista.includes(accion)) {
        // Validar área si el recurso tiene área especificada
        if (recurso?.areaId) {
          const tieneArea =
            contexto.asignaciones.some((a) => a.areaId === recurso.areaId) ||
            contexto.responsabilidadesTemporales.some((r) => r.areaId === recurso.areaId);
          if (!tieneArea) {
            return {
              autorizado: false,
              codigoDenegacion: 'AREA_NO_COINCIDENTE',
              motivoInterno: 'El operador no pertenece a la unidad del expediente.',
            };
          }
        }
        return { autorizado: true, perfilAplicado: 'RBAC_BRIDGE:ESPECIALISTA', scopeAplicado: 'AREA' };
      }
    }

    // CIUDADANO: trámites propios bajo BOLA
    if (roles.includes('CIUDADANO')) {
      const accionesCiudadano: AccionPermiso[] = ['EXPEDIENTE_VER', 'PAGO_VER'];
      if (accionesCiudadano.includes(accion)) {
        if (!recurso) return { autorizado: false };
        const esPropioPersona =
          Boolean(recurso.propietarioPersonaId) &&
          recurso.propietarioPersonaId === contexto.persona?.idPersona;
        const esPropioUsuario =
          Boolean(recurso.propietarioUsuarioId) &&
          recurso.propietarioUsuarioId === contexto.cuenta.idUsuario;
        if (esPropioPersona || esPropioUsuario) {
          return { autorizado: true, perfilAplicado: 'RBAC_BRIDGE:CIUDADANO', scopeAplicado: 'PROPIO' };
        }
        return {
          autorizado: false,
          codigoDenegacion: 'BOLA_VIOLATION_RECURSO_AJENO',
          motivoInterno: 'El administrado solo puede consultar recursos propios.',
        };
      }
    }

    return { autorizado: false };
  }

  // ===========================================================================
  // MÓDULO DE GESTIÓN DE ASIGNACIONES DE PERFILES OPERATIVOS
  // ===========================================================================

  async listarCatalogoPerfiles(soloVigentes = true): Promise<PerfilOperativoCatalogo[]> {
    return this.repository.listarCatalogoPerfiles(soloVigentes);
  }

  async asignarPerfilOperativo(
    datos: {
      idUsuario: string;
      perfilCodigo: string;
      areaId?: string | null;
      scope?: ScopeOperativo;
      idResponsabilidad?: string | null;
      vigenteDesde?: string;
      vigenteHasta?: string | null;
      tipoDocumentoSustento?: string | null;
      numeroDocumentoSustento?: string | null;
      fechaDocumentoSustento?: string | null;
      alcance?: Record<string, unknown> | null;
    },
    autorId: string,
  ): Promise<AsignacionPerfilOperativo> {
    const cuenta = await this.repository.obtenerCuentaPorId(datos.idUsuario);
    if (!cuenta) {
      throw new NotFoundError({
        message: 'Cuenta no encontrada.',
        detail: `No existe la cuenta de usuario ${datos.idUsuario}.`,
      });
    }
    if (!cuenta.activo) {
      throw new ConflictError({
        message: 'Cuenta deshabilitada.',
        detail: 'No se pueden asignar perfiles operativos a una cuenta inactiva.',
      });
    }

    if (datos.idUsuario === autorId) {
      throw new ForbiddenError({
        message: 'Autoasignación de privilegios prohibida.',
        detail: `Un usuario no puede autoasignarse el perfil '${datos.perfilCodigo}'. Principio de segregación de funciones.`,
      });
    }

    const perfilesPrivilegiados = [
      'ADMINISTRADOR_SIGD',
      'APROBADOR_DIRECCION',
      'SUBDIRECTOR_ACADEMICO',
      'AUTORIZADOR_DEVOLUCION',
      'APROBADOR_TUPA',
      'AUDITOR_INSTITUCIONAL',
    ];
    if (perfilesPrivilegiados.includes(datos.perfilCodigo)) {
      throw new ForbiddenError({
        message: 'Asignación de perfil privilegiado no permitida.',
        detail: `La autoridad institucional para conceder el perfil privilegiado ${datos.perfilCodigo} se encuentra NO_DETERMINADA. Principio de menor privilegio (fail-closed).`,
      });
    }

    const perfil = await this.repository.obtenerPerfilPorCodigo(datos.perfilCodigo);
    if (!perfil) {
      throw new NotFoundError({
        message: 'Perfil operativo no encontrado.',
        detail: `No existe el perfil operativo con código ${datos.perfilCodigo}.`,
      });
    }
    if (!perfil.vigente) {
      throw new ConflictError({
        message: 'Perfil operativo no vigente.',
        detail: `El perfil operativo ${datos.perfilCodigo} está deshabilitado en el catálogo.`,
      });
    }

    const ahora = new Date();
    const vigenteDesde = datos.vigenteDesde ? new Date(datos.vigenteDesde) : ahora;
    const vigenteHasta = datos.vigenteHasta ? new Date(datos.vigenteHasta) : null;

    if (vigenteHasta && vigenteHasta <= vigenteDesde) {
      throw new ValidationError({
        message: 'La fecha de fin (vigenteHasta) debe ser posterior a la fecha de inicio (vigenteDesde).',
      });
    }

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const asignacion = await this.repository.crearAsignacionPerfil(
        cliente,
        {
          idUsuario: datos.idUsuario,
          perfilId: perfil.perfilId,
          areaId: datos.areaId ?? null,
          scope: datos.scope ?? 'AREA',
          idResponsabilidad: datos.idResponsabilidad ?? null,
          vigenteDesde,
          vigenteHasta,
          tipoDocumentoSustento: datos.tipoDocumentoSustento,
          numeroDocumentoSustento: datos.numeroDocumentoSustento,
          fechaDocumentoSustento: datos.fechaDocumentoSustento,
          alcance: datos.alcance,
        },
        autorId,
      );
      await cliente.query('COMMIT');
      return asignacion;
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  async finalizarAsignacionPerfil(
    id: string,
    fechaFinalizacion: string | undefined,
    motivo: string | undefined,
    autorId: string,
  ): Promise<AsignacionPerfilOperativo> {
    const existente = await this.repository.obtenerAsignacionPerfilPorId(id);
    if (!existente) {
      throw new NotFoundError({
        message: 'Asignación de perfil no encontrada.',
        detail: `No existe la asignación con id ${id}.`,
      });
    }
    if (existente.estado !== 'ACTIVO') {
      throw new ConflictError({
        message: 'Estado no válido para finalización.',
        detail: `La asignación ya se encuentra en estado ${existente.estado}.`,
      });
    }

    const fechaFin = fechaFinalizacion ? new Date(fechaFinalizacion) : new Date();
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const resultado = await this.repository.finalizarAsignacionPerfil(
        cliente,
        id,
        fechaFin,
        motivo ?? null,
        autorId,
      );
      await cliente.query('COMMIT');
      return resultado;
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  async revocarAsignacionPerfil(
    id: string,
    fechaRevocacion: string | undefined,
    motivo: string,
    autorId: string,
  ): Promise<AsignacionPerfilOperativo> {
    const existente = await this.repository.obtenerAsignacionPerfilPorId(id);
    if (!existente) {
      throw new NotFoundError({
        message: 'Asignación de perfil no encontrada.',
        detail: `No existe la asignación con id ${id}.`,
      });
    }
    if (existente.estado !== 'ACTIVO') {
      throw new ConflictError({
        message: 'Estado no válido para revocación.',
        detail: `La asignación ya se encuentra en estado ${existente.estado}.`,
      });
    }

    const fechaRev = fechaRevocacion ? new Date(fechaRevocacion) : new Date();
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const resultado = await this.repository.revocarAsignacionPerfil(
        cliente,
        id,
        fechaRev,
        motivo,
        autorId,
      );
      await cliente.query('COMMIT');
      return resultado;
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  async anularAsignacionPerfil(
    id: string,
    anuladoPor: string,
    motivo: string,
  ): Promise<AsignacionPerfilOperativo> {
    const existente = await this.repository.obtenerAsignacionPerfilPorId(id);
    if (!existente) {
      throw new NotFoundError({
        message: 'Asignación de perfil no encontrada.',
        detail: `No existe la asignación con id ${id}.`,
      });
    }
    if (existente.estado === 'ANULADO') {
      throw new ConflictError({
        message: 'Asignación ya anulada.',
        detail: 'Esta asignación de perfil ya ha sido anulada previamente.',
      });
    }

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const resultado = await this.repository.anularAsignacionPerfil(
        cliente,
        id,
        anuladoPor,
        motivo,
      );
      await cliente.query('COMMIT');
      return resultado;
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  async obtenerAsignacionPerfilPorId(id: string): Promise<AsignacionPerfilOperativo | null> {
    return this.repository.obtenerAsignacionPerfilPorId(id);
  }

  // ===========================================================================
  // MÉTODOS ADMINISTRATIVOS RBAC-03 (SOBRE EL MOTOR CANÓNICO Y AUDITORÍA WORM)
  // ===========================================================================

  async listarCatalogoPermisosAgrupado(): Promise<PermisoCatalogoDetalle[]> {
    const brutos = await this.repository.listarCatalogoPermisosBruto();
    return brutos.map((p) => {
      const esCompat = p.estadoCatalogo === 'COMPATIBILIDAD';
      const critico = p.esPrivilegioCritico || PERMISOS_CRITICOS_RESTRINGIDOS_ARBOL.has(p.codigo);
      const restringidoEnArbol = critico || esCompat;
      let motivoRestriccion: string | null = null;
      if (esCompat) {
        motivoRestriccion = `Código heredado en compatibilidad; utilizar '${p.codigoReemplazo ?? 'canónico'}'.`;
      } else if (critico) {
        motivoRestriccion =
          'Privilegio crítico: no se auto-otorga desde la selección ordinaria del árbol; exige regla explícita y habilitación de despacho o autoridad superior.';
      }
      return {
        permisoId: p.permisoId,
        codigo: p.codigo,
        nombre: p.nombre,
        ambito: p.ambito,
        categoriaBd: p.categoria,
        categoriaUi: mapearCategoriaUiPermiso(p.codigo, p.categoria),
        estadoCatalogo: p.estadoCatalogo,
        codigoReemplazo: p.codigoReemplazo,
        esPrivilegioCritico: critico,
        restringidoEnArbol,
        esHeredadoCompatibilidad: esCompat,
        motivoRestriccion,
        descripcion: p.descripcion,
      };
    });
  }

  async listarPerfilesDetalle(): Promise<PerfilOperativoDetalle[]> {
    return this.repository.listarPerfilesDetalleBruto(PERFILES_SISTEMA_INMUTABLES);
  }

  async listarUsuariosDePerfil(perfilId: number): Promise<UsuarioAsociadoPerfil[]> {
    const perfil = await this.repository.obtenerPerfilDetallePorId(perfilId, PERFILES_SISTEMA_INMUTABLES);
    if (!perfil) {
      throw new NotFoundError({ message: 'Perfil operativo no encontrado.' });
    }
    return this.repository.listarUsuariosPorPerfil(perfilId);
  }

  async listarAsignacionesPerfil(filtros: {
    idUsuario?: string;
    areaId?: string;
  }): Promise<AsignacionPerfilOperativo[]> {
    return this.repository.listarAsignacionesPerfilHistorial(filtros);
  }

  private async validarPermisosParaArbolFuncional(
    permisosSolicitados: string[],
    opciones: { permitirExistentesCriticos?: ReadonlySet<string> } = {},
  ): Promise<Array<{ permisoId: string; codigo: string }>> {
    const unicos = [...new Set(permisosSolicitados.map((c) => c.trim().toUpperCase()).filter(Boolean))];
    const catalogo = await this.repository.listarCatalogoPermisosBruto();
    const mapa = new Map(catalogo.map((p) => [p.codigo.toUpperCase(), p]));
    const resultado: Array<{ permisoId: string; codigo: string }> = [];

    for (const codigo of unicos) {
      const def = mapa.get(codigo);
      if (!def) {
        throw new ValidationError({
          message: `El permiso '${codigo}' no existe en el catálogo institucional.`,
          invalidParams: [{ name: 'permisos', reason: `Código desconocido: ${codigo}` }],
        });
      }
      if (def.estadoCatalogo === 'COMPATIBILIDAD') {
        throw new ValidationError({
          message: `El permiso heredado '${codigo}' está en estado COMPATIBILIDAD. Use '${def.codigoReemplazo ?? 'código canónico'}'.`,
          invalidParams: [{ name: 'permisos', reason: `Permiso heredado en compatibilidad: ${codigo}` }],
        });
      }
      const esCritico = def.esPrivilegioCritico || PERMISOS_CRITICOS_RESTRINGIDOS_ARBOL.has(def.codigo);
      if (esCritico && !opciones.permitirExistentesCriticos?.has(def.codigo)) {
        throw new ForbiddenError({
          code: 'PRIVILEGIO_CRITICO_RESTRINGIDO',
          message: `El permiso crítico '${def.codigo}' no puede otorgarse libremente desde el árbol de categorías.`,
          detail:
            'Los permisos críticos de firma, resolución, emisión o gobierno de seguridad requieren reglas explícitas y habilitación diferenciada.',
        });
      }
      resultado.push({ permisoId: def.permisoId, codigo: def.codigo });
    }
    return resultado;
  }

  async crearPerfilOperativo(
    input: {
      codigo: string;
      nombre: string;
      descripcion?: string | null;
      categoriaFuncional?: string;
      permisos?: string[];
    },
    _autorId: string,
  ): Promise<PerfilOperativoDetalle> {
    const codigoLimpio = input.codigo.trim().toUpperCase();
    if (PERFILES_SISTEMA_INMUTABLES.has(codigoLimpio)) {
      throw new ConflictError({
        message: `El código '${codigoLimpio}' pertenece a un perfil base institucional reservado.`,
      });
    }
    const existente = await this.repository.obtenerPerfilPorCodigo(codigoLimpio);
    if (existente) {
      throw new ConflictError({
        message: `Ya existe un perfil operativo con el código '${codigoLimpio}'.`,
      });
    }

    const permisosValidados = await this.validarPermisosParaArbolFuncional(input.permisos ?? []);
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const creado = await this.repository.crearPerfilOperativoConPermisos(
        cliente,
        {
          codigo: codigoLimpio,
          nombre: input.nombre.trim(),
          descripcion: input.descripcion?.trim() || null,
          categoriaFuncional: (input.categoriaFuncional ?? 'OPERATIVO').trim().toUpperCase(),
          permisoIds: permisosValidados.map((p) => p.permisoId),
        },
        PERFILES_SISTEMA_INMUTABLES,
      );
      await cliente.query('COMMIT');
      return creado;
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  async actualizarPerfilOperativo(
    perfilId: number,
    cambios: { nombre?: string; descripcion?: string | null; vigente?: boolean },
    _autorId: string,
  ): Promise<PerfilOperativoDetalle> {
    const actual = await this.repository.obtenerPerfilDetallePorId(perfilId, PERFILES_SISTEMA_INMUTABLES);
    if (!actual) {
      throw new NotFoundError({ message: 'Perfil operativo no encontrado.' });
    }
    if (cambios.vigente === false && actual.codigo === 'ADMINISTRADOR_SIGD') {
      throw new ConflictError({
        message: 'No es posible desactivar el perfil base ADMINISTRADOR_SIGD para evitar pérdida de gobierno técnico.',
      });
    }

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      await this.repository.actualizarPerfilOperativo(cliente, perfilId, actual, cambios);
      await cliente.query('COMMIT');
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
    return (await this.repository.obtenerPerfilDetallePorId(perfilId, PERFILES_SISTEMA_INMUTABLES))!;
  }

  async duplicarPerfilOperativo(
    perfilOrigenId: number,
    input: { nuevoCodigo: string; nuevoNombre: string; descripcion?: string | null },
    autorId: string,
  ): Promise<{ perfil: PerfilOperativoDetalle; permisosCriticosOmitidos: string[] }> {
    const origen = await this.repository.obtenerPerfilDetallePorId(perfilOrigenId, PERFILES_SISTEMA_INMUTABLES);
    if (!origen) {
      throw new NotFoundError({ message: 'El perfil de origen a duplicar no existe.' });
    }

    const catalogo = await this.repository.listarCatalogoPermisosBruto();
    const mapa = new Map(catalogo.map((p) => [p.codigo.toUpperCase(), p]));
    const seguros: string[] = [];
    const omitidos: string[] = [];

    for (const codigo of origen.permisos) {
      const def = mapa.get(codigo.toUpperCase());
      const esCompat = def?.estadoCatalogo === 'COMPATIBILIDAD';
      const esCritico = Boolean(def?.esPrivilegioCritico || PERMISOS_CRITICOS_RESTRINGIDOS_ARBOL.has(codigo.toUpperCase()));
      if (esCompat || esCritico) {
        omitidos.push(codigo);
      } else {
        seguros.push(codigo);
      }
    }

    const perfil = await this.crearPerfilOperativo(
      {
        codigo: input.nuevoCodigo,
        nombre: input.nuevoNombre,
        descripcion:
          input.descripcion ??
          `Duplicado funcional desde ${origen.codigo} (sin asignaciones personales ni privilegios críticos de firma/gobierno).`,
        categoriaFuncional: origen.categoriaFuncional,
        permisos: seguros,
      },
      autorId,
    );

    return { perfil, permisosCriticosOmitidos: omitidos };
  }

  async configurarPermisosPerfil(
    perfilId: number,
    permisosSolicitados: string[],
    _autorId: string,
  ): Promise<PerfilOperativoDetalle> {
    const actual = await this.repository.obtenerPerfilDetallePorId(perfilId, PERFILES_SISTEMA_INMUTABLES);
    if (!actual) {
      throw new NotFoundError({ message: 'Perfil operativo no encontrado.' });
    }
    if (actual.soloLectura) {
      const catalogo = await this.repository.listarCatalogoPermisosBruto();
      for (const cod of permisosSolicitados) {
        const up = cod.toUpperCase();
        if (!ACCIONES_SOLO_LECTURA.has(up)) {
          throw new ForbiddenError({
            code: 'PERFIL_AUDITOR_SOLO_LECTURA',
            message: `Un perfil de auditoría solo admite permisos de lectura; '${up}' fue rechazado.`,
          });
        }
      }
      void catalogo;
    }
    if (actual.esAdministracionTecnica || actual.codigo === 'ADMINISTRADOR_SIGD') {
      for (const cod of permisosSolicitados) {
        const up = cod.toUpperCase();
        if (up.startsWith('DOCUMENTO_') || up.startsWith('EXPEDIENTE_') || up.startsWith('PAGO_') || up === 'FIRMA_FIRMAR') {
          throw new ForbiddenError({
            code: 'SEPARACION_TECNICO_NEGOCIO',
            message: `Un perfil de administración técnica no puede incorporar permisos operativos ni documentales ('${up}').`,
          });
        }
      }
    }

    // Conservar solo los críticos que ya pertenecieran al perfil base, sin permitir agregar críticos nuevos
    const existentesCriticos = new Set(
      actual.esSistema
        ? actual.permisos.filter((c) => PERMISOS_CRITICOS_RESTRINGIDOS_ARBOL.has(c.toUpperCase()))
        : [],
    );
    const validados = await this.validarPermisosParaArbolFuncional(permisosSolicitados, {
      permitirExistentesCriticos: existentesCriticos,
    });

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      await this.repository.reemplazarPermisosPerfil(cliente, perfilId, actual.codigo, actual.permisos, validados);
      await cliente.query('COMMIT');
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }

    return (await this.repository.obtenerPerfilDetallePorId(perfilId, PERFILES_SISTEMA_INMUTABLES))!;
  }

  async obtenerOrganigramaDetallado(): Promise<UnidadOrganicaDetalle[]> {
    return this.repository.listarOrganigramaDetallado();
  }

  async listarAuditoriaRbac(limite = 60): Promise<AuditoriaRbacEvento[]> {
    return this.repository.listarAuditoriaRbac(limite);
  }
}
