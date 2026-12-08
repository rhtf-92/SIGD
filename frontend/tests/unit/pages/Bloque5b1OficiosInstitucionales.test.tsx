import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditarMemorandoPage } from '../../../src/pages/documentos/EditarMemorandoPage';
import { useAuthStore } from '../../../src/stores/authStore';

const crearMutateMock = vi.fn();
const enviarRevisionMock = vi.fn();
const emitirLabMock = vi.fn();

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
    useCapacidadesMemorando: () => ({ data: { puede_redactar: true, puede_preparar_firma: false } }),
    useActualizarMemorandoBorrador: () => ({ mutateAsync: vi.fn(), isPending: false }),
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
          area_id: 'a0000000-0000-0000-0000-000000000001',
          codigo: 'SDA',
          nombre: 'Subdirección Académica',
          tipo_unidad: 'DIRECCION_LINEA',
          sigla_documental: 'SDA',
          aprobado_oficial: false,
          actor_habilitado_emisor: true,
          sigla_aprobada_oficial: false,
          cargo_actor_actual: 'Especialista',
          responsable_oficial_vigente: null,
          firmantes_habilitados: [],
          actor_es_firmante_en_area: false,
        },
        {
          area_id: 'a0000000-0000-0000-0000-000000000002',
          codigo: 'DIR',
          nombre: 'Dirección General',
          tipo_unidad: 'ALTA_DIRECCION',
          sigla_documental: 'DIR',
          aprobado_oficial: false,
          actor_habilitado_emisor: false,
          sigla_aprobada_oficial: false,
          cargo_actor_actual: null,
          responsable_oficial_vigente: {
            usuario_id: 'dir-user',
            nombre_completo: 'Director Lab',
            cargo: 'Director General',
            fuente: 'ASIGNACION',
          },
          firmantes_habilitados: [],
          actor_es_firmante_en_area: false,
        },
      ],
    }),
    useCatalogoDocumentos: () => ({
      isLoading: false,
      data: {
        migracion_m61_instalada: true,
        tipos: [
          {
            tipo_documental_id: 'mem-id',
            codigo: 'MEM',
            nombre: 'Memorando Institucional',
            estado_implementacion: 'OPERATIVO',
            es_operativo: true,
            vigente: true,
            plantilla_codigo: 'MEMORANDO_A4_V1',
            campos_requeridos: [],
            firma_requerida: true,
            requiere_numeracion: true,
            flujo_aprobacion: 'AUTORIDAD_UNIDAD',
            admite_autonomo: true,
            requiere_expediente: false,
            admite_expediente: true,
            entrega_tipo: 'INTERNA',
            estados_permitidos: ['BORRADOR', 'EMITIDO'],
            formato_numeracion: null,
            prefijo_titulo_pdf: 'MEMORANDO',
            subtitulo_pdf: 'INTERNO',
            aprobado_oficial: false,
            observaciones: null,
            puede_redactar_en_area: true,
            puede_preparar_o_emitir: true,
          },
          {
            tipo_documental_id: 'ofi-id',
            codigo: 'OFI',
            nombre: 'Oficio Institucional',
            estado_implementacion: 'OPERATIVO',
            es_operativo: true,
            vigente: true,
            plantilla_codigo: 'OFICIO_A4_V1',
            campos_requeridos: [],
            firma_requerida: true,
            requiere_numeracion: true,
            flujo_aprobacion: 'AUTORIDAD_UNIDAD',
            admite_autonomo: true,
            requiere_expediente: false,
            admite_expediente: true,
            entrega_tipo: 'MIXTA',
            estados_permitidos: ['BORRADOR', 'PENDIENTE_REVISION', 'PENDIENTE_FIRMA', 'EMITIDO', 'ANULADO'],
            formato_numeracion: 'OFICIO N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
            prefijo_titulo_pdf: 'OFICIO',
            subtitulo_pdf: 'SIN VALIDEZ OFICIAL — LABORATORIO',
            aprobado_oficial: false,
            observaciones: null,
            puede_redactar_en_area: true,
            puede_preparar_o_emitir: false,
          },
        ],
      },
    }),
    useBuscarExpedientesPorCut: () => ({ data: [] }),
    useCrearDocumentoInstitucional: () => ({ mutateAsync: crearMutateMock, isPending: false }),
    useConsolidarSinFirmaDocumento: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useCapacidadesOficio: () => ({
      data: {
        area_id: 'a0000000-0000-0000-0000-000000000001',
        area_codigo: 'SDA',
        puede_redactar: true,
        puede_enviar_revision: true,
        puede_preparar_firma_lab: false,
        puede_emitir_sintetico_lab: false,
        puede_firmar_oficial: false,
        puede_emitir_oficial: false,
        es_entorno_laboratorio: true,
        autoridad_oficial_confirmada: false,
        motivo_bloqueo_oficial: 'Bloqueo oficial activo.',
        motivo_bloqueo_emision_lab: 'Perfil sin emisión en SDA.',
      },
    }),
    useHistorialOficio: () => ({ data: undefined }),
    useAccionesOficio: () => ({
      enviarRevision: { mutateAsync: enviarRevisionMock, isPending: false },
      devolverBorrador: { mutateAsync: vi.fn(), isPending: false },
      prepararFirmaLab: { mutateAsync: vi.fn(), isPending: false },
      emitirLab: { mutateAsync: emitirLabMock, isPending: false },
      prepararRemision: { mutateAsync: vi.fn(), isPending: false },
    }),
  };
});

describe('Bloque 5B-1 Frontend — Editor Institucional con soporte OFI', () => {
  beforeEach(() => {
    crearMutateMock.mockReset();
    useAuthStore.setState({
      isAuthenticated: true,
      accessToken: 'jwt-test',
      usuario: {
        id: 'esp-1',
        nombreCompleto: 'Especialista Académico Lab',
        correo: 'especialista_lab@suiza.edu.pe',
        rol: 'ESPECIALISTA',
        areaId: 'a0000000-0000-0000-0000-000000000001',
      },
    });
  });

  it('Permite redactar un Oficio externo con anexos, referencias y SIN VALIDEZ OFICIAL — LABORATORIO en el editor existente', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/documentos/institucionales/nuevo?tipo=OFI']}>
          <Routes>
            <Route path="/documentos/institucionales/nuevo" element={<EditarMemorandoPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('panel-campos-oficio')).toBeInTheDocument();
    expect(screen.getByText(/SIN VALIDEZ OFICIAL — LABORATORIO/i)).toBeInTheDocument();
    expect(screen.getByTestId('mock-panel-preview')).toHaveAttribute('data-plantilla', 'OFICIO_A4_V1');

    fireEvent.click(screen.getByText('Agregar anexo'));
    expect(screen.getByPlaceholderText('Descripción del anexo 1')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Asociar referencia'));
    expect(screen.getByPlaceholderText('Número o código de documento')).toBeInTheDocument();
  });
});
