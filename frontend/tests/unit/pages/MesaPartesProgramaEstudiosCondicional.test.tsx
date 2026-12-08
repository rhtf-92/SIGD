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

function crearProcMock(overrides: {
  id: string;
  codigoRef: string;
  denominacion: string;
  unidadResponsableCodigo: string;
  requiereProgramaEstudios: boolean;
}) {
  return {
    registroVersionId: overrides.id,
    id: overrides.id,
    codigo: overrides.codigoRef,
    codigoRef: overrides.codigoRef,
    codigoExterno: overrides.codigoRef,
    denominacion: overrides.denominacion,
    categoria: 'PROCEDIMIENTO_APROBADO',
    tipoFormulario: 'DOCUMENTARIO',
    unidadResponsableCodigo: overrides.unidadResponsableCodigo,
    requiereProgramaEstudios: overrides.requiereProgramaEstudios,
    monto: 'S/ 15.00',
    requisitos: ['Pago en Tesorería'],
    fuente: {
      nombre: 'TUPA_2026_IESTP_Suiza.pdf',
      documentoSha256: BASE_SHA,
      pagina: 1,
      referenciaFila: overrides.codigoRef,
    },
    pagina: 1,
    revision: 1,
    vigencia: null,
    vigenciaDesde: null,
    vigenciaHasta: null,
    version: {
      etiqueta: 'TUPA 2026',
      revision: 1,
      vigenciaDesde: null,
      vigenciaHasta: null,
    },
    estadoValidacion: 'APROBADO' as const,
    estado: 'APROBADO' as const,
    referenciaAprobacion: 'RD-001-2026',
  };
}

const PROC_CERT_ESTUDIOS = crearProcMock({
  id: '44444444-4444-4444-8444-444444444406',
  codigoRef: 'p4-fila-06',
  denominacion: 'Certificado de Estudios Superiores (6 Semestres)',
  unidadResponsableCodigo: 'SEC_ACAD',
  requiereProgramaEstudios: true,
});

const PROC_CERT_MODULAR = crearProcMock({
  id: '11111111-1111-4111-8111-111111111105',
  codigoRef: 'p1-fila-05',
  denominacion: 'Certificado Modular (I, II, III y IV) Por cada Módulo',
  unidadResponsableCodigo: 'SDA',
  requiereProgramaEstudios: true,
});

const PROC_CERT_INGLES = crearProcMock({
  id: '11111111-1111-4111-8111-111111111106',
  codigoRef: 'p1-fila-06',
  denominacion: 'Certificado de Inglés',
  unidadResponsableCodigo: 'CI',
  requiereProgramaEstudios: false,
});

const PROC_NO_ADEUDAR = crearProcMock({
  id: '44444444-4444-4444-8444-444444444402',
  codigoRef: 'p4-fila-02',
  denominacion: 'Constancia de No Adeudar (Para fines de Titulación)',
  unidadResponsableCodigo: 'TES',
  requiereProgramaEstudios: false,
});

const PROC_DEVOLUCION = crearProcMock({
  id: '55555555-5555-4555-8555-555555555511',
  codigoRef: 'p5-fila-11',
  denominacion: 'Devolución de Expediente',
  unidadResponsableCodigo: 'SEC_ACAD',
  requiereProgramaEstudios: false,
});

function crearRequisitosVaciosMock(codigoRef: string, id: string, denominacion: string): procedService.DtoRequisitosProcedimiento {
  return {
    procedimientoId: id,
    codigoRef,
    denominacion,
    generaExpediente: true,
    totalRequisitos: 1,
    totalAnexosDigitales: 0,
    totalAnexosObligatorios: 0,
    requisitos: [
      {
        idRequisito: 'aaaa1111-2222-3333-4444-555566667777',
        idProcedimiento: id,
        registroVersionId: id,
        nombre: 'Pago del Derecho en Tesorería',
        descripcion: 'Tasa administrativa',
        tipoRequisito: 'FINANCIERO',
        esAnexoDigital: false,
        obligatorio: true,
        orden: 1,
        formatosPermitidos: 'application/pdf',
        activo: true,
        fuenteOriginal: 'Pago del Derecho en Tesorería',
        idAnexo: null,
        anexo: null,
      },
    ],
    anexosDigitales: [],
  };
}

async function llenarPaso1YContinuar() {
  await waitFor(() => screen.getByPlaceholderText('45872315'));
  fireEvent.change(screen.getByPlaceholderText('45872315'), { target: { value: '45872315' } });
  fireEvent.change(screen.getByPlaceholderText('ejemplo@correo.com'), {
    target: { value: 'ciudadano@iestpsuiza.edu.pe' },
  });
  fireEvent.change(screen.getByPlaceholderText('987654321'), { target: { value: '987654321' } });
  fireEvent.click(screen.getByRole('button', { name: /Continuar: Elegir trámite/i }));
  await waitFor(() => screen.getByRole('heading', { name: /Tu trámite/i }));
}

describe('Mesa de Partes Digital - Programa de estudios condicional según TUPA', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(procedService, 'obtenerCatalogoProgramasEstudio').mockResolvedValue([
      { codigo: 'ADE', nombreOficial: 'Administración de Empresas' },
      { codigo: 'AOT', nombreOficial: 'Administración de Operaciones Turísticas' },
      { codigo: 'ASAD', nombreOficial: 'Asistencia Administrativa' },
      { codigo: 'CCIV', nombreOficial: 'Construcción Civil' },
      { codigo: 'CONT', nombreOficial: 'Contabilidad' },
      { codigo: 'DSI', nombreOficial: 'Desarrollo de Sistemas de Información' },
      { codigo: 'EIND', nombreOficial: 'Electricidad Industrial' },
      { codigo: 'ENF', nombreOficial: 'Enfermería Técnica' },
      { codigo: 'MAUT', nombreOficial: 'Mecatrónica Automotriz' },
      { codigo: 'MFOR', nombreOficial: 'Manejo Forestal' },
      { codigo: 'PAGR', nombreOficial: 'Producción Agropecuaria' },
    ]);
  });

  it('1. En Paso 1 y antes de elegir procedimiento en Paso 2 NO muestra Programa de estudios', async () => {
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_CERT_ESTUDIOS as any,
      PROC_CERT_INGLES as any,
    ]);

    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => screen.getByPlaceholderText('45872315'));
    expect(screen.queryByLabelText(/Programa de estudios/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Seleccione su carrera/i)).not.toBeInTheDocument();

    await llenarPaso1YContinuar();

    // En Paso 2 sin procedimiento elegido tampoco aparece Programa de estudios
    expect(screen.queryByLabelText(/Programa de estudios/i)).not.toBeInTheDocument();
  });

  it('2. Certificado de Inglés (p1-fila-06), No Adeudar (p4-fila-02) y Devolución (p5-fila-11) ocultan Programa de estudios y omiten el campo al enviar', async () => {
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_CERT_INGLES as any,
      PROC_NO_ADEUDAR as any,
      PROC_DEVOLUCION as any,
    ]);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento').mockImplementation(async (id) =>
      crearRequisitosVaciosMock('p1-fila-06', id, 'Procedimiento'),
    );
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        expedienteId: 'exp-1',
        cut: 'EXP-2026-000101',
        fechaRadicacion: '2026-11-23T15:00:00Z',
        estado: 'REGISTRADO',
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

    await llenarPaso1YContinuar();

    // Seleccionar Constancia de No Adeudar y Devolución de Expediente
    fireEvent.click(screen.getByText('Constancia de No Adeudar (Para fines de Titulación)'));
    await waitFor(() => screen.getByText(/Trámite seleccionado:/i));
    expect(screen.queryByLabelText(/Programa de estudios/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Cambiar trámite/i }));
    fireEvent.click(screen.getByText('Devolución de Expediente'));
    await waitFor(() => screen.getByText(/Trámite seleccionado:/i));
    expect(screen.queryByLabelText(/Programa de estudios/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Cambiar trámite/i }));
    fireEvent.click(screen.getByText('Certificado de Inglés'));
    await waitFor(() => screen.getByText(/Trámite seleccionado:/i));
    expect(screen.queryByLabelText(/Programa de estudios/i)).not.toBeInTheDocument();

    // Avanzar a Paso 3 sin requerir carrera
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));
    await waitFor(() => screen.getByText('Documentos y requisitos'));

    // Avanza con 0 archivos adjuntos cuando no existen obligatorios y omite programaEstudios
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Revisar y presentar/i }));

    await waitFor(() => screen.getByText('Confirmación de la solicitud'));
    expect(screen.queryByText(/Programa de estudios:/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Presentar trámite/i }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    const enviado = postSpy.mock.calls[0][1] as Record<string, unknown>;
    expect(enviado.programaEstudios).toBeUndefined();
    expect('programaEstudios' in enviado).toBe(false);
    expect(enviado.documentos).toEqual([]);
  });

  it('3. Certificado de Estudios (p4-fila-06) muestra las 11 carreras oficiales (incluyendo Mecatrónica Automotriz), bloquea si falta y envía si se elige', async () => {
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_CERT_ESTUDIOS as any,
    ]);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento').mockResolvedValue(
      crearRequisitosVaciosMock('p4-fila-06', PROC_CERT_ESTUDIOS.registroVersionId, PROC_CERT_ESTUDIOS.denominacion),
    );
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        expedienteId: 'exp-2',
        cut: 'EXP-2026-000102',
        fechaRadicacion: '2026-11-23T15:00:00Z',
        estado: 'REGISTRADO',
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

    await llenarPaso1YContinuar();
    fireEvent.click(screen.getByText('Certificado de Estudios Superiores (6 Semestres)'));

    const selectPrograma = await waitFor(() => screen.getByLabelText(/Programa de estudios/i)) as HTMLSelectElement;
    // 1 placeholder + 11 carreras vigentes
    expect(selectPrograma.options.length).toBe(12);
    expect(screen.getByRole('option', { name: 'Mecatrónica Automotriz' })).toBeInTheDocument();

    // Intentar avanzar sin seleccionar carrera debe bloquear y mostrar alerta
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Debe seleccionar su programa de estudios/i);
    });
    expect(screen.queryByText('Documentos y requisitos')).not.toBeInTheDocument();

    // Seleccionar MAUT y continuar
    fireEvent.change(selectPrograma, { target: { value: 'MAUT' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));
    await waitFor(() => screen.getByText('Documentos y requisitos'));

    const fakeFile = new File(['%PDF-1.4 mock'], 'certificado.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Adjuntar documento de respaldo en PDF/i), { target: { files: [fakeFile] } });
    await waitFor(() => expect(screen.getByText(/Total: 2 folios/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Revisar y presentar/i }));

    await waitFor(() => screen.getByText('Confirmación de la solicitud'));
    expect(screen.getByText('Programa de estudios:')).toBeInTheDocument();
    expect(screen.getByText('Mecatrónica Automotriz')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Presentar trámite/i }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    const enviado = postSpy.mock.calls[0][1] as Record<string, unknown>;
    expect(enviado.programaEstudios).toBe('MAUT');
  });

  it('4. Cambiar de trámite académico a uno sin carrera o a otro trámite académico limpia el estado residual de programaEstudios', async () => {
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue([
      PROC_CERT_ESTUDIOS as any,
      PROC_CERT_MODULAR as any,
      PROC_CERT_INGLES as any,
    ]);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento').mockImplementation(async (id) =>
      crearRequisitosVaciosMock('p1-fila-05', id, 'Procedimiento'),
    );
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        expedienteId: 'exp-3',
        cut: 'EXP-2026-000103',
        fechaRadicacion: '2026-11-23T15:00:00Z',
        estado: 'REGISTRADO',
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

    await llenarPaso1YContinuar();

    // Elegir Certificado de Estudios y seleccionar DSI
    fireEvent.click(screen.getByText('Certificado de Estudios Superiores (6 Semestres)'));
    const selectInicial = await waitFor(() => screen.getByLabelText(/Programa de estudios/i)) as HTMLSelectElement;
    fireEvent.change(selectInicial, { target: { value: 'DSI' } });
    expect(selectInicial.value).toBe('DSI');

    // Cambiar a Certificado Modular: el select debe reiniciarse a ''
    fireEvent.click(screen.getByRole('button', { name: /Cambiar trámite/i }));
    fireEvent.click(screen.getByText('Certificado Modular (I, II, III y IV) Por cada Módulo'));
    const selectNuevo = await waitFor(() => screen.getByLabelText(/Programa de estudios/i)) as HTMLSelectElement;
    expect(selectNuevo.value).toBe('');
    fireEvent.change(selectNuevo, { target: { value: 'ADE' } });

    // Cambiar a Certificado de Inglés: oculta el campo y limpia ADE
    fireEvent.click(screen.getByRole('button', { name: /Cambiar trámite/i }));
    fireEvent.click(screen.getByText('Certificado de Inglés'));
    await waitFor(() => expect(screen.queryByLabelText(/Programa de estudios/i)).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i }));
    await waitFor(() => screen.getByText('Documentos y requisitos'));

    // Paso 3 permite avanzar con 0 archivos cuando no existen adjuntos obligatorios
    fireEvent.click(screen.getByRole('button', { name: /Continuar: Revisar y presentar/i }));

    await waitFor(() => screen.getByText('Confirmación de la solicitud'));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Presentar trámite/i }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    const enviado = postSpy.mock.calls[0][1] as Record<string, unknown>;
    expect(enviado.programaEstudios).toBeUndefined();
    expect('programaEstudios' in enviado).toBe(false);
  });
});
