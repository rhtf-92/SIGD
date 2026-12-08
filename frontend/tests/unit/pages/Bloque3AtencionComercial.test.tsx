import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BandejaComercialPage from '../../../src/pages/comercial/BandejaComercialPage';
import ConsultaComercialPage from '../../../src/pages/tramite/ConsultaComercialPage';
import { atencionComercialService } from '../../../src/services/atencionComercial.service';
import { obtenerDefinicionTupa } from '../../../src/data/tupaFormulariosConfig';
import { useAuthStore } from '../../../src/stores/authStore';

vi.mock('../../../src/services/atencionComercial.service', () => ({
  atencionComercialService: {
    obtenerCatalogoPiloto: vi.fn(),
    listarBandejaArea: vi.fn(),
    obtenerDetalle: vi.fn(),
    registrarDisponibilidad: vi.fn(),
    confirmarDisponibilidadCiudadano: vi.fn(),
    aprobarPapeletaSinteticaLab: vi.fn(),
    registrarEntregaYCierre: vi.fn(),
    solicitarAccesoPublicoOtp: vi.fn(),
    confirmarAccesoPublicoOtp: vi.fn(),
  },
}));

describe('Bloque 3 Frontend — Comercial (Pichones y Mangos)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      contextoActivo: 'INSTITUCIONAL',
      usuario: {
        id: 'u-pagr',
        nombreCompleto: 'Coordinador Agropecuaria',
        correo: 'coord.pagr.lab@sigd-lab.local',
        rol: 'ESPECIALISTA',
        areaId: 'a0000000-0000-0000-0000-00000000002b',
        perfiles: ['COORDINADOR_UNIDAD'],
      } as any,
    });
  });

  it('habilita p2-fila-09 (COORD_MFOR), p2-fila-10 y p3-fila-01..07 (COORD_PAGR) como SOLICITUD_COMERCIAL manteniendo OTRO_NO_RADICABLE en PRESENCIAL_DIRECTO', () => {
    const ventasCodigos = [
      'p2-fila-09',
      'p2-fila-10',
      'p3-fila-01',
      'p3-fila-02',
      'p3-fila-03',
      'p3-fila-04',
      'p3-fila-05',
      'p3-fila-06',
      'p3-fila-07',
    ];
    for (const codigo of ventasCodigos) {
      const def = obtenerDefinicionTupa(codigo);
      expect(def?.modalidadAtencion).toBe('SOLICITUD_COMERCIAL');
      expect(def?.habilitadoDigital).toBe(true);
      if (codigo === 'p2-fila-09') {
        expect(def?.canalAtencion).toContain('COORD_MFOR');
      } else {
        expect(def?.canalAtencion).toContain('COORD_PAGR');
      }
    }

    const otroPresencial = obtenerDefinicionTupa('p4-fila-01');
    expect(otroPresencial?.modalidadAtencion).toBe('PRESENCIAL_DIRECTO');
    expect(otroPresencial?.habilitadoDigital).toBe(false);
  });

  it('renderiza BandejaComercialPage para Agropecuaria y permite registrar disponibilidad', async () => {
    const mockSol = {
      idSolicitud: 's-1',
      codigoSolicitud: 'SOL-2026-000101',
      tipoFormulario: 'VENTA_BIEN',
      codigoTupa: 'p3-fila-01',
      denominacion: 'Venta de Patos Pichones, de acuerdo al Tamaño.',
      idPersona: 'p-1',
      nombreSolicitante: 'Ciudadano Lab',
      correo: 'ciudadano.lab@sigd-lab.local',
      telefono: '961111222',
      montoTotal: 120,
      datosFormulario: {},
      estado: 'SOLICITADA',
      observacion: null,
      observacionOperativa: null,
      fechaSolicitud: '2026-11-26T15:00:00Z',
      fechaActualizacion: '2026-11-26T15:00:00Z',
      fechaEntrega: null,
      areaAsignadaId: 'a0000000-0000-0000-0000-00000000002b',
      areaAsignadaCodigo: 'COORD_PAGR',
      areaAsignadaNombre: 'Coordinación de Producción Agropecuaria',
      varianteCodigo: 'MACHOS',
      precioUnitarioAplicado: 40,
      unidadMedida: 'Unidad',
      cantidadSolicitada: 3,
      cantidadDisponible: null,
      cantidadOfrecida: null,
      cantidadAceptada: null,
      cantidadEntregada: null,
      versionConcurrencia: 1,
      requierePago: true,
      requiereAutorizacionSalida: true,
      autorizacionSalidaEstado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
      autorizacionSalidaRef: null,
      esProvisionalLab: true,
      ordenPago: null,
      autorizaciones: [],
      historial: [],
    };
    vi.mocked(atencionComercialService.listarBandejaArea).mockResolvedValue({
      area: { id: 'a-1', codigo: 'COORD_PAGR', nombre: 'Coordinación de Producción Agropecuaria' },
      solicitudes: [mockSol],
    });
    vi.mocked(atencionComercialService.registrarDisponibilidad).mockResolvedValue({
      ...mockSol,
      estado: 'DISPONIBILIDAD_CONFIRMADA',
      cantidadDisponible: 3,
      cantidadOfrecida: 3,
      versionConcurrencia: 2,
    });

    render(
      <MemoryRouter>
        <BandejaComercialPage />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText('SOL-2026-000101')).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', { name: /Registrar Disponibilidad/i }));

    await waitFor(() => {
      expect(atencionComercialService.registrarDisponibilidad).toHaveBeenCalledWith(
        'SOL-2026-000101',
        expect.objectContaining({ cantidadDisponible: 3, cantidadOfrecida: 3 }),
      );
    });
  });

  it('renderiza ConsultaComercialPage sin revelar datos antes de confirmar OTP', async () => {
    render(
      <MemoryRouter>
        <ConsultaComercialPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Consulta Segura de Solicitud Comercial')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Solicitar Código OTP/i })).toBeTruthy();
  });
});
