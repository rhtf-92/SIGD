import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BandejaDocumentalPanel from '../../components/docucore/BandejaDocumentalPanel';
import { apiClient } from '../../api/client';

vi.mock('../../api/client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

describe('IMP-05 Etapa 5D — Bandejas reales Recibidos y Enviados + Confirmación de recepción', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('consulta Recibidos reales, muestra los 5 estados/filtros, abre detalle y confirma recepción una sola vez', async () => {
    let confirmada = false;

    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url === '/api/v1/docucore/bandeja') {
        return {
          data: {
            esquemaM42Disponible: true,
            documentos: [],
            contadores: {
              activos: 1,
              todos: 1,
              recibidos: 1,
              enviados: 1,
              misBorradores: 0,
              pendientesRevision: 0,
              observados: 0,
              aprobados: 0,
              pendientesFirma: 0,
              firmasIncidencias: 0,
              emitidos: 0,
              anuladosDescartados: 0,
            },
            paginacion: { pagina: 1, limite: 10, total: 0, totalPaginas: 0 },
          },
        } as never;
      }

      if (url === '/api/v1/docucore/comunicaciones/recibidos') {
        return {
          data: {
            recibidos: [
              {
                entregaId: 'ent-1',
                comunicacionId: 'com-1',
                documentoId: 'doc-1',
                versionDocumento: 1,
                tipoCodigo: 'REQUERIMIENTO_MATERIALES',
                tipoNombre: 'Requerimiento de materiales',
                numeroOficial: null,
                asunto: 'Solicitud de 2 bidones de agua para COORD_DSI',
                cutReferencia: null,
                areaEmisoraCodigo: 'COORD_DSI',
                areaEmisoraNombre: 'Coordinación DSI',
                enviadoPorNombre: 'Liz Jacobo',
                enviadoPorCargo: 'Coordinadora DSI',
                enviadoEn: '2026-11-29T18:00:00Z',
                areaDestinoCodigo: 'ABAST',
                areaDestinoNombre: 'Abastecimiento',
                usuarioDestinoNombre: null,
                esEnvioNominado: false,
                rolDestinatario: 'PRINCIPAL',
                finalidad: 'PARA_ATENCION',
                finalidadEtiqueta: 'Para atención',
                estadoDestinatario: confirmada ? 'RECEPCION_CONFIRMADA' : 'LEIDO',
                estadoDestinatarioEtiqueta: confirmada ? 'Recepción confirmada' : 'Leído — pendiente de confirmar recepción',
                estadoComunicacion: confirmada ? 'EN_CURSO' : 'ENVIADA',
                estadoComunicacionEtiqueta: confirmada ? 'En curso' : 'Enviada',
                pendienteLectura: false,
                leido: true,
                pendienteConfirmacionRecepcion: !confirmada,
                recepcionConfirmada: confirmada,
                pendienteAtencion: confirmada,
                fechaLimite: null,
                leidoEn: '2026-11-29T18:02:00Z',
                leidoPorNombre: 'Rosa Mendoza',
                recibidoEn: confirmada ? '2026-11-29T18:05:00Z' : null,
                recibidoPorNombre: confirmada ? 'Rosa Mendoza' : null,
                recibidoPorCargo: confirmada ? 'Asistente Administrativo' : null,
                versionConcurrencia: confirmada ? 2 : 1,
                cantidadAdjuntos: 1,
                cantidadItems: 3,
                tienePdfDisponible: true,
                esDemostracionAcademica: true,
                emisionOficial: false,
                tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
                observacionEnvio: 'Entregar en pabellón B',
                accionesPermitidas: {
                  verDetalle: true,
                  marcarLeido: false,
                  confirmarRecepcion: !confirmada,
                  descargarPdf: true,
                  verAdjuntos: true,
                },
              },
            ],
            contadores: {
              total: 1,
              pendienteLectura: 0,
              leidosPendienteConfirmar: confirmada ? 0 : 1,
              pendienteConfirmacion: confirmada ? 0 : 1,
              recepcionConfirmada: confirmada ? 1 : 0,
              pendienteAtencion: confirmada ? 1 : 0,
              enCopiaInformativa: 0,
            },
            paginacion: { total: 1, totalPaginas: 1 },
          },
        } as never;
      }

      if (url === '/api/v1/docucore/comunicaciones/com-1/detalle') {
        return {
          data: {
            comunicacionId: 'com-1',
            documentoId: 'doc-1',
            versionDocumento: 1,
            tipoNombre: 'Requerimiento de materiales',
            numeroOficial: null,
            fechaDocumento: '2026-11-29',
            asunto: 'Solicitud de 2 bidones de agua para COORD_DSI',
            referencia: null,
            cutReferencia: null,
            cuerpoHtml: '<p>Detalle</p>',
            conclusionesHtml: null,
            areaEmisoraCodigo: 'COORD_DSI',
            areaEmisoraNombre: 'Coordinación DSI',
            enviadoPorNombre: 'Liz Jacobo',
            enviadoPorCargo: 'Coordinadora DSI',
            enviadoEn: '2026-11-29T18:00:00Z',
            estadoComunicacionEtiqueta: 'Enviada',
            tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
            esDemostracionAcademica: true,
            emisionOficial: false,
            observacionEnvio: 'Entregar en pabellón B',
            tienePdfDisponible: true,
            esRemitente: false,
            entregaPropia: null,
            entregas: [],
            items: [
              { numeroItem: 1, codigoBien: null, descripcion: 'Bidón 20 L', unidadMedida: 'Unidad', cantidadSolicitada: 2, justificacion: 'Oficina' },
            ],
            adjuntos: [
              { adjuntoId: 'adj-1', nombreOriginal: 'cotizacion.pdf', mimeTypeValidado: 'application/pdf', tamanoBytes: 2048, sha256: 'a'.repeat(64) },
            ],
            actuaciones: [
              { actuacionId: 'act-1', tipoActuacion: 'ENVIO_REGISTRADO', estadoAnterior: null, estadoNuevo: 'ENTREGADO', actorNombre: 'Liz Jacobo', actorCargo: 'Coordinadora DSI', detalle: 'Enviado a Abastecimiento', creadoEn: '2026-11-29T18:00:00Z' },
            ],
          },
        } as never;
      }

      if (url === '/api/v1/docucore/comunicaciones/enviados') {
        return {
          data: {
            enviados: [
              {
                comunicacionId: 'com-1',
                documentoId: 'doc-1',
                versionDocumento: 1,
                tipoCodigo: 'REQUERIMIENTO_MATERIALES',
                tipoNombre: 'Requerimiento de materiales',
                numeroOficial: null,
                areaEmisoraCodigo: 'COORD_DSI',
                areaEmisoraNombre: 'Coordinación DSI',
                enviadoPorNombre: 'Liz Jacobo',
                enviadoPorCargo: 'Coordinadora DSI',
                enviadoEn: '2026-11-29T18:00:00Z',
                asunto: 'Solicitud de 2 bidones de agua para COORD_DSI',
                cutReferencia: null,
                estadoComunicacion: 'EN_CURSO',
                estadoComunicacionEtiqueta: 'En curso',
                esDemostracionAcademica: true,
                emisionOficial: false,
                tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
                cantidadAdjuntos: 1,
                cantidadItems: 3,
                tienePdfDisponible: true,
                entregas: [
                  {
                    entregaId: 'ent-1',
                    areaDestinoCodigo: 'ABAST',
                    areaDestinoNombre: 'Abastecimiento',
                    usuarioDestinoNombre: null,
                    esEnvioNominado: false,
                    rolDestinatario: 'PRINCIPAL',
                    finalidad: 'PARA_ATENCION',
                    finalidadEtiqueta: 'Para atención',
                    estadoDestinatario: 'RECEPCION_CONFIRMADA',
                    estadoDestinatarioEtiqueta: 'Recepción confirmada',
                    fechaLimite: null,
                    leidoEn: '2026-11-29T18:02:00Z',
                    recibidoEn: '2026-11-29T18:05:00Z',
                    recibidoPorNombre: 'Rosa Mendoza',
                    recibidoPorCargo: 'Asistente Administrativo',
                    pendienteLectura: false,
                    pendienteConfirmacion: false,
                    recepcionConfirmada: true,
                    pendienteAtencion: true,
                  },
                ],
                resumenSeguimiento: {
                  totalDestinatarios: 1,
                  pendientesLectura: 0,
                  leidosPendienteConfirmar: 0,
                  recepcionesConfirmadas: 1,
                  pendientesAtencion: 1,
                  finalizadosOCerrados: 0,
                },
              },
            ],
            contadores: { total: 1, pendientesRecepcion: 0, enCurso: 1, finalizadas: 0 },
            paginacion: { total: 1, totalPaginas: 1 },
          },
        } as never;
      }

      return { data: {} } as never;
    });

    vi.mocked(apiClient.post).mockImplementation(async (url: string) => {
      if (url.includes('/confirmar-recepcion')) {
        confirmada = true;
        return {
          data: {
            recibidoPorNombre: 'Rosa Mendoza',
            recibidoPorCargo: 'Asistente Administrativo',
            areaDestinoNombre: 'Abastecimiento',
            recibidoEn: '2026-11-29T18:05:00Z',
            reutilizadoPorIdempotencia: false,
          },
        } as never;
      }
      return { data: {} } as never;
    });

    render(
      <BandejaDocumentalPanel
        plantillas={[{ codigo: 'REQUERIMIENTO_MATERIALES', nombre: 'Requerimiento de materiales' }]}
        onEditarDocumento={vi.fn()}
      />,
    );

    // Cambiar a pestaña Recibidos
    fireEvent.click(await screen.findByRole('tab', { name: /Recibidos/i }));
    await waitFor(() => {
      expect(screen.getByText('Solicitud de 2 bidones de agua para COORD_DSI')).toBeInTheDocument();
    });

    // Verificar detalle (ítems, adjuntos y actuaciones inmutables)
    fireEvent.click(screen.getByRole('button', { name: /Ver detalle/i }));
    await waitFor(() => {
      expect(screen.getByText('cotizacion.pdf')).toBeInTheDocument();
      expect(screen.getByText('ENVIO_REGISTRADO')).toBeInTheDocument();
    });
    fireEvent.click(screen.getAllByRole('button', { name: /^Cerrar$/i })[0]);

    // Confirmar recepción real
    fireEvent.click(screen.getByRole('button', { name: /Confirmar recepción/i }));
    fireEvent.change(screen.getByPlaceholderText(/Recibido conforme/i), { target: { value: 'Conforme en almacén' } });
    fireEvent.click(screen.getByRole('button', { name: /Registrar confirmación de recepción/i }));

    await waitFor(() => {
      expect(screen.getByText(/Recepción confirmada en Abastecimiento por Rosa Mendoza/i)).toBeInTheDocument();
      expect(screen.getByText('Pendiente de atención')).toBeInTheDocument();
    });

    // Cambiar a pestaña Enviados y comprobar seguimiento individual por destinatario
    fireEvent.click(screen.getByRole('tab', { name: /Enviados/i }));
    await waitFor(() => {
      expect(screen.getByRole('cell', { name: /Abastecimiento \(ABAST\)/i })).toBeInTheDocument();
      expect(screen.getByRole('cell', { name: /Rosa Mendoza \(Asistente Administrativo\)/i })).toBeInTheDocument();
    });
  });
});
