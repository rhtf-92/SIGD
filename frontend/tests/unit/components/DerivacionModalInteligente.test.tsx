import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import DerivacionModal from "../../../src/components/expedientes/DerivacionModal";
import {
  crearAccionPrueba,
  expediente,
  unidades,
} from "../../fixtures/expedientesFixtures";
import type {
  ResultadoDerivacion,
  SolicitudDerivacion,
} from "../../../src/types/expedienteActions";
import type { ContextoDerivacionInteligenteDto } from "../../../src/services/derivacionInteligente.service";

vi.mock("../../../src/services/derivacionInteligente.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/services/derivacionInteligente.service")>();
  return {
    ...actual,
    descargarVistaPreviaProveidoPdf: vi.fn(async () => new Blob(["%PDF-1.4"], { type: "application/pdf" })),
    abrirBlobPdfEnNuevaPestana: vi.fn(),
  };
});

const contextoPilotMock: ContextoDerivacionInteligenteDto = {
  expediente: {
    expediente_id: expediente.id,
    cut: expediente.codigo,
    asunto: "Certificado de Estudios Superiores (6 Semestres) - DSI",
    estado_actual: "EN_CALIFICACION",
    area_actual_id: expediente.unidadOrigenId!,
    area_actual_codigo: "MP",
    area_actual_nombre: "Mesa de Partes",
  },
  procedimiento_tupa: {
    vinculado: true,
    codigo: "p4-fila-06",
    nombre: "Certificado de Estudios Superiores (6 Semestres)",
    unidad_responsable_id: "destino-prueba",
    unidad_responsable_codigo: "SEC_ACAD",
    unidad_responsable_nombre: "Secretaría Académica",
    unidad_resolutiva_id: "dir-1",
    unidad_resolutiva_codigo: "DIR",
    unidad_resolutiva_nombre: "Dirección General",
  },
  remitente: {
    usuarioId: "11111111-1111-4111-8111-111111111010",
    usuario: "mesa_partes_lab",
    nombreCompleto: "Operador Mesa de Partes [LABORATORIO]",
    rolCodigo: "MESA_PARTES",
    rolNombre: "MESA_PARTES",
    cargoCodigo: "LAB_OP_MPV",
    cargoNombre: "[LABORATORIO] Operador de Mesa de Partes",
    areaId: expediente.unidadOrigenId!,
    areaCodigo: "MP",
    areaNombre: "Mesa de Partes",
    siglaEmisor: "MP",
  },
  destino_sugerido: {
    areaId: "destino-prueba",
    areaCodigo: "SEC_ACAD",
    areaNombre: "Secretaría Académica",
    destinatarioNombre: "Secretario Académico [LABORATORIO]",
    destinatarioCargo: "[LABORATORIO] Secretario Académico",
  },
  documentos_vinculados: [
    {
      documentoAdjuntoId: "adj-1",
      nombreArchivo: "solicitud-certificado-dsi.pdf",
      tipoDocumental: "Solicitud de Trámite",
      folios: "F. 0001 - F. 0002",
      sha256: "a".repeat(64),
      creadoEn: "2026-12-03T10:00:00Z",
    },
  ],
  borrador_proveido: {
    tipo_documental_codigo: "PROV",
    plantilla_codigo: "PROVEIDO_A4_V1",
    numero_documento: null,
    estado_correlativo: "SIN_ASIGNAR_EN_BORRADOR",
    asunto_sugerido: "Remite EXP-2026-000040 — Certificado de Estudios Superiores (6 Semestres)",
    instruccion_sugerida: "Remítase a Secretaría Académica para verificación académica.",
    estado_recepcion: "BORRADOR_VISTA_PREVIA",
  },
  derivacion_entrante: null,
  solo_lectura_auditoria: false,
  puede_emitir_y_derivar: true,
};

describe("DerivacionModal — Derivación Documental Inteligente (Fase 1)", () => {
  it("autocompleta remitente/destino/asunto, muestra vista previa sin correlativo y envía emisión automática con idempotencia", async () => {
    const user = userEvent.setup();
    const ejecutar = vi.fn(async () => true);
    const svc = await import("../../../src/services/derivacionInteligente.service");

    render(
      <DerivacionModal
        open
        onClose={vi.fn()}
        expediente={expediente}
        unidades={{ estado: "listo", datos: unidades }}
        contextoInteligente={contextoPilotMock}
        accion={crearAccionPrueba<SolicitudDerivacion, ResultadoDerivacion>({ ejecutar })}
      />,
    );

    const identidadBox = screen.getByTestId("identidad-remitente-autocompletada");
    expect(identidadBox).toHaveTextContent("Operador Mesa de Partes [LABORATORIO]");
    expect(identidadBox).toHaveTextContent("[LABORATORIO] Operador de Mesa de Partes");
    expect(identidadBox).toHaveTextContent("Mesa de Partes (MP)");

    expect(screen.getByText(/Secretario Académico \[LABORATORIO\]/i)).toBeInTheDocument();

    const selectDestino = screen.getByLabelText(/Unidad de destino/i) as HTMLSelectElement;
    expect(selectDestino.value).toBe("destino-prueba");

    const inputAsunto = screen.getByLabelText(/Asunto del Proveído/i) as HTMLInputElement;
    expect(inputAsunto.value).toContain("Certificado de Estudios Superiores");

    await user.click(screen.getByRole("button", { name: /Ver borrador del Proveído/i }));
    const previewBox = screen.getByTestId("vista-previa-proveido-estructurada");
    expect(previewBox).toHaveTextContent("BORRADOR — Sin correlativo asignado hasta confirmar");
    expect(previewBox).toHaveTextContent("solicitud-certificado-dsi.pdf");

    await user.click(screen.getByRole("button", { name: /Vista previa PDF/i }));
    await waitFor(() => {
      expect(svc.descargarVistaPreviaProveidoPdf).toHaveBeenCalledTimes(1);
    });

    await user.click(screen.getByRole("button", { name: "Confirmar derivación" }));
    expect(ejecutar).toHaveBeenCalledTimes(1);
    expect(ejecutar).toHaveBeenCalledWith(
      expect.objectContaining({
        unidadDestinoId: "destino-prueba",
        generar_proveido_automatico: true,
        asunto_proveido: "Remite EXP-2026-000040 — Certificado de Estudios Superiores (6 Semestres)",
        destinatario_nombre: "Secretario Académico [LABORATORIO]",
        clave_idempotencia: expect.stringMatching(/^deriv-/),
      }),
    );
  });
});
