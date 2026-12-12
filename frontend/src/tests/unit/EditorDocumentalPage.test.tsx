import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EditorDocumentalPage from '../../pages/docucore/EditorDocumentalPage';
import { sanitizarHtmlCliente } from '../../components/docucore/EditorTextoEnriquecido';
import { apiClient } from '../../api/client';

vi.mock('../../api/client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
  },
}));

describe('DocuCore — EditorDocumentalPage (B1 Plantillas, B2 Editor profesional, B3 Organicore, B5 PDF)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url === '/api/v1/docucore/plantillas') {
        return {
          data: {
            esquemaM42Disponible: false,
            plantillas: [
              {
                codigo: 'MEMORANDUM',
                nombre: 'Memorándum',
                categoria: 'COMUNICACION_INTERNA',
                estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
                oficial: false,
                nomenclaturaSerie: 'MEM-{ANIO}-{AREA}-{CORRELATIVO}',
                nomenclaturaConfigurable: true,
                prefijoSugerido: 'MEM',
                descripcion: 'Comunicación interna',
                permiteDestinatariosMultiples: false,
                permiteDestinatarioExterno: false,
                permiteAnexos: true,
                autoridad: {
                  rolEsperado: 'AUTORIDAD_AREA',
                  areaSugerida: 'AREA_EMISORA',
                  requiereFirmaDigital: true,
                  requiereAprobacionPrevia: false,
                  exigeAutoridadCompetente: true,
                  descripcionAutoridad: 'Titular o encargado de la unidad orgánica emisora',
                },
                campos: [
                  { clave: 'destinatario', etiqueta: 'Destinatario', obligatorio: true, tipo: 'texto', placeholder: 'Ej. Secretaría Académica' },
                  { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto' },
                  { clave: 'cuerpo', etiqueta: 'Contenido principal', obligatorio: true, tipo: 'textarea' },
                ],
              },
              {
                codigo: 'OFICIO',
                nombre: 'Oficio',
                categoria: 'COMUNICACION_EXTERNA',
                estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
                oficial: false,
                nomenclaturaSerie: 'OF-{ANIO}-{AREA}-{CORRELATIVO}',
                nomenclaturaConfigurable: true,
                prefijoSugerido: 'OF',
                descripcion: 'Comunicación externa',
                permiteDestinatariosMultiples: false,
                permiteDestinatarioExterno: true,
                permiteAnexos: true,
                campos: [
                  { clave: 'entidadDestino', etiqueta: 'Entidad externa', obligatorio: true, tipo: 'texto', placeholder: 'Ej. DREU' },
                  { clave: 'destinatario', etiqueta: 'Destinatario', obligatorio: true, tipo: 'texto' },
                  { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto' },
                  { clave: 'cuerpo', etiqueta: 'Contenido principal', obligatorio: true, tipo: 'textarea' },
                ],
              },
              {
                codigo: 'MEMORANDUM_MULTIPLE',
                nombre: 'Memorándum múltiple',
                categoria: 'COMUNICACION_INTERNA',
                estadoAprobacion: 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
                oficial: false,
                nomenclaturaSerie: 'MEM-MULT-{ANIO}-{AREA}-{CORRELATIVO}',
                nomenclaturaConfigurable: true,
                prefijoSugerido: 'MEM-MULT',
                descripcion: 'Disposición dirigida a múltiples dependencias',
                permiteDestinatariosMultiples: true,
                permiteDestinatarioExterno: false,
                permiteAnexos: true,
                campos: [
                  { clave: 'destinatariosMultiples', etiqueta: 'Dependencias destinatarias', obligatorio: true, tipo: 'lista' },
                  { clave: 'asunto', etiqueta: 'Asunto', obligatorio: true, tipo: 'texto' },
                  { clave: 'cuerpo', etiqueta: 'Contenido principal', obligatorio: true, tipo: 'textarea' },
                ],
              },
            ],
            contextoAutomatico: {
              institucion: { nombre: 'IESTP Suiza', abreviatura: 'IESTP SUIZA', ruc: '20493237123', direccion: 'Pucallpa' },
              emisor: { idUsuario: 'u1', nombre: 'Ana Quispe', cargo: 'Secretaria Académica', areaCodigo: 'SEC', areaNombre: 'Secretaría Académica' },
              expediente: null,
              fechaActual: '2026-11-28',
            },
          },
        } as never;
      }
      if (url === '/api/v1/docucore/organicore-directorio') {
        return {
          data: {
            areas: [
              {
                areaId: 'a-dg',
                codigo: 'DG',
                nombre: 'Dirección General',
                nivel: 1,
                programaCodigo: null,
                programaNombre: null,
                personalActivoCount: 2,
                esVacante: false,
                esUnipersonal: false,
                responsableVigente: { usuarioId: 'u-dir', nombre: 'Director Demo', cargo: 'Director General', tipoVinculoAutoridad: 'TITULAR' },
                alertaEstado: null,
              },
              {
                areaId: 'a-tes',
                codigo: 'TES',
                nombre: 'Tesorería',
                nivel: 2,
                programaCodigo: null,
                programaNombre: null,
                personalActivoCount: 0,
                esVacante: true,
                esUnipersonal: false,
                responsableVigente: null,
                alertaEstado: 'Unidad orgánica vacante (TES): sin responsable ni personal operativo vigente asignado en Organicore.',
              },
            ],
            autoridades: [
              {
                usuarioId: 'u-dir',
                nombre: 'Director Demo',
                cargo: 'Director General',
                areaCodigo: 'DG',
                areaNombre: 'Dirección General',
                roles: ['DIRECTOR'],
                esTitular: true,
                esEncargado: false,
                tieneDelegacion: false,
                esDirector: true,
                puedeFirmar: true,
              },
            ],
            programasEstudio: [],
            redactorActual: { usuarioId: 'u1', nombre: 'Ana Quispe', cargo: 'Secretaria Académica', areaCodigo: 'SEC', areaNombre: 'Secretaría Académica' },
            politicaAutoridad: 'El redactor se diferencia de la autoridad emisora y firmante.',
          },
        } as never;
      }
      return { data: { esquemaM42Disponible: false, documentos: [] } } as never;
    });
  });

  it('muestra aviso honesto sin M42, renderiza barra rica B2 y genera vista previa PDF borrador sin validez oficial', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { status: 200 }),
    );
    const createObjSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:http://localhost:5178/mem-borrador');

    render(
      <MemoryRouter>
        <EditorDocumentalPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/La Migración 42/i)).toBeInTheDocument();
    expect(screen.getByText(/Formato preliminar pendiente de aprobación oficial/i)).toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: /Herramientas de formato documental/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Negrita' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Insertar tabla' })).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText(/Ej\. Secretaría Académica/i), 'Dirección General');
    await user.type(screen.getByPlaceholderText(/Indique el asunto concreto/i), 'Remisión de expediente');
    const editor = screen.getByRole('textbox', { name: /Contenido principal/i });
    fireEvent.input(editor, { target: { innerHTML: '<p>Texto del <strong>memorándum</strong> de prueba.</p>' } });
    await user.click(screen.getByRole('button', { name: /Vista previa PDF \(Borrador\)/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/v1/docucore/documentos/vista-previa',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(screen.getByTitle('Vista previa PDF borrador documental')).toBeInTheDocument();
    });

    createObjSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('B3 Organicore: alerta cuando se selecciona un área vacante sin inyectar titular inexistente y deduplica destinatarios múltiples', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <EditorDocumentalPage />
      </MemoryRouter>,
    );

    const selectArea = await screen.findByLabelText(/Dependencia destinataria/i);
    await user.selectOptions(selectArea, 'TES');
    expect(await screen.findByText(/Tesorería \(TES\) se encuentra actualmente sin titular asignado/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Ej\. Secretaría Académica/i)).toHaveValue('Tesorería');
    expect(screen.getByPlaceholderText(/Sin titular vigente/i)).toHaveValue('');

    // Cambiar a Memorándum múltiple y verificar deduplicación
    await user.selectOptions(screen.getByLabelText('Tipo documental'), 'MEMORANDUM_MULTIPLE');
    const selectMulti = await screen.findByLabelText(/Seleccionar unidad orgánica destinataria/i);
    await user.selectOptions(selectMulti, 'DG');
    await user.selectOptions(selectMulti, 'DG');
    expect(await screen.findByText(/ya está incluido en la lista/i)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Quitar Dirección General/i })).toHaveLength(1);
  });

  it('B2 Seguridad XSS: sanitizarHtmlCliente elimina scripts y manejadores de eventos preservando formato válido', () => {
    const sucio = '<p>Informe <strong>oficial</strong></p><script>alert(1)</script><p onclick="evil()">Línea <em>segura</em></p>';
    const limpio = sanitizarHtmlCliente(sucio);
    expect(limpio).not.toContain('<script');
    expect(limpio).not.toContain('onclick');
    expect(limpio).toContain('<strong>oficial</strong>');
    expect(limpio).toContain('<em>segura</em>');
  });
});
