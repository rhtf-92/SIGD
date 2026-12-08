import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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

describe('Bloque 4B-1 Frontend — Preparación Circuito 4 Etapas y Diferenciación de Cantidades', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('muestra 4 etapas, panel circuito solo lectura, cantidades separadas y oculta botones operativos sin competencia', async () => {
    const detalle = {
      requerimientoId: 'req-4b1-1',
      codigoBorrador: 'BORR-REQ-2026-000010',
      documentoInternoId: 'doc-4b1-1',
      numeroDocumento: 'REQ-INT N.º 000001-2026-IESTP-SUIZA/COORD-DSI',
      numeroCorrelativo: 1,
      estadoDocumentoInterno: 'EMITIDO',
      plantillaCodigo: 'REQUERIMIENTO_INTERNO_A4_V1',
      plantillaVersion: 1,
      plantillaAprobadaOficial: false,
      siglaProvisional: 'COORD-DSI',
      siglaAprobadaOficial: false,
      estado: 'PENDIENTE_REVISION' as const,
      etapaRevisionEstado: 'EN_REVISION_PROVISIONAL_LAB',
      etapaAutorizacionEstado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
      etapaAbastecimientoEstado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
      etapaEntregaEstado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
      configCircuito: {
        configId: 'cfg-1',
        codigoCircuito: 'REQ_INT_COORD_DSI_PILOTO',
        version: 1,
        unidadRevisionAreaId: 'sda-1',
        unidadRevisionCodigo: 'SDA',
        unidadRevisionNombre: 'Subdirección Académica',
        observacionProvisionalLabHabilitada: true,
        unidadAprobadoraAreaId: null,
        unidadAprobadoraCodigo: null,
        unidadAprobadoraNombre: null,
        autorizacionConfirmadaInstitucional: false,
        unidadAbastecimientoAreaId: null,
        unidadEjecutoraAreaId: null,
        abastecimientoConfirmadoInstitucional: false,
        unidadEntregaAreaId: null,
        entregaConfirmadaInstitucional: false,
        conformidadCargoCodigo: null,
        conformidadPerfilCodigo: null,
        conformidadConfirmadaInstitucional: false,
        esProvisionalLab: true,
        aprobadoOficial: false,
        observacionInstitucional: 'Etapas dependientes de confirmación organizacional.',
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
      emitidoPor: 'u-1',
      emitidoEn: new Date().toISOString(),
      asunto: 'Solicitud de 2 bidones de agua para COORD_DSI',
      justificacion: 'Soporte técnico de laboratorio.',
      prioridad: 'NORMAL' as const,
      observaciones: null,
      observacionRevisionActual: null,
      respuestaObservacionActual: null,
      motivoSolicitudCorreccion: null,
      disponibilidadInformada: null,
      cantidadAprobada: 2,
      cantidadAtendida: 1,
      motivoRechazo: null,
      fechaEntrega: null,
      conformidadObservacion: null,
      sha256Pdf: 'abc123',
      versionConcurrencia: 2,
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
          cantidadAprobada: 2,
          disponibilidadInformada: 2,
          cantidadAtendida: 1,
          saldoPendiente: 1,
          motivoAtencionParcial: 'Stock temporal parcial de 1 bidón',
          motivoRechazo: null,
          observacion: null,
        },
      ],
      sustentos: [],
      entregas: [],
      historial: [],
      capacidades: {
        puedeEditarBorrador: false,
        puedeEmitir: false,
        puedeObservar: false,
        puedeResponderObservacion: false,
        puedeAprobar: false,
        motivoBloqueoAprobacion: 'Pendiente de configuración institucional: autoridad y unidad competente no confirmadas.',
        puedeAbastecerOEntregar: false,
        motivoBloqueoAbastecimiento: 'Pendiente de configuración institucional: Abastecimiento/Almacén/Ejecutora no confirmados.',
        puedeEntregar: false,
        motivoBloqueoEntrega: 'Pendiente de configuración institucional: unidad responsable de entrega no confirmada.',
        puedeDarConformidad: false,
        motivoBloqueoConformidad: 'Pendiente de configuración institucional: rol o unidad de conformidad no confirmados.',
      },
    };

    (requerimientosInternosService.listarBandeja as any).mockResolvedValue({ requerimientos: [detalle] });
    (requerimientosInternosService.listarNotificaciones as any).mockResolvedValue([]);

    render(
      <MemoryRouter>
        <RequerimientosInternosPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/1\. Revisión Técnica/i)).toBeTruthy();
    expect(screen.getByText(/2\. Autorización Institucional/i)).toBeTruthy();
    expect(screen.getByText(/3\. Abastecimiento \/ Ejecutora/i)).toBeTruthy();
    expect(screen.getByText(/4\. Entrega y Conformidad/i)).toBeTruthy();
    expect(screen.getByText(/Circuito institucional previsto \(solo lectura\)/i)).toBeTruthy();
    expect(screen.getByText(/Stock temporal parcial de 1 bidón/i)).toBeTruthy();
    expect(screen.getByText(/Saldo Pend\./i)).toBeTruthy();

    // No deben existir botones operativos de aprobar, despachar o entregar sin competencia ni config
    expect(screen.queryByRole('button', { name: /Aprobar Requerimiento/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Registrar Entrega/i })).toBeNull();
  });
});
