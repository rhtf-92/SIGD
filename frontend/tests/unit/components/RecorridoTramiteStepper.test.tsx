import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RecorridoTramiteStepper } from "../../../src/components/expedientes/RecorridoTramiteStepper";
import { montoEnLetras, formatearSoles } from "../../../src/utils/monedaUtils";
import type { RecorridoInstitucionalDto } from "../../../src/pages/expedientes/rutadoc/rutadoc.service";

const MOCK_WORKFLOW_4_PASOS: RecorridoInstitucionalDto = {
  modo: "WORKFLOW_INSTANCIA_ACTIVA",
  fuenteDefinicion: "WF_TEST_4",
  procedimientoNombre: "Certificado de Estudios Modulares",
  estadoActualExpediente: "EN_REVISION",
  resultadoDesfavorable: false,
  motivoResultadoDesfavorable: null,
  pasoActual: 3,
  totalPasosDefinidos: 4,
  totalEtapasCompletadas: 2,
  rutaPrevistaDistintaDeHistorial: false,
  etapas: [
    {
      orden: 1,
      clave: "RECEPCION_DOCUMENTAL_MESA_PARTES",
      titulo: "Recepción Documental",
      descripcion: "Ingreso validado en Mesa de Partes.",
      unidadResponsableNombre: "Mesa de Partes",
      unidadResponsableCodigo: "MP",
      responsableAsignadoNombre: null,
      estadoVisual: "COMPLETADO",
      evidenciaPersistida: true,
      fechaEvidencia: "2026-11-20T10:00:00.000Z",
      eventoRelacionado: "RADICACION",
      esPasoResolutivo: false,
      esPasoFinal: false,
    },
    {
      orden: 2,
      clave: "VALIDACION_PAGO_TESORERIA",
      titulo: "Validación de Pago",
      descripcion: "Pago confirmado en Tesorería.",
      unidadResponsableNombre: "Tesorería",
      unidadResponsableCodigo: "TES",
      responsableAsignadoNombre: null,
      estadoVisual: "COMPLETADO",
      evidenciaPersistida: true,
      fechaEvidencia: "2026-11-20T11:30:00.000Z",
      eventoRelacionado: "CONFIRMADO",
      esPasoResolutivo: false,
      esPasoFinal: false,
    },
    {
      orden: 3,
      clave: "ATENCION_TECNICA_AREA",
      titulo: "Evaluación Técnica",
      descripcion: "Revisión técnica por especialista.",
      unidadResponsableNombre: "Secretaría Académica",
      unidadResponsableCodigo: "SA",
      responsableAsignadoNombre: "Especialista Asignado Interno",
      estadoVisual: "ACTUAL",
      evidenciaPersistida: false,
      fechaEvidencia: null,
      eventoRelacionado: null,
      esPasoResolutivo: false,
      esPasoFinal: false,
    },
    {
      orden: 4,
      clave: "ENTREGA_NOTIFICACION_FINAL",
      titulo: "Notificación Final",
      descripcion: "Entrega formal.",
      unidadResponsableNombre: "Mesa de Partes",
      unidadResponsableCodigo: "MP",
      responsableAsignadoNombre: null,
      estadoVisual: "PENDIENTE",
      evidenciaPersistida: false,
      fechaEvidencia: null,
      eventoRelacionado: null,
      esPasoResolutivo: false,
      esPasoFinal: true,
    },
  ],
  historialEjecutadoResumen: [],
};

describe("RecorridoTramiteStepper & monedaUtils (B_GERIC)", () => {
  it("1. Renderiza el número dinámico real de etapas (4) sin imponer 6 y oculta responsable interno en modo público", () => {
    const { rerender } = render(
      <RecorridoTramiteStepper recorrido={MOCK_WORKFLOW_4_PASOS} modoPublico={false} />,
    );

    expect(screen.getByTestId("recorrido-institucional-stepper")).toHaveAttribute(
      "data-modo",
      "WORKFLOW_INSTANCIA_ACTIVA",
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("2 de 4 completadas")).toBeInTheDocument();
    expect(screen.getByText("1 iniciada en curso · 1 pendiente")).toBeInTheDocument();
    expect(screen.getByText("Especialista Asignado Interno")).toBeInTheDocument();

    rerender(<RecorridoTramiteStepper recorrido={MOCK_WORKFLOW_4_PASOS} modoPublico={true} />);
    expect(screen.queryByText("Especialista Asignado Interno")).not.toBeInTheDocument();
    expect(screen.queryByText("WF_TEST_4")).not.toBeInTheDocument();
  });

  it("2. En RUTA_PREVISTA_SIN_INICIO separa explícitamente la ruta TUPA prevista del historial ejecutado", () => {
    const previsto: RecorridoInstitucionalDto = {
      ...MOCK_WORKFLOW_4_PASOS,
      modo: "RUTA_PREVISTA_SIN_INICIO",
      totalEtapasCompletadas: 0,
      rutaPrevistaDistintaDeHistorial: true,
      etapas: MOCK_WORKFLOW_4_PASOS.etapas.map((e, i) => ({
        ...e,
        estadoVisual: i === 0 ? "ACTUAL" : "PREVISTA",
        evidenciaPersistida: i === 0,
      })),
      historialEjecutadoResumen: [
        {
          fechaHora: "2026-11-21T09:00:00.000Z",
          evento: "RECEPCION",
          estadoNuevo: "EN_REVISION",
          areaNombre: "Mesa de Partes",
        },
      ],
    };

    render(<RecorridoTramiteStepper recorrido={previsto} />);
    expect(screen.getByText("0 completadas · 4 etapas previstas")).toBeInTheDocument();
    expect(
      screen.getByText(/Separación entre ruta TUPA prevista y actuaciones ejecutadas/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Historial realmente ejecutado \(1\)/i)).toBeInTheDocument();
    expect(screen.getAllByText("Ruta prevista")).toHaveLength(3);
  });

  it("3. En ESTADO_INICIAL_SIN_MOVIMIENTOS muestra solo 1 etapa real sin fabricar pasos intermedios", () => {
    const inicial: RecorridoInstitucionalDto = {
      modo: "ESTADO_INICIAL_SIN_MOVIMIENTOS",
      fuenteDefinicion: null,
      procedimientoNombre: null,
      estadoActualExpediente: "EN_REVISION",
      resultadoDesfavorable: false,
      motivoResultadoDesfavorable: null,
      pasoActual: 1,
      totalPasosDefinidos: 1,
      totalEtapasCompletadas: 0,
      rutaPrevistaDistintaDeHistorial: false,
      etapas: [
        {
          orden: 1,
          clave: "ESTADO_EN_REVISION",
          titulo: "Situación actual registrada: EN REVISION",
          descripcion: "Expediente radicado sin movimientos adicionales.",
          unidadResponsableNombre: "Subdirección Académica",
          unidadResponsableCodigo: "SDA",
          responsableAsignadoNombre: null,
          estadoVisual: "ACTUAL",
          evidenciaPersistida: true,
          fechaEvidencia: "2026-11-21T08:00:00.000Z",
          eventoRelacionado: "RADICACION",
          esPasoResolutivo: false,
          esPasoFinal: false,
        },
      ],
      historialEjecutadoResumen: [],
    };

    render(<RecorridoTramiteStepper recorrido={inicial} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("Sin circuito de etapas · 1 registro inicial")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(
      screen.getByText(/se muestra únicamente su estado persistido actual sin suponer etapas intermedias/i),
    ).toBeInTheDocument();
  });

  it("4. Muestra alerta de resultado desfavorable y estado OBSERVADO según evidencia", () => {
    const desfavorable: RecorridoInstitucionalDto = {
      ...MOCK_WORKFLOW_4_PASOS,
      modo: "HISTORIAL_MOVIMIENTOS_RUTADOC",
      resultadoDesfavorable: true,
      motivoResultadoDesfavorable: "Inasistencia registrada al examen de suficiencia.",
      etapas: [
        { ...MOCK_WORKFLOW_4_PASOS.etapas[0], estadoVisual: "OBSERVADO" },
        { ...MOCK_WORKFLOW_4_PASOS.etapas[1], estadoVisual: "DESFAVORABLE" },
      ],
      totalPasosDefinidos: 2,
      totalEtapasCompletadas: 0,
    };

    render(<RecorridoTramiteStepper recorrido={desfavorable} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Inasistencia registrada al examen de suficiencia.",
    );
    expect(screen.getByText("Observada")).toBeInTheDocument();
    expect(screen.getByText("Desfavorable")).toBeInTheDocument();
  });

  it("5. montoEnLetras y formatearSoles formatean importes correctamente", () => {
    expect(montoEnLetras(35, "PEN")).toBe("TREINTA Y CINCO CON 00/100 SOLES");
    expect(montoEnLetras(120.5, "PEN")).toBe("CIENTO VEINTE CON 50/100 SOLES");
    expect(montoEnLetras(0, "PEN")).toBe("CERO CON 00/100 SOLES");
    expect(formatearSoles(35)).toBe("S/ 35.00");
  });
});
