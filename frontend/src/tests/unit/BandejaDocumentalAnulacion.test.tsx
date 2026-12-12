import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import BandejaDocumentalPanel from '../../components/docucore/BandejaDocumentalPanel';
import { apiClient } from '../../api/client';

vi.mock('../../api/client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { accessToken: string }) => unknown) => selector({ accessToken: 'tok-demo' }),
}));

const docReservado = {
  documentoId: '55555555-5555-4555-8555-555555555555',
  fuente: 'sigd_doc.documento_institucional' as const,
  soloLecturaEditor: false,
  tipoCodigo: 'MEMORANDUM',
  tipoNombre: 'Memorándum',
  estado: 'RESERVADO_PARA_FIRMA',
  oficial: false,
  esBorrador: false,
  areaEmisoraCodigo: 'COORD_DSI',
  emisorNombre: 'Coordinador DSI Demo',
  emisorCargo: 'Coordinador',
  destinatario: 'Dirección General',
  cargoDestinatario: 'Director',
  destinatariosMultiples: [],
  asunto: 'Memorándum técnico DEMO PAdES',
  referencia: null,
  cutReferencia: null,
  expedienteId: null,
  cuerpo: 'Prueba técnica',
  antecedentes: null,
  conclusiones: null,
  numeroOficial: 'MEM-2099-COORD_DSI-0001',
  fechaDocumento: '2026-11-29',
  version: 1,
  actualizadoEn: '2026-11-29T00:00:00Z',
  creadorNombre: 'Coordinador DSI Demo',
  categoriaDocumental: 'COMUNICACION_INTERNA' as const,
  plantillaVersion: 1,
  sha256Pdf: 'a'.repeat(64),
  s3Key: 'docucore/prefirma/2099/memorandum/doc.pdf',
  firmantesPendientes: 1,
  accionesPermitidas: {
    ver: true,
    editar: false,
    enviarRevision: false,
    observar: false,
    aprobar: false,
    prepararFirma: false,
    firmarConDnie: true,
    anularDocumento: true,
    descargarPdf: true,
    verHistorial: true,
    descartarBorrador: false,
  },
};

describe('BandejaDocumentalPanel — Anulación documental y coherencia de acciones', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('oculta Preparar para firma en RESERVADO_PARA_FIRMA, exige motivo obligatorio al anular, advierte sobre el correlativo y refresca bandeja y contadores', async () => {
    let anulado = false;
    vi.mocked(apiClient.get).mockImplementation(async () => ({
      data: {
        documentos: anulado ? [] : [docReservado],
        contadores: {
          activos: anulado ? 0 : 1,
          todos: 1,
          recibidos: 0,
          enviados: 0,
          misBorradores: 0,
          pendientesRevision: 0,
          observados: 0,
          aprobados: 0,
          pendientesFirma: anulado ? 0 : 1,
          firmasIncidencias: 0,
          emitidos: 0,
          anuladosDescartados: anulado ? 1 : 0,
        },
        paginacion: { pagina: 1, limite: 10, total: anulado ? 0 : 1, totalPaginas: anulado ? 0 : 1 },
      },
    }));

    vi.mocked(apiClient.post).mockImplementation(async () => {
      anulado = true;
      return { data: { ...docReservado, estado: 'ANULADO' } };
    });

    render(
      <BandejaDocumentalPanel
        plantillas={[{ codigo: 'MEMORANDUM', nombre: 'Memorándum' }]}
        onEditarDocumento={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Memorándum técnico DEMO PAdES')).toBeInTheDocument();
    });

    // Coherencia de acciones: sin "Preparar para firma", con "Firmar con DNIe" y "Anular documento"
    expect(screen.queryByRole('button', { name: /Preparar para firma/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Firmar con DNIe' })).toBeInTheDocument();
    const btnAnular = screen.getByRole('button', { name: 'Anular documento' });
    fireEvent.click(btnAnular);

    // Modal visible con advertencia explícita de correlativo no reutilizable y motivo obligatorio
    expect(screen.getByRole('dialog', { name: 'Confirmar anulación de documento' })).toBeInTheDocument();
    expect(screen.getByText(/NO podrá reutilizarse/i)).toBeInTheDocument();

    const btnConfirmar = screen.getByRole('button', { name: 'Confirmar anulación' });
    expect(btnConfirmar).toBeDisabled();

    const textarea = screen.getByLabelText('Motivo de anulación');
    fireEvent.change(textarea, { target: { value: 'corto' } });
    expect(btnConfirmar).toBeDisabled();

    fireEvent.change(textarea, {
      target: { value: 'Reemplazo técnico por PDF compatible ISO 32000-1 para firma PAdES' },
    });
    expect(btnConfirmar).not.toBeDisabled();

    fireEvent.click(btnConfirmar);

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        `/api/v1/docucore/documentos/${docReservado.documentoId}/anular`,
        { motivo: 'Reemplazo técnico por PDF compatible ISO 32000-1 para firma PAdES' },
      );
    });

    // Bandeja y contadores actualizados automáticamente (activos=0, anulados=1)
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/anulado/i);
      expect(screen.getByRole('tab', { name: /Anulados\s*1/i })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /Activos\s*0/i })).toBeInTheDocument();
    });
  });

  it('cuando la firma está completada muestra Firmado 1/1, Sin emisión oficial (uso académico), oculta Firmar con DNIe, ofrece Ver/Descargar PDF firmado y muestra Pendientes de mi firma 0', async () => {
    const docFirmadoTecnico = {
      ...docReservado,
      estado: 'FIRMADO',
      numeroOficial: 'MEM-2099-COORD_DSI-0002',
      firmasRequeridas: 1,
      firmantesPendientes: 0,
      firmasCompletadas: 1,
      estadoFirmaResumen: 'FIRMADO' as const,
      firmaTecnicaCompletada: true,
      emisionOficialBloqueada: true,
      siguienteFirmanteNombre: null,
      tienePdfFirmado: true,
      accionesPermitidas: {
        ...docReservado.accionesPermitidas,
        firmarConDnie: false,
        anularDocumento: false,
        verPdfFirmado: true,
      },
    };
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        documentos: [docFirmadoTecnico],
        contadores: {
          activos: 1,
          todos: 1,
          recibidos: 0,
          enviados: 0,
          misBorradores: 0,
          pendientesRevision: 0,
          observados: 0,
          aprobados: 0,
          pendientesFirma: 0,
          enFirmaOtros: 0,
          firmasIncidencias: 0,
          emitidos: 1,
          anuladosDescartados: 0,
        },
        paginacion: { pagina: 1, limite: 10, total: 1, totalPaginas: 1 },
      },
    });

    render(
      <BandejaDocumentalPanel
        plantillas={[{ codigo: 'MEMORANDUM', nombre: 'Memorándum' }]}
        onEditarDocumento={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Firmado: 1/1')).toBeInTheDocument();
    });
    expect(screen.getByText('Sin emisión oficial (uso académico)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Firmar con DNIe' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar nueva sesión' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ver PDF firmado' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descargar PDF firmado' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Pendientes de mi firma\s*0/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /En firma de otros\s*0/i })).toBeInTheDocument();
  });

  it('diferencia firma parcial esperando a otro funcionario (Pendientes de mi firma 0, En firma de otros 1, Tu firma registrada)', async () => {
    const docParcial = {
      ...docReservado,
      tipoCodigo: 'CERTIFICADO_ESTUDIOS',
      tipoNombre: 'Certificado de estudios',
      numeroOficial: 'CEST-2099-SEC-0004',
      asunto: 'Certificado de Estudios Superiores — DSI',
      firmasRequeridas: 2,
      firmantesPendientes: 1,
      firmasCompletadas: 1,
      estadoFirmaResumen: 'FIRMA_PARCIAL' as const,
      siguienteFirmanteCargo: 'Director General',
      pendienteDeMiFirma: false,
      yaFirmeDocumento: true,
      tienePdfFirmado: true,
      accionesPermitidas: {
        ...docReservado.accionesPermitidas,
        firmarConDnie: false,
        anularDocumento: false,
        verPdfFirmado: true,
      },
    };
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        documentos: [docParcial],
        contadores: {
          activos: 1,
          todos: 1,
          recibidos: 0,
          enviados: 0,
          misBorradores: 0,
          pendientesRevision: 0,
          observados: 0,
          aprobados: 0,
          pendientesFirma: 0,
          enFirmaOtros: 1,
          firmasIncidencias: 0,
          emitidos: 0,
          anuladosDescartados: 0,
        },
        paginacion: { pagina: 1, limite: 10, total: 1, totalPaginas: 1 },
      },
    });

    render(
      <BandejaDocumentalPanel
        plantillas={[{ codigo: 'CERTIFICADO_ESTUDIOS', nombre: 'Certificado de estudios' }]}
        onEditarDocumento={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Firma parcial: 1/2')).toBeInTheDocument();
    });
    expect(screen.getByText('Tu firma registrada')).toBeInTheDocument();
    expect(screen.getByText('Esperando a: Director General')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Pendientes de mi firma\s*0/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /En firma de otros\s*1/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Firmar con DNIe' })).not.toBeInTheDocument();
  });
});
