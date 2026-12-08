import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditarMemorandoPage } from '../../../src/pages/documentos/EditarMemorandoPage';
import { useAuthStore } from '../../../src/stores/authStore';

const crearMutateMock = vi.fn();
const enviarRevisionMock = vi.fn();
const observarMock = vi.fn();
const devolverBorradorMock = vi.fn();
const aprobarRevisionLabMock = vi.fn();
const intentarFirmaMock = vi.fn();
const intentarEmisionMock = vi.fn();

let docExistenteMock: any = undefined;
let capacidadesResolucionMock: any = {
  area_id: 'a0000000-0000-0000-0000-000000000004',
  area_codigo: 'SEC_ACAD',
  puede_redactar: true,
  puede_revisar: false,
  puede_enviar_revision: true,
  puede_devolver: false,
  puede_preparar_firma_oficial: false,
  puede_firmar_oficial: false,
  puede_emitir_oficial: false,
  es_entorno_laboratorio: true,
  motivo_denegacion_redactar: null,
  motivo_denegacion_revisar: 'Sin facultad de revisión para RES en esta unidad.',
  motivo_bloqueo_emision_oficial: 'Bloque 5B-3 Fase 2A: pendiente homologación oficial.',
  dependencias_fase2b: ['Habilitar secuencia oficial RD-YYYY-NNNNNN'],
};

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

vi.mock('../../../src/components/documentos/EditorDocumentalEnriquecido', async () => {
  const actual = await vi.importActual<
    typeof import('../../../src/components/documentos/EditorDocumentalEnriquecido')
  >('../../../src/components/documentos/EditorDocumentalEnriquecido');
  return {
    ...actual,
    EditorDocumentalEnriquecido: ({
      onChange,
    }: {
      onChange: (payload: { json: any; text: string }) => void;
    }) => (
      <textarea
        data-testid="editor-texto-plano"
        onChange={(e) =>
          onChange({
            json: actual.textoPlanoAContenidoEstructurado(e.target.value),
            text: e.target.value,
          })
        }
      />
    ),
  };
});

vi.mock('../../../src/services/memorandos.service', async () => {
  const actual = await vi.importActual<typeof import('../../../src/services/memorandos.service')>(
    '../../../src/services/memorandos.service',
  );
  return {
    ...actual,
    useObtenerMemorando: () => ({ data: docExistenteMock, isLoading: false, refetch: vi.fn() }),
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
          area_id: 'a0000000-0000-0000-0000-000000000004',
          codigo: 'SEC_ACAD',
          nombre: 'Secretaría Académica',
          tipo_unidad: 'UNIDAD_ACADEMICA',
          sigla_documental: 'SEC_ACAD',
          aprobado_oficial: false,
          actor_habilitado_emisor: true,
          sigla_aprobada_oficial: false,
          cargo_actor_actual: 'Secretario Académico',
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
          responsable_oficial_vigente: null,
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
            tipo_documental_id: 'res-id',
            codigo: 'RES',
            nombre: 'Resolución Directoral / Institucional',
            estado_implementacion: 'OPERATIVO',
            es_operativo: true,
            vigente: true,
            plantilla_codigo: 'RESOLUCION_A4_V1',
            campos_requeridos: ['area_emisora_id', 'asunto', 'datos_resolucion'],
            firma_requerida: true,
            requiere_numeracion: true,
            flujo_aprobacion: 'DIRECCION_GENERAL',
            admite_autonomo: true,
            requiere_expediente: false,
            admite_expediente: true,
            entrega_tipo: 'EXTERNA_O_INTERNA',
            estados_permitidos: ['BORRADOR', 'ANULADO'],
            formato_numeracion: 'RD-{ANIO}-{CORRELATIVO}',
            prefijo_titulo_pdf: 'RESOLUCIÓN INSTITUCIONAL',
            subtitulo_pdf: 'BORRADOR PROVISIONAL',
            aprobado_oficial: false,
            observaciones: 'Lab Fase 2A',
          },
        ],
      },
    }),
    useCrearDocumentoInstitucional: () => ({ mutateAsync: crearMutateMock, isPending: false }),
    useBuscarExpedientesVinculables: () => ({ data: [], isLoading: false }),
    useVincularDocumentoExpediente: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useGenerarVistaPreviaPdfOficio: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useCapacidadesResolucion: () => ({ data: capacidadesResolucionMock, isLoading: false }),
    useHistorialResolucion: () => ({
      data: {
        documento_interno_id: 'doc-res-1',
        detalle: docExistenteMock?.resolucion_detalle ?? null,
        historial: docExistenteMock?.resolucion_historial ?? [],
      },
      isLoading: false,
    }),
    useAccionesResolucion: () => ({
      enviarRevision: { mutateAsync: enviarRevisionMock, isPending: false },
      observar: { mutateAsync: observarMock, isPending: false },
      devolverBorrador: { mutateAsync: devolverBorradorMock, isPending: false },
      aprobarRevisionLab: { mutateAsync: aprobarRevisionLabMock, isPending: false },
      intentarFirmaOficial: { mutateAsync: intentarFirmaMock, isPending: false },
      intentarEmisionOficial: { mutateAsync: intentarEmisionMock, isPending: false },
    }),
  };
});

describe('Bloque 5B-3 Fase 2A — UI Resoluciones Institucionales en Editor DocuCore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    docExistenteMock = undefined;
    useAuthStore.setState({
      usuario: {
        id: 'u-sec-1',
        nombreCompleto: 'Secretario Académico [LABORATORIO]',
        rol: 'SECRETARIO',
        areaId: 'a0000000-0000-0000-0000-000000000004',
      } as any,
      isAuthenticated: true,
    });
  });

  it('1. Permite redactar un borrador autónomo de Resolución con Visto, Considerandos y Artículos numerados', async () => {
    crearMutateMock.mockResolvedValue({
      mensaje: 'ok',
      documento: {
        documento_interno_id: 'doc-res-1',
        tipo_documental_codigo: 'RES',
        tipo_documental_nombre: 'Resolución Directoral / Institucional',
      },
      memorando: {
        documento_interno_id: 'doc-res-1',
      },
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/documentos/institucionales/nuevo?tipo=RES']}>
          <Routes>
            <Route path="/documentos/institucionales/nuevo" element={<EditarMemorandoPage />} />
            <Route path="/documentos/institucionales/:id" element={<EditarMemorandoPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('panel-campos-resolucion')).toBeInTheDocument();
    expect(screen.getByTestId('mock-panel-preview')).toHaveAttribute('data-plantilla', 'RESOLUCION_A4_V1');

    fireEvent.click(screen.getByRole('button', { name: /Añadir considerando/i }));
    fireEvent.click(screen.getByRole('button', { name: /Añadir artículo/i }));
    expect(screen.getByText('Artículo 2°.-')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Asunto/i), {
      target: { value: 'Aprobar programación académica provisional en laboratorio' },
    });
    fireEvent.change(screen.getByLabelText(/VISTO/i), {
      target: { value: 'El Informe N.º 015-2026 de Secretaría Académica.' },
    });
    fireEvent.change(screen.getByLabelText('Considerando 1'), {
      target: {
        value:
          'Que, conforme al Reglamento Institucional del IESTP Suiza en sigd_lab, corresponde preparar el proyecto resolutivo.',
      },
    });
    fireEvent.change(screen.getByLabelText('Texto Artículo 1'), {
      target: {
        value:
          'APROBAR provisionalmente la programación académica en entorno laboratorio sin validez oficial.',
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /Guardar borrador/i }));
    expect(crearMutateMock).toHaveBeenCalledTimes(1);
    const payload = crearMutateMock.mock.calls[0][0];
    expect(payload.tipo_documental_codigo).toBe('RES');
    expect(payload.datos_resolucion.articulos.length).toBe(2);
    expect(payload.datos_resolucion.considerandos.length).toBe(2);
  });

  it('2. Muestra aviso SIN VALIDEZ OFICIAL, correlativo NULL, bloquea firma/emisión y oculta acciones de revisión al autor (SoD)', () => {
    docExistenteMock = {
      documento_interno_id: 'doc-res-2',
      tipo_documental_codigo: 'RES',
      tipo_documental_nombre: 'Resolución Directoral / Institucional',
      estado: 'BORRADOR',
      numero_documento: null,
      numero_correlativo: null,
      anio: 2026,
      area_emisora_id: 'a0000000-0000-0000-0000-000000000004',
      area_destinataria_id: null,
      asunto: 'Proyecto de resolución sobre lineamientos internos',
      cuerpo: 'Resumen del proyecto resolutivo.',
      creado_por: 'u-sec-1',
      creado_en: '2026-11-27T10:30:00Z',
      resolucion_detalle: {
        documento_interno_id: 'doc-res-2',
        codigo_trazabilidad: 'RES-TRZ-2026-DOCRES2',
        tipo_resolucion: 'DIRECTORAL_ACADEMICA',
        unidad_proyectista_area_id: 'a0000000-0000-0000-0000-000000000004',
        unidad_revision_area_id: 'a0000000-0000-0000-0000-000000000002',
        estado_resolucion: 'PENDIENTE_REVISION',
        vistos: 'El Informe N.º 015-2026 de Secretaría Académica.',
        considerandos: ['Que, corresponde revisar el borrador en Dirección General.'],
        articulos: [{ numero: 1, titulo: 'Objeto', texto: 'DISPONER la revisión provisional del documento.' }],
        disposiciones_finales: [],
        referencias_documentales: [],
        distribucion: [],
        fecha_borrador: '2026-11-27',
        version_documental: 2,
        expediente_custodia_area_id: null,
        expediente_custodia_estado: null,
        vinculado_expediente_en: null,
        ultima_observacion: 'Enviado a Dirección General para revisión.',
        es_solo_laboratorio: true,
        autoridad_confirmada_oficial: false,
        motivo_bloqueo_emision: 'Pendiente Fase 2B',
        motivos_bloqueo: ['Firma digital y correlativo RD-YYYY-NNNNNN deshabilitados en Fase 2A.'],
        dependencias_pendientes: ['Activar PKI RENIEC y secuencia oficial'],
        revisado_por: null,
        revisado_en: null,
        actualizado_en: '2026-11-27T11:00:00Z',
      },
      resolucion_historial: [
        {
          historial_id: 'h-1',
          version_documental: 1,
          tipo_evento: 'CREACION_BORRADOR',
          estado_anterior: null,
          estado_posterior: 'BORRADOR',
          actor_usuario_id: 'u-sec-1',
          actor_nombre: 'Secretario Académico',
          area_actor_codigo: 'SEC_ACAD',
          sha256_pdf: null,
          snapshot_datos: {},
          detalle: 'Borrador inicial creado',
          creado_en: '2026-11-27T10:30:00Z',
        },
        {
          historial_id: 'h-2',
          version_documental: 2,
          tipo_evento: 'ENVIO_REVISION',
          estado_anterior: 'BORRADOR',
          estado_posterior: 'PENDIENTE_REVISION',
          actor_usuario_id: 'u-sec-1',
          actor_nombre: 'Secretario Académico',
          area_actor_codigo: 'SEC_ACAD',
          sha256_pdf: null,
          snapshot_datos: {},
          detalle: 'Enviado a revisión en Dirección General',
          creado_en: '2026-11-27T11:00:00Z',
        },
      ],
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/documentos/institucionales/doc-res-2']}>
          <Routes>
            <Route path="/documentos/institucionales/:id" element={<EditarMemorandoPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panelFlujo = screen.getByTestId('panel-flujo-resolucion');
    expect(panelFlujo).toHaveTextContent(/SIN VALIDEZ OFICIAL — LABORATORIO \(FASE 2A\)/i);
    expect(panelFlujo).toHaveTextContent('RES-TRZ-2026-DOCRES2');
    expect(panelFlujo).toHaveTextContent('Correlativo oficial: NULL');
    expect(panelFlujo).toHaveTextContent('Separación de funciones activa');

    const btnFirmar = screen.getByRole('button', { name: /Firmar Digitalmente \(Bloqueado\)/i });
    const btnEmitir = screen.getByRole('button', { name: /Emitir Oficialmente \(Bloqueado\)/i });
    expect(btnFirmar).toBeDisabled();
    expect(btnEmitir).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Conformidad de Revisión \(Lab\)/i })).not.toBeInTheDocument();
  });
});
