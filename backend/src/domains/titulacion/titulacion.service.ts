import crypto from "node:crypto";
import type { Pool } from "pg";

import {
  ConflictError,
  NotFoundError,
} from "../../shared/domain/errors/index.js";
import {
  guardarWorkflow,
  listarWorkflows,
  obtenerWorkflow,
  obtenerWorkflowPorCut,
  siguienteIdTramite,
} from "./titulacion.store.js";
import {
  TRANSICIONES_FSM,
  type CodigoProcedimientoAcademico,
  type CrearWorkflowPayload,
  type EstadoTramite,
  type EtapaFlujoAcademico,
  type ImportarWorkflowPayload,
  type RequisitoEtapa,
  type SolicitanteAcademico,
  type TransicionPayload,
  type WorkflowAcademico,
} from "./titulacion.types.js";

const AHORA = (): string => new Date().toISOString();

function transicionValida(desde: EstadoTramite, hacia: EstadoTramite): boolean {
  return Boolean(TRANSICIONES_FSM[desde]?.includes(hacia));
}

function requisitosPendientesDe(
  tramite: WorkflowAcademico,
  idEtapa: number,
): string[] {
  const etapa = tramite.etapas.find((item) => item.idEtapa === idEtapa);
  if (!etapa) return [];
  return etapa.requisitos
    .filter((requisito) => !requisito.cumplido)
    .map((requisito) => requisito.descripcion);
}

function posicionActual(tramite: WorkflowAcademico): number {
  return tramite.etapas.findIndex(
    (etapa) => etapa.idEtapa === tramite.etapaActualId,
  );
}

function hashSha256(origen: string): string {
  return crypto.createHash("sha256").update(origen).digest("hex");
}

function sumarDiasHabilesAproximados(fechaIso: string, diasHabiles: number): string {
  const fecha = new Date(fechaIso);
  const diasCalendario = Math.max(1, Math.ceil(diasHabiles * 7 / 5));
  fecha.setDate(fecha.getDate() + diasCalendario);
  return fecha.toISOString();
}

function req(id: number, descripcion: string): RequisitoEtapa {
  return { idRequisito: id, descripcion, cumplido: false };
}

function plantillaEtapas(codigoProcedimiento: CodigoProcedimientoAcademico): EtapaFlujoAcademico[] {
  const esTitulacion = codigoProcedimiento === "PROC-ACA-01" || codigoProcedimiento === "PROC-ACA-02";
  return [
    {
      idEtapa: 1,
      orden: 1,
      codigo: "ET-01",
      nombreEtapa: "Expedito",
      unidadOrganica: "Secretaría Académica",
      rolResponsable: "responsable",
      plazoSlaDias: 5,
      descripcion: "Verificación documentaria inicial y conformidad del expediente.",
      requisitos: [
        req(101, "Solicitud dirigida a Dirección General"),
        req(102, "Documento de identidad vigente"),
        req(103, esTitulacion ? "Constancia de egresado o récord académico" : "Documento sustentatorio del trámite"),
      ],
    },
    {
      idEtapa: 2,
      orden: 2,
      codigo: "ET-02",
      nombreEtapa: "Prácticas Preprofesionales (EFSRT)",
      unidadOrganica: "Coordinación Académica",
      rolResponsable: "responsable",
      plazoSlaDias: 5,
      descripcion: "Validación de experiencia formativa en situaciones reales de trabajo.",
      requisitos: [
        req(201, "Informe o constancia de EFSRT"),
        req(202, "Certificados/modulares que acrediten competencias"),
      ],
    },
    {
      idEtapa: 3,
      orden: 3,
      codigo: "ET-03",
      nombreEtapa: "Jurado y Sustentación",
      unidadOrganica: "Jefatura de Unidad Académica",
      rolResponsable: "responsable",
      plazoSlaDias: 7,
      descripcion: "Designación de jurado, acto de sustentación y acta de resultados.",
      requisitos: [
        req(301, "Designación de jurado"),
        req(302, "Acta de sustentación/evaluación"),
        req(303, "Informe o dictamen favorable"),
      ],
    },
    {
      idEtapa: 4,
      orden: 4,
      codigo: "ET-04",
      nombreEtapa: "Emisión de Resolución",
      unidadOrganica: "Dirección General",
      rolResponsable: "admin",
      plazoSlaDias: 5,
      descripcion: "Proyección, revisión y emisión del acto resolutivo.",
      requisitos: [
        req(401, "Proyecto de resolución/directoral"),
        req(402, "Visto bueno de la unidad competente"),
      ],
    },
    {
      idEtapa: 5,
      orden: 5,
      codigo: "ET-05",
      nombreEtapa: "Registro MinEdu",
      unidadOrganica: "Secretaría Académica",
      rolResponsable: "operador",
      plazoSlaDias: 8,
      descripcion: "Registro y emisión del documento final para validez oficial.",
      requisitos: [
        req(501, "Resolución emitida y firmada"),
        req(502, "Datos listos para registro oficial"),
      ],
    },
  ];
}

function nombreTramitePorDefecto(codigo: CodigoProcedimientoAcademico): string {
  switch (codigo) {
    case "PROC-ACA-01":
      return "Titulación de Egresado";
    case "PROC-ACA-02":
      return "Obtención de Grado Académico";
    case "PROC-ACA-03":
      return "Convalidación de Estudios";
    case "PROC-ACA-05":
      return "Certificación de Estudios";
    case "PROC-ADM-04":
      return "Trámite Académico-Administrativo";
    default:
      return "Trámite Académico";
  }
}

function normalizarSolicitante(datos: CrearWorkflowPayload["solicitante"]): SolicitanteAcademico {
  return {
    idPersona: 0,
    numeroDocumento: datos.numeroDocumento.trim(),
    nombres: datos.nombres.trim(),
    apellidos: datos.apellidos.trim(),
    correoElectronico: (datos.correoElectronico ?? "").trim(),
  };
}

export function listarWorkflowsServicio(): WorkflowAcademico[] {
  return listarWorkflows();
}

export function obtenerWorkflowServicio(
  idTramite: number,
): WorkflowAcademico | null {
  return obtenerWorkflow(idTramite);
}

export function obtenerWorkflowPorCutServicio(
  cut: string,
): WorkflowAcademico | null {
  return obtenerWorkflowPorCut(cut);
}

export function crearWorkflowServicio(payload: CrearWorkflowPayload): WorkflowAcademico {
  const idTramite = siguienteIdTramite();
  const fechaRegistro = AHORA();
  const slaDiasTotales = payload.slaDiasTotales ?? 30;
  const etapas = plantillaEtapas(payload.codigoProcedimiento).map((etapa, indice) =>
    indice === 0 ? { ...etapa, fechaInicio: fechaRegistro } : etapa,
  );
  const workflow: WorkflowAcademico = {
    idTramite,
    cut: payload.cut?.trim() || `EXP-2026-${String(idTramite).padStart(6, "0")}`,
    codigoProcedimiento: payload.codigoProcedimiento,
    nombreTramite: payload.nombreTramite?.trim() || nombreTramitePorDefecto(payload.codigoProcedimiento),
    programa: payload.programa.trim(),
    solicitante: normalizarSolicitante(payload.solicitante),
    estado: "EN_TRAMITE",
    etapaActualId: etapas[0].idEtapa,
    slaDiasTotales,
    fechaRegistro,
    fechaLimiteSla: sumarDiasHabilesAproximados(fechaRegistro, slaDiasTotales),
    etapas,
  };
  return guardarWorkflow(workflow);
}

interface FilaExpedienteDb {
  expediente_id: string;
  codigo_expediente: string;
  dni_solicitante: string | null;
  fecha_radicacion: Date | string;
  fecha_limite: Date | string | null;
  asunto: string | null;
  nombre_solicitante: string | null;
  correo_notificacion: string | null;
  nombres: string | null;
  apellidos: string | null;
  nombre_completo: string | null;
  id_documento: string | null;
  correo_persona: string | null;
  tipo_tramite_codigo: string | null;
  tipo_tramite_denominacion: string | null;
}

function inferirProcedimiento(
  codigoTupa: string | null,
  denominacion: string | null,
  preferido?: CodigoProcedimientoAcademico,
): CodigoProcedimientoAcademico {
  if (preferido) return preferido;
  const texto = `${codigoTupa ?? ""} ${denominacion ?? ""}`.toLowerCase();
  if (texto.includes("convalid")) return "PROC-ACA-03";
  if (texto.includes("certific")) return "PROC-ACA-05";
  if (texto.includes("grado")) return "PROC-ACA-02";
  if (texto.includes("título") || texto.includes("titulo")) return "PROC-ACA-01";
  return "PROC-ACA-01";
}

export async function importarWorkflowDesdeExpediente(
  pool: Pool | undefined,
  payload: ImportarWorkflowPayload,
): Promise<WorkflowAcademico> {
  const cut = payload.cut.trim().toUpperCase();
  if (!cut) {
    throw new ConflictError({ detail: "Debe indicar el CUT del expediente." });
  }

  // Si ya existe un workflow con el mismo CUT, devolverlo (idempotente para buscador).
  const existente = listarWorkflows().find(
    (w) => w.cut.trim().toUpperCase() === cut,
  );
  if (existente) return existente;

  if (!pool) {
    throw new ConflictError({
      detail:
        "No hay conexión a base de datos disponible para importar el expediente.",
    });
  }

  const query = `
    SELECT e.expediente_id::text AS expediente_id,
           e.codigo_expediente,
           e.dni_solicitante,
           e.fecha_radicacion,
           e.fecha_limite,
           COALESCE(e.asunto, t.asunto, de.asunto, '') AS asunto,
           e.nombre_solicitante,
           e.correo_notificacion,
           pn.nombres,
           pn.apellidos,
           pn.nombre_completo,
           COALESCE(e.dni_solicitante, p.id_documento) AS id_documento,
           pn.correo AS correo_persona,
           tt.codigo AS tipo_tramite_codigo,
           tt.denominacion AS tipo_tramite_denominacion
      FROM sigd_tra.expediente e
      LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
      LEFT JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
      LEFT JOIN sigd_doc.expediente de ON de.expediente_id = e.expediente_id
      LEFT JOIN sigd_doc.tipo_tramite_tupa tt
             ON tt.tipo_tramite_id = COALESCE(e.id_tipo_tramite_tupa, de.tipo_tramite_id)
     WHERE UPPER(e.codigo_expediente) = $1
     LIMIT 1`;

  let fila: FilaExpedienteDb | undefined;
  try {
    const resultado = await pool.query<FilaExpedienteDb>(query, [cut]);
    fila = resultado.rows[0];
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : "error desconocido";
    throw new ConflictError({
      detail: `No fue posible consultar el expediente en la base de datos: ${mensaje}`,
    });
  }

  if (!fila) {
    throw new NotFoundError({
      detail: `No se encontró el expediente con CUT ${cut} en el sistema.`,
    });
  }

  const codigoProcedimiento = inferirProcedimiento(
    fila.tipo_tramite_codigo,
    fila.tipo_tramite_denominacion,
    payload.codigoProcedimiento,
  );

  const nombreCompleto = (fila.nombre_completo ?? fila.nombre_solicitante ?? "").trim();
  let nombres = (fila.nombres ?? "").trim();
  let apellidos = (fila.apellidos ?? "").trim();
  if ((!nombres || !apellidos) && nombreCompleto) {
    const partes = nombreCompleto.split(/\s+/);
    if (partes.length >= 2) {
      nombres = nombres || partes.slice(0, Math.ceil(partes.length / 2)).join(" ");
      apellidos = apellidos || partes.slice(Math.ceil(partes.length / 2)).join(" ");
    } else {
      nombres = nombres || nombreCompleto;
      apellidos = apellidos || "-";
    }
  }
  if (!nombres) nombres = "Solicitante";
  if (!apellidos) apellidos = "No registrado";

  const fechaRegistro = fila.fecha_radicacion
    ? new Date(fila.fecha_radicacion).toISOString()
    : AHORA();
  const slaDiasTotales = 30;
  const etapas = plantillaEtapas(codigoProcedimiento).map((etapa, indice) =>
    indice === 0 ? { ...etapa, fechaInicio: fechaRegistro } : etapa,
  );

  const workflow: WorkflowAcademico = {
    idTramite: siguienteIdTramite(),
    cut: fila.codigo_expediente,
    codigoProcedimiento,
    nombreTramite:
      (fila.asunto ?? "").trim() ||
      fila.tipo_tramite_denominacion?.trim() ||
      nombreTramitePorDefecto(codigoProcedimiento),
    programa: payload.programa?.trim() || "Programa no especificado",
    solicitante: {
      idPersona: 0,
      numeroDocumento: (fila.id_documento ?? fila.dni_solicitante ?? "").trim(),
      nombres,
      apellidos,
      correoElectronico: (fila.correo_persona ?? fila.correo_notificacion ?? "").trim(),
    },
    estado: "EN_TRAMITE",
    etapaActualId: etapas[0].idEtapa,
    slaDiasTotales,
    fechaRegistro,
    fechaLimiteSla:
      fila.fecha_limite
        ? new Date(fila.fecha_limite).toISOString()
        : sumarDiasHabilesAproximados(fechaRegistro, slaDiasTotales),
    etapas,
  };

  return guardarWorkflow(workflow);
}

export function aplicarTransicion(
  idTramite: number,
  payload: TransicionPayload,
): WorkflowAcademico {
  const actual = obtenerWorkflow(idTramite);
  if (!actual) {
    throw new NotFoundError({
      detail: `Expediente académico ${idTramite} no encontrado.`,
    });
  }

  const siguiente = aplicar(actual, payload);
  return guardarWorkflow(siguiente);
}

function aplicar(
  actual: WorkflowAcademico,
  payload: TransicionPayload,
): WorkflowAcademico {
  switch (payload.transicion) {
    case "tomar_revision": {
      if (!transicionValida(actual.estado, "EN_REVISION")) {
        throw new ConflictError({
          detail: "El trámite no está en estado EN_TRAMITE.",
        });
      }
      return { ...actual, estado: "EN_REVISION" };
    }

    case "aprobar_etapa": {
      if (!transicionValida(actual.estado, "APROBADO")) {
        throw new ConflictError({
          detail: "Solo se puede aprobar en estado EN_REVISION.",
        });
      }
      const pendientes = requisitosPendientesDe(actual, actual.etapaActualId);
      if (pendientes.length > 0) {
        throw new ConflictError({
          detail: `Bloqueo FSM: la etapa actual exige ${pendientes.length} requisito(s) pendiente(s): ${pendientes.join("; ")}.`,
        });
      }
      return { ...actual, estado: "APROBADO" };
    }

    case "derivar_etapa": {
      if (!transicionValida(actual.estado, "APROBADO")) {
        throw new ConflictError({
          detail: "Solo se puede derivar desde el estado APROBADO.",
        });
      }
      const posicion = posicionActual(actual);
      if (posicion < 0) {
        throw new ConflictError({ detail: "Etapa actual no encontrada." });
      }
      const esUltima = posicion === actual.etapas.length - 1;
      const conFechaFin = actual.etapas.map((etapa, indice) =>
        indice === posicion ? { ...etapa, fechaFin: AHORA() } : etapa,
      );
      if (esUltima) {
        return { ...actual, etapas: conFechaFin, estado: "PARA_FIRMA" };
      }
      const siguienteEtapa = actual.etapas[posicion + 1];
      return {
        ...actual,
        etapas: conFechaFin.map((etapa) =>
          etapa.idEtapa === siguienteEtapa.idEtapa
            ? { ...etapa, fechaInicio: AHORA() }
            : etapa,
        ),
        etapaActualId: siguienteEtapa.idEtapa,
        estado: "EN_TRAMITE",
      };
    }

    case "observar": {
      if (!transicionValida(actual.estado, "OBSERVADO")) {
        throw new ConflictError({
          detail: "Solo se puede observar en estado EN_REVISION.",
        });
      }
      const observacion = payload.observacion ?? "Omisión formal detectada.";
      return {
        ...actual,
        estado: "OBSERVADO",
        etapas: actual.etapas.map((etapa) =>
          etapa.idEtapa === actual.etapaActualId
            ? { ...etapa, observacion }
            : etapa,
        ),
      };
    }

    case "subsanar": {
      if (!transicionValida(actual.estado, "SUBSANADO")) {
        throw new ConflictError({
          detail: "El trámite no se encuentra OBSERVADO.",
        });
      }
      return {
        ...actual,
        estado: "SUBSANADO",
        etapas: actual.etapas.map((etapa) =>
          etapa.idEtapa === actual.etapaActualId
            ? {
                ...etapa,
                requisitos: etapa.requisitos.map((requisito) => ({
                  ...requisito,
                  cumplido: true,
                  fechaCumplimiento: requisito.fechaCumplimiento ?? AHORA(),
                })),
              }
            : etapa,
        ),
      };
    }

    case "reanudar": {
      if (!transicionValida(actual.estado, "EN_REVISION")) {
        throw new ConflictError({
          detail: "El trámite no se encuentra SUBSANADO.",
        });
      }
      return {
        ...actual,
        estado: "EN_REVISION",
        etapas: actual.etapas.map((etapa) =>
          etapa.idEtapa === actual.etapaActualId
            ? { ...etapa, observacion: undefined }
            : etapa,
        ),
      };
    }

    case "firmar": {
      if (!transicionValida(actual.estado, "RESUELTO")) {
        throw new ConflictError({
          detail: "El documento no está listo para firma (PARA_FIRMA).",
        });
      }
      const faltantes = actual.etapas.flatMap((etapa) =>
        etapa.requisitos
          .filter((requisito) => !requisito.cumplido)
          .map(
            (requisito) => `${etapa.nombreEtapa}: ${requisito.descripcion}`,
          ),
      );
      if (faltantes.length > 0) {
        throw new ConflictError({
          detail: `No se puede firmar: faltan ${faltantes.length} requisito(s).`,
        });
      }
      const hash = hashSha256(`${actual.idTramite}-${actual.cut}-${AHORA()}`);
      const cvd = `CVD-2026-TIT-${String(actual.idTramite).padStart(6, "0")}-${hash.slice(0, 4).toUpperCase()}`;
      const posicion = posicionActual(actual);
      return {
        ...actual,
        estado: "RESUELTO",
        certificado: { hashSha256: hash, cvd },
        etapas: actual.etapas.map((etapa, indice) =>
          indice === posicion ? { ...etapa, fechaFin: AHORA() } : etapa,
        ),
      };
    }

    case "anular": {
      if (!transicionValida(actual.estado, "ANULADO")) {
        throw new ConflictError({
          detail: "Transición a ANULADO no permitida desde este estado.",
        });
      }
      return { ...actual, estado: "ANULADO" };
    }

    case "marcar_requisito": {
      const { requisitoId, cumplido } = payload;
      if (typeof requisitoId !== "number") {
        throw new ConflictError({ detail: "requisitoId es obligatorio." });
      }
      return {
        ...actual,
        etapas: actual.etapas.map((etapa) => ({
          ...etapa,
          requisitos: etapa.requisitos.map((requisito) =>
            requisito.idRequisito === requisitoId
              ? {
                  ...requisito,
                  cumplido: Boolean(cumplido),
                  fechaCumplimiento: cumplido ? AHORA() : undefined,
                }
              : requisito,
          ),
        })),
      };
    }

    default:
      throw new ConflictError({ detail: "Transición no reconocida." });
  }
}