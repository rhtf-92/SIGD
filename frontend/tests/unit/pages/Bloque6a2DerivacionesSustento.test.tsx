import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import DerivacionModal from "../../../src/components/expedientes/DerivacionModal";
import RutaDocTimeline from "../../../src/pages/expedientes/rutadoc/RutaDocTimeline";
import { crearAccionPrueba, expediente, unidades } from "../../fixtures/expedientesFixtures";
import type { DocumentoExpedienteResumenDto, ReglaActuacionRutaDocDto } from "../../../src/services/motorDocumental.service";
import type { ResultadoDerivacion, SolicitudDerivacion } from "../../../src/types/expedienteActions";

const SHA_PROV = "1".repeat(64);
const SHA_INF = "2".repeat(64);

const REGLAS_DERIVAR: ReglaActuacionRutaDocDto[] = [
  {
    accion_rutadoc: "DERIVAR",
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
    accion_rutadoc: "DERIVAR",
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

const DOC_PROV_EMITIDO: DocumentoExpedienteResumenDto = {
  documento_interno_id: "prov-emitido-01",
  tipo_documental_id: "t-prov",
  tipo_documental_codigo: "PROV",
  tipo_documental_nombre: "Proveído Institucional",
  firma_requerida: false,
  requiere_numeracion: false,
  area_emisora_id: expediente.unidadOrigenId!,
  area_emisora_codigo: "MP",
  area_emisora_nombre: "Mesa de Partes",
  area_destinataria_id: "destino-prueba",
  area_destinataria_codigo: "SEC_ACAD",
  area_destinataria_nombre: "Secretaría Académica",
  asunto: "Proveído de derivación p4-fila-06",
  estado: "EMITIDO",
  numero_documento: null,
  cvd: null,
  sha256_preliminar: SHA_PROV,
  sha256_firmado: null,
  creado_en: "2026-11-27T22:00:00Z",
  emitido_en: "2026-11-27T22:01:00Z",
  creado_por_nombre: "Mesa Partes Lab",
  version_documental: 1,
  estado_revision: null,
  vinculos_actuacion: [],
};

const DOC_INF_BORRADOR: DocumentoExpedienteResumenDto = {
  ...DOC_PROV_EMITIDO,
  documento_interno_id: "inf-borrador-02",
  tipo_documental_id: "t-inf",
  tipo_documental_codigo: "INF",
  tipo_documental_nombre: "Informe Institucional",
  asunto: "Informe técnico sin revisión",
  estado: "BORRADOR",
  emitido_en: null,
  sha256_preliminar: SHA_INF,
  version_documental: 2,
  estado_revision: "PENDIENTE_REVISION",
};

const DOC_OTRA_UNIDAD: DocumentoExpedienteResumenDto = {
  ...DOC_PROV_EMITIDO,
  documento_interno_id: "prov-otra-area-03",
  area_emisora_id: "area-distinta-99",
  area_emisora_codigo: "TES",
  area_emisora_nombre: "Tesorería",
  asunto: "Proveído de unidad distinta",
};

describe("Bloque 6A-2 — DerivacionModal y Trazabilidad Documental", () => {
  it("deshabilita documentos en borrador/otra unidad mostrando motivos y envía versión/SHA-256 al elegir sustento válido", async () => {
    const user = userEvent.setup();
    const ejecutar = vi.fn(async () => true);

    render(
      <DerivacionModal
        open
        onClose={vi.fn()}
        expediente={expediente}
        unidades={{ estado: "listo", datos: unidades }}
        documentosSustento={[DOC_PROV_EMITIDO, DOC_INF_BORRADOR, DOC_OTRA_UNIDAD]}
        reglasSustento={REGLAS_DERIVAR}
        accion={crearAccionPrueba<SolicitudDerivacion, ResultadoDerivacion>({ ejecutar })}
      />,
    );

    const optBloqBorrador = screen.getByRole("option", { name: /NO APTO - PENDIENTE_REVISION/i });
    expect(optBloqBorrador).toBeDisabled();
    const optBloqArea = screen.getByRole("option", { name: /TES — Proveído de unidad distinta/i });
    expect(optBloqArea).toBeDisabled();
    expect(screen.getByTestId("bloqueos-sustento-derivacion")).toHaveTextContent(/distinta a la unidad de custodia actual/i);

    await user.selectOptions(screen.getByLabelText(/Unidad de destino/i), "destino-prueba");
    await user.type(screen.getByLabelText(/Proveído motivado/i), "Pase con sustento PROV consolidado.");
    await user.selectOptions(screen.getByLabelText(/Documento institucional de sustento/i), "prov-emitido-01");

    const resumen = screen.getByTestId("resumen-sustento-derivacion");
    expect(resumen).toHaveTextContent("Proveído de derivación p4-fila-06");
    expect(resumen).toHaveTextContent("v1");
    expect(resumen).toHaveTextContent(expediente.codigo);

    await user.click(screen.getByRole("button", { name: "Confirmar derivación" }));
    expect(ejecutar).toHaveBeenCalledWith(
      expect.objectContaining({
        unidadDestinoId: "destino-prueba",
        documento_interno_id: "prov-emitido-01",
        version_documental_esperada: 1,
        sha256_documento_esperado: SHA_PROV,
      }),
    );
  });

  it("RutaDocTimeline muestra tipo, versión, unidad emisora, estado, SHA-256 y enlace al documento del movimiento", () => {
    render(
      <MemoryRouter>
        <RutaDocTimeline
          datos={{
            expedienteId: "22222222-2222-4222-8222-222222222010",
            eventos: [],
            actuaciones: [
              {
                movimientoId: "33333333-3333-4333-8333-333333333001",
                codigoExpediente: "EXP-2026-000010",
                secuencia: "2",
                fechaHora: "2026-11-27T22:15:00Z",
                estadoAnterior: "EN_CALIFICACION",
                evento: "DERIVACION",
                estadoNuevo: "DERIVADO",
                usuarioOperadorId: "1",
                usuarioResponsableNombre: "Mesa Partes Lab",
                areaAnteriorId: "a0000000-0000-4000-8000-000000000010",
                areaAnteriorNombre: "Mesa de Partes",
                areaAnteriorCodigo: "MP",
                areaDestinoId: "a0000000-0000-4000-8000-000000000012",
                areaDestinoNombre: "Secretaría Académica",
                areaDestinoCodigo: "SEC_ACAD",
                custodiaActual: "Secretaría Académica",
                estadoRecepcion: "EN_TRANSITO_PENDIENTE_RECEPCION",
                motivo: "Derivar expediente con proveído",
                documentoRelacionado: "[PROV] Proveído de derivación",
                documentoInternoId: "44444444-4444-4444-8444-444444444001",
                documentoInternoTipo: "PROV",
                documentoInternoNumero: null,
                documentoInternoAsunto: "Proveído de derivación",
                documentoInternoEstado: "EMITIDO",
                documentoInternoVersion: 1,
                documentoInternoSha256: SHA_PROV,
                documentoInternoAreaCodigo: "MP",
                remitente: null,
                destinatario: null,
                proveido: null,
                datosAsociados: {},
                tipoActuacion: "NORMAL",
                duracionMs: null,
                duracionMinutos: null,
              },
            ],
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("[PROV] Proveído de derivación")).toBeInTheDocument();
    expect(screen.getByText("v1")).toBeInTheDocument();
    expect(screen.getByText("Emisor: MP")).toBeInTheDocument();
    expect(screen.getByText(/^Emitido$/i)).toBeInTheDocument();
    expect(screen.getByText(/SHA-256: 111111111111/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Consultar documento/i })).toHaveAttribute(
      "href",
      "/documentos/institucionales/44444444-4444-4444-8444-444444444001",
    );
  });
});
