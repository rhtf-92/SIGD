import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditarMemorandoPage } from '../../../src/pages/documentos/EditarMemorandoPage';
import { useAuthStore } from '../../../src/stores/authStore';

const crearMutateMock = vi.fn();
const solicitarVerifMock = vi.fn();
const intentarEmisionMock = vi.fn();

let docExistenteMock: any = undefined;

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
          area_id: 'a0000000-0000-0000-0000-000000000011',
          codigo: 'TES',
          nombre: 'Tesorería',
          tipo_unidad: 'UNIDAD_APOYO',
          sigla_documental: 'TES',
          aprobado_oficial: false,
          actor_habilitado_emisor: true,
          sigla_aprobada_oficial: false,
          cargo_actor_actual: 'Tesorero Institucional',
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
            tipo_documental_id: 'const-id',
            codigo: 'CONST',
            nombre: 'Constancia Institucional',
            estado_implementacion: 'OPERATIVO',
            es_operativo: true,
            vigente: true,
            plantilla_codigo: 'CONSTANCIA_A4_V1',
            campos_requeridos: ['area_emisora_id', 'datos_constancia', 'asunto', 'cuerpo'],
            firma_requerida: true,
            requiere_numeracion: true,
            flujo_aprobacion: 'AUTORIDAD_UNIDAD',
            admite_autonomo: true,
            requiere_expediente: false,
            admite_expediente: true,
            entrega_tipo: 'EXTERNA',
            estados_permitidos: ['BORRADOR', 'PENDIENTE_REVISION', 'PENDIENTE_FIRMA', 'EMITIDO', 'ANULADO'],
            formato_numeracion: 'CONSTANCIA N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
            prefijo_titulo_pdf: 'CONSTANCIA',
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
    useProgramasConstancia: () => ({
      data: [
        {
          programa_id: 'p1111111-1111-4111-8111-111111111111',
          codigo: 'DSI',
          nombre_oficial: 'Desarrollo de Sistemas de Información',
          nivel_formacion: 'PROFESIONAL_TECNICO',
          area_coordinacion_id: null,
        },
      ],
    }),
    useCrearDocumentoInstitucional: () => ({
      mutateAsync: crearMutateMock,
      isPending: false,
    }),
    useConsolidarSinFirmaDocumento: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useHistorialConstancia: () => ({
      data: docExistenteMock
        ? {
            documento_interno_id: docExistenteMock.documento_interno_id,
            estado: docExistenteMock.estado,
            numero_documento: null,
            detalle: docExistenteMock.constancia_detalle,
            historial: docExistenteMock.constancia_historial ?? [],
            capacidades_constancia: {
              area_id: 'a0000000-0000-0000-0000-000000000011',
              area_codigo: 'TES',
              puede_redactar: true,
              puede_solicitar_verificacion: true,
              puede_autorizar_oficial: false,
              puede_firmar_oficial: false,
              puede_emitir_oficial: false,
              es_entorno_laboratorio: true,
              motivo_bloqueo_emision_oficial: 'Falta homologación e integración de fuentes.',
            },
          }
        : undefined,
    }),
    useAccionesConstancia: () => ({
      consultarTesoreria: { mutateAsync: vi.fn(), isPending: false },
      solicitarVerificacion: { mutateAsync: solicitarVerifMock, isPending: false },
      devolverBorrador: { mutateAsync: vi.fn(), isPending: false },
      registrarVerificacionArea: { mutateAsync: vi.fn(), isPending: false },
      solicitarAutorizacion: { mutateAsync: vi.fn(), isPending: false },
      intentarEmisionOficial: { mutateAsync: intentarEmisionMock, isPending: false },
    }),
  };
});

describe('Bloque 5B-2 — UI Constancias Institucionales en Editor DocuCore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    docExistenteMock = undefined;
    useAuthStore.setState({
      usuario: {
        id: 'u-tes-1',
        nombreCompleto: 'Tesorero Institucional [LABORATORIO]',
        rol: 'TESORERIA',
        areaId: 'a0000000-0000-0000-0000-000000000011',
      } as any,
      isAuthenticated: true,
    });
  });

  it('1. Permite crear borrador de Constancia de No Adeudar sin requerir área destinataria interna', async () => {
    crearMutateMock.mockResolvedValue({
      mensaje: 'ok',
      documento: {
        documento_interno_id: 'doc-const-1',
        tipo_documental_codigo: 'CONST',
        tipo_documental_nombre: 'Constancia Institucional',
      },
      memorando: {
        documento_interno_id: 'doc-const-1',
      },
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/documentos/institucionales/nuevo?tipo=CONST']}>
          <Routes>
            <Route path="/documentos/institucionales/nuevo" element={<EditarMemorandoPage />} />
            <Route path="/documentos/institucionales/:id" element={<div>Detalle CONST</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('panel-campos-constancia')).toBeInTheDocument();
    expect(screen.getByTestId('mock-panel-preview')).toHaveAttribute('data-plantilla', 'CONSTANCIA_A4_V1');

    fireEvent.change(screen.getByLabelText(/Persona Solicitante/i), {
      target: { value: 'Estudiante Demo Laboratorio' },
    });
    fireEvent.change(screen.getByLabelText(/N\.º Documento de Identidad/i), {
      target: { value: '90000010' },
    });
    fireEvent.change(screen.getByLabelText(/Motivo \/ Finalidad/i), {
      target: { value: 'Fines de Titulación TUPA p4-fila-02' },
    });
    fireEvent.change(screen.getByLabelText(/^Asunto/i), {
      target: { value: 'Constancia de No Adeudar — Estudiante Demo' },
    });
    fireEvent.change(screen.getByTestId('editor-texto-plano'), {
      target: { value: 'Preparación provisional de Constancia de No Adeudar para verificación por áreas.' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Guardar borrador/i }));

    await vi.waitFor(() => {
      expect(crearMutateMock).toHaveBeenCalledTimes(1);
    });

    const payload = crearMutateMock.mock.calls[0][0];
    expect(payload.tipo_documental_codigo).toBe('CONST');
    expect(payload.area_destinataria_id).toBeNull();
    expect(payload.datos_constancia).toMatchObject({
      subtipo_constancia: 'NO_ADEUDAR',
      solicitante_nombre: 'Estudiante Demo Laboratorio',
      solicitante_num_doc: '90000010',
      motivo: 'Fines de Titulación TUPA p4-fila-02',
    });
  });

  it('2. Muestra estado VERIFICACION_INCOMPLETA, advertencia de Tesorería, dependencias NO_INTEGRADA y bloqueo de emisión oficial', () => {
    docExistenteMock = {
      documento_interno_id: 'doc-const-2',
      tipo_documental_id: 'const-id',
      tipo_documental_codigo: 'CONST',
      tipo_documental_nombre: 'Constancia Institucional',
      plantilla_codigo: 'CONSTANCIA_A4_V1',
      plantilla_version: 1,
      area_emisora_id: 'a0000000-0000-0000-0000-000000000011',
      area_emisora_nombre: 'Tesorería',
      area_emisora_codigo: 'TES',
      area_destinataria_id: null,
      area_destinataria_nombre: null,
      area_destinataria_codigo: null,
      asunto: 'Constancia de No Adeudar TUPA p4-fila-02',
      referencia: null,
      cuerpo: 'Texto provisional en verificación.',
      creado_por: 'u-tes-1',
      estado: 'PENDIENTE_REVISION',
      creado_en: '2026-11-27T10:00:00Z',
      actualizado_en: '2026-11-27T10:05:00Z',
      constancia_detalle: {
        documento_interno_id: 'doc-const-2',
        codigo_trazabilidad: 'CONST-TRZ-2026-DOCCONST',
        subtipo_constancia: 'NO_ADEUDAR',
        estado_constancia: 'VERIFICACION_INCOMPLETA',
        solicitante_persona_id: null,
        solicitante_nombre: 'Ciudadano Solicitante [LABORATORIO]',
        solicitante_tipo_doc: 'DNI',
        solicitante_num_doc: '90000010',
        programa_estudio_id: null,
        programa_estudio_nombre: null,
        motivo: 'Fines de Titulación',
        fecha_documento: '2026-11-27',
        autoridad_validadora_area_id: null,
        autoridad_validadora_area_codigo: 'DIR',
        autoridad_validadora_area_nombre: 'Dirección General',
        autoridad_validadora_cargo: 'Dirección General (pendiente confirmación oficial)',
        codigo_procedimiento_tupa: 'p4-fila-02',
        evidencias_adjuntas: [],
        consulta_tesoreria_resumen: {
          fuente_consultada: 'sigd_tra.orden_pago',
          consultado_en: '2026-11-27T10:05:00Z',
          expediente_id: null,
          expediente_cut: 'EXP-2026-000005',
          pago_tupa_confirmado: true,
          total_ordenes_relacionadas: 1,
          ordenes_pagadas: 1,
          ordenes_pendientes: 0,
          ultimo_recibo: 'REC-2026-000005',
          ultimo_monto_soles: 16.5,
          acreditacion_suficiente_no_adeudar: false,
          advertencia_honesta:
            'Un pago confirmado NO demuestra inexistencia de deudas de biblioteca ni laboratorios.',
        },
        version_documental: 1,
        es_solo_laboratorio: true,
        autoridad_confirmada_oficial: false,
        motivo_bloqueo_emision: 'Biblioteca y Laboratorios pendientes.',
        motivos_bloqueo: ['Obligaciones de Biblioteca (NO_INTEGRADA)'],
        dependencias_pendientes: ['Obligaciones de Biblioteca (NO_INTEGRADA)'],
        fuentes_faltantes: ['Obligaciones de Biblioteca'],
        verificaciones: [
          {
            verificacion_id: 'v1',
            documento_interno_id: 'doc-const-2',
            codigo_dependencia: 'BIBLIOTECA',
            nombre_dependencia: 'Obligaciones de Biblioteca',
            area_competente_id: null,
            area_competente_codigo: null,
            area_competente_nombre: null,
            fuente_integrada: false,
            estado_verificacion: 'NO_INTEGRADA',
            resultado_detalle: 'Módulo de Biblioteca no integrado en SIGD.',
            evidencia_tipo: null,
            evidencia_referencia: null,
            documento_adjunto_id: null,
            responsable_usuario_id: null,
            responsable_nombre: null,
            verificado_en: null,
            orden: 2,
            actor_puede_verificar: false,
            motivo_restriccion_verificacion: 'Tesorería no posee competencias sobre obligaciones de Biblioteca.',
          },
        ],
        actualizado_en: '2026-11-27T10:05:00Z',
      },
      constancia_historial: [],
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/documentos/institucionales/doc-const-2']}>
          <Routes>
            <Route path="/documentos/institucionales/:id" element={<EditarMemorandoPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('panel-flujo-constancia')).toBeInTheDocument();
    expect(screen.getByTestId('badge-estado-constancia')).toHaveTextContent('VERIFICACION_INCOMPLETA');
    expect(screen.getByTestId('bloque-diagnostico-tesoreria')).toHaveTextContent(
      /Un pago confirmado NO demuestra inexistencia/i,
    );
    expect(screen.getByTestId('verif-dep-BIBLIOTECA')).toHaveTextContent('NO_INTEGRADA');
    expect(screen.getByTestId('bloque-motivos-bloqueo-constancia')).toHaveTextContent(
      /Obligaciones de Biblioteca/i,
    );
    expect(screen.queryByRole('button', { name: /Preparar y Numerar para Firma/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('btn-intentar-emision-oficial-constancia'));
    expect(intentarEmisionMock).toHaveBeenCalledTimes(1);
  });
});
