import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RequerimientosInternosPage from '../../../src/pages/documentos/RequerimientosInternosPage';
import { requerimientosInternosService } from '../../../src/services/requerimientosInternos.service';

vi.mock('../../../src/services/requerimientosInternos.service', () => ({
  requerimientosInternosService: {
    listarBandeja: vi.fn(),
    listarNotificaciones: vi.fn(),
    crearBorrador: vi.fn(),
    actualizarBorrador: vi.fn(),
    emitir: vi.fn(),
    observar: vi.fn(),
    responderObservacion: vi.fn(),
    adjuntarSustento: vi.fn(),
    descargarPdfBlob: vi.fn(),
    marcarNotificacionLeida: vi.fn(),
  },
}));

describe('Bloque 4A Frontend — RequerimientosInternosPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('muestra tabla estructurada de ítems, etapa pendiente y permite emitir borrador', async () => {
    const detalleBorrador = {
      requerimientoId: 'req-1',
      codigoBorrador: 'BORR-REQ-2026-000001',
      documentoInternoId: 'doc-1',
      numeroDocumento: null,
      numeroCorrelativo: null,
      estadoDocumentoInterno: 'BORRADOR',
      plantillaCodigo: 'REQUERIMIENTO_INTERNO_A4_V1',
      plantillaVersion: 1,
      plantillaAprobadaOficial: false,
      siglaProvisional: 'COORD-DSI',
      siglaAprobadaOficial: false,
      estado: 'BORRADOR' as const,
      etapaAutorizacionEstado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
      etapaAbastecimientoEstado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
      configCircuito: {
        configId: 'cfg-1',
        codigoCircuito: 'REQ_INT_COORD_DSI_PILOTO',
        version: 1,
        unidadRevisionAreaId: 'sda-1',
        observacionProvisionalLabHabilitada: true,
        unidadAprobadoraAreaId: null,
        autorizacionConfirmadaInstitucional: false,
        abastecimientoConfirmadoInstitucional: false,
        esProvisionalLab: true,
        aprobadoOficial: false,
        observacionInstitucional: null,
      },
      areaSolicitanteId: 'dsi-1',
      areaSolicitanteCodigo: 'COORD_DSI',
      areaSolicitanteNombre: 'Coordinación de Desarrollo de Sistemas de Información',
      areaDestinatariaId: null,
      areaDestinatariaCodigo: null,
      areaDestinatariaNombre: null,
      responsableSolicitanteId: 'u-1',
      responsableSolicitanteNombre: 'Coordinador DSI [LABORATORIO]',
      creadoPor: 'u-1',
      creadoPorNombre: 'Coordinador DSI [LABORATORIO]',
      emitidoPor: null,
      emitidoEn: null,
      asunto: 'Solicitud interna de 2 bidones de agua',
      justificacion: 'Soporte técnico en laboratorio.',
      prioridad: 'NORMAL' as const,
      observaciones: null,
      observacionRevisionActual: null,
      respuestaObservacionActual: null,
      disponibilidadInformada: null,
      cantidadAprobada: null,
      cantidadAtendida: null,
      motivoRechazo: null,
      fechaEntrega: null,
      conformidadObservacion: null,
      sha256Pdf: null,
      versionConcurrencia: 1,
      creadoEn: new Date().toISOString(),
      actualizadoEn: new Date().toISOString(),
      items: [
        {
          itemId: 'it-1',
          orden: 1,
          tipoItem: 'BIEN' as const,
          nombreBienServicio: 'Bidón de agua de mesa',
          descripcion: 'Bidón x 20L',
          cantidad: 2,
          unidadMedida: 'Bidón',
          cantidadAprobada: null,
          cantidadAtendida: null,
          observacion: null,
        },
      ],
      sustentos: [],
      historial: [
        {
          historialId: 'h-1',
          tipoEvento: 'BORRADOR_CREADO',
          estadoAnterior: null,
          estadoPosterior: 'BORRADOR',
          etapaAutorizacionSnap: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
          actorUsuarioId: 'u-1',
          actorNombre: 'Coordinador DSI',
          actorAreaCodigo: 'COORD_DSI',
          detalle: 'Borrador creado',
          creadoEn: new Date().toISOString(),
        },
      ],
      capacidades: {
        puedeEditarBorrador: true,
        puedeEmitir: true,
        puedeObservar: false,
        puedeResponderObservacion: false,
        puedeAprobar: false,
        motivoBloqueoAprobacion: 'Pendiente de configuración institucional: autoridad no confirmada.',
        puedeAbastecerOEntregar: false,
        motivoBloqueoAbastecimiento: 'Pendiente de configuración institucional: Abastecimiento/Almacén no confirmados.',
      },
    };

    (requerimientosInternosService.listarBandeja as any).mockResolvedValue({ requerimientos: [detalleBorrador] });
    (requerimientosInternosService.listarNotificaciones as any).mockResolvedValue([]);
    (requerimientosInternosService.emitir as any).mockResolvedValue({
      ...detalleBorrador,
      estado: 'PENDIENTE_REVISION',
      numeroDocumento: 'REQ-INT N.º 000001-2026-IESTP-SUIZA/COORD-DSI',
      numeroCorrelativo: 1,
    });

    render(
      <MemoryRouter>
        <RequerimientosInternosPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Bidón de agua de mesa')).toBeTruthy();
    expect(screen.getAllByText('PENDIENTE_CONFIGURACION_INSTITUCIONAL').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: /Emitir Requerimiento/i }));

    await waitFor(() => {
      expect(requerimientosInternosService.emitir).toHaveBeenCalledWith('req-1', 1);
    });
  });
});
