import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SplashScreen from '@/components/common/SplashScreen';
import { StepConfirmacion } from '@/components/tramite/WizardSteps/StepConfirmacion';
import { StepIdentificacion } from '@/components/tramite/WizardSteps/StepIdentificacion';
import { apiClient } from '@/api/client';
import * as radicacionPublicaService from '@/services/radicacionPublicaService';
import { useAuthStore } from '@/stores/authStore';
import { ApiHttpError } from '@/types/api';
import { INITIAL_WIZARD_STATE, type TramiteWizardState } from '@/types/tramiteWizardState';

describe('UX radicación pública Paso 1 / Paso 4 y SplashScreen limpio', () => {
  beforeEach(() => {
    useAuthStore.setState({ accessToken: null, refreshToken: null, usuario: null, isAuthenticated: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('SplashScreen ya no superpone ningún velo ni texto Cargando 100% sobre la portada', () => {
    const { container } = render(<SplashScreen />);
    expect(container).toBeEmptyDOMElement();
  });

  it('Paso 1 alerta inmediatamente si verificarIdentidadPublica requiere verificación y no avanza al Paso 2', async () => {
    const user = userEvent.setup();
    vi.spyOn(radicacionPublicaService, 'verificarIdentidadPublica').mockResolvedValue({
      requiereVerificacion: true,
      code: 'VERIFICACION_IDENTIDAD_REQUERIDA',
      message: 'Necesitamos verificar tus datos',
    });

    const onNext = vi.fn();
    let state = {
      ...INITIAL_WIZARD_STATE.identificacion,
      tipoDocumento: 'DNI' as const,
      numeroDocumento: '74123456',
      nombres: 'Carlos',
      apellidos: 'Mendoza',
      correo: 'carlos@example.com',
      telefono: '961234567',
    };
    const dispatch = vi.fn((action) => {
      if (action.type === 'UPDATE_IDENTIFICACION') {
        state = { ...state, ...action.payload };
      }
    });

    render(
      <MemoryRouter>
        <StepIdentificacion data={state} dispatch={dispatch} onNext={onNext} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: /Siguiente/i }));

    expect(await screen.findByText('Necesitamos verificar tus datos')).toBeInTheDocument();
    expect(onNext).not.toHaveBeenCalled();
  });

  it('Paso 4 ubica el banner de error junto al botón Radicar Trámite y registra texto legible en console.error (sin [object Object])', async () => {
    const user = userEvent.setup();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(radicacionPublicaService, 'publicAvailability').mockResolvedValue([
      { id: '3443d0c0-ebaf-48d2-a4d0-2c32ec1fc6dd', habilitado: true, motivo: 'Disponible' },
    ]);
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: [
        {
          id: '3443d0c0-ebaf-48d2-a4d0-2c32ec1fc6dd',
          codigo: 'SUZ26-005',
          denominacion: 'Certificado Modular',
          vigente: true,
        },
      ],
    } as never);
    vi.spyOn(radicacionPublicaService, 'submitPublicRequest').mockRejectedValue(
      new ApiHttpError({
        type: 'https://sigd.iestpsuiza.edu.pe/errors/verificacion_identidad_requerida',
        title: 'Conflict',
        status: 409,
        detail: 'Algunos de los datos ingresados podrían estar relacionados con un registro existente.',
        instance: '/radicar',
        code: 'VERIFICACION_IDENTIDAD_REQUERIDA',
        category: 'Validation',
        correlationId: 'cid-1',
        retryable: false,
      }),
    );

    let currentError: string | null = null;
    const state: TramiteWizardState = {
      ...INITIAL_WIZARD_STATE,
      currentStep: 4,
      identificacion: {
        tipoDocumento: 'DNI',
        numeroDocumento: '74123456',
        nombres: 'Valeria',
        apellidos: 'Quispe',
        correo: 'valeria@example.com',
        telefono: '961234567',
      },
      documentos: {
        ...INITIAL_WIZARD_STATE.documentos,
        tipoTramiteId: '3443d0c0-ebaf-48d2-a4d0-2c32ec1fc6dd',
        asunto: 'Solicitud de Certificado Modular de prueba',
        numeroFolios: 0,
        archivos: [],
      },
      declaracionJurada: {
        aceptaTerminos: true,
        declaracionVeracidad: true,
        autorizaNotificacionCasilla: false,
      },
      error: currentError,
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <StepConfirmacion
            state={state}
            dispatch={(a) => {
              if (a.type === 'SET_ERROR') currentError = a.payload;
            }}
            onBack={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const boton = await screen.findByRole('button', { name: /Radicar Trámite/i });
    await user.click(boton);

    await waitFor(() => {
      expect(screen.getByText('Necesitamos verificar tus datos')).toBeInTheDocument();
    });

    const card = screen.getByRole('alert');
    expect(Boolean(card.compareDocumentPosition(boton) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('HTTP 409'));
    expect(errSpy.mock.calls.some((args) => args.some((a) => typeof a === 'object'))).toBe(false);
    rerender(<></>);
  });
});
