import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  EstadoEtapaWorkflow,
  EstadoTramite,
  EtapaWorkflowVisual,
  WorkflowAcademico,
} from "../types/workflowAcademico";
import { TRANSICIONES_FSM } from "../types/workflowAcademico";
import {
  useTitulacionBackend,
  type CrearWorkflowPayload,
  type ImportarWorkflowPayload,
  type TransicionTitulacion,
} from "./useTitulacionBackend";

const AHORA = (): string => new Date().toISOString();

/** SHA-256 real (Web Crypto); fallback determinista solo si el entorno no expone crypto.subtle. */
async function generarHashSha256(origen: string): Promise<string> {
  const datos = new TextEncoder().encode(origen);
  if (typeof globalThis.crypto?.subtle === "object") {
    const resumen = await globalThis.crypto.subtle.digest("SHA-256", datos);
    return Array.from(new Uint8Array(resumen))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  let hash = 0;
  for (let indice = 0; indice < origen.length; indice += 1) {
    hash = (hash << 5) - hash + origen.charCodeAt(indice);
    hash |= 0;
  }
  const semilla = (hash >>> 0).toString(16).padStart(8, "0");
  return Array.from({ length: 8 }, () => semilla).join("").slice(0, 64);
}

function derivarEtapasVisuales(
  tramite: WorkflowAcademico,
): EtapaWorkflowVisual[] {
  const posicionActual = tramite.etapas.findIndex(
    (etapa) => etapa.idEtapa === tramite.etapaActualId,
  );

  return tramite.etapas.map((etapa, posicion) => {
    let estadoVisual: EstadoEtapaWorkflow;

    if (tramite.estado === "RESUELTO") {
      estadoVisual = "COMPLETADA";
    } else if (tramite.estado === "ANULADO") {
      estadoVisual = posicion <= posicionActual ? "COMPLETADA" : "BLOQUEADA";
    } else if (posicion === posicionActual) {
      estadoVisual = tramite.estado === "OBSERVADO" ? "OBSERVADA" : "EN_CURSO";
    } else if (posicion < posicionActual) {
      estadoVisual = "COMPLETADA";
    } else {
      estadoVisual = "BLOQUEADA";
    }

    return { ...etapa, estado: estadoVisual };
  });
}

/** Destino de cada transición del contrato REST del propio módulo. */
function estadoDestino(
  transicion: TransicionTitulacion,
  tramite: WorkflowAcademico,
): EstadoTramite {
  switch (transicion) {
    case "tomar_revision":
      return "EN_REVISION";
    case "aprobar_etapa":
      return "APROBADO";
    case "derivar_etapa": {
      const posicion = tramite.etapas.findIndex(
        (etapa) => etapa.idEtapa === tramite.etapaActualId,
      );
      return posicion === tramite.etapas.length - 1
        ? "PARA_FIRMA"
        : "EN_TRAMITE";
    }
    case "observar":
      return "OBSERVADO";
    case "subsanar":
      return "SUBSANADO";
    case "reanudar":
      return "EN_REVISION";
    case "firmar":
      return "RESUELTO";
    case "anular":
      return "ANULADO";
    case "marcar_requisito":
      return tramite.estado;
  }
}

export interface UseWorkflowAcademicoResultado {
  workflow: WorkflowAcademico | null;
  etapas: EtapaWorkflowVisual[];
  estado: EstadoTramite | null;
  errorFsm: string | null;
  requisitosPendientesEtapaActual: string[];
  expedientesDisponibles: WorkflowAcademico[];
  puedeTomar: boolean;
  puedeAprobar: boolean;
  puedeDerivar: boolean;
  puedeObservar: boolean;
  puedeSubsanar: boolean;
  puedeReanudar: boolean;
  puedeFirmar: boolean;
  puedeAnular: boolean;
  /** true cuando el backend respondió el detalle y la FSM remota es la fuente de verdad. */
  conectado: boolean;
  /** true cuando el backend de titulación responde (lista). */
  backendDisponible: boolean;
  cargandoRemoto: boolean;
  cargandoLista: boolean;
  enviandoTransicion: boolean;
  creandoExpediente: boolean;
  importandoExpediente: boolean;
  errorRemoto: unknown;
  errorLista: unknown;
  tomarEnRevision: () => void;
  cargarExpediente: (idTramite: number) => void;
  cargarExpedientePorCut: (cut: string) => Promise<void>;
  crearExpediente: (payload: CrearWorkflowPayload) => Promise<void>;
  importarExpediente: (payload: ImportarWorkflowPayload) => Promise<void>;
  aprobarEtapaActual: () => void;
  derivarEtapaActual: () => void;
  observarEtapaActual: (observacion: string) => void;
  subsanar: () => void;
  reanudarRevision: () => void;
  firmarDocumento: () => Promise<void>;
  anularTramite: () => void;
  marcarRequisito: (
    idEtapa: number,
    idRequisito: number,
    cumplido: boolean,
  ) => void;
}

/** Requisitos sin cumplir de una etapa (actas, certificados, dictámenes). */
export function requisitosPendientesDe(
  tramite: WorkflowAcademico,
  idEtapa: number,
): string[] {
  const etapa = tramite.etapas.find((e) => e.idEtapa === idEtapa);
  if (!etapa) return [];
  return etapa.requisitos.filter((r) => !r.cumplido).map((r) => r.descripcion);
}

export function useWorkflowAcademico(): UseWorkflowAcademicoResultado {
  const [idSeleccionado, setIdSeleccionado] = useState<number | null>(null);
  const [tramiteLocal, setTramiteLocal] = useState<WorkflowAcademico | null>(
    null,
  );
  const [errorFsm, setErrorFsm] = useState<string | null>(null);

  // Espejo sincrónico: evita validar contra un estado capturado en un render
  // anterior cuando se encadenan dos acciones en el mismo tick.
  const tramiteRef = useRef<WorkflowAcademico | null>(tramiteLocal);
  const copiasRef = useRef(new Map<number, WorkflowAcademico>());

  const backend = useTitulacionBackend(idSeleccionado);
  const remoto =
    backend.conectado &&
    backend.workflowRemoto &&
    backend.workflowRemoto.idTramite === idSeleccionado
      ? backend.workflowRemoto
      : null;
  const tramite = remoto ?? tramiteLocal;
  const estado = tramite?.estado ?? null;

  // Sincroniza la copia local con la respuesta del backend para conservar
  // el último estado conocido si la conexión se pierde después.
  useEffect(() => {
    if (!remoto) return;
    tramiteRef.current = remoto;
    copiasRef.current.set(remoto.idTramite, remoto);
    setTramiteLocal(remoto);
  }, [remoto]);

  const etapas = useMemo<EtapaWorkflowVisual[]>(
    () => (tramite ? derivarEtapasVisuales(tramite) : []),
    [tramite],
  );

  const requisitosPendientesEtapaActual = useMemo(
    () =>
      tramite ? requisitosPendientesDe(tramite, tramite.etapaActualId) : [],
    [tramite],
  );

  const transicionValida = useCallback(
    (desde: EstadoTramite, hacia: EstadoTramite): boolean =>
      Boolean(TRANSICIONES_FSM[desde]?.includes(hacia)),
    [],
  );

  const aplicarLocal = useCallback(
    (
      transformar: (actual: WorkflowAcademico) => WorkflowAcademico | null,
      mensaje: string,
    ): boolean => {
      const actual = tramiteRef.current;
      if (!actual) {
        setErrorFsm(mensaje);
        return false;
      }
      const siguiente = transformar(actual);
      if (!siguiente) {
        setErrorFsm(mensaje);
        return false;
      }
      tramiteRef.current = siguiente;
      copiasRef.current.set(siguiente.idTramite, siguiente);
      setTramiteLocal(siguiente);
      setErrorFsm(null);
      return true;
    },
    [],
  );

  const enviar = useCallback(
    (
      transicion: TransicionTitulacion,
      extra: {
        observacion?: string;
        requisitoId?: number;
        cumplido?: boolean;
      } = {},
    ): boolean => {
      if (!tramite || !estado) return false;
      const destino = estadoDestino(transicion, tramite);
      if (
        transicion !== "marcar_requisito" &&
        !transicionValida(estado, destino)
      ) {
        setErrorFsm(`Transición ${estado} → ${destino} no permitida por la FSM.`);
        return false;
      }
      setErrorFsm(null);
      backend.enviarTransicion(
        { transicion, ...extra },
        {
          onError: () =>
            setErrorFsm(
              `El backend rechazó "${transicion}". No se aplicó la transición.`,
            ),
        },
      );
      return true;
    },
    [backend, estado, tramite, transicionValida],
  );

  const cargarExpediente = useCallback((idTramite: number) => {
    setIdSeleccionado(idTramite);
    const copia = copiasRef.current.get(idTramite) ?? null;
    tramiteRef.current = copia;
    setTramiteLocal(copia);
    setErrorFsm(null);
  }, []);

  const cargarExpedientePorCut = useCallback(
    async (cut: string) => {
      const encontrado = await backend.buscarWorkflowPorCut(cut);
      setIdSeleccionado(encontrado.idTramite);
      tramiteRef.current = encontrado;
      copiasRef.current.set(encontrado.idTramite, encontrado);
      setTramiteLocal(encontrado);
      setErrorFsm(null);
    },
    [backend.buscarWorkflowPorCut],
  );

  const crearExpediente = useCallback(
    async (payload: CrearWorkflowPayload) => {
      const creado = await backend.crearExpediente(payload);
      setIdSeleccionado(creado.idTramite);
      tramiteRef.current = creado;
      copiasRef.current.set(creado.idTramite, creado);
      setTramiteLocal(creado);
      setErrorFsm(null);
    },
    [backend],
  );

  const importarExpediente = useCallback(
    async (payload: ImportarWorkflowPayload) => {
      const importado = await backend.importarExpediente(payload);
      setIdSeleccionado(importado.idTramite);
      tramiteRef.current = importado;
      copiasRef.current.set(importado.idTramite, importado);
      setTramiteLocal(importado);
      setErrorFsm(null);
    },
    [backend],
  );

  const tomarEnRevision = useCallback(() => {
    if (remoto) return enviar("tomar_revision");
    return aplicarLocal(
      (actual) =>
        actual.estado === "EN_TRAMITE"
          ? { ...actual, estado: "EN_REVISION" }
          : null,
      "El trámite no está en estado EN_TRAMITE.",
    );
  }, [aplicarLocal, enviar, remoto]);

  const aprobarEtapaActual = useCallback(() => {
    if (remoto) return enviar("aprobar_etapa");
    const actual = tramiteRef.current;
    if (!actual) return false;
    if (!transicionValida(actual.estado, "APROBADO")) {
      setErrorFsm("Solo se puede aprobar en estado EN_REVISION.");
      return false;
    }
    const pendientes = requisitosPendientesDe(actual, actual.etapaActualId);
    if (pendientes.length > 0) {
      setErrorFsm(
        `Bloqueo FSM: la etapa actual exige ${pendientes.length} requisito(s) pendiente(s) antes de aprobar: ${pendientes.join("; ")}.`,
      );
      return false;
    }
    return aplicarLocal(
      (a) => (a.estado === "EN_REVISION" ? { ...a, estado: "APROBADO" } : null),
      "Solo se puede aprobar en estado EN_REVISION.",
    );
  }, [aplicarLocal, enviar, remoto, transicionValida]);

  const derivarEtapaActual = useCallback(() => {
    if (remoto) return enviar("derivar_etapa");
    return aplicarLocal((actual) => {
      if (!transicionValida(actual.estado, "APROBADO")) return null;
      const posicion = actual.etapas.findIndex(
        (etapa) => etapa.idEtapa === actual.etapaActualId,
      );
      if (posicion < 0) return null;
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
    }, "Solo se puede derivar desde el estado APROBADO.");
  }, [aplicarLocal, enviar, remoto, transicionValida]);

  const observarEtapaActual = useCallback(
    (observacion: string) => {
      if (remoto) return enviar("observar", { observacion });
      return aplicarLocal(
        (actual) =>
          actual.estado === "EN_REVISION"
            ? {
                ...actual,
                estado: "OBSERVADO",
                etapas: actual.etapas.map((etapa) =>
                  etapa.idEtapa === actual.etapaActualId
                    ? { ...etapa, observacion }
                    : etapa,
                ),
              }
            : null,
        "Solo se puede observar en estado EN_REVISION.",
      );
    },
    [aplicarLocal, enviar, remoto],
  );

  const subsanar = useCallback(() => {
    if (remoto) return enviar("subsanar");
    return aplicarLocal(
      (actual) =>
        actual.estado === "OBSERVADO"
          ? {
              ...actual,
              estado: "SUBSANADO",
              etapas: actual.etapas.map((etapa) =>
                etapa.idEtapa === actual.etapaActualId
                  ? {
                      ...etapa,
                      requisitos: etapa.requisitos.map((requisito) => ({
                        ...requisito,
                        cumplido: true,
                        fechaCumplimiento:
                          requisito.fechaCumplimiento ?? AHORA(),
                      })),
                    }
                  : etapa,
              ),
            }
          : null,
      "El trámite no se encuentra OBSERVADO.",
    );
  }, [aplicarLocal, enviar, remoto]);

  const reanudarRevision = useCallback(() => {
    if (remoto) return enviar("reanudar");
    return aplicarLocal(
      (actual) =>
        actual.estado === "SUBSANADO"
          ? {
              ...actual,
              estado: "EN_REVISION",
              etapas: actual.etapas.map((etapa) =>
                etapa.idEtapa === actual.etapaActualId
                  ? { ...etapa, observacion: undefined }
                  : etapa,
              ),
            }
          : null,
      "El trámite no se encuentra SUBSANADO.",
    );
  }, [aplicarLocal, enviar, remoto]);

  const firmarDocumento = useCallback(async () => {
    if (remoto) {
      enviar("firmar");
      return;
    }
    const actual = tramiteRef.current;
    if (!actual || !transicionValida(actual.estado, "RESUELTO")) {
      setErrorFsm("El documento no está listo para firma (PARA_FIRMA).");
      return;
    }
    const faltantes = actual.etapas.flatMap((etapa) =>
      etapa.requisitos
        .filter((requisito) => !requisito.cumplido)
        .map((requisito) => `${etapa.nombreEtapa}: ${requisito.descripcion}`),
    );
    if (faltantes.length > 0) {
      setErrorFsm(
        `Bloqueo FSM: no se puede firmar. Faltan ${faltantes.length} requisito(s): ${faltantes.slice(0, 3).join("; ")}${faltantes.length > 3 ? "…" : ""}`,
      );
      return;
    }
    const hash = await generarHashSha256(
      `${actual.idTramite}-${actual.cut}-${AHORA()}`,
    );
    const cvd = `CVD-2026-TIT-${String(actual.idTramite).padStart(6, "0")}-${hash.slice(0, 4).toUpperCase()}`;
    aplicarLocal((a) => {
      if (!transicionValida(a.estado, "RESUELTO")) return null;
      const posicion = a.etapas.findIndex(
        (etapa) => etapa.idEtapa === a.etapaActualId,
      );
      return {
        ...a,
        estado: "RESUELTO",
        certificado: { hashSha256: hash, cvd },
        etapas: a.etapas.map((etapa, indice) =>
          indice === posicion ? { ...etapa, fechaFin: AHORA() } : etapa,
        ),
      };
    }, "El documento no está listo para firma (PARA_FIRMA).");
  }, [aplicarLocal, enviar, remoto, transicionValida]);

  const anularTramite = useCallback(() => {
    if (remoto) return enviar("anular");
    return aplicarLocal(
      (actual) =>
        transicionValida(actual.estado, "ANULADO")
          ? { ...actual, estado: "ANULADO" }
          : null,
      "Transición a ANULADO no permitida desde este estado.",
    );
  }, [aplicarLocal, enviar, remoto, transicionValida]);

  const marcarRequisito = useCallback(
    (idEtapa: number, idRequisito: number, cumplido: boolean) => {
      if (remoto) {
        enviar("marcar_requisito", { requisitoId: idRequisito, cumplido });
        return;
      }
      aplicarLocal(
        (actual) => ({
          ...actual,
          etapas: actual.etapas.map((etapa) =>
            etapa.idEtapa === idEtapa
              ? {
                  ...etapa,
                  requisitos: etapa.requisitos.map((requisito) =>
                    requisito.idRequisito === idRequisito
                      ? {
                          ...requisito,
                          cumplido,
                          fechaCumplimiento: cumplido ? AHORA() : undefined,
                        }
                      : requisito,
                  ),
                }
              : etapa,
          ),
        }),
        "No se pudo actualizar el requisito.",
      );
    },
    [aplicarLocal, enviar, remoto],
  );

  return {
    workflow: tramite,
    etapas,
    estado,
    errorFsm,
    requisitosPendientesEtapaActual,
    expedientesDisponibles: backend.backendDisponible ? backend.workflowsRemotos : [],
    puedeTomar:
      estado === "EN_TRAMITE" && transicionValida(estado, "EN_REVISION"),
    puedeAprobar:
      estado === "EN_REVISION" &&
      requisitosPendientesEtapaActual.length === 0,
    puedeDerivar: estado === "APROBADO",
    puedeObservar: estado === "EN_REVISION",
    puedeSubsanar: estado === "OBSERVADO",
    puedeReanudar: estado === "SUBSANADO",
    puedeFirmar: estado === "PARA_FIRMA",
    puedeAnular: estado ? transicionValida(estado, "ANULADO") : false,
    conectado: Boolean(remoto),
    backendDisponible: backend.backendDisponible,
    cargandoRemoto: backend.cargandoRemoto,
    cargandoLista: backend.cargandoLista,
    enviandoTransicion: backend.enviandoTransicion,
    creandoExpediente: backend.creandoExpediente,
    importandoExpediente: backend.importandoExpediente,
    errorRemoto: backend.errorRemoto,
    errorLista: backend.errorLista,
    tomarEnRevision,
    cargarExpediente,
    cargarExpedientePorCut,
    crearExpediente,
    importarExpediente,
    aprobarEtapaActual,
    derivarEtapaActual,
    observarEtapaActual,
    subsanar,
    reanudarRevision,
    firmarDocumento,
    anularTramite,
    marcarRequisito,
  };
}
