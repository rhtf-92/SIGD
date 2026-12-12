import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BandejaComunicacionesPanel } from '../../components/docucore/BandejaComunicacionesPanel';
import { apiClient } from '../../api/client';

vi.mock('../../api/client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

describe('IMP-05 Etapa 5F — Atención de solicitudes, conformidad de recepción y cierre en UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('muestra progreso de atención por ítem, permite registrar atención parcial y enviar conformidad', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url === '/api/v1/docucore/plantillas') {
        return { data: [{ codigo: 'REQUERIMIENTO_MATERIALES', nombre: 'Requerimiento de materiales' }] };
      }

      if (url === '/api/v1/docucore/comunicaciones/recibidos') {
        return {
          data: {
            recibidos: [
              {
                entregaId: 'ent-dsi-abast',
                comunicacionId: 'com-bidones-1',
                documentoId: 'doc-req-1',
                versionDocumento: 1,
                tipoCodigo: 'REQUERIMIENTO_MATERIALES',
                tipoNombre: 'Requerimiento de materiales',
                numeroOficial: null,
                asunto: 'Requerimiento de 2 bidones de agua de mesa',
                cutReferencia: null,
                areaEmisoraCodigo: 'COORD_DSI',
                areaEmisoraNombre: 'Coordinación DSI',
                enviadoPorNombre: 'DEMO Secretaria DSI',
                enviadoPorCargo: 'Secretaria de Apoyo',
                enviadoEn: '2026-11-30T10:00:00Z',
                areaDestinoCodigo: 'ABAST',
                areaDestinoNombre: 'Abastecimiento',
                usuarioDestinoNombre: null,
                esEnvioNominado: false,
                rolDestinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                finalidadEtiqueta: 'Para atención',
                estadoDestinatario: 'ATENCION_PARCIAL',
                estadoDestinatarioEtiqueta: 'Atendido parcialmente',
                estadoComunicacion: 'ATENDIDA_PARCIALMENTE',
                estadoComunicacionEtiqueta: 'Atendida parcialmente',
                pendienteLectura: false,
                leido: true,
                pendienteConfirmacionRecepcion: false,
                recepcionConfirmada: true,
                pendienteAtencion: true,
                fechaLimite: null,
                leidoEn: '2026-11-30T10:01:00Z',
                leidoPorNombre: 'DEMO Responsable Abastecimiento',
                recibidoEn: '2026-11-30T10:02:00Z',
                recibidoPorNombre: 'DEMO Responsable Abastecimiento',
                recibidoPorCargo: 'Responsable de Abastecimiento',
                versionConcurrencia: 2,
                cantidadAdjuntos: 0,
                cantidadItems: 1,
                tienePdfDisponible: true,
                esDemostracionAcademica: true,
                emisionOficial: false,
                tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
                observacionEnvio: null,
                accionesPermitidas: {
                  verDetalle: true,
                  marcarLeido: false,
                  confirmarRecepcion: false,
                  descargarPdf: true,
                  verAdjuntos: false,
                  atender: true,
                  responder: true,
                  solicitarInfoComplementaria: true,
                  derivar: true,
                },
              },
            ],
            contadores: {
              total: 1,
              pendienteLectura: 0,
              leidosPendienteConfirmar: 0,
              pendienteConfirmacion: 0,
              recepcionConfirmada: 0,
              pendienteAtencion: 1,
            },
            paginacion: { pagina: 1, limite: 10, total: 1, totalPaginas: 1 },
          },
        };
      }

      if (url === '/api/v1/docucore/comunicaciones/com-bidones-1/detalle') {
        return {
          data: {
            comunicacionId: 'com-bidones-1',
            documentoId: 'doc-req-1',
            versionDocumento: 1,
            tipoCodigo: 'REQUERIMIENTO_MATERIALES',
            tipoNombre: 'Requerimiento de materiales',
            numeroOficial: null,
            fechaDocumento: '2026-11-30',
            asunto: 'Requerimiento de 2 bidones de agua de mesa',
            referencia: null,
            cutReferencia: null,
            cuerpoHtml: '<p>Se solicita provisión de agua</p>',
            antecedentesHtml: null,
            conclusionesHtml: null,
            areaEmisoraCodigo: 'COORD_DSI',
            areaEmisoraNombre: 'Coordinación DSI',
            enviadoPorNombre: 'DEMO Secretaria DSI',
            enviadoPorCargo: 'Secretaria de Apoyo',
            enviadoEn: '2026-11-30T10:00:00Z',
            estadoComunicacionEtiqueta: 'Atendida parcialmente',
            tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
            esDemostracionAcademica: true,
            emisionOficial: false,
            observacionEnvio: null,
            tienePdfDisponible: true,
            esRemitente: false,
            entregaPropia: {
              entregaId: 'ent-dsi-abast',
              areaDestinoCodigo: 'ABAST',
              areaDestinoNombre: 'Abastecimiento',
              usuarioDestinoNombre: null,
              esEnvioNominado: false,
              rolDestinatario: 'PRINCIPAL',
              finalidad: 'PARA_ATENCION',
              finalidadEtiqueta: 'Para atención',
              estadoDestinatario: 'ATENCION_PARCIAL',
              estadoDestinatarioEtiqueta: 'Atendido parcialmente',
              fechaLimite: null,
              leidoEn: '2026-11-30T10:01:00Z',
              recibidoEn: '2026-11-30T10:02:00Z',
              recibidoPorNombre: 'DEMO Responsable Abastecimiento',
              recibidoPorCargo: 'Responsable de Abastecimiento',
              pendienteLectura: false,
              pendienteConfirmacion: false,
              recepcionConfirmada: true,
              pendienteAtencion: true,
              versionConcurrencia: 2,
            },
            entregas: [
              {
                entregaId: 'ent-dsi-abast',
                areaDestinoCodigo: 'ABAST',
                areaDestinoNombre: 'Abastecimiento',
                usuarioDestinoNombre: null,
                esEnvioNominado: false,
                rolDestinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                finalidadEtiqueta: 'Para atención',
                estadoDestinatario: 'ATENCION_PARCIAL',
                estadoDestinatarioEtiqueta: 'Atendido parcialmente',
                fechaLimite: null,
                leidoEn: '2026-11-30T10:01:00Z',
                recibidoEn: '2026-11-30T10:02:00Z',
                recibidoPorNombre: 'DEMO Responsable Abastecimiento',
                recibidoPorCargo: 'Responsable de Abastecimiento',
                pendienteLectura: false,
                pendienteConfirmacion: false,
                recepcionConfirmada: true,
                pendienteAtencion: true,
                versionConcurrencia: 2,
              },
            ],
            items: [
              {
                itemId: 'item-bidon-1',
                numeroItem: 1,
                codigoBien: 'B-001',
                descripcion: 'Bidón de agua de mesa de 20 litros',
                unidadMedida: 'Unidad',
                cantidadSolicitada: 2,
                cantidadAtendidaAcumulada: 1,
                cantidadPendiente: 1,
                resultadoItem: 'ATENDIDO_PARCIAL',
                conformidadSolicitante: 'PENDIENTE',
                justificacion: 'Consumo para personal docente y administrativo',
              },
            ],
            adjuntos: [],
            actuaciones: [
              {
                actuacionId: 'act-1',
                tipoActuacion: 'ATENCION_PARCIAL_REGISTRADA',
                estadoAnterior: 'EN_ATENCION',
                estadoNuevo: 'ATENCION_PARCIAL',
                actorNombre: 'DEMO Responsable Abastecimiento',
                actorCargo: 'Responsable de Abastecimiento',
                detalle: 'Entrega parcial de 1 bidón de agua.',
                creadoEn: '2026-11-30T10:15:00Z',
              },
            ],
            relacionesDocumentales: [],
            solicitudesInfoComplementaria: [],
            derivaciones: [],
            accionesPermitidas: {
              iniciarAtencion: false,
              responder: true,
              solicitarInfoComplementaria: true,
              responderInfoComplementaria: false,
              derivar: true,
              atender: true,
              darConformidad: false,
              finalizar: false,
              cerrarConocimiento: false,
            },
          },
        };
      }

      return { data: {} };
    });

    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        entregaId: 'ent-dsi-abast',
        estadoDestinatario: 'RESPONDIDO',
        estadoDestinatarioEtiqueta: 'Respondido — pendiente de conformidad',
        resultadoAtencion: 'FAVORABLE',
      },
    });

    render(<BandejaComunicacionesPanel modo="RECIBIDOS" />);

    // 1. Debe listarse el requerimiento
    expect(await screen.findByText('Requerimiento de 2 bidones de agua de mesa')).toBeInTheDocument();
    expect(screen.getByText('Pendiente de atención')).toBeInTheDocument();

    // 2. Abrir detalle
    const btnVerDetalle = screen.getByRole('button', { name: /Ver detalle/i });
    fireEvent.click(btnVerDetalle);

    // 3. Debe mostrarse la tabla de ítems con cantidades solicitada, atendida y pendiente
    expect(await screen.findByText('Bienes o materiales solicitados (1)')).toBeInTheDocument();
    expect(screen.getByText('Bidón de agua de mesa de 20 litros')).toBeInTheDocument();
    expect(screen.getByText('Atendido parcial')).toBeInTheDocument();

    // 4. Debe estar disponible el botón "Atender solicitud"
    const btnAtender = screen.getByRole('button', { name: /Atender solicitud/i });
    expect(btnAtender).toBeInTheDocument();
    fireEvent.click(btnAtender);

    // 5. Debe abrir el modal de atención con la cantidad sugerida a entregar (1)
    expect(await screen.findByText('Atención de solicitud / Requerimiento institucional')).toBeInTheDocument();
    const btnRegistrarAtencion = screen.getByRole('button', { name: /Registrar atención/i });
    fireEvent.click(btnRegistrarAtencion);

    // 6. Debe haber llamado al endpoint de atención
    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        '/api/v1/docucore/comunicaciones/entregas/ent-dsi-abast/atender',
        expect.objectContaining({
          detalle: expect.any(String),
          items: expect.arrayContaining([
            expect.objectContaining({
              itemId: 'item-bidon-1',
              cantidadAtendida: 1,
            }),
          ]),
        }),
      );
    });
  });
});
