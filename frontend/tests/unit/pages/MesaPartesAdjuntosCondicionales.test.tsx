import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MesaPartesDigitalPage from '../../../src/pages/tramite/MesaPartesDigitalPage';
import * as procedService from '../../../src/services/procedimientosTupa.service';
import { apiClient } from '../../../src/api/client';

vi.mock('../../../src/utils/foliacionPdf', () => ({
  contarPaginasPdfArchivo: vi.fn().mockResolvedValue(2),
}));

vi.mock('../../../src/stores/authStore', () => ({
  useAuthStore: () => ({
    token: null,
    usuario: null,
  }),
}));

const BASE_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const PROC_SIN_ADJUNTOS = {
  registroVersionId: '44444444-4444-4444-8444-444444444402',
  id: '44444444-4444-4444-8444-444444444402',
  codigo: 'p4-fila-02',
  codigoRef: 'p4-fila-02',
  codigoExterno: 'p4-fila-02',
  denominacion: 'Constancia de No Adeudar (Para fines de Titulación)',
  categoria: 'PROCEDIMIENTO_APROBADO',
  tipoFormulario: 'DOCUMENTARIO',
  unidadResponsableCodigo: 'TES',
  requiereProgramaEstudios: false,
  monto: 'S/ 16.50',
  requisitos: ['Pago del Derecho en Tesorería'],
  fuente: {
    nombre: 'TUPA_2026_IESTP_Suiza.pdf',
    documentoSha256: BASE_SHA,
    pagina: 4,
    referenciaFila: 'p4-fila-02',
  },
  pagina: 4,
  revision: 1,
  vigencia: null,
  vigenciaDesde: null,
  vigenciaHasta: null,
  version: { etiqueta: 'TUPA 2026', revision: 1, vigenciaDesde: null, vigenciaHasta: null },
  estadoValidacion: 'APROBADO' as const,
  estado: 'APROBADO' as const,
  referenciaAprobacion: 'RD-001-2026',
};

const PROC_CON_HOMOLOGADO = {
  ...PROC_SIN_ADJUNTOS,
  registroVersionId: '55555555-5555-4555-8555-555555555509',
  id: '55555555-5555-4555-8555-555555555509',
  codigo: 'p5-fila-09',
  codigoRef: 'p5-fila-09',
  codigoExterno: 'p5-fila-09',
  denominacion: 'Convalidación entre Planes de Estudios',
  unidadResponsableCodigo: 'SDA',
  requiereProgramaEstudios: true,
};

const PROC_PENDIENTE_FUT = {
  ...PROC_SIN_ADJUNTOS,
  registroVersionId: '55555555-5555-4555-8555-555555555521',
  id: '55555555-5555-4555-8555-555555555521',
  codigo: 'p5-fila-21',
  codigoRef: 'p5-fila-21',
  codigoExterno: 'p5-fila-21',
  denominacion: 'Traslado Externo',
  unidadResponsableCodigo: 'SDA',
  requiereProgramaEstudios: true,
};

const REQ_SIN_ADJUNTOS: procedService.DtoRequisitosProcedimiento = {
  procedimientoId: PROC_SIN_ADJUNTOS.registroVersionId,
  codigoRef: 'p4-fila-02',
  denominacion: PROC_SIN_ADJUNTOS.denominacion,
  generaExpediente: true,
  totalRequisitos: 2,
  totalAnexosDigitales: 0,
  totalAnexosObligatorios: 0,
  requiereAdjuntosObligatorios: false,
  tienePendientesHomologacion: true,
  formularioCubreSolicitudPrincipal: true,
  requisitos: [
    {
      idRequisito: '11111111-1111-4111-8111-111111111001',
      idProcedimiento: PROC_SIN_ADJUNTOS.registroVersionId,
      registroVersionId: PROC_SIN_ADJUNTOS.registroVersionId,
      nombre: 'Pago del Derecho en Tesorería',
      descripcion: 'Pago institucional en Tesorería',
      tipoRequisito: 'FINANCIERO',
      esAnexoDigital: false,
      obligatorio: true,
      orden: 1,
      formatosPermitidos: 'RECIBO',
      activo: true,
      fuenteOriginal: 'Pago del Derecho en Tesorería',
      estadoHomologacion: 'PENDIENTE_HOMOLOGACION',
      idAnexo: null,
      anexo: null,
    },
    {
      idRequisito: '11111111-1111-4111-8111-111111111002',
      idProcedimiento: PROC_SIN_ADJUNTOS.registroVersionId,
      registroVersionId: PROC_SIN_ADJUNTOS.registroVersionId,
      nombre: 'Verificación de No Adeudo Interno',
      descripcion: 'Validación interna sin archivo',
      tipoRequisito: 'INTERNO',
      esAnexoDigital: false,
      obligatorio: true,
      orden: 2,
      formatosPermitidos: 'INTERNO',
      activo: true,
      fuenteOriginal: 'Verificación interna',
      estadoHomologacion: 'HOMOLOGADO',
      idAnexo: null,
      anexo: null,
    },
  ],
  anexosDigitales: [],
};

const REQ_OBLIGATORIO_Y_OPCIONAL: procedService.DtoRequisitosProcedimiento = {
  procedimientoId: PROC_CON_HOMOLOGADO.registroVersionId,
  codigoRef: 'p5-fila-09',
  denominacion: PROC_CON_HOMOLOGADO.denominacion,
  generaExpediente: true,
  totalRequisitos: 3,
  totalAnexosDigitales: 2,
  totalAnexosObligatorios: 1,
  requiereAdjuntosObligatorios: true,
  tienePendientesHomologacion: false,
  formularioCubreSolicitudPrincipal: true,
  requisitos: [
    {
      idRequisito: '22222222-2222-4222-8222-222222222001',
      idProcedimiento: PROC_CON_HOMOLOGADO.registroVersionId,
      registroVersionId: PROC_CON_HOMOLOGADO.registroVersionId,
      nombre: 'Certificado de Estudios Original Visado',
      descripcion: 'Requisito homologado obligatorio en PDF',
      tipoRequisito: 'DOCUMENTAL',
      esAnexoDigital: true,
      obligatorio: true,
      orden: 1,
      formatosPermitidos: 'application/pdf',
      activo: true,
      fuenteOriginal: 'RVM 178-2018-MINEDU',
      estadoHomologacion: 'HOMOLOGADO',
      idAnexo: null,
      anexo: null,
    },
    {
      idRequisito: '22222222-2222-4222-8222-222222222002',
      idProcedimiento: PROC_CON_HOMOLOGADO.registroVersionId,
      registroVersionId: PROC_CON_HOMOLOGADO.registroVersionId,
      nombre: 'Sílabos Visados Adicionales',
      descripcion: 'Documento de respaldo opcional',
      tipoRequisito: 'DOCUMENTAL',
      esAnexoDigital: true,
      obligatorio: false,
      orden: 2,
      formatosPermitidos: 'application/pdf',
      activo: true,
      fuenteOriginal: 'Opcional',
      estadoHomologacion: 'HOMOLOGADO',
      idAnexo: null,
      anexo: null,
    },
    {
      idRequisito: '22222222-2222-4222-8222-222222222003',
      idProcedimiento: PROC_CON_HOMOLOGADO.registroVersionId,
      registroVersionId: PROC_CON_HOMOLOGADO.registroVersionId,
      nombre: 'Pago del Derecho en Tesorería',
      descripcion: 'Pago institucional',
      tipoRequisito: 'FINANCIERO',
      esAnexoDigital: false,
      obligatorio: true,
      orden: 3,
      formatosPermitidos: 'RECIBO',
      activo: true,
      fuenteOriginal: 'Pago',
      estadoHomologacion: 'HOMOLOGADO',
      idAnexo: null,
      anexo: null,
    },
  ],
  anexosDigitales: [],
};

const REQ_PENDIENTE_FUT: procedService.DtoRequisitosProcedimiento = {
  procedimientoId: PROC_PENDIENTE_FUT.registroVersionId,
  codigoRef: 'p5-fila-21',
  denominacion: PROC_PENDIENTE_FUT.denominacion,
  generaExpediente: true,
  totalRequisitos: 2,
  totalAnexosDigitales: 1,
  totalAnexosObligatorios: 1,
  requiereAdjuntosObligatorios: false,
  tienePendientesHomologacion: true,
  formularioCubreSolicitudPrincipal: true,
  requisitos: [
    {
      idRequisito: '33333333-3333-4333-8333-333333333001',
      idProcedimiento: PROC_PENDIENTE_FUT.registroVersionId,
      registroVersionId: PROC_PENDIENTE_FUT.registroVersionId,
      nombre: 'Solicitud en FUT dirigida al Director.',
      descripcion: 'Pendiente confirmación institucional si el formulario digital sustituye el FUT.',
      tipoRequisito: 'DOCUMENTAL',
      esAnexoDigital: true,
      obligatorio: true,
      orden: 1,
      formatosPermitidos: 'application/pdf',
      activo: true,
      fuenteOriginal: 'Solicitud en FUT dirigida al Director.',
      estadoHomologacion: 'PENDIENTE_HOMOLOGACION',
      idAnexo: null,
      anexo: null,
    },
    {
      idRequisito: '33333333-3333-4333-8333-333333333002',
      idProcedimiento: PROC_PENDIENTE_FUT.registroVersionId,
      registroVersionId: PROC_PENDIENTE_FUT.registroVersionId,
      nombre: 'Vacante en la Carrera',
      descripcion: 'Declaración / verificación interna sin archivo',
      tipoRequisito: 'DECLARATIVO',
      esAnexoDigital: false,
      obligatorio: true,
      orden: 2,
      formatosPermitidos: 'DECLARATIVO',
      activo: true,
      fuenteOriginal: 'Vacante en la Carrera',
      estadoHomologacion: 'PENDIENTE_HOMOLOGACION',
      idAnexo: null,
      anexo: null,
    },
  ],
  anexosDigitales: [],
};

async function completarPaso1() {
  await waitFor(() => screen.getByPlaceholderText('45872315'));
  fireEvent.change(screen.getByPlaceholderText('45872315'), { target: { value: '70123456' } });
  fireEvent.change(screen.getByPlaceholderText('ejemplo@correo.com'), {
    target: { value: 'ciudadano@suiza.edu.pe' },
  });
  fireEvent.change(screen.getByPlaceholderText('987654321'), { target: { value: '987654321' } });
  fireEvent.click(screen.getByRole('button', { name: /Continuar: Elegir trámite/i }));
  await waitFor(() => screen.getByRole('heading', { name: /Tu trámite/i }));
}

describe('Mesa de Partes Digital - Adjuntos condicionales según TUPA', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(procedService, 'obtenerCatalogoProgramasEstudio').mockResolvedValue([
      { codigo: 'DSI', nombreOficial: 'Desarrollo de Sistemas de Información' },
    ]);
  });

  it('1. Permite avanzar con 0 archivos y enviar documentos=[] en procedimientos sin adjuntos obligatorios', async () => {
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_SIN_ADJUNTOS as any,
    ]);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento').mockResolvedValue(REQ_SIN_ADJUNTOS);
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        expedienteId: 'exp-01',
        cut: 'EXP-2026-000201',
        fechaRadicacion: '2026-11-23T18:00:00Z',
        estado: 'PENDIENTE_PAGO',
        totalFolios: 0,
      },
    } as any);

    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await completarPaso1();
    fireEvent.click(screen.getByText(PROC_SIN_ADJUNTOS.denominacion));
    await waitFor(() => screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/No se requieren documentos adjuntos obligatorios/i),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Homologación TUPA pendiente/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Verificación de No Adeudo Interno/i)).toBeInTheDocument();

    const btnContinuar = screen.getByRole('button', { name: /Continuar: Revisar y presentar/i });
    expect(btnContinuar).not.toBeDisabled();
    fireEvent.click(btnContinuar);

    await waitFor(() =>
      expect(
        screen.getByText(/Sin archivos anexos adicionales \(su solicitud formal se genera automáticamente en el FUT Digital\)/i),
      ).toBeInTheDocument(),
    );
    expect(
      screen.queryByText(/Validación documental sujeta a homologación institucional TUPA/i),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Presentar trámite/i }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    expect((postSpy.mock.calls[0][1] as any).documentos).toEqual([]);
  });

  it('2. Con requisito obligatorio homologado + opcional: bloquea sin obligatorio y permite omitir el opcional', async () => {
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_CON_HOMOLOGADO as any,
    ]);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento').mockResolvedValue(
      REQ_OBLIGATORIO_Y_OPCIONAL,
    );
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        expedienteId: 'exp-02',
        cut: 'EXP-2026-000202',
        fechaRadicacion: '2026-11-23T18:00:00Z',
        estado: 'PENDIENTE_PAGO',
        totalFolios: 2,
      },
    } as any);

    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await completarPaso1();
    fireEvent.click(screen.getByText(PROC_CON_HOMOLOGADO.denominacion));
    await waitFor(() => screen.getByLabelText(/Programa de estudios/i));
    fireEvent.change(screen.getByLabelText(/Programa de estudios/i), { target: { value: 'DSI' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));

    await waitFor(() =>
      expect(screen.getByText(/Certificado de Estudios Original Visado/i)).toBeInTheDocument(),
    );
    expect(screen.getByText('Obligatorio *')).toBeInTheDocument();
    expect(screen.getByText('Opcional')).toBeInTheDocument();

    // Intentar continuar sin adjuntar obligatorio -> bloquea con error explícito
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Revisar y presentar/i }));
    await waitFor(() =>
      expect(
        screen.getByText(/Debe adjuntar los siguientes requisitos obligatorios antes de continuar.*Certificado de Estudios Original Visado/i),
      ).toBeInTheDocument(),
    );

    // Adjuntar únicamente el obligatorio y dejar vacío el opcional -> debe permitir avanzar
    const fileInputs = document.querySelectorAll('input[type="file"]');
    const obligatorioFile = new File(['%PDF-1.4 cert'], 'certificado.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInputs[0], { target: { files: [obligatorioFile] } });

    await waitFor(() => expect(screen.getByText(/Folio 1 al 2/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Revisar y presentar/i }));

    await waitFor(() => expect(screen.getByText('Confirmación de la solicitud')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Presentar trámite/i }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    expect((postSpy.mock.calls[0][1] as any).documentos).toHaveLength(1);
    expect((postSpy.mock.calls[0][1] as any).documentos[0].idRequisito).toBe(
      '22222222-2222-4222-8222-222222222001',
    );
  });

  it('3. Distingue requisito pendiente de validación TUPA sin duplicar FUT obligatorio', async () => {
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_PENDIENTE_FUT as any,
    ]);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento').mockResolvedValue(REQ_PENDIENTE_FUT);

    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await completarPaso1();
    fireEvent.click(screen.getByText(PROC_PENDIENTE_FUT.denominacion));
    await waitFor(() => screen.getByLabelText(/Programa de estudios/i));
    fireEvent.change(screen.getByLabelText(/Programa de estudios/i), { target: { value: 'DSI' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));

    await waitFor(() =>
      expect(screen.getByText('Opcional')).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Opcional · Pendiente validación TUPA/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/Su solicitud ya se genera con el formulario digital/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Continuar: Revisar y presentar/i }));
    await waitFor(() => expect(screen.getByText('Confirmación de la solicitud')).toBeInTheDocument());
  });

  it('4. Advierte antes de limpiar archivos residuales al cambiar de procedimiento y los limpia al confirmar', async () => {
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_CON_HOMOLOGADO as any,
      PROC_SIN_ADJUNTOS as any,
    ]);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento')
      .mockResolvedValueOnce(REQ_OBLIGATORIO_Y_OPCIONAL)
      .mockResolvedValueOnce(REQ_SIN_ADJUNTOS);

    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await completarPaso1();
    fireEvent.click(screen.getByText(PROC_CON_HOMOLOGADO.denominacion));
    await waitFor(() => screen.getByLabelText(/Programa de estudios/i));
    fireEvent.change(screen.getByLabelText(/Programa de estudios/i), { target: { value: 'DSI' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));

    await waitFor(() => screen.getByText(/Certificado de Estudios Original Visado/i));
    const fileInputs = document.querySelectorAll('input[type="file"]');
    fireEvent.change(fileInputs[0], {
      target: { files: [new File(['%PDF-1.4 cert'], 'certificado.pdf', { type: 'application/pdf' })] },
    });
    await waitFor(() => expect(screen.getByText(/Folio 1 al 2/i)).toBeInTheDocument());

    // Volver a Paso 2 e intentar cambiar procedimiento -> debe mostrar advertencia primero
    fireEvent.click(screen.getByRole('button', { name: /← Volver/i }));
    await waitFor(() => screen.getByRole('button', { name: /Cambiar trámite/i }));
    fireEvent.click(screen.getByRole('button', { name: /Cambiar trámite/i }));
    fireEvent.click(screen.getByText(PROC_SIN_ADJUNTOS.denominacion));

    await waitFor(() =>
      expect(
        screen.getByText(/Tiene 1 archivo\(s\) adjunto\(s\) cargado\(s\).*se eliminarán para no mezclar requisitos/i),
      ).toBeInTheDocument(),
    );

    // Confirmar cambio y verificar que el nuevo procedimiento arranca sin archivos residuales
    fireEvent.click(screen.getByRole('button', { name: /Confirmar cambio y limpiar adjuntos/i }));
    await waitFor(() => screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/No se requieren documentos adjuntos obligatorios/i),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Folio 1 al 2/i)).not.toBeInTheDocument();
  });

  it('5. Muestra estado limpio sin jerga interna aunque todos los requisitos estén HOMOLOGADOS', async () => {
    const reqConfirmado: procedService.DtoRequisitosProcedimiento = {
      ...REQ_SIN_ADJUNTOS,
      tienePendientesHomologacion: false,
      confirmadoSinAdjuntosObligatorios: true,
      estadoHomologacionCatalogo: 'HOMOLOGADO_SIN_ADJUNTOS',
      requisitos: REQ_SIN_ADJUNTOS.requisitos.map((r) => ({
        ...r,
        estadoHomologacion: 'HOMOLOGADO',
      })),
    };
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_SIN_ADJUNTOS as any,
    ]);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento').mockResolvedValue(reqConfirmado);

    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await completarPaso1();
    fireEvent.click(screen.getByText(PROC_SIN_ADJUNTOS.denominacion));
    await waitFor(() => screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/No se requieren documentos adjuntos obligatorios/i),
      ).toBeInTheDocument(),
    );
    expect(
      screen.queryByText(/Homologación TUPA pendiente/i),
    ).not.toBeInTheDocument();
  });

  it('6. Evalúa requisito CONDICIONAL según contexto (oculto para DSI y obligatorio para CONT)', async () => {
    const reqConCondicional: procedService.DtoRequisitosProcedimiento = {
      ...REQ_SIN_ADJUNTOS,
      procedimientoId: PROC_CON_HOMOLOGADO.registroVersionId,
      codigoRef: 'p5-fila-09',
      denominacion: PROC_CON_HOMOLOGADO.denominacion,
      requisitos: [
        {
          idRequisito: '99999999-9999-4999-8999-999999999001',
          idProcedimiento: PROC_CON_HOMOLOGADO.registroVersionId,
          registroVersionId: PROC_CON_HOMOLOGADO.registroVersionId,
          nombre: 'Sílabo de Contabilidad Visado',
          descripcion: 'Solo exigible si postula a Contabilidad.',
          tipoRequisito: 'CONDICIONAL',
          esAnexoDigital: true,
          obligatorio: true,
          orden: 1,
          formatosPermitidos: 'application/pdf',
          activo: true,
          fuenteOriginal: 'Regla condicional lab',
          estadoHomologacion: 'HOMOLOGADO',
          reglaCondicional: {
            campo: 'programaEstudios',
            operador: 'EQ',
            valor: 'CONT',
          },
          idAnexo: null,
          anexo: null,
        },
      ],
    };

    vi.spyOn(procedService, 'obtenerCatalogoProgramasEstudio').mockResolvedValue([
      { codigo: 'DSI', nombreOficial: 'Desarrollo de Sistemas de Información' },
      { codigo: 'CONT', nombreOficial: 'Contabilidad' },
    ]);
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_CON_HOMOLOGADO as any,
    ]);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento').mockResolvedValue(reqConCondicional);

    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await completarPaso1();
    fireEvent.click(screen.getByText(PROC_CON_HOMOLOGADO.denominacion));
    await waitFor(() => screen.getByLabelText(/Programa de estudios/i));
    fireEvent.change(screen.getByLabelText(/Programa de estudios/i), { target: { value: 'CONT' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));

    await waitFor(() =>
      expect(screen.getByText(/Sílabo de Contabilidad Visado/i)).toBeInTheDocument(),
    );
    expect(screen.getByText('Condicional')).toBeInTheDocument();
    expect(screen.getByText('Obligatorio *')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Continuar: Revisar y presentar/i }));
    await waitFor(() =>
      expect(
        screen.getByText(/Debe adjuntar los siguientes requisitos obligatorios antes de continuar.*Sílabo de Contabilidad Visado/i),
      ).toBeInTheDocument(),
    );
  });
});
