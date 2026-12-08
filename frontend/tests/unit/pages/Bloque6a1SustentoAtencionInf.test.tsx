import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import AtencionModal from "../../../src/components/expedientes/AtencionModal";
import {
  LIMITACION_ACADEMICA_POR_DEFECTO,
  PanelCamposInformeTecnico,
} from "../../../src/components/documentos/PanelInformeTecnico";
import { crearAccionPrueba, expediente } from "../../fixtures/expedientesFixtures";
import type { DocumentoExpedienteResumenDto, ReglaActuacionRutaDocDto, UnidadEmisoraDto } from "../../../src/services/motorDocumental.service";
import type { ResultadoAtencion, SolicitudAtencion } from "../../../src/types/expedienteActions";

const UNIDADES: UnidadEmisoraDto[] = [
  {
    area_id: "area-sec",
    codigo: "SEC_ACAD",
    nombre: "Secretaría Académica",
    tipo_unidad: "ORGANO_APOYO",
    sigla_documental: "SEC_ACAD",
    aprobado_oficial: false,
    actor_habilitado_emisor: true,
    sigla_aprobada_oficial: false,
    cargo_actor_actual: "Secretario Académico",
    responsable_oficial_vigente: null,
    firmantes_habilitados: [],
    actor_es_firmante_en_area: false,
  },
  {
    area_id: "area-dir",
    codigo: "DIR",
    nombre: "Dirección General",
    tipo_unidad: "ALTA_DIRECCION",
    sigla_documental: "DIR",
    aprobado_oficial: false,
    actor_habilitado_emisor: false,
    sigla_aprobada_oficial: false,
    cargo_actor_actual: null,
    responsable_oficial_vigente: null,
    firmantes_habilitados: [],
    actor_es_firmante_en_area: false,
  },
];

const DOC_INF_BORRADOR: DocumentoExpedienteResumenDto = {
  documento_interno_id: "inf-borrador-001",
  tipo_documental_id: "tipo-inf",
  tipo_documental_codigo: "INF",
  tipo_documental_nombre: "Informe",
  firma_requerida: false,
  requiere_numeracion: true,
  area_emisora_id: "area-sec",
  area_emisora_codigo: "SEC_ACAD",
  area_emisora_nombre: "Secretaría Académica",
  area_destinataria_id: "area-dir",
  area_destinataria_codigo: "DIR",
  area_destinataria_nombre: "Dirección General",
  asunto: "Informe en borrador sin revisar",
  estado: "BORRADOR",
  numero_documento: null,
  cvd: null,
  sha256_preliminar: "a".repeat(64),
  sha256_firmado: null,
  creado_en: "2026-11-27T18:00:00Z",
  emitido_en: null,
  creado_por_nombre: "Secretario Lab",
  version_documental: 1,
  estado_revision: "BORRADOR",
  vinculos_actuacion: [],
};

const DOC_INF_CONFORME: DocumentoExpedienteResumenDto = {
  ...DOC_INF_BORRADOR,
  documento_interno_id: "inf-conforme-002",
  asunto: "Informe Técnico validado por revisión independiente",
  version_documental: 2,
  estado_revision: "REVISION_CONFORME",
};

describe("Bloque 6A-1 — Sustento Documental de Atención Técnica (INF)", () => {
  it("renderiza el formulario estructurado de Informe Técnico con advertencia honesta y límite académico", async () => {
    const user = userEvent.setup();
    const onChangeAntecedentes = vi.fn();

    render(
      <PanelCamposInformeTecnico
        unidadRevisionAreaId="area-dir"
        onChangeUnidadRevisionAreaId={vi.fn()}
        procedimientoCodigoRef="p4-fila-06"
        onChangeProcedimientoCodigoRef={vi.fn()}
        antecedentes=""
        onChangeAntecedentes={onChangeAntecedentes}
        documentosEvaluados={["Solicitud TUPA"]}
        onChangeDocumentosEvaluados={vi.fn()}
        analisisTecnico="Evaluación documental conforme en custodia."
        onChangeAnalisisTecnico={vi.fn()}
        observacionesTecnicas=""
        onChangeObservacionesTecnicas={vi.fn()}
        conclusiones="Procede atención técnica en laboratorio."
        onChangeConclusiones={vi.fn()}
        recomendaciones={["Registrar ATENDER tras revisión."]}
        onChangeRecomendaciones={vi.fn()}
        referenciasAnexos={[]}
        onChangeReferenciasAnexos={vi.fn()}
        limitacionDatosAcademicos={LIMITACION_ACADEMICA_POR_DEFECTO}
        onChangeLimitacionDatosAcademicos={vi.fn()}
        unidadesDisponibles={UNIDADES}
        readOnly={false}
        esEntornoLaboratorio={true}
      />,
    );

    expect(screen.getByTestId("panel-campos-informe-tecnico")).toBeInTheDocument();
    expect(screen.getByText(/SIN VALIDEZ OFICIAL — LABORATORIO/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Guardar o revisar este informe NO genera movimiento ATENCION automático/i),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue(/No existe integración oficial con el sistema académico/i)).toBeInTheDocument();

    const txtAnt = screen.getByLabelText(/1\. Antecedentes/i);
    await user.type(txtAnt, "Solicitud p4-fila-06 validada");
    expect(onChangeAntecedentes).toHaveBeenCalled();
  });

  it("AtencionModal rechaza selección de INF en BORRADOR y exige cuando la regla es OBLIGATORIO", async () => {
    const user = userEvent.setup();
    const ejecutar = vi.fn(async () => true);
    const reglaOblig: ReglaActuacionRutaDocDto = {
      accion_rutadoc: "ATENDER",
      tipo_documental_id: "tipo-inf",
      tipo_documental_codigo: "INF",
      tipo_documental_nombre: "Informe",
      es_operativo: true,
      firma_requerida: false,
      requiere_numeracion: true,
      modo_sustento: "OBLIGATORIO",
      exige_estado_minimo: "EMITIDO",
      aprobado_oficial: false,
    };

    render(
      <AtencionModal
        open
        onClose={vi.fn()}
        expediente={expediente}
        esIntermediaTecnica
        documentosSustento={[DOC_INF_BORRADOR]}
        reglasSustento={[reglaOblig]}
        accion={crearAccionPrueba<SolicitudAtencion, ResultadoAtencion>({ ejecutar })}
      />,
    );

    const optBorrador = screen.getByRole("option", { name: /NO APTO - BORRADOR/i });
    expect(optBorrador).toBeDisabled();
    expect(
      screen.getByText(/Un informe en borrador sin conformidad de revisión independiente no puede sustentar el acto ATENDER/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Confirmar Dictamen Técnico" }));
    expect(ejecutar).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Debe seleccionar un Informe Técnico válido con conformidad de revisión/i),
    ).toBeInTheDocument();
  });

  it("AtencionModal selecciona INF con REVISION_CONFORME y reenvía documento_interno_id al ejecutar ATENDER", async () => {
    const user = userEvent.setup();
    const ejecutar = vi.fn(async () => true);
    const onClose = vi.fn();

    render(
      <AtencionModal
        open
        onClose={onClose}
        expediente={expediente}
        esIntermediaTecnica
        documentosSustento={[DOC_INF_BORRADOR, DOC_INF_CONFORME]}
        reglasSustento={[]}
        accion={crearAccionPrueba<SolicitudAtencion, ResultadoAtencion>({ ejecutar })}
      />,
    );

    const selector = screen.getByLabelText("Informe Técnico de sustento") as HTMLSelectElement;
    expect(selector.value).toBe("inf-conforme-002");

    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Confirmar Dictamen Técnico" }));

    expect(ejecutar).toHaveBeenCalledTimes(1);
    const arg = (ejecutar.mock.calls[0] as unknown as [SolicitudAtencion])[0];
    expect(arg.documento_interno_id).toBe("inf-conforme-002");
    expect(arg.nombre_archivo).toBeUndefined();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
