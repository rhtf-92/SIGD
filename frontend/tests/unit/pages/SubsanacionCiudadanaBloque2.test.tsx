import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SubsanacionCiudadanaModal from '../../../src/components/tramite/SubsanacionCiudadanaModal';
import MisExpedientesPage from '../../../src/pages/tramite/MisExpedientesPage';
import { apiClient } from '../../../src/api/client';
import { useAuthStore } from '../../../src/stores/authStore';

vi.mock('../../../src/api/client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

describe('Bloque 2 Frontend — Subsanación Ciudadana', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      accessToken: 'jwt-ciudadano',
      refreshToken: null,
      isAuthenticated: true,
      usuario: {
        id: 'u-1',
        nombreCompleto: 'Ciudadano Lab',
        correo: 'ciudadano.lab@sigd-lab.local',
        rol: 'CIUDADANO',
      },
    });
  });

  it('permite visualizar observación textual y enviar subsanación con 0 archivos mostrando constancia', async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({
        data: {
          expedienteId: 'exp-obs-1',
          cut: 'EXP-2026-000101',
          asunto: 'Certificado de Estudios',
          estadoExpediente: 'OBSERVADO',
          puedeSubsanar: true,
          motivoBloqueo: null,
          requiereDocumentoAdjunto: false,
          permiteSoloTexto: true,
          observacionActual: {
            idObservacion: 'obs-1',
            expedienteId: 'exp-obs-1',
            numeroObservacion: 1,
            estadoObservacion: 'OBSERVADO',
            estadoAnteriorExpediente: 'EN_REVISION',
            motivo: 'Precisar semestre de egreso exacto.',
            areaObservacionId: 'area-sec',
            areaObservacionNombre: 'Secretaría Académica',
            requisitosAfectados: [],
            requisitosAfectadosDetalle: [],
            creadoEn: '2026-11-26T10:00:00Z',
          },
          historialObservaciones: [],
        },
      })
      .mockResolvedValueOnce({
        data: {
          expedienteId: 'exp-obs-1',
          cut: 'EXP-2026-000101',
          asunto: 'Certificado de Estudios',
          estadoExpediente: 'SUBSANADO',
          puedeSubsanar: false,
          motivoBloqueo: 'La subsanación ya fue presentada.',
          requiereDocumentoAdjunto: false,
          permiteSoloTexto: true,
          observacionActual: {
            idObservacion: 'obs-1',
            expedienteId: 'exp-obs-1',
            numeroObservacion: 1,
            estadoObservacion: 'SUBSANADO',
            estadoAnteriorExpediente: 'EN_REVISION',
            motivo: 'Precisar semestre de egreso exacto.',
            motivoSubsanacion: 'Egresado en el periodo 2025-II.',
            numeroConstancia: 'CONST-SUB-EXP-2026-000101-A1B2',
            subsanadoEn: '2026-11-26T10:15:00Z',
            areaObservacionId: 'area-sec',
            areaObservacionNombre: 'Secretaría Académica',
            requisitosAfectados: [],
            requisitosAfectadosDetalle: [],
            creadoEn: '2026-11-26T10:00:00Z',
          },
          historialObservaciones: [],
        },
      });

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        ok: true,
        estado: 'SUBSANADO',
        estadoRutaDoc: 'SUBSANADO',
        expedienteId: 'exp-obs-1',
        cut: 'EXP-2026-000101',
        movimientoId: 'mov-1',
        areaCustodiaId: 'area-sec',
        numeroConstancia: 'CONST-SUB-EXP-2026-000101-A1B2',
        fechaSubsanacion: '2026-11-26T10:15:00Z',
        canalSubsanacion: 'CUENTA_AUTENTICADA',
        motivoSubsanacion: 'Egresado en el periodo 2025-II.',
        documentosAdjuntos: [],
        constancia: {
          numeroConstancia: 'CONST-SUB-EXP-2026-000101-A1B2',
          cut: 'EXP-2026-000101',
          fechaHora: '2026-11-26T10:15:00Z',
          estadoResultante: 'SUBSANADO',
          canal: 'CUENTA_AUTENTICADA',
          cantidadAdjuntos: 0,
          hashIntegridad: 'a'.repeat(64),
        },
      },
    });

    const onSubsanadoSuccess = vi.fn();
    render(
      <SubsanacionCiudadanaModal
        isOpen
        expedienteId="exp-obs-1"
        onClose={vi.fn()}
        onSubsanadoSuccess={onSubsanadoSuccess}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Precisar semestre de egreso exacto/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/0 archivos/i)).toBeInTheDocument();

    const textarea = screen.getByLabelText(/Respuesta \/ aclaración ciudadana/i);
    fireEvent.change(textarea, { target: { value: 'Egresado en el periodo 2025-II.' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar Subsanación Formal/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/CONST-SUB-EXP-2026-000101-A1B2/).length).toBeGreaterThanOrEqual(1);
    });
    expect(onSubsanadoSuccess).toHaveBeenCalledTimes(1);
    expect(apiClient.post).toHaveBeenCalledWith(
      '/api/v1/tramites/expedientes/exp-obs-1/subsanaciones',
      expect.objectContaining({
        textoRespuesta: 'Egresado en el periodo 2025-II.',
        documentosAdjuntos: [],
      }),
      expect.any(Object),
    );
  });

  it('muestra botón Subsanar observación en MisExpedientesPage para expedientes OBSERVADO', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.includes('/mis-expedientes')) {
        return {
          data: [
            {
              expedienteId: 'exp-obs-2',
              cut: 'EXP-2026-000202',
              codigoExpediente: 'EXP-2026-000202',
              numero: 'EXP-2026-000202',
              asunto: 'Solicitud de Duplicado',
              tipoDocumento: 'SOLICITUD',
              tipoTramite: 'Duplicado de Certificado',
              estado: 'OBSERVADO',
              fechaRadicacion: '2026-11-26T09:00:00Z',
              canalIngreso: 'MESA_VIRTUAL',
              totalFolios: 2,
            },
          ],
        } as any;
      }
      return { data: [] } as any;
    });

    render(
      <MemoryRouter>
        <MisExpedientesPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Subsanar observación/i })).toBeInTheDocument();
    });
  });
});
