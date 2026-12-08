import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import ArchivadoModal from "../../../src/components/expedientes/ArchivadoModal";
import { contratosRealesExpedienteActions } from "../../../src/api/expedienteActions";
import type { PrevalidacionArchivoDto } from "../../../src/pages/expedientes/rutadoc/rutadoc.service";
import type { DocumentoExpedienteResumenDto, ReglaActuacionRutaDocDto } from "../../../src/services/motorDocumental.service";

const EXP_ID = "22222222-2222-4222-8222-222222222095";
const AREA_DIR = "a0000000-0000-0000-0000-000000000002";
const AREA_SEC = "a0000000-0000-4000-8000-000000000012";
const DOC_PROV_ID = "55555555-5555-4555-8555-555555555801";
const DOC_INF_BORRADOR_ID = "55555555-5555-4555-8555-555555555802";
const DOC_OTRA_AREA_ID = "55555555-5555-4555-8555-555555555803";
const DOC_RES_ID = "55555555-5555-4555-8555-555555555804";

const prevalidacionApta: PrevalidacionArchivoDto = {
  expedienteId: EXP_ID,
  cut: "EXP-2026-000095",
  estadoExpediente: "RESUELTO",
  elegible: true,
  codigoBloqueoPrincipal: null,
  motivoBloqueoPrincipal: null,
  fuenteVerificacion: "CIRCUITO_HEREDADO",
  condiciones: [
    {
      codigo: "ESTADO_RESUELTO",
      nombre: "Estado actual RESUELTO",
      estado: "CUMPLIDA",
      obligatoria: true,
      codigoBloqueo: null,
      motivoBloqueo: null,
      evidencia: "RESUELTO",
      accionPendiente: null,
    },
  ],
};

const prevalidacionBloqueada: PrevalidacionArchivoDto = {
  ...prevalidacionApta,
  elegible: false,
  codigoBloqueoPrincipal: "NOTIFICACION_NO_VERIFICABLE",
  motivoBloqueoPrincipal: "No existe constancia verificable de puesta a disposición ciudadana.",
  condiciones: [
    {
      codigo: "EVIDENCIA_NOTIFICACION_CANAL",
      nombre: "Notificación del resultado verificable por canal",
      estado: "NO_VERIFICABLE",
      obligatoria: true,
      codigoBloqueo: "NOTIFICACION_NO_VERIFICABLE",
      motivoBloqueo: "No existe constancia verificable de puesta a disposición ciudadana.",
      evidencia: "Sin acuse",
      accionPendiente: "Esperar entrega.",
    },
  ],
};

const reglasArchivoMock: ReglaActuacionRutaDocDto[] = [
  {
    accion_rutadoc: "ARCHIVAR",
    tipo_documental_id: "t-prov",
    tipo_documental_codigo: "PROV",
    tipo_documental_nombre: "Proveído Institucional",
    es_operativo: true,
    firma_requerida: false,
    requiere_numeracion: false,
    modo_sustento: "OPCIONAL",
    exige_estado_minimo: "EMITIDO",
    aprobado_oficial: false,
  },
  {
    accion_rutadoc: "ARCHIVAR",
    tipo_documental_id: "t-inf",
    tipo_documental_codigo: "INF",
    tipo_documental_nombre: "Informe Institucional",
    es_operativo: true,
    firma_requerida: true,
    requiere_numeracion: true,
    modo_sustento: "OPCIONAL",
    exige_estado_minimo: "EMITIDO",
    aprobado_oficial: false,
  },
];

const docsMock: DocumentoExpedienteResumenDto[] = [
  {
    documento_interno_id: DOC_PROV_ID,
    tipo_documental_id: "t-prov",
    tipo_documental_codigo: "PROV",
    tipo_documental_nombre: "Proveído Institucional",
    firma_requerida: false,
    requiere_numeracion: false,
    area_emisora_id: AREA_DIR,
    area_emisora_codigo: "DIR",
    area_emisora_nombre: "Dirección General",
    area_destinataria_id: AREA_SEC,
    area_destinataria_codigo: "SEC_ACAD",
    area_destinataria_nombre: "Secretaría Académica",
    asunto: "Proveído de pase a custodia pasiva en Archivo Central",
    estado: "EMITIDO",
    numero_documento: null,
    cvd: null,
    sha256_preliminar: "a".repeat(64),
    sha256_firmado: null,
    creado_en: "2026-11-28T10:00:00Z",
    emitido_en: "2026-11-28T10:01:00Z",
    version_documental: 1,
    vinculos_actuacion: [],
  },
  {
    documento_interno_id: DOC_INF_BORRADOR_ID,
    tipo_documental_id: "t-inf",
    tipo_documental_codigo: "INF",
    tipo_documental_nombre: "Informe Institucional",
    firma_requerida: true,
    requiere_numeracion: true,
    area_emisora_id: AREA_DIR,
    area_emisora_codigo: "DIR",
    area_emisora_nombre: "Dirección General",
    area_destinataria_id: AREA_SEC,
    area_destinataria_codigo: "SEC_ACAD",
    area_destinataria_nombre: "Secretaría Académica",
    asunto: "Informe en borrador sin revisión",
    estado: "BORRADOR",
    estado_revision: "BORRADOR",
    numero_documento: null,
    cvd: null,
    sha256_preliminar: "b".repeat(64),
    sha256_firmado: null,
    creado_en: "2026-11-28T09:00:00Z",
    emitido_en: null,
    version_documental: 1,
    vinculos_actuacion: [],
  },
  {
    documento_interno_id: DOC_OTRA_AREA_ID,
    tipo_documental_id: "t-prov",
    tipo_documental_codigo: "PROV",
    tipo_documental_nombre: "Proveído Institucional",
    firma_requerida: false,
    requiere_numeracion: false,
    area_emisora_id: AREA_SEC,
    area_emisora_codigo: "SEC_ACAD",
    area_emisora_nombre: "Secretaría Académica",
    area_destinataria_id: AREA_SEC,
    area_destinataria_codigo: "SEC_ACAD",
    area_destinataria_nombre: "Secretaría Académica",
    asunto: "Proveído emitido por otra unidad",
    estado: "EMITIDO",
    numero_documento: null,
    cvd: null,
    sha256_preliminar: "c".repeat(64),
    sha256_firmado: null,
    creado_en: "2026-11-28T08:00:00Z",
    emitido_en: "2026-11-28T08:01:00Z",
    version_documental: 1,
    vinculos_actuacion: [],
  },
  {
    documento_interno_id: DOC_RES_ID,
    tipo_documental_id: "t-res",
    tipo_documental_codigo: "RES",
    tipo_documental_nombre: "Resolución Institucional",
    firma_requerida: true,
    requiere_numeracion: true,
    area_emisora_id: AREA_DIR,
    area_emisora_codigo: "DIR",
    area_emisora_nombre: "Dirección General",
    area_destinataria_id: AREA_SEC,
    area_destinataria_codigo: "SEC_ACAD",
    area_destinataria_nombre: "Secretaría Académica",
    asunto: "Resolución no habilitada para ARCHIVAR",
    estado: "EMITIDO",
    numero_documento: "RD-095",
    cvd: null,
    sha256_preliminar: "d".repeat(64),
    sha256_firmado: null,
    creado_en: "2026-11-28T08:00:00Z",
    emitido_en: "2026-11-28T08:01:00Z",
    version_documental: 1,
    vinculos_actuacion: [],
  },
];

describe("Bloque 6A-5 Fase 2B — Sustento documental opcional en ArchivadoModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("permite archivar sin documento adicional y envía payload sin documento_interno_id cuando prevalidación es apta", () => {
    const mockEjecutar = vi.fn().mockResolvedValue({ ok: true, expedienteId: EXP_ID, nuevoEstado: "ARCHIVADO" });
    render(
      <ArchivadoModal
        open={true}
        onClose={vi.fn()}
        expediente={{ id: EXP_ID, codigo: "EXP-2026-000095", unidadOrigenId: AREA_DIR }}
        accion={{
          disponible: true,
          estado: "idle",
          pending: false,
          resultado: undefined,
          error: null,
          ejecutar: mockEjecutar,
          restablecer: vi.fn(),
        }}
        prevalidacion={prevalidacionApta}
        documentosSustento={docsMock}
        reglasSustento={reglasArchivoMock}
      />,
    );

    expect(screen.getByTestId("select-sustento-archivo")).toBeInTheDocument();
    expect(screen.getByTestId("bloqueos-sustento-archivo")).toHaveTextContent(/Estado BORRADOR \/ BORRADOR no concluido/);
    expect(screen.getByTestId("bloqueos-sustento-archivo")).toHaveTextContent(/Emitido por SEC_ACAD/);
    expect(screen.getByTestId("bloqueos-sustento-archivo")).toHaveTextContent(/Tipo RES no habilitado/);

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar Archivado" }));

    expect(mockEjecutar).toHaveBeenCalledTimes(1);
    const llamada = mockEjecutar.mock.calls[0][0];
    expect(llamada.documento_interno_id).toBeUndefined();

    const payloadHttp = contratosRealesExpedienteActions.archivado!.construirPayload(llamada) as Record<string, unknown>;
    expect(payloadHttp.documento_interno_id).toBeUndefined();
  });

  it("permite seleccionar PROV EMITIDO apto, muestra resumen y propaga documento_interno_id + version + sha256", () => {
    const mockEjecutar = vi.fn().mockResolvedValue({ ok: true, expedienteId: EXP_ID, nuevoEstado: "ARCHIVADO" });
    render(
      <ArchivadoModal
        open={true}
        onClose={vi.fn()}
        expediente={{ id: EXP_ID, codigo: "EXP-2026-000095", unidadOrigenId: AREA_DIR }}
        accion={{
          disponible: true,
          estado: "idle",
          pending: false,
          resultado: undefined,
          error: null,
          ejecutar: mockEjecutar,
          restablecer: vi.fn(),
        }}
        prevalidacion={prevalidacionApta}
        documentosSustento={docsMock}
        reglasSustento={reglasArchivoMock}
      />,
    );

    const select = screen.getByTestId("select-sustento-archivo") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: DOC_PROV_ID } });

    expect(screen.getByTestId("resumen-sustento-archivo")).toHaveTextContent("Proveído de pase a custodia pasiva en Archivo Central");

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar Archivado" }));

    expect(mockEjecutar).toHaveBeenCalledTimes(1);
    const llamada = mockEjecutar.mock.calls[0][0];
    expect(llamada.documento_interno_id).toBe(DOC_PROV_ID);
    expect(llamada.version_documental_esperada).toBe(1);
    expect(llamada.sha256_documento_esperado).toBe("a".repeat(64));

    const payloadHttp = contratosRealesExpedienteActions.archivado!.construirPayload(llamada) as Record<string, unknown>;
    expect(payloadHttp.documento_interno_id).toBe(DOC_PROV_ID);
    expect(payloadHttp.version_documental_esperada).toBe(1);
    expect(payloadHttp.sha256_documento_esperado).toBe("a".repeat(64));
  });

  it("mantiene Confirmar Archivado deshabilitado si prevalidación bloquea incluso cuando hay documento de sustento apto", () => {
    const mockEjecutar = vi.fn();
    render(
      <ArchivadoModal
        open={true}
        onClose={vi.fn()}
        expediente={{ id: EXP_ID, codigo: "EXP-2026-000095", unidadOrigenId: AREA_DIR }}
        accion={{
          disponible: true,
          estado: "idle",
          pending: false,
          resultado: undefined,
          error: null,
          ejecutar: mockEjecutar,
          restablecer: vi.fn(),
        }}
        prevalidacion={prevalidacionBloqueada}
        bloqueadoPorCapacidad={true}
        motivoBloqueo={prevalidacionBloqueada.motivoBloqueoPrincipal}
        documentosSustento={docsMock}
        reglasSustento={reglasArchivoMock}
      />,
    );

    const select = screen.getByTestId("select-sustento-archivo") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: DOC_PROV_ID } });
    expect(screen.getByRole("button", { name: "Confirmar Archivado" })).toBeDisabled();
    expect(mockEjecutar).not.toHaveBeenCalled();
  });
});
