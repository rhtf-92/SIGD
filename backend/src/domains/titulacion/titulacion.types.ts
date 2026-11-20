export type EstadoEtapaWorkflow =
  | "BLOQUEADA"
  | "EN_CURSO"
  | "OBSERVADA"
  | "COMPLETADA";

export type EstadoTramite =
  | "BORRADOR"
  | "REGISTRADO"
  | "EN_TRAMITE"
  | "EN_REVISION"
  | "OBSERVADO"
  | "SUBSANADO"
  | "APROBADO"
  | "PARA_FIRMA"
  | "RESUELTO"
  | "ANULADO";

export type CodigoProcedimientoAcademico =
  | "PROC-ACA-01"
  | "PROC-ACA-02"
  | "PROC-ACA-03"
  | "PROC-ACA-05"
  | "PROC-ADM-04";

export interface RequisitoEtapa {
  idRequisito: number;
  descripcion: string;
  cumplido: boolean;
  fechaCumplimiento?: string;
}

export interface EtapaFlujoAcademico {
  idEtapa: number;
  orden: number;
  codigo: string;
  nombreEtapa: string;
  unidadOrganica: string;
  rolResponsable: "admin" | "responsable" | "operador";
  plazoSlaDias: number;
  descripcion: string;
  requisitos: RequisitoEtapa[];
  fechaInicio?: string;
  fechaFin?: string;
  observacion?: string;
}

export interface SolicitanteAcademico {
  idPersona: number;
  numeroDocumento: string;
  nombres: string;
  apellidos: string;
  correoElectronico: string;
}

export interface WorkflowAcademico {
  idTramite: number;
  cut: string;
  codigoProcedimiento: CodigoProcedimientoAcademico;
  nombreTramite: string;
  programa: string;
  solicitante: SolicitanteAcademico;
  estado: EstadoTramite;
  etapaActualId: number;
  slaDiasTotales: number;
  fechaRegistro: string;
  fechaLimiteSla: string;
  etapas: EtapaFlujoAcademico[];
  certificado?: {
    hashSha256: string;
    cvd: string;
  };
}

export type TransicionTitulacion =
  | "tomar_revision"
  | "aprobar_etapa"
  | "derivar_etapa"
  | "observar"
  | "subsanar"
  | "reanudar"
  | "firmar"
  | "anular"
  | "marcar_requisito";

export interface TransicionPayload {
  transicion: TransicionTitulacion;
  observacion?: string;
  requisitoId?: number;
  cumplido?: boolean;
}

export interface CrearWorkflowPayload {
  cut?: string;
  codigoProcedimiento: CodigoProcedimientoAcademico;
  nombreTramite: string;
  programa: string;
  solicitante: {
    numeroDocumento: string;
    nombres: string;
    apellidos: string;
    correoElectronico?: string;
  };
  slaDiasTotales?: number;
}

export interface ImportarWorkflowPayload {
  cut: string;
  codigoProcedimiento?: CodigoProcedimientoAcademico;
  programa?: string;
}

/** FSM de 10 estados — contrato ENT-M04-01. */
export const TRANSICIONES_FSM: Record<EstadoTramite, EstadoTramite[]> = {
  BORRADOR: ["REGISTRADO", "ANULADO"],
  REGISTRADO: ["EN_TRAMITE", "ANULADO"],
  EN_TRAMITE: ["EN_REVISION", "ANULADO"],
  EN_REVISION: ["OBSERVADO", "APROBADO", "ANULADO"],
  OBSERVADO: ["SUBSANADO", "ANULADO"],
  SUBSANADO: ["EN_REVISION", "ANULADO"],
  APROBADO: ["EN_TRAMITE", "PARA_FIRMA", "ANULADO"],
  PARA_FIRMA: ["RESUELTO", "ANULADO"],
  RESUELTO: [],
  ANULADO: [],
};
