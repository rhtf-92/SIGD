import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MesaPartesDigitalPage from '../../../src/pages/tramite/MesaPartesDigitalPage';
import * as procedService from '../../../src/services/procedimientosTupa.service';
import type { ProcedimientoTupa } from '../../../src/types/procedimientoTupa';

vi.mock('../../../src/utils/foliacionPdf', () => ({
  contarPaginasPdfArchivo: vi.fn().mockResolvedValue(1),
}));

vi.mock('../../../src/stores/authStore', () => ({
  useAuthStore: (selector?: (s: { usuario: null; accessToken: null; contextoActivo: null; cambiarContexto: () => void }) => unknown) => {
    const state = { usuario: null, accessToken: null, contextoActivo: null, cambiarContexto: () => {} };
    return typeof selector === 'function' ? selector(state) : state;
  },
}));

const BASE_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function makeProc(partial: Partial<ProcedimientoTupa> & { id: string; codigo: string; denominacion: string }): ProcedimientoTupa {
  return {
    registroVersionId: partial.id,
    id: partial.id,
    codigo: partial.codigo,
    denominacion: partial.denominacion,
    monto: partial.monto ?? 'S/ 25.00',
    plazo: partial.plazo ?? '30 días hábiles',
    requisitos: partial.requisitos ?? ['Copia simple de DNI'],
    categoria: partial.categoria ?? 'PROCEDIMIENTO_APROBADO',
    generaExpediente: partial.generaExpediente ?? true,
    admiteRadicacionSigd: partial.admiteRadicacionSigd ?? true,
    modalidadAtencion: partial.modalidadAtencion ?? 'TRAMITE_CUT',
    habilitadoDigital: partial.habilitadoDigital ?? true,
    permiteSolicitudSinCuenta: partial.permiteSolicitudSinCuenta ?? true,
    canalAtencion: partial.canalAtencion,
    motivoNoHabilitado: partial.motivoNoHabilitado,
    unidadResponsableNombre: partial.unidadResponsableNombre,
    fuente: {
      nombre: 'TUPA_2026_IESTP_Suiza.pdf',
      documentoSha256: BASE_SHA,
      pagina: 1,
      referenciaFila: partial.codigo,
    },
    pagina: 1,
    revision: 1,
    vigencia: null,
    vigenciaDesde: null,
    vigenciaHasta: null,
    codigoExterno: partial.codigo,
    version: { etiqueta: 'TUPA-2026', revision: 1, vigenciaDesde: null, vigenciaHasta: null },
    estadoValidacion: partial.estadoValidacion ?? 'APROBADO',
    estado: partial.estado ?? (partial.estadoValidacion ?? 'APROBADO'),
    referenciaAprobacion: 'RD-001-2026',
  };
}

const CATALOGO_MIXTO_MOCK: ProcedimientoTupa[] = [
  makeProc({
    id: 'id-doc-1',
    codigo: 'p1-fila-06',
    denominacion: 'Certificado de Inglés',
    monto: 'S/ 100.00',
    categoria: 'PROCEDIMIENTO_APROBADO',
    modalidadAtencion: 'TRAMITE_CUT',
    unidadResponsableNombre: 'Centro de Idiomas',
  }),
  makeProc({
    id: 'id-m82-transp',
    codigo: 'p6-fila-02',
    denominacion: 'Copias Certificadas / Acceso a la Información Pública',
    monto: 'S/ 10.50',
    plazo: '10 días hábiles',
    categoria: 'PROCEDIMIENTO_APROBADO',
    generaExpediente: true,
    modalidadAtencion: 'TRAMITE_CUT',
    unidadResponsableNombre: 'Secretaría Académica',
  }),
  makeProc({
    id: 'id-acad-1',
    codigo: 'p1-fila-07',
    denominacion: 'Centro de Idiomas: Inglés, Portugués, Japonés',
    monto: 'S/ 100.00',
    plazo: 'Inmediato',
    categoria: 'SERVICIO_ACADEMICO',
    generaExpediente: false,
    modalidadAtencion: 'SOLICITUD_ACADEMICA',
    canalAtencion: 'Solicitud digital de servicio académico (SOL)',
    unidadResponsableNombre: 'Centro de Idiomas',
  }),
  makeProc({
    id: 'id-com-1',
    codigo: 'p2-fila-01',
    denominacion: 'Alquiler de Auditorio Institucional',
    monto: 'S/ 350.00',
    plazo: '2 días hábiles',
    categoria: 'SERVICIO_COMERCIAL',
    generaExpediente: false,
    modalidadAtencion: 'SOLICITUD_COMERCIAL',
    canalAtencion: 'Solicitud comercial y reserva (SOL)',
  }),
  makeProc({
    id: 'id-bien-1',
    codigo: 'p3-fila-05',
    denominacion: 'Miel de Abeja x Kilo',
    monto: 'S/ 25.00',
    plazo: 'Inmediato',
    categoria: 'BIEN_PRODUCTIVO',
    generaExpediente: false,
    modalidadAtencion: 'SOLICITUD_COMERCIAL',
    canalAtencion: 'Solicitud comercial en línea (SOL) · Producción Agropecuaria',
  }),
  makeProc({
    id: 'id-caja-1',
    codigo: 'p6-fila-01',
    denominacion: 'Derecho de Evaluación Médica',
    monto: 'S/ 20.00',
    plazo: 'Inmediato',
    categoria: 'OTRO_NO_RADICABLE',
    generaExpediente: false,
    modalidadAtencion: 'PRESENCIAL_DIRECTO',
    canalAtencion: 'Atención presencial en Tesorería / Caja',
    motivoNoHabilitado: 'Derecho de pago directo en caja; no requiere expediente digital previo.',
    estadoValidacion: 'PENDIENTE_VALIDACION',
  }),
  makeProc({
    id: 'id-int-1',
    codigo: 'p5-fila-02',
    denominacion: 'Supervisión y Evaluación de Prácticas Iniciales',
    monto: 'S/ 60.00',
    plazo: '5 días hábiles',
    categoria: 'ACTUACION_INTERNA',
    generaExpediente: false,
    modalidadAtencion: 'USO_INTERNO',
    canalAtencion: 'Uso interno institucional (Área Académica)',
    motivoNoHabilitado: 'Actuación interna reservada para personal autorizado del IESTP Suiza.',
    estadoValidacion: 'PENDIENTE_VALIDACION',
  }),
];

async function llenarPaso1YAvanzar() {
  await waitFor(() => screen.getByPlaceholderText('45872315'));
  fireEvent.change(screen.getByPlaceholderText('45872315'), { target: { value: '45872315' } });

  const inputNombres = screen.getByText('Nombres *').parentElement?.querySelector('input');
  const inputPaterno = screen.getByText('Apellido Paterno *').parentElement?.querySelector('input');
  const inputMaterno = screen.getByText('Apellido Materno *').parentElement?.querySelector('input');
  if (inputNombres) fireEvent.change(inputNombres, { target: { value: 'Juan Carlos' } });
  if (inputPaterno) fireEvent.change(inputPaterno, { target: { value: 'Quispe' } });
  if (inputMaterno) fireEvent.change(inputMaterno, { target: { value: 'Lopez' } });

  fireEvent.change(screen.getByPlaceholderText('ejemplo@correo.com'), { target: { value: 'juan.quispe@iestpsuiza.edu.pe' } });
  fireEvent.change(screen.getByPlaceholderText('987654321'), { target: { value: '987654321' } });
  fireEvent.click(screen.getByRole('button', { name: /Continuar: Elegir trámite/i }));
  await waitFor(() => screen.getByRole('heading', { name: /Tu trámite/i }));
}

describe('Mesa de Partes Digital — Catálogo 72 categorizado y rutas por modalidad', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(procedService, 'obtenerCatalogoProgramasEstudio').mockResolvedValue([
      { codigo: 'DSI', nombreOficial: 'Desarrollo de Sistemas de Información' },
    ]);
    vi.spyOn(procedService, 'obtenerCatalogoProcedimientosTupa').mockResolvedValue(CATALOGO_MIXTO_MOCK);
    vi.spyOn(procedService, 'obtenerRequisitosProcedimiento').mockResolvedValue({
      procedimientoId: 'id-m82-transp',
      codigoRef: 'p6-fila-02',
      denominacion: 'Copias Certificadas / Acceso a la Información Pública',
      generaExpediente: true,
      totalRequisitos: 1,
      totalAnexosDigitales: 1,
      totalAnexosObligatorios: 0,
      requisitos: [],
      anexosDigitales: [],
    });
  });

  it('muestra chips por categoría con conteos, agrupa ítems y busca sin sensibilidad a tildes', async () => {
    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await llenarPaso1YAvanzar();

    expect(screen.getByRole('button', { name: 'Todos (7)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trámites Documentarios (2)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Servicios Académicos (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alquileres y Servicios (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Venta de Productos (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pagos Directos en Caja (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gestión Interna Académica (1)' })).toBeInTheDocument();

    // Búsqueda sin tilde ("ingles") encuentra "Certificado de Inglés" y "Centro de Idiomas: Inglés..."
    const inputBusqueda = screen.getByPlaceholderText(/Escriba el nombre del trámite/i);
    fireEvent.change(inputBusqueda, { target: { value: 'ingles' } });
    expect(screen.getByText('Certificado de Inglés')).toBeInTheDocument();
    expect(screen.getByText('Centro de Idiomas: Inglés, Portugués, Japonés')).toBeInTheDocument();
    expect(screen.queryByText('Miel de Abeja x Kilo')).not.toBeInTheDocument();

    // Filtrar por Venta de Productos y limpiar búsqueda
    fireEvent.change(inputBusqueda, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Venta de Productos (1)' }));
    expect(screen.getByText('Miel de Abeja x Kilo')).toBeInTheDocument();
    expect(screen.queryByText('Certificado de Inglés')).not.toBeInTheDocument();
  });

  it('abre TupaDynamicFormModal prellenado con datos del Paso 1 al elegir Servicio/Producto', async () => {
    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await llenarPaso1YAvanzar();

    fireEvent.click(screen.getByText('Miel de Abeja x Kilo'));
    const btnAbrirModal = await screen.findByRole('button', { name: /Abrir formulario de solicitud/i });
    expect(btnAbrirModal).toBeEnabled();

    fireEvent.click(btnAbrirModal);
    await waitFor(() => screen.getByText(/Solicitud de Servicio Institucional/i));

    // Avanzar al Paso 2 del modal y comprobar datos prellenados del solicitante
    fireEvent.click(screen.getByRole('button', { name: /Completar Solicitud/i }));
    await waitFor(() => expect(screen.getByDisplayValue('45872315')).toBeInTheDocument());
    expect(screen.getByDisplayValue('Juan Carlos Quispe Lopez')).toBeInTheDocument();
    expect(screen.getByDisplayValue('juan.quispe@iestpsuiza.edu.pe')).toBeInTheDocument();
  });

  it('muestra orientación sin avanzar a Paso 3 CUT cuando se selecciona Pago Directo en Caja o Gestión Interna', async () => {
    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await llenarPaso1YAvanzar();

    fireEvent.click(screen.getByText('Derecho de Evaluación Médica'));
    expect(screen.getByText(/Atención Presencial Directa en Caja/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Atención presencial en caja/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Cambiar trámite/i }));
    fireEvent.click(screen.getByText('Supervisión y Evaluación de Prácticas Iniciales'));
    expect(screen.getByText('Gestión Interna Institucional')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Uso exclusivo interno/i })).toBeDisabled();
  });

  it('permite avanzar normalmente al Paso 3 CUT en procedimientos habilitados en M82 (ej. p6-fila-02 con plazo 10 días hábiles)', async () => {
    render(
      <MemoryRouter initialEntries={['/mesa-partes']}>
        <Routes>
          <Route path="/mesa-partes" element={<MesaPartesDigitalPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await llenarPaso1YAvanzar();

    fireEvent.click(screen.getByText('Copias Certificadas / Acceso a la Información Pública'));
    await waitFor(() => expect(screen.getByText('10 días hábiles')).toBeInTheDocument());

    const btnPaso3 = screen.getByRole('button', { name: /Continuar: Adjuntar documentos/i });
    expect(btnPaso3).toBeEnabled();
    fireEvent.click(btnPaso3);

    await waitFor(() => screen.getByRole('heading', { name: /Documentos y requisitos/i }));
    expect(screen.getByText('Plazo: 10 días hábiles')).toBeInTheDocument();
  });
});
