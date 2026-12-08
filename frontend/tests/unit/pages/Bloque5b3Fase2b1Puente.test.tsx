import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditarMemorandoPage } from '../../../src/pages/documentos/EditarMemorandoPage';
import { useAuthStore } from '../../../src/stores/authStore';

const actualizarMutateMock = vi.fn();
const refetchMock = vi.fn();
let docActualMock: any = undefined;
let prevalMock: any = undefined;

vi.mock('../../../src/components/documentos/PanelVistaPreviaA4', () => ({
  PanelVistaPreviaA4: () => <div data-testid="mock-panel-preview">Preview</div>,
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
    EditorDocumentalEnriquecido: () => <div data-testid="mock-editor" />,
  };
});

vi.mock('../../../src/services/memorandos.service', async () => {
  const actual = await vi.importActual<typeof import('../../../src/services/memorandos.service')>(
    '../../../src/services/memorandos.service',
  );
  return {
    ...actual,
    useObtenerMemorando: () => ({ data: docActualMock, isLoading: false, refetch: refetchMock }),
    useCapacidadesMemorando: () => ({ data: { puede_redactar: true, puede_preparar_firma: false } }),
    useCrearMemorandoBorrador: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useActualizarMemorandoBorrador: () => ({ mutateAsync: actualizarMutateMock, isPending: false }),
    usePrepararMemorandoParaFirma: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useConsolidarSinFirmaDocumento: () => ({ mutateAsync: vi.fn(), isPending: false }),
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
            observaciones: 'Lab Fase 2B-1',
          },
        ],
      },
    }),
    useCrearDocumentoInstitucional: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useBuscarExpedientesVinculables: () => ({ data: [], isLoading: false }),
    useVincularDocumentoExpediente: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useGenerarVistaPreviaPdfOficio: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useCapacidadesResolucion: () => ({
      data: {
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
        motivo_denegacion_revisar: 'Solo revisor DIR',
        motivo_bloqueo_emision_oficial: 'Bloqueado en Fase 2B-1',
        dependencias_fase2b: ['PKI RENIEC'],
      },
      isLoading: false,
    }),
    useHistorialResolucion: () => ({
      data: {
        documento_interno_id: docActualMock?.documento_interno_id ?? 'doc-res-1',
        detalle: docActualMock?.resolucion_detalle ?? null,
        historial: docActualMock?.resolucion_historial ?? [],
      },
      isLoading: false,
    }),
    usePrevalidacionFirmaResolucion: () => ({
      data: prevalMock,
      isLoading: false,
    }),
    useEvidenciaFirmaResolucion: () => ({
      data: undefined,
      isLoading: false,
    }),
    useAccionesResolucion: () => ({
      enviarRevision: { mutateAsync: vi.fn(), isPending: false },
      observar: { mutateAsync: vi.fn(), isPending: false },
      devolverBorrador: { mutateAsync: vi.fn(), isPending: false },
      aprobarRevisionLab: { mutateAsync: vi.fn(), isPending: false },
    }),
  };
});

function crearDocRes(id: string, asunto: string, fechaBorrador = '2026-11-27') {
  return {
    documento_interno_id: id,
    tipo_documental_codigo: 'RES',
    tipo_documental_nombre: 'Resolución Directoral / Institucional',
    plantilla_codigo: 'RESOLUCION_A4_V1',
    estado: 'BORRADOR',
    numero_documento: null,
    numero_correlativo: null,
    anio: 2026,
    area_emisora_id: 'a0000000-0000-0000-0000-000000000004',
    area_destinataria_id: null,
    expediente_id: 'exp-1',
    expediente_cut: 'EXP-2026-000002',
    asunto,
    referencia: null,
    cuerpo: `ASUNTO: ${asunto}`,
    contenido_estructurado: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: `ASUNTO: ${asunto}` }] }],
    },
    remitente_cargo: 'Secretario Académico',
    remitente_nombre: 'Secretario Lab',
    destinatario_cargo: null,
    destinatario_nombre: null,
    creado_por: 'u-sec-1',
    creado_en: '2026-11-27T10:00:00Z',
    actualizado_en: '2026-11-27T10:00:00Z',
    resolucion_detalle: {
      documento_interno_id: id,
      codigo_trazabilidad: `RES-TRZ-2026-${id.toUpperCase()}`,
      tipo_resolucion: 'DIRECTORAL_ACADEMICA',
      unidad_proyectista_area_id: 'a0000000-0000-0000-0000-000000000004',
      unidad_revision_area_id: 'a0000000-0000-0000-0000-000000000002',
      estado_resolucion: 'BORRADOR',
      vistos: 'El Expediente EXP-2026-000002 de Secretaría Académica.',
      considerandos: ['Que, corresponde fundamentar el proyecto resolutivo en laboratorio.'],
      articulos: [{ numero: 1, titulo: 'Objeto', texto: 'PROPONER la atención académica solicitada.' }],
      disposiciones_finales: ['Remítase para revisión interna en laboratorio.'],
      referencias_documentales: [{ tipo: 'EXPEDIENTE', numero: 'EXP-2026-000002', fecha: null, descripcion: null }],
      distribucion: ['Archivo'],
      fecha_borrador: fechaBorrador,
      version_documental: 1,
      expediente_custodia_area_id: 'a0000000-0000-0000-0000-000000000004',
      expediente_custodia_estado: 'EN_REVISION',
      vinculado_expediente_en: '2026-11-27T10:00:00Z',
      ultima_observacion: null,
      es_solo_laboratorio: true,
      autoridad_confirmada_oficial: false,
      motivo_bloqueo_emision: 'Pendiente Fase 2B-2',
      motivos_bloqueo: ['Firma digital y emisión oficial deshabilitadas.'],
      dependencias_pendientes: ['PKI RENIEC'],
      revisado_por: null,
      revisado_en: null,
      actualizado_en: '2026-11-27T10:00:00Z',
    },
    resolucion_historial: [],
  };
}

const NavHelper = ({ destino }: { destino: string }) => {
  const nav = useNavigate();
  return (
    <button type="button" data-testid="btn-cambiar-doc" onClick={() => nav(destino)}>
      Cambiar doc
    </button>
  );
};

describe('Bloque 5B-3 Fase 2B-1 — Sincronización UX y Panel Solo Lectura Puente RutaDoc', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      usuario: {
        id: 'u-sec-1',
        nombreCompleto: 'Secretario Lab',
        rol: 'SECRETARIO',
        areaId: 'a0000000-0000-0000-0000-000000000004',
      } as any,
      isAuthenticated: true,
    });
    docActualMock = crearDocRes('doc-res-a', 'Resolución A inicial');
    prevalMock = {
      documento_interno_id: 'doc-res-a',
      codigo_trazabilidad: 'RES-TRZ-2026-DOC-RES-A',
      es_solo_consulta: true,
      estado_resumen: 'PREPARACION_DOCUMENTAL_COMPLETA',
      preparacion_documental_completa: true,
      firma_oficial_habilitada: false,
      apto_para_firma: false,
      motivo_general_bloqueo_firma:
        'Preparación documental completa, pendiente autoridad oficial, PKI RENIEC e integración Fase 2B-2.',
      identificacion_acto: {
        documento_interno_id: 'doc-res-a',
        expediente_id: 'exp-1',
        expediente_cut: 'EXP-2026-000002',
        unidad_proyectista: { area_id: 'a4', codigo: 'SEC_ACAD', nombre: 'Secretaría Académica' },
        unidad_revision: { area_id: 'a2', codigo: 'DIR', nombre: 'Dirección General' },
        unidad_custodia_expediente: { area_id: 'a4', codigo: 'SEC_ACAD', nombre: 'Secretaría Académica' },
        version_borrador: 1,
        estado_documento: 'BORRADOR',
        estado_resolucion: 'REVISION_CONFORME',
        estado_expediente: 'EN_REVISION',
        codigo_trazabilidad: 'RES-TRZ-2026-DOC-RES-A',
        autoridad_firmante_requerida: {
          area_id: 'a2',
          area_codigo: 'DIR',
          area_nombre: 'Dirección General',
          cargo_requerido: 'Director General',
          responsable_actual_nombre: 'Director Lab',
          confirmada_oficial: false,
          origen: 'DIRECCION_GENERAL_DEFAULT',
        },
        evidencia_documental: {
          pdf_disponible: true,
          es_pdf_provisional: true,
          sha256_preliminar: 'abc',
          sha256_integro: true,
          sha256_firmado: null,
          cvd: null,
          numero_documento: null,
          nivel_confianza_firma: 'NO_FIRMADO',
          nota_evidencia: 'Un PDF provisional o hash SHA-256 NO acredita firma digital oficial.',
        },
        unicidad_acto: {
          sin_duplicidad_heredada: true,
          resoluciones_heredadas_expediente: 0,
          otros_borradores_res_expediente: 0,
          vinculos_actuacion_registrados: 1,
          ultimo_vinculo_version_sha_vigente: true,
          observacion: 'Acto único en DocuCore.',
        },
        vinculos_actuacion: [],
      },
      condiciones: [
        {
          codigo: 'VINCULACION_EXPEDIENTE',
          nombre: 'Vinculación controlada',
          categoria: 'EXPEDIENTE_RUTADOC',
          cumplida: true,
          estado: 'CUMPLIDA',
          detalle: 'Vinculado a EXP-2026-000002.',
        },
        {
          codigo: 'FACULTADES_VIGENTES_FIRMANTE',
          nombre: 'Facultades vigentes de firma',
          categoria: 'AUTORIDAD_RBAC',
          cumplida: false,
          estado: 'BLOQUEADA',
          detalle: 'FIRMAR = [] en Fase 2B-1.',
        },
      ],
      condiciones_cumplidas: ['VINCULACION_EXPEDIENTE'],
      bloqueos: [
        {
          codigo: 'FACULTADES_VIGENTES_FIRMANTE',
          categoria: 'AUTORIDAD_RBAC',
          mensaje: 'FIRMAR = [] en Fase 2B-1.',
        },
      ],
      compatibilidad_rutadoc: {
        enviar_a_firma_compatible: true,
        motivos_rutadoc_bloqueantes: [],
        requiere_cambios_fase2b2: true,
        servicios_sin_modificar: ['resolverExpedienteConFirma'],
        requisitos_fase2b2: ['PKI RENIEC'],
      },
    };
  });

  it('1. Limpia Cambios sin guardar al guardar, lo conserva ante error, reaparece al editar, no descarta cambios al recargar y aisla cambio de doc', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderView = () =>
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/documentos/institucionales/doc-res-a']}>
            <NavHelper destino="/documentos/institucionales/doc-res-b" />
            <Routes>
              <Route path="/documentos/institucionales/:id" element={<EditarMemorandoPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );

    const view = renderView();

    await waitFor(() => {
      expect(screen.getByTestId('estado-guardado-badge')).toHaveTextContent('Sin cambios pendientes');
    });

    const inputAsunto = screen.getByLabelText(/Asunto/i);
    fireEvent.change(inputAsunto, { target: { value: 'Resolución A editada sin guardar' } });
    expect(screen.getByTestId('estado-guardado-badge')).toHaveTextContent('Cambios sin guardar');

    docActualMock = crearDocRes('doc-res-a', 'Resolución A inicial');
    view.rerender(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/documentos/institucionales/doc-res-a']}>
          <NavHelper destino="/documentos/institucionales/doc-res-b" />
          <Routes>
            <Route path="/documentos/institucionales/:id" element={<EditarMemorandoPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect((screen.getByLabelText(/Asunto/i) as HTMLInputElement).value).toBe('Resolución A editada sin guardar');
    expect(screen.getByTestId('estado-guardado-badge')).toHaveTextContent('Cambios sin guardar');

    actualizarMutateMock.mockRejectedValueOnce(new Error('Fallo de red simulado'));
    fireEvent.click(screen.getByRole('button', { name: /Guardar borrador/i }));
    await waitFor(() => {
      expect(screen.getByTestId('estado-guardado-badge')).toHaveTextContent('Cambios sin guardar');
    });

    const guardadoDoc = crearDocRes('doc-res-a', 'Resolución A editada sin guardar', '2026-11-27');
    actualizarMutateMock.mockResolvedValueOnce({
      ok: true,
      mensaje: 'Actualizado',
      memorando: guardadoDoc,
    });
    fireEvent.click(screen.getByRole('button', { name: /Guardar borrador/i }));
    await waitFor(() => {
      expect(screen.getByTestId('estado-guardado-badge')).toHaveTextContent(/Guardado \(/);
      expect(screen.getByTestId('estado-guardado-badge')).not.toHaveTextContent('Cambios sin guardar');
    });

    fireEvent.change(screen.getByLabelText(/Asunto/i), { target: { value: 'Resolución A v3 pendiente' } });
    expect(screen.getByTestId('estado-guardado-badge')).toHaveTextContent('Cambios sin guardar');

    docActualMock = crearDocRes('doc-res-b', 'Resolución B limpia');
    fireEvent.click(screen.getByTestId('btn-cambiar-doc'));
    await waitFor(() => {
      expect((screen.getByLabelText(/Asunto/i) as HTMLInputElement).value).toBe('Resolución B limpia');
      expect(screen.getByTestId('estado-guardado-badge')).toHaveTextContent('Sin cambios pendientes');
    });
  });

  it('2. Renderiza sección solo lectura Preparación para firma y resolución del expediente sin habilitar firma ni emisión', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/documentos/institucionales/doc-res-a']}>
          <Routes>
            <Route path="/documentos/institucionales/:id" element={<EditarMemorandoPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = screen.getByTestId('panel-preparacion-firma-resolucion');
    expect(panel).toHaveTextContent('Preparación para firma y resolución del expediente');
    expect(panel).toHaveTextContent('EXP-2026-000002 (EN_REVISION)');
    expect(panel).toHaveTextContent('SEC_ACAD — Secretaría Académica');
    expect(panel).toHaveTextContent('RES-TRZ-2026-DOC-RES-A · v1');
    expect(panel).toHaveTextContent('REVISION_CONFORME');
    expect(panel).toHaveTextContent('Pendiente confirmación oficial');
    expect(panel).toHaveTextContent('PREPARACION_DOCUMENTAL_COMPLETA');
    expect(panel).toHaveTextContent('apto_para_firma: NO');
    expect(panel).toHaveTextContent('FACULTADES_VIGENTES_FIRMANTE');

    expect(screen.getByRole('button', { name: /Firmar Digitalmente \(Bloqueado\)/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Emitir Oficialmente \(Bloqueado\)/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Resolver Expediente/i })).not.toBeInTheDocument();
  });
});
