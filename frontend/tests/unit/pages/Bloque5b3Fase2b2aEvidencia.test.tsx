import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PanelFlujoResolucion } from '../../../src/components/documentos/PanelResolucionInstitucional';
import type {
  EvidenciaFirmaResolucion,
  PrevalidacionFirmaResolucion,
} from '../../../src/services/memorandos.service';

let mockPrevalidacion: PrevalidacionFirmaResolucion;
let mockEvidencia: EvidenciaFirmaResolucion;

vi.mock('../../../src/services/motorDocumental.service', async () => {
  const actual = await vi.importActual<typeof import('../../../src/services/motorDocumental.service')>(
    '../../../src/services/motorDocumental.service',
  );
  return {
    ...actual,
    useHistorialResolucion: () => ({
      data: {
        detalle: {
          documento_interno_id: 'doc-res-2b2a',
          codigo_trazabilidad: 'RES-TRZ-2026-2B2A',
          tipo_resolucion: 'DIRECTORAL_ACADEMICA',
          unidad_proyectista_area_id: 'area-sec',
          unidad_revision_area_id: 'area-dir',
          estado_resolucion: 'REVISION_CONFORME',
          vistos: 'Visto el expediente.',
          considerandos: ['Considerando único de prueba.'],
          articulos: [{ numero: 1, titulo: 'Artículo 1', texto: 'Disposición de laboratorio.' }],
          disposiciones_finales: ['Archívese provisionalmente.'],
          referencias_documentales: [],
          distribucion: ['Archivo'],
          fecha_borrador: '2026-11-27',
          version_documental: 1,
          expediente_custodia_area_id: 'area-sec',
          expediente_custodia_estado: 'EN_REVISION',
          vinculado_expediente_en: '2026-11-27T10:00:00Z',
          ultima_observacion: null,
          es_solo_laboratorio: true,
          autoridad_confirmada_oficial: false,
          motivo_bloqueo_emision: 'Pendiente Fase 2B-2',
          motivos_bloqueo: ['Firma digital deshabilitada en Fase 2B-2A.'],
          dependencias_pendientes: ['PKI RENIEC'],
          revisado_por: 'u-dir',
          revisado_en: '2026-11-27T11:00:00Z',
          actualizado_en: '2026-11-27T11:00:00Z',
        },
        historial: [],
      },
      isLoading: false,
    }),
    useCapacidadesResolucion: () => ({
      data: {
        puede_redactar: true,
        puede_revisar: false,
        puede_firmar_oficial: false,
        puede_emitir_oficial: false,
      },
      isLoading: false,
    }),
    usePrevalidacionFirmaResolucion: () => ({
      data: mockPrevalidacion,
      isLoading: false,
    }),
    useEvidenciaFirmaResolucion: () => ({
      data: mockEvidencia,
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

function crearPrevalidacionBase(): PrevalidacionFirmaResolucion {
  return {
    documento_interno_id: 'doc-res-2b2a',
    codigo_trazabilidad: 'RES-TRZ-2026-2B2A',
    es_solo_consulta: true,
    estado_resumen: 'PREPARACION_DOCUMENTAL_COMPLETA',
    preparacion_documental_completa: true,
    firma_oficial_habilitada: false,
    apto_para_firma: false,
    motivo_general_bloqueo_firma: 'Pendiente firma digital RENIEC y habilitación oficial.',
    identificacion_acto: {
      documento_interno_id: 'doc-res-2b2a',
      expediente_id: 'exp-1',
      expediente_cut: 'EXP-2026-000002',
      unidad_proyectista: { area_id: 'area-sec', codigo: 'SEC_ACAD', nombre: 'Secretaría Académica' },
      unidad_revision: { area_id: 'area-dir', codigo: 'DIR', nombre: 'Dirección General' },
      unidad_custodia_expediente: { area_id: 'area-sec', codigo: 'SEC_ACAD', nombre: 'Secretaría Académica' },
      version_borrador: 1,
      estado_documento: 'BORRADOR',
      estado_resolucion: 'REVISION_CONFORME',
      estado_expediente: 'EN_REVISION',
      codigo_trazabilidad: 'RES-TRZ-2026-2B2A',
      autoridad_firmante_requerida: {
        area_id: 'area-dir',
        area_codigo: 'DIR',
        area_nombre: 'Dirección General',
        cargo_requerido: 'Director General',
        responsable_actual_nombre: '[LABORATORIO] Director General',
        confirmada_oficial: false,
        origen: 'LAB',
      },
      evidencia_documental: {
        pdf_disponible: true,
        es_pdf_provisional: true,
        sha256_preliminar: 'a'.repeat(64),
        sha256_integro: true,
        sha256_firmado: null,
        cvd: null,
        numero_documento: null,
        nivel_confianza_firma: 'NO_FIRMADO',
        nota_evidencia: 'PDF provisional sin firma.',
      },
      unicidad_acto: {
        sin_duplicidad_heredada: true,
        resoluciones_heredadas_expediente: 0,
        otros_borradores_res_expediente: 0,
        vinculos_actuacion_registrados: 1,
        ultimo_vinculo_version_sha_vigente: true,
        observacion: 'Sin duplicidad.',
      },
      vinculos_actuacion: [],
    },
    condiciones: [],
    condiciones_cumplidas: [],
    bloqueos: [],
    compatibilidad_rutadoc: {
      enviar_a_firma_compatible: false,
      motivos_rutadoc_bloqueantes: [],
      requiere_cambios_fase2b2: true,
      servicios_sin_modificar: ['enviarAFirmaExpediente'],
      requisitos_fase2b2: [],
    },
  };
}

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PanelFlujoResolucion
        documentoId="doc-res-2b2a"
        areaEmisoraId="area-sec"
        estadoDocumentoInterno={'BORRADOR'}
        creadoPorId="u-sec"
        usuarioActualId="u-sec"
        onRecargarDocumento={async () => undefined}
        onActualizarMensaje={() => undefined}
      />
    </QueryClientProvider>,
  );
}

describe('Bloque 5B-3 Fase 2B-2A: UI Diagnóstico Evidencia de Firma en PanelResolucionInstitucional', () => {
  beforeEach(() => {
    mockPrevalidacion = crearPrevalidacionBase();
    mockEvidencia = {
      evaluado_en: '2026-11-27T15:00:00Z',
      entorno: 'production',
      documento_interno_id: 'doc-res-2b2a',
      codigo_trazabilidad: 'RES-TRZ-2026-2B2A',
      expediente_id: 'exp-1',
      clasificacion: 'SIN_EVIDENCIA',
      firma_criptografica_valida: false,
      apta_para_uso_oficial: false,
      habilitada_firma_oficial: false,
      autoriza_resolver_expediente: false,
      etiqueta_estado: 'Sin evidencia de firma digital',
      resumen_diagnostico: 'Borrador provisional sin firma electrónica válida.',
      motivos_clasificacion: [
        {
          codigo: 'SIN_EVIDENCIA_FIRMA_DIGITAL',
          severidad: 'BLOQUEANTE',
          detalle: 'Borrador v1 con PDF provisional sin firma.',
        },
      ],
      verificaciones: {
        existe_registro_firma: false,
        coincide_documento_interno: false,
        coincide_cvd: false,
        coincide_sha256_documento: false,
        version_vigente_sin_edicion_posterior: true,
        sin_reuso_firma_otra_fuente: true,
        es_evidencia_laboratorio: false,
        archivos_pdf_disponibles: true,
        pades_cms_integro: null,
        certificado_x509_vigente: null,
        cadena_pki_confiable: null,
        estado_revocacion: 'NO_EVALUADA',
        fuente_revocacion: null,
        competencia_institucional_firmante: false,
        politica_firma_res_habilitada: false,
      },
      firma_evaluada: null,
      competencia_firmante: {
        id_usuario_evaluado: null,
        dni_esperado: null,
        area_resolutiva_id: 'area-dir',
        area_resolutiva_codigo: 'DIR',
        es_auditor_o_admin_excluido: false,
        facultad_despacho_vigente: false,
        politica_res_firmar_autorizada: false,
        detalle: 'Política FIRMAR para RES en DIR cerrada por defecto.',
      },
      contexto_documental: {
        estado_documento: 'BORRADOR',
        estado_resolucion: 'REVISION_CONFORME',
        version_documental: 1,
        sha256_preliminar: 'a'.repeat(64),
        sha256_firmado_doc: null,
        cvd_doc: null,
        ultima_edicion_borrador_en: '2026-11-27T10:00:00Z',
        vinculos_actuacion_vigentes: 1,
        firmas_historicas_expediente: 0,
      },
    };
  });

  it('Muestra estado SIN_EVIDENCIA y mantiene bloqueados los botones de firma y emisión', () => {
    renderPanel();
    expect(screen.getByTestId('panel-preparacion-firma-resolucion')).toBeTruthy();
    expect(screen.getByTestId('panel-evidencia-firma-diagnostico')).toBeTruthy();
    expect(screen.getByTestId('badge-clasificacion-evidencia-firma').textContent).toBe('SIN_EVIDENCIA');
    expect(screen.getByText(/Cripto: NO_ACREDITADA/)).toBeTruthy();
    expect(screen.getByText(/Uso oficial: NO_APTA · Resolver Exp.: NO/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Firmar Digitalmente/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Emitir Oficialmente/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('Diferencia EVIDENCIA_CRIPTOGRAFICA_VERIFICADA de autoridad institucional y emisión aún pendientes', () => {
    mockEvidencia = {
      ...mockEvidencia,
      clasificacion: 'EVIDENCIA_CRIPTOGRAFICA_VERIFICADA',
      firma_criptografica_valida: true,
      apta_para_uso_oficial: false,
      habilitada_firma_oficial: false,
      autoriza_resolver_expediente: false,
      etiqueta_estado: 'Evidencia criptográfica verificada (autoridad/emisión pendiente)',
      resumen_diagnostico: 'Firma PAdES/OCSP íntegra pero pendiente autoridad oficial y Fase 2B-2B.',
      motivos_clasificacion: [
        {
          codigo: 'HABILITACION_INSTITUCIONAL_Y_FASE2B2B_PENDIENTES',
          severidad: 'ADVERTENCIA',
          detalle: 'Autoridad oficial y Fase 2B-2B pendientes.',
        },
      ],
      verificaciones: {
        ...mockEvidencia.verificaciones,
        existe_registro_firma: true,
        pades_cms_integro: true,
        certificado_x509_vigente: true,
        cadena_pki_confiable: true,
        estado_revocacion: 'OCSP_VALIDO',
        competencia_institucional_firmante: true,
        politica_firma_res_habilitada: false,
      },
    };

    renderPanel();
    expect(screen.getByTestId('badge-clasificacion-evidencia-firma').textContent).toBe(
      'EVIDENCIA_CRIPTOGRAFICA_VERIFICADA',
    );
    expect(screen.getByText(/Cripto: VALIDA/)).toBeTruthy();
    expect(screen.getByText(/Uso oficial: NO_APTA · Resolver Exp.: NO/)).toBeTruthy();
    expect(screen.getByText(/OCSP_VALIDO/)).toBeTruthy();
  });
});
