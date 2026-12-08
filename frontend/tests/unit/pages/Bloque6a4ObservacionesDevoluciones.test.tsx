import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ObservacionDevolucionInternaPanel from "../../../src/components/expedientes/ObservacionDevolucionInternaPanel";
import RutaDocTimeline from "../../../src/pages/expedientes/rutadoc/RutaDocTimeline";
import { observacionesInternasService } from "../../../src/services/observacionesInternas.service";

const EXP_ID = "7d437c6b-7052-438e-9ea3-636421b1dd58";
const AREA_MP = "a0000000-0000-0000-0000-000000000010";
const AREA_SEC_ACAD = "a0000000-0000-0000-0000-000000000012";
const AREA_SDA = "a0000000-0000-0000-0000-000000000001";
const SHA_VALIDO = "e".repeat(64);

describe("Bloque 6A-4 — UI Observaciones y Devoluciones Internas", () => {
  it("deshabilita botones con explicación explícita cuando faltan custodia/rutas, excluye borradores sin conformidad y muestra ruta bloqueada hacia MP", async () => {
    const user = userEvent.setup();
    vi.spyOn(observacionesInternasService, "listarPanel").mockResolvedValue({
      ok: true,
      total: 1,
      observaciones: [
        {
          observacionInternaId: "88888888-8888-4888-8888-888888888001",
          expedienteId: EXP_ID,
          numeroObservacion: 1,
          estado: "RESPONDIDA_PENDIENTE_VERIFICACION",
          areaEmisoraId: AREA_SDA,
          areaEmisoraCodigo: "SDA",
          areaEmisoraNombre: "Subdirección Académica",
          areaDestinoId: AREA_SEC_ACAD,
          areaDestinoCodigo: "SEC_ACAD",
          areaDestinoNombre: "Secretaría Académica",
          usuarioEmisorId: "u-sda-1",
          emisorNombre: "Subdirector Académico Lab",
          estadoExpedienteAlObservar: "EN_REVISION",
          motivo: "Falta adjuntar constancia técnica consolidada antes de elevar.",
          documentosFaltantes: ["Informe técnico v2 conforme"],
          anexosReferencias: [],
          documentoSustentoId: null,
          documentoSustentoTipo: null,
          documentoSustentoNumero: null,
          documentoSustentoEstado: null,
          documentoSustentoVersion: null,
          documentoSustentoSha256: null,
          movimientoOrigenId: null,
          esConDevolucion: true,
          movimientoDevolucionId: "99999999-9999-4999-8999-999999999001",
          movimientoDevolucionFechaHora: "2026-11-28T07:00:00Z",
          fechaLimite: null,
          creadoEn: "2026-11-28T07:00:00Z",
          actualizadoEn: "2026-11-28T07:10:00Z",
          respuestas: [
            {
              respuestaId: "77777777-7777-4777-8777-777777777001",
              observacionInternaId: "88888888-8888-4888-8888-888888888001",
              numeroSecuencia: 1,
              tipoActuacion: "RESPUESTA_INTERNA",
              areaActorId: AREA_SEC_ACAD,
              areaActorCodigo: "SEC_ACAD",
              areaActorNombre: "Secretaría Académica",
              usuarioActorId: "u-sec-1",
              actorNombre: "Secretario Lab",
              detalle: "Se consolida y adjunta INF v2 conforme.",
              documentoRespuestaId: "55555555-5555-4555-8555-555555555001",
              documentoRespuestaTipo: "INF",
              documentoRespuestaNumero: null,
              documentoRespuestaEstado: "BORRADOR",
              documentoRespuestaVersion: 2,
              documentoRespuestaSha256: SHA_VALIDO,
              anexos: [],
              creadoEn: "2026-11-28T07:10:00Z",
            },
          ],
        },
      ],
      rutasDevolucion: {
        areaRemitenteInmediataId: AREA_SEC_ACAD,
        movimientoIngresoId: "mov-ing-1",
        rutas: [
          {
            areaId: AREA_SEC_ACAD,
            codigo: "SEC_ACAD",
            nombre: "Secretaría Académica",
            esRemitenteInmediato: true,
            enrutable: true,
            permitida: true,
            motivo: "Unidad remitente inmediata enrutable y habilitada.",
          },
          {
            areaId: AREA_MP,
            codigo: "MP",
            nombre: "Mesa de Partes",
            esRemitenteInmediato: false,
            enrutable: true,
            permitida: false,
            motivo: "No se permite devolver directamente a Mesa de Partes saltando unidades intermedias.",
          },
        ],
      },
      notificacionesInternas: [],
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ObservacionDevolucionInternaPanel
            expedienteId={EXP_ID}
            codigoExpediente="EXP-2026-000015"
            estadoActual="EN_REVISION"
            areaActualId={AREA_SDA}
            areaActualNombre="Subdirección Académica"
            usuarioAreaId={AREA_SDA}
            usuarioId="u-sda-1"
            capacidadObservarInterna={{ visible: true, habilitado: false, motivo: "Solo custodio habilitado." }}
            capacidadDevolver={{ visible: true, habilitado: true, motivo: "Devolución permitida." }}
            documentosVinculados={[
              {
                documento_interno_id: "doc-borrador-1",
                tipo_documental_id: "t-mem",
                tipo_documental_codigo: "MEM",
                tipo_documental_nombre: "Memorando",
                firma_requerida: true,
                requiere_numeracion: true,
                area_emisora_id: AREA_SDA,
                area_emisora_codigo: "SDA",
                area_emisora_nombre: "Subdirección Académica",
                area_destinataria_id: AREA_SEC_ACAD,
                area_destinataria_codigo: "SEC_ACAD",
                area_destinataria_nombre: "Secretaría Académica",
                asunto: "Borrador sin consolidar",
                estado: "BORRADOR",
                numero_documento: null,
                cvd: null,
                sha256_preliminar: SHA_VALIDO,
                sha256_firmado: null,
                creado_en: "2026-11-28T07:00:00Z",
                emitido_en: null,
                creado_por_nombre: "Subdirector",
                vinculos_actuacion: [],
              },
            ]}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Observación interna #1")).toBeInTheDocument();
    expect(screen.getByText("RESPONDIDA_PENDIENTE_VERIFICACION")).toBeInTheDocument();
    expect(screen.getByText("Con devolución controlada")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Observar internamente" })).toBeDisabled();
    expect(screen.getByText(/Solo custodio habilitado\./)).toBeInTheDocument();

    const btnDevolver = screen.getByRole("button", { name: "Devolver expediente" });
    expect(btnDevolver).toBeEnabled();
    await user.click(btnDevolver);

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(/No se permite devolver directamente a Mesa de Partes saltando unidades intermedias/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Documentos excluidos por ser borradores sin conformidad/),
    ).toBeInTheDocument();
  });

  it("RutaDocTimeline distingue visualmente una devolución interna controlada", () => {
    render(
      <MemoryRouter>
        <RutaDocTimeline
          datos={{
            expedienteId: EXP_ID,
            eventos: [],
            actuaciones: [
              {
                movimientoId: "99999999-9999-4999-8999-999999999002",
                codigoExpediente: "EXP-2026-000015",
                secuencia: "4",
                fechaHora: "2026-11-28T07:05:00Z",
                estadoAnterior: "EN_REVISION",
                evento: "DERIVACION",
                estadoNuevo: "DERIVADO",
                usuarioOperadorId: "1",
                usuarioResponsableNombre: "Secretario Lab",
                areaAnteriorId: AREA_SEC_ACAD,
                areaAnteriorNombre: "Secretaría Académica",
                areaAnteriorCodigo: "SEC_ACAD",
                areaDestinoId: AREA_MP,
                areaDestinoNombre: "Mesa de Partes",
                areaDestinoCodigo: "MP",
                custodiaActual: "Mesa de Partes",
                estadoRecepcion: "EN_TRANSITO_PENDIENTE_RECEPCION",
                motivo: "Devolución por omisión documental.",
                remitente: null,
                destinatario: null,
                proveido: null,
                datosAsociados: { es_devolucion_interna: true },
                tipoActuacion: "NORMAL",
                duracionMs: null,
                duracionMinutos: null,
              },
            ],
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Devuelto internamente a Mesa de Partes")).toBeInTheDocument();
    expect(screen.getByText("Devolución interna controlada")).toBeInTheDocument();
  });
});
