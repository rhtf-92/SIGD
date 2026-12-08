import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditarMemorandoPage } from '../../../src/pages/documentos/EditarMemorandoPage';
import { useAuthStore } from '../../../src/stores/authStore';

const crearMutateMock = vi.fn();
const actualizarMutateMock = vi.fn();

vi.mock('../../../src/components/documentos/PanelVistaPreviaA4', () => ({
  PanelVistaPreviaA4: ({ plantillaCodigo }: { plantillaCodigo?: string }) => (
    <div data-testid="mock-panel-preview" data-plantilla={plantillaCodigo}>
      Preview:{plantillaCodigo}
    </div>
  ),
}));

vi.mock('../../../src/components/documentos/ModalVistaPreviaPdf', () => ({
  ModalVistaPreviaPdf: () => null,
}));

vi.mock('../../../src/services/memorandos.service', async () => {
  const actual = await vi.importActual<typeof import('../../../src/services/memorandos.service')>(
    '../../../src/services/memorandos.service',
  );
  return {
    ...actual,
    useObtenerMemorando: () => ({ data: undefined, isLoading: false, refetch: vi.fn() }),
    useCapacidadesMemorando: () => ({ data: { puede_redactar: true, puede_preparar_firma: true } }),
    useActualizarMemorandoBorrador: () => ({ mutateAsync: actualizarMutateMock, isPending: false }),
    usePrepararMemorandoParaFirma: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useEstadoMecanismoFirma: () => ({ data: undefined }),
    useEvidenciaFirmaMemorando: () => ({ data: undefined, isError: false }),
    usePrepararPaqueteFirmaDnie: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useRegistrarCancelacionFirma: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDetalleEntregaMemorando: () => ({ data: undefined, isError: false }),
    useEmitirMemorandoOficial: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useConfirmarRecepcionMemorando: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useRegistrarAcuseMemorando: () => ({ mutateAsync: vi.fn(), isPending: false }),
  };
});

vi.mock('../../../src/services/motorDocumental.service', async () => {
  const actual = await vi.importActual<typeof import('../../../src/services/motorDocumental.service')>(
    '../../../src/services/motorDocumental.service',
  );
  return {
    ...actual,
    useUnidadesEmisoras: () => ({
      isLoading: false,
      data: [
        {
          area_id: '11111111-1111-4111-8111-111111111111',
          codigo: 'SDA',
          nombre: 'Subdirección Académica',
          tipo_unidad: 'ACADEMICA',
          sigla_documental: 'SDA',
          aprobado_oficial: true,
          actor_habilitado_emisor: true,
          sigla_aprobada_oficial: true,
          cargo_actor_actual: 'Subdirector Académico',
          responsable_oficial_vigente: null,
          firmantes_habilitados: [],
          actor_es_firmante_en_area: true,
        },
        {
          area_id: '22222222-2222-4222-8222-222222222222',
          codigo: 'DIR',
          nombre: 'Dirección General',
          tipo_unidad: 'DIRECCION',
          sigla_documental: 'DG',
          aprobado_oficial: true,
          actor_habilitado_emisor: false,
          sigla_aprobada_oficial: true,
          cargo_actor_actual: null,
          responsable_oficial_vigente: null,
          firmantes_habilitados: [],
          actor_es_firmante_en_area: false,
        },
      ],
    }),
    useBuscarExpedientesPorCut: () => ({ data: [] }),
    useConsolidarSinFirmaDocumento: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useCrearDocumentoInstitucional: () => ({ mutateAsync: crearMutateMock, isPending: false }),
    useCatalogoDocumentos: () => ({
      isLoading: false,
      data: {
        migracion_m61_instalada: true,
        tipos: [
          {
            tipo_documental_id: 'a373f0c7-8d3e-4328-aec1-78409b539158',
            codigo: 'MEM',
            nombre: 'Memorando Institucional',
            estado_implementacion: 'OPERATIVO',
            es_operativo: true,
            vigente: true,
            plantilla_codigo: 'MEMORANDO_A4_V1',
            campos_requeridos: ['asunto', 'cuerpo'],
            firma_requerida: true,
            requiere_numeracion: true,
            flujo_aprobacion: 'AUTORIDAD_UNIDAD',
            admite_autonomo: true,
            requiere_expediente: false,
            admite_expediente: true,
            entrega_tipo: 'INTERNA',
            estados_permitidos: ['BORRADOR'],
            formato_numeracion: null,
            prefijo_titulo_pdf: 'MEMORANDO',
            subtitulo_pdf: 'DOCUMENTO INTERNO',
            aprobado_oficial: false,
            observaciones: null,
            puede_redactar_en_area: true,
            plantillas_disponibles: [
              {
                codigo: 'MEMORANDO_A4_V1',
                version: 1,
                etiqueta_ui: 'Memorando General',
                subtitulo_encabezado: 'DOCUMENTO INTERNO',
                especialidad: 'GENERAL',
                es_predeterminada: true,
                aprobado_oficial: false,
                laboratorio_solo: false,
              },
              {
                codigo: 'MEMORANDO_A4_V2',
                version: 2,
                etiqueta_ui: 'Memorando General',
                subtitulo_encabezado: 'MEMORANDO V2',
                especialidad: 'GENERAL',
                es_predeterminada: false,
                aprobado_oficial: false,
                laboratorio_solo: true,
              },
              {
                codigo: 'MEMORANDO_NSP_A4_V1',
                version: 1,
                etiqueta_ui: 'Memorando de Inasistencia (NSP)',
                subtitulo_encabezado: 'MEMORANDO NSP',
                especialidad: 'NSP',
                es_predeterminada: false,
                aprobado_oficial: false,
                laboratorio_solo: true,
              },
            ],
          },
        ],
      },
    }),
  };
});

describe('EditarMemorandoPage — Selector de plantillas versionadas y panel NSP', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      accessToken: 'token-lab',
      usuario: {
        id: 'user-lab-1',
        nombreCompleto: 'Carlos Mendoza Ríos',
        correo: 'subdirector_lab@suiza.edu.pe',
        rol: 'DIRECTOR',
        areaId: '11111111-1111-4111-8111-111111111111',
      },
    });
  });

  it('Mantiene MEMORANDO_A4_V1 por defecto y muestra panel NSP exclusivamente para MEMORANDO_NSP_A4_V1', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/documentos/institucionales/nuevo']}>
          <Routes>
            <Route path="/documentos/institucionales/nuevo" element={<EditarMemorandoPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const selectPlantilla = screen.getByLabelText(/Formato del documento/i) as HTMLSelectElement;
    expect(selectPlantilla.value).toBe('MEMORANDO_A4_V1');
    expect(screen.queryByTestId('panel-datos-nsp')).not.toBeInTheDocument();
    expect(screen.queryByText(/Formato Ricardo/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Lab · Revisión/i)).not.toBeInTheDocument();
    expect(Array.from(selectPlantilla.options).map((o) => o.value)).toEqual([
      'MEMORANDO_A4_V1',
      'MEMORANDO_NSP_A4_V1',
    ]);

    fireEvent.change(selectPlantilla, { target: { value: 'MEMORANDO_NSP_A4_V1' } });
    expect(screen.getByTestId('mock-panel-preview')).toHaveAttribute(
      'data-plantilla',
      'MEMORANDO_NSP_A4_V1',
    );
    expect(screen.getByTestId('panel-datos-nsp')).toBeInTheDocument();
    expect(screen.getByLabelText(/Procedimiento TUPA \/ Evaluación/i)).toBeInTheDocument();
  });
});
