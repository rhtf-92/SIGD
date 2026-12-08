import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CertificadoEstudiosPanel } from '../../../src/components/documentos/CertificadoEstudiosPanel';
import { certificadoEstudiosService } from '../../../src/services/certificadoEstudios.service';

vi.mock('../../../src/services/certificadoEstudios.service', () => ({
  certificadoEstudiosService: {
    obtenerContextoExpediente: vi.fn(),
    prepararBorrador: vi.fn(),
    descargarPdfBlob: vi.fn(),
  },
}));

describe('Bloque 5A Frontend — CertificadoEstudiosPanel (p4-fila-06)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('muestra datos disponibles, faltantes, preparación provisional sin correlativo y bloquea firma oficial', async () => {
    const baseCtx = {
      expedienteId: 'exp-p4-06',
      cut: 'EXP-2026-000010',
      tupaCodigoRef: 'p4-fila-06',
      tupaDenominacion: 'Certificado de Estudios Superiores (6 Semestres)',
      aplicaCertificadoEstudios: true,
      pagoValidado: true,
      estadoRutaDoc: 'EN_REVISION',
      areaCustodiaCodigo: 'SEC_ACAD',
      secAcadRecibio: true,
      esSoloLaboratorio: true,
      requiereResolucionDirectoral: false as const,
      datosDisponibles: {
        estudianteNombre: 'Ciudadano Solicitante [LABORATORIO]',
        estudianteDni: '90000010',
        programaEstudioId: 'prog-ade',
        programaEstudioCodigo: 'ADE',
        programaEstudioNombre: 'Administración de Empresas',
        nivelFormacion: 'PROFESIONAL_TECNICO',
        duracionSemestres: 6,
        unidadEmisoraCodigo: 'SEC_ACAD',
        unidadEmisoraNombre: 'Secretaría Académica',
      },
      datosFaltantes: [
        'Sistema académico / actas de notas no integrado',
        'Calificaciones verificables y créditos aprobados',
      ],
      dependenciasPendientes: ['SISTEMA_ACADEMICO_NO_INTEGRADO'],
      capacidades: {
        puedeConsultar: true,
        puedePrepararBorrador: true,
        motivoBloqueoPreparacion: null,
        puedePrepararFirmaOficial: false,
        puedeEmitirOficial: false,
        motivoBloqueoOficial: 'Bloqueado institucionalmente: faltan datos académicos verificables y formato homologado.',
      },
      certificado: null,
    };

    const preparadoCtx = {
      ...baseCtx,
      certificado: {
        certificadoId: 'cert-1',
        expedienteId: 'exp-p4-06',
        cut: 'EXP-2026-000010',
        documentoInternoId: 'doc-1',
        tipoDocumentalCodigo: 'CERT_ESTUDIOS',
        plantillaCodigo: 'CERTIFICADO_ESTUDIOS_A4_V1',
        plantillaVersion: 1,
        numeroDocumento: null,
        numeroCorrelativo: null,
        estadoDocumental: 'PENDIENTE_VALIDACION_INSTITUCIONAL',
        estadoDocumentoInterno: 'BORRADOR',
        fuenteDatosAcademicos: 'NO_INTEGRADO' as const,
        esDemoSintetica: false,
        esSoloLaboratorio: true,
        formatoAprobadoOficial: false,
        firmaHabilitadaOficial: false,
        codigoVerificacion: 'CERT-LAB-EXP-2026-000010-ABCDEF',
        versionDocumental: 1,
        sha256Pdf: 'a'.repeat(64),
        datosEstudiante: {},
        datosAcademicos: {},
        datosFaltantes: baseCtx.datosFaltantes,
        observacionRevision: null,
        creadoEn: new Date().toISOString(),
        actualizadoEn: new Date().toISOString(),
        historial: [
          {
            historialId: 'h-1',
            versionDocumental: 1,
            tipoEvento: 'BORRADOR_PREPARADO',
            estadoAnterior: null,
            estadoPosterior: 'PENDIENTE_VALIDACION_INSTITUCIONAL',
            actorNombre: 'Secretario Académico [LABORATORIO]',
            sha256Pdf: 'a'.repeat(64),
            metadatos: {},
            creadoEn: new Date().toISOString(),
          },
        ],
      },
    };

    (certificadoEstudiosService.obtenerContextoExpediente as any).mockResolvedValue(baseCtx);
    (certificadoEstudiosService.prepararBorrador as any).mockResolvedValue(preparadoCtx);
    (certificadoEstudiosService.descargarPdfBlob as any).mockResolvedValue(
      new Blob(['%PDF-1.4 mock'], { type: 'application/pdf' }),
    );
    if (!URL.createObjectURL) {
      (URL as any).createObjectURL = vi.fn(() => 'blob:mock-cert-pdf');
      (URL as any).revokeObjectURL = vi.fn();
    }

    render(<CertificadoEstudiosPanel expedienteId="exp-p4-06" />);

    expect(await screen.findByText(/Certificado de Estudios Superiores \(Preparación Documental\)/i)).toBeTruthy();
    expect(screen.getByText(/Sistema académico \/ actas de notas no integrado/i)).toBeTruthy();
    expect(screen.getByText(/Emisión y Firma Oficial Bloqueadas:/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Firmar Certificado Oficial/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Preparar Borrador Provisional PDF/i }));

    await waitFor(() => {
      expect(certificadoEstudiosService.prepararBorrador).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(/BORRADOR SIN CORRELATIVO DEFINITIVO/i)).toBeTruthy();
    expect(screen.getByText(/CERT-LAB-EXP-2026-000010-ABCDEF/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Ver PDF Provisional A4/i }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Descargar PDF/i })).toBeTruthy();
  });
});
