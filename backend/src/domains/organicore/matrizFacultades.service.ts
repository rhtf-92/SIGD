import type { Pool } from 'pg';
import { MATRIZ_PROPUESTA_AUTORIDADES_VALIDACION } from '../identicore/identidadInstitucional.service.js';
import { resolverInstitucionUsuario } from './organigrama.service.js';

export type AlcanceFacultadModelo =
  | 'INSTITUCIONAL'
  | 'UNIDAD'
  | 'PROGRAMA_ESTUDIO'
  | 'SUBARBOL_EXPRESO'
  | 'ACTUACION_ASIGNADA';

export interface DefinicionMatrizCargoFacultad {
  codigoPerfil: string;
  cargoReferencial: string;
  cargosCodigos: readonly string[];
  rolRbacAsociado: string;
  permisosPropuestos: readonly string[];
  alcanceModelo: AlcanceFacultadModelo;
  descripcionAlcance: string;
  herenciaJerarquicaAutomatica: false;
  observacionSegregacion: string;
  estadoPropuesta: 'PROPUESTA_NO_EFECTIVA';
}

export const ALCANCES_MOTOR_EJECUTABLES: Record<
  AlcanceFacultadModelo,
  {
    ejecutableEnMotorActual: boolean;
    mecanismoEjecucion: string;
    dependenciaPendiente: string | null;
  }
> = {
  INSTITUCIONAL: {
    ejecutableEnMotorActual: true,
    mecanismoEjecucion: "permiso_sistema.ambito = 'GLOBAL' y área NULL en contexto activo",
    dependenciaPendiente: null,
  },
  UNIDAD: {
    ejecutableEnMotorActual: true,
    mecanismoEjecucion: "permiso_sistema.ambito = 'AREA' delimitado al area_id del contexto activo",
    dependenciaPendiente: null,
  },
  PROGRAMA_ESTUDIO: {
    ejecutableEnMotorActual: true,
    mecanismoEjecucion: "usuario_rol.area_id vinculado a sigd_org.area.programa_id (sin roles duplicados por carrera)",
    dependenciaPendiente: null,
  },
  ACTUACION_ASIGNADA: {
    ejecutableEnMotorActual: true,
    mecanismoEjecucion: "Asignación expresa en sigd_rut.expediente_evaluador / responsable sobre el expediente asignado",
    dependenciaPendiente: null,
  },
  SUBARBOL_EXPRESO: {
    ejecutableEnMotorActual: false,
    mecanismoEjecucion: 'CERRADO (fail-closed): no hereda permisos automáticamente por jerarquía ltree.',
    dependenciaPendiente: 'Requiere extensión estructural autorizada de ámbito SUBARBOL_EXPRESO en RBAC (tabla/regla expresa sin herencia implícita).',
  },
};

export function evaluarAlcanceEfectivoMotor(alcance: AlcanceFacultadModelo): {
  permitido: boolean;
  motivo: string;
} {
  const def = ALCANCES_MOTOR_EJECUTABLES[alcance];
  if (!def || !def.ejecutableEnMotorActual) {
    return {
      permitido: false,
      motivo: def?.dependenciaPendiente ?? 'Alcance no soportado en el motor efectivo (cerrado por seguridad).',
    };
  }
  return { permitido: true, motivo: def.mecanismoEjecucion };
}

export const MATRIZ_REFERENCIA_CARGOS_FACULTADES: readonly DefinicionMatrizCargoFacultad[] = [
  {
    codigoPerfil: 'DIRECTOR_GENERAL',
    cargoReferencial: 'Director General',
    cargosCodigos: ['DIR_GEN'],
    rolRbacAsociado: 'DIRECTOR',
    permisosPropuestos: ['EXPEDIENTE_APROBAR', 'RESOLUCION_FIRMAR', 'FIRMA_FIRMAR', 'EXPEDIENTE_CERRAR'],
    alcanceModelo: 'INSTITUCIONAL',
    descripcionAlcance: 'Alcance institucional expresamente autorizado sobre despacho directoral.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'No hereda permisos de caja/tesorería ni administración técnica de cuentas.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'JEFE_UNIDAD_ACADEMICA',
    cargoReferencial: 'Jefe de Unidad Académica',
    cargosCodigos: ['JEFE_UA'],
    rolRbacAsociado: 'JEFE_UNIDAD_ACADEMICA',
    permisosPropuestos: ['EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_ASIGNAR', 'EXPEDIENTE_EVALUAR', 'EXPEDIENTE_APROBAR'],
    alcanceModelo: 'SUBARBOL_EXPRESO',
    descripcionAlcance: 'Supervisión académica, derivación autorizada, solicitud de evaluaciones e informes en su subárbol expreso.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'Requiere autorización expresa del subárbol; no sustituye firma directoral.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'COORDINADOR_ACADEMICO',
    cargoReferencial: 'Coordinador Académico (11 Programas)',
    cargosCodigos: ['COORDINADOR_ACADEMICO'],
    rolRbacAsociado: 'COORDINADOR_AREA',
    permisosPropuestos: ['EXPEDIENTE_LEER', 'EXPEDIENTE_RECEPCIONAR', 'EXPEDIENTE_ASIGNAR', 'EXPEDIENTE_EVALUAR', 'EXPEDIENTE_DERIVAR'],
    alcanceModelo: 'PROGRAMA_ESTUDIO',
    descripcionAlcance: 'Aislado exclusivamente a su área/programa de estudio mediante área_id (sin crear 11 roles distintos).',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'Aislamiento estricto por programa/unidad: COORD_DSI no accede a COORD_ENF.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'SECRETARIO_ACADEMICO',
    cargoReferencial: 'Secretario Académico',
    cargosCodigos: ['SEC_ACAD', 'SECRETARIO_ACADEMICO'],
    rolRbacAsociado: 'SECRETARIO',
    permisosPropuestos: ['EXPEDIENTE_LEER', 'DOCUMENTO_EDITAR', 'RESOLUCION_EMITIR', 'EXPEDIENTE_DERIVAR'],
    alcanceModelo: 'UNIDAD',
    descripcionAlcance: 'Gestión de documentación académica, verificación de antecedentes y preparación de certificados.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'No firma resoluciones directorales ni aprueba fondos.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'JEFES_UBE_UI_UFC',
    cargoReferencial: 'Jefes de Bienestar, Investigación y Formación Continua',
    cargosCodigos: ['JEFE_UBE', 'JEFE_UI', 'JEFE_UFC'],
    rolRbacAsociado: 'COORDINADOR_AREA',
    permisosPropuestos: ['EXPEDIENTE_LEER', 'EXPEDIENTE_RECEPCIONAR', 'EXPEDIENTE_EVALUAR', 'EXPEDIENTE_DERIVAR'],
    alcanceModelo: 'UNIDAD',
    descripcionAlcance: 'Gestión documentaria, evaluaciones e informes estrictamente dentro de su unidad orgánica.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'No accede a unidades pares ni a facultades académicas de otros programas.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'COORDINADOR_CALIDAD',
    cargoReferencial: 'Coordinador de Calidad',
    cargosCodigos: ['COORD_CAL'],
    rolRbacAsociado: 'COORDINADOR_AREA',
    permisosPropuestos: ['EXPEDIENTE_LEER', 'EXPEDIENTE_EVALUAR', 'REPORTE_LEER'],
    alcanceModelo: 'UNIDAD',
    descripcionAlcance: 'Gestión de evidencias e informes de calidad dentro de su unidad.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'No modifica trámites ni resuelve expedientes administrativos.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'JEFE_UNIDAD_ADMINISTRATIVA',
    cargoReferencial: 'Jefe de Unidad Administrativa',
    cargosCodigos: ['JEFE_ADM'],
    rolRbacAsociado: 'COORDINADOR_AREA',
    permisosPropuestos: ['EXPEDIENTE_LEER', 'EXPEDIENTE_EVALUAR', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_APROBAR'],
    alcanceModelo: 'UNIDAD',
    descripcionAlcance: 'Gestión y evaluación de asuntos administrativos de su unidad sin heredar Tesorería.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'Prohibido heredar facultades de Tesorería (TESORERIA_*) por jerarquía superior.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'TESORERO',
    cargoReferencial: 'Tesorero / Responsable de Tesorería',
    cargosCodigos: ['TESORERO', 'RESP_TES'],
    rolRbacAsociado: 'TESORERO',
    permisosPropuestos: ['TESORERIA_LEER', 'TESORERIA_PAGO_REGISTRAR', 'TESORERIA_PAGO_VERIFICAR', 'TESORERIA_DEVOLUCION_EVALUAR', 'TESORERIA_DEVOLUCION_EJECUTAR'],
    alcanceModelo: 'UNIDAD',
    descripcionAlcance: 'Gestión de pagos, comprobantes y ejecución de devoluciones previamente autorizadas.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'Segregación contable: no aprueba devoluciones sin acto autorizante previo.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'RESPONSABLES_ADMINISTRATIVOS',
    cargoReferencial: 'Responsables Administrativos (Abastecimiento, Contabilidad, Patrimonio, Personal, Secretaría, TI)',
    cargosCodigos: ['RESP_ABAST', 'RESP_CP', 'RESP_PAT', 'RESP_PER', 'RESP_SG', 'RESP_TI'],
    rolRbacAsociado: 'RECEPTOR_AREA',
    permisosPropuestos: ['EXPEDIENTE_LEER', 'EXPEDIENTE_RECEPCIONAR', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_ADJUNTAR'],
    alcanceModelo: 'UNIDAD',
    descripcionAlcance: 'Atención documentaria estricta de su propia área administrativa.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'Cada unidad administrativa opera aislada por area_id.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'MESA_PARTES',
    cargoReferencial: 'Operador de Mesa de Partes',
    cargosCodigos: ['OP_MP'],
    rolRbacAsociado: 'MESA_PARTES',
    permisosPropuestos: ['EXPEDIENTE_REGISTRAR', 'EXPEDIENTE_RECEPCIONAR', 'EXPEDIENTE_OBSERVAR', 'EXPEDIENTE_DERIVAR'],
    alcanceModelo: 'UNIDAD',
    descripcionAlcance: 'Recepción, radicación, observación formal y derivación autorizada inicial.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'No evalúa fondo ni firma resoluciones.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'SECRETARIA_APOYO',
    cargoReferencial: 'Secretaria / Personal de Apoyo',
    cargosCodigos: ['SEC_APOYO'],
    rolRbacAsociado: 'GESTOR_APOYO_AREA',
    permisosPropuestos: ['EXPEDIENTE_LEER', 'EXPEDIENTE_RECEPCIONAR', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_ADJUNTAR'],
    alcanceModelo: 'ACTUACION_ASIGNADA',
    descripcionAlcance: 'Preparación de documentos y actuaciones expresamente autorizadas.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'Excluye FIRMA_FIRMAR, RESOLUCION_FIRMAR, DOCENTE_EVALUAR y ADMIN_USUARIOS.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'DOCENTE',
    cargoReferencial: 'Docente',
    cargosCodigos: ['DOCENTE'],
    rolRbacAsociado: 'DOCENTE',
    permisosPropuestos: ['EXPEDIENTE_LEER', 'EXPEDIENTE_EVALUAR'],
    alcanceModelo: 'ACTUACION_ASIGNADA',
    descripcionAlcance: 'Limitado a evaluaciones y expedientes específicamente asignados para dictamen o informe.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'No accede al inventario general de expedientes del área ni del programa.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
  {
    codigoPerfil: 'ADMINISTRADOR_TECNICO',
    cargoReferencial: 'Administrador Técnico del Sistema',
    cargosCodigos: ['ADMIN_SIS', 'ADMINISTRADOR'],
    rolRbacAsociado: 'ADMINISTRADOR',
    permisosPropuestos: ['ADMIN_USUARIOS', 'REPORTE_LEER'],
    alcanceModelo: 'INSTITUCIONAL',
    descripcionAlcance: 'Administración de cuentas y configuración técnica sin autoridad institucional automática.',
    herenciaJerarquicaAutomatica: false,
    observacionSegregacion: 'Prohibido firmar resoluciones (RESOLUCION_FIRMAR) ni autootorgarse IDENTIDAD_VINCULO_VALIDAR.',
    estadoPropuesta: 'PROPUESTA_NO_EFECTIVA',
  },
] as const;

export interface AsignacionEfectivaMatrizDTO {
  idAsignacion: string;
  idUsuario: string;
  nombreCompleto: string;
  cargoCodigo: string;
  cargoNombre: string;
  areaCodigo: string;
  areaNombre: string;
  alcanceArea: 'UNIDAD' | 'GLOBAL';
  esResponsableFormal: boolean;
  esEncargadoTemporal: boolean;
  rolesEfectivos: Array<{
    rolCodigo: string;
    rolNombre: string;
    areaCodigo: string | null;
    vigenteDesde: string;
    vigenteHasta: string | null;
    origenAutorizacion: 'USUARIO_ROL_EXPLICITO' | 'CAPACIDAD_EXPLICITA';
    permisosEfectivos: string[];
  }>;
  vigenteDesde: string;
  vigenteHasta: string | null;
}

export class MatrizFacultadesService {
  constructor(private readonly pool: Pool) {}

  async obtenerMatrizCargosFacultades(actorId: string) {
    const institucionId = await resolverInstitucionUsuario(this.pool, actorId);

    const [rolesRbacRes, asigRes] = await Promise.all([
      this.pool.query<{
        codigo: string;
        nombre: string;
        permisosEfectivos: string[];
      }>(
        `SELECT r.codigo,
                r.nombre,
                COALESCE(
                  array_agg(DISTINCT p.codigo ORDER BY p.codigo) FILTER (WHERE p.codigo IS NOT NULL),
                  ARRAY[]::text[]
                ) AS "permisosEfectivos"
           FROM sigd_org.rol_sistema r
           LEFT JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
           LEFT JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
          WHERE r.vigente = TRUE
          GROUP BY r.codigo, r.nombre
          ORDER BY r.codigo ASC`
      ),
      this.pool.query<{
        idAsignacion: string;
        idUsuario: string;
        nombreCompleto: string;
        cargoCodigo: string;
        cargoNombre: string;
        areaId: string;
        areaCodigo: string;
        areaNombre: string;
        vigenteDesde: Date;
        vigenteHasta: Date | null;
        esResponsableFormal: boolean;
        esEncargadoTemporal: boolean;
        rolesEfectivos: AsignacionEfectivaMatrizDTO['rolesEfectivos'];
      }>(
        `SELECT ap.id_asignacion::text AS "idAsignacion",
                ap.id_usuario::text AS "idUsuario",
                COALESCE(pn.nombre_completo, cu.usuario) AS "nombreCompleto",
                c.codigo AS "cargoCodigo",
                c.nombre AS "cargoNombre",
                ap.area_id::text AS "areaId",
                a.codigo AS "areaCodigo",
                a.nombre AS "areaNombre",
                ap.vigente_desde AS "vigenteDesde",
                ap.vigente_hasta AS "vigenteHasta",
                EXISTS (
                  SELECT 1 FROM sigd_org.unidad_responsable ur
                   WHERE ur.id_asignacion = ap.id_asignacion
                     AND ur.revocado_en IS NULL
                     AND ur.vigente_desde <= now()
                     AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                ) AS "esResponsableFormal",
                EXISTS (
                  SELECT 1 FROM sigd_org.unidad_encargatura ue
                   WHERE ue.id_usuario_encargado = ap.id_usuario
                     AND ue.area_id = ap.area_id
                     AND ue.revocado_en IS NULL
                     AND ue.fecha_inicio <= now()
                     AND ue.fecha_fin > now()
                ) AS "esEncargadoTemporal",
                COALESCE((
                  SELECT jsonb_agg(jsonb_build_object(
                    'rolCodigo', r.codigo,
                    'rolNombre', r.nombre,
                    'areaCodigo', ar_rol.codigo,
                    'vigenteDesde', ur_rol.vigente_desde,
                    'vigenteHasta', ur_rol.vigente_hasta,
                    'origenAutorizacion', 'USUARIO_ROL_EXPLICITO',
                    'permisosEfectivos', COALESCE((
                      SELECT jsonb_agg(DISTINCT p2.codigo ORDER BY p2.codigo)
                        FROM sigd_org.rol_permiso rp2
                        JOIN sigd_org.permiso_sistema p2 ON p2.permiso_id = rp2.permiso_id
                       WHERE rp2.rol_id = r.rol_id
                    ), '[]'::jsonb)
                  ) ORDER BY r.codigo ASC)
                    FROM sigd_org.usuario_rol ur_rol
                    JOIN sigd_org.rol_sistema r ON r.rol_id = ur_rol.rol_id AND r.vigente = TRUE
                    LEFT JOIN sigd_org.area ar_rol ON ar_rol.area_id = ur_rol.area_id
                   WHERE ur_rol.id_usuario = ap.id_usuario
                     AND ur_rol.vigente_desde <= now()
                     AND (ur_rol.vigente_hasta IS NULL OR ur_rol.vigente_hasta > now())
                ), '[]'::jsonb) AS "rolesEfectivos"
           FROM sigd_org.asignacion_personal ap
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
           JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
           JOIN sigd_org.area a ON a.area_id = ap.area_id
          WHERE ap.institucion_id = $1::uuid
            AND ap.vigente_desde <= now()
            AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
          ORDER BY a.codigo ASC, "nombreCompleto" ASC`,
        [institucionId]
      ),
    ]);

    const mapaRolPermisos = new Map<string, { nombre: string; permisos: string[] }>();
    for (const r of rolesRbacRes.rows) {
      mapaRolPermisos.set(r.codigo, { nombre: r.nombre, permisos: r.permisosEfectivos });
    }

    const matrizPropuestaVsEfectiva = MATRIZ_REFERENCIA_CARGOS_FACULTADES.map((item) => {
      const rolReal = mapaRolPermisos.get(item.rolRbacAsociado);
      const alcanceMotor = ALCANCES_MOTOR_EJECUTABLES[item.alcanceModelo];
      return {
        ...item,
        rolRbacExisteEnBd: Boolean(rolReal),
        permisosEfectivosActualesEnRol: rolReal?.permisos ?? [],
        ejecutableEnMotorActual: alcanceMotor.ejecutableEnMotorActual,
        mecanismoEjecucion: alcanceMotor.mecanismoEjecucion,
        dependenciaPendiente: alcanceMotor.dependenciaPendiente,
        notaModelo:
          'Referencia de diseño. Registrar o cambiar un cargo, asignación, responsable o encargatura NO concede permisos automáticamente.',
      };
    });

    const asignacionesConAutorizacionEfectiva: AsignacionEfectivaMatrizDTO[] = asigRes.rows.map((row) => ({
      idAsignacion: row.idAsignacion,
      idUsuario: row.idUsuario,
      nombreCompleto: row.nombreCompleto,
      cargoCodigo: row.cargoCodigo,
      cargoNombre: row.cargoNombre,
      areaCodigo: row.areaCodigo,
      areaNombre: row.areaNombre,
      alcanceArea: 'UNIDAD',
      esResponsableFormal: row.esResponsableFormal,
      esEncargadoTemporal: row.esEncargadoTemporal,
      rolesEfectivos: Array.isArray(row.rolesEfectivos) ? row.rolesEfectivos : [],
      vigenteDesde: row.vigenteDesde.toISOString(),
      vigenteHasta: row.vigenteHasta ? row.vigenteHasta.toISOString() : null,
    }));

    return {
      reglaSegregacion: {
        cargoNoEquivaleARol: true,
        herenciaJerarquicaAutomatica: false,
        concedePermisosAutomaticos: false,
        nota: 'Las facultades efectivas provienen únicamente de sigd_org.usuario_rol / usuario_capacidad y el contexto activo elegido.',
      },
      alcancesMotor: ALCANCES_MOTOR_EJECUTABLES,
      autoridadesValidacionPropuestas: MATRIZ_PROPUESTA_AUTORIDADES_VALIDACION,
      matrizPropuestaVsEfectiva,
      asignacionesConAutorizacionEfectiva,
    };
  }
}
