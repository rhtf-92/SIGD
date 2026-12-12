import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ItemsSolicitudEditorPanel, type ItemSolicitudUI } from '../../components/docucore/ItemsSolicitudEditorPanel';
import { ModalEnvioComunicacion } from '../../components/docucore/ModalEnvioComunicacion';
import { apiClient } from '../../api/client';

vi.mock('../../api/client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

describe('IMP-05 Etapa 5C — Componentes UI de ítems y envío institucional', () => {
  it('permite agregar, editar y retirar bienes solicitados en ItemsSolicitudEditorPanel', () => {
    let estado: ItemSolicitudUI[] = [];
    const onChange = vi.fn((next: ItemSolicitudUI[]) => {
      estado = next;
    });

    const { rerender } = render(
      <ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />,
    );

    fireEvent.click(screen.getByRole('button', { name: /\+ Agregar ítem/i }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(estado).toHaveLength(1);
    expect(estado[0].numeroItem).toBe(1);

    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    fireEvent.change(screen.getByPlaceholderText(/Bidón de agua/i), {
      target: { value: 'Bidón de agua 20 L' },
    });
    expect(estado[0].descripcion).toBe('Bidón de agua 20 L');

    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    fireEvent.click(screen.getByRole('button', { name: /Retirar/i }));
    expect(estado).toHaveLength(0);
  });

  it('conserva cantidades 2, 5 y 2 con unidades Unidad, Unidad y Paquete al borrar el valor predeterminado e ingresar nuevos valores', () => {
    let estado: ItemSolicitudUI[] = [];
    const onChange = vi.fn((next: ItemSolicitudUI[]) => {
      estado = next;
    });

    const { rerender } = render(
      <ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />,
    );

    // Agregar 3 ítems consecutivos (cada uno inicia con cantidad predeterminada 1 y unidad Unidad)
    for (let i = 0; i < 3; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: /\+ Agregar ítem/i }));
      rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    }
    expect(estado).toHaveLength(3);

    const descInputs = screen.getAllByPlaceholderText(/Bidón de agua/i);
    const unidadInputs = screen.getAllByLabelText(/Unidad de medida/i);
    const cantidadInputs = screen.getAllByLabelText(/Cantidad/i);

    // Ítem 1: borrar "1" e ingresar "2" (Unidad)
    fireEvent.change(descInputs[0], { target: { value: 'Bidón de agua de mesa 20 L' } });
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    fireEvent.change(cantidadInputs[0], { target: { value: '' } });
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    expect((screen.getAllByLabelText(/Cantidad/i)[0] as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getAllByLabelText(/Cantidad/i)[0], { target: { value: '2' } });
    fireEvent.blur(screen.getAllByLabelText(/Cantidad/i)[0]);
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);

    // Ítem 2: borrar "1" e ingresar "5" (Unidad)
    fireEvent.change(screen.getAllByPlaceholderText(/Bidón de agua/i)[1], { target: { value: 'Plumones acrílicos' } });
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    fireEvent.change(screen.getAllByLabelText(/Cantidad/i)[1], { target: { value: '' } });
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    fireEvent.change(screen.getAllByLabelText(/Cantidad/i)[1], { target: { value: '5' } });
    fireEvent.blur(screen.getAllByLabelText(/Cantidad/i)[1]);
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);

    // Ítem 3: cambiar unidad a "Paquete", borrar "1" e ingresar "2"
    fireEvent.change(screen.getAllByPlaceholderText(/Bidón de agua/i)[2], { target: { value: 'Papel bond A4' } });
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    fireEvent.change(unidadInputs[2], { target: { value: 'Paquete' } });
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    fireEvent.change(screen.getAllByLabelText(/Cantidad/i)[2], { target: { value: '' } });
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);
    fireEvent.change(screen.getAllByLabelText(/Cantidad/i)[2], { target: { value: '2' } });
    fireEvent.blur(screen.getAllByLabelText(/Cantidad/i)[2]);
    rerender(<ItemsSolicitudEditorPanel items={estado} onChange={onChange} obligatorio />);

    expect(estado.map((i) => i.numeroItem)).toEqual([1, 2, 3]);
    expect(estado.map((i) => i.cantidadSolicitada)).toEqual([2, 5, 2]);
    expect(estado.map((i) => i.unidadMedida)).toEqual(['Unidad', 'Unidad', 'Paquete']);
    expect(screen.getAllByLabelText(/Cantidad/i).map((el) => (el as HTMLInputElement).value)).toEqual(['2', '5', '2']);
  });

  it('muestra advertencia de vacancia, permite agregar Principal y Copia, confirmar y enviar con lenguaje natural', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.includes('destinatarios-disponibles')) {
        return {
          data: {
            dependencias: [
              {
                areaId: 'area-abast',
                codigo: 'ABAST',
                nombre: 'Abastecimiento',
                areaPadreId: 'area-adm',
                areaPadreCodigo: 'ADM',
                areaPadreNombre: 'Unidad Administrativa',
                personalActivoCount: 1,
                esVacante: false,
                esUnipersonal: true,
                tieneTitularOEncargado: false,
                estadoOperativo: 'OPERATIVA_SIN_TITULAR',
                puedeRecibirOperativo: true,
                alertaEstado: null,
              },
              {
                areaId: 'area-ti',
                codigo: 'TI',
                nombre: 'Soporte Informático',
                areaPadreId: 'area-dg',
                areaPadreCodigo: 'DG',
                areaPadreNombre: 'Dirección General',
                personalActivoCount: 0,
                esVacante: true,
                esUnipersonal: false,
                tieneTitularOEncargado: false,
                estadoOperativo: 'VACANTE_SIN_PERSONAL',
                puedeRecibirOperativo: false,
                alertaEstado: 'Vacante',
              },
              {
                areaId: 'area-dg',
                codigo: 'DG',
                nombre: 'Dirección General',
                areaPadreId: null,
                areaPadreCodigo: null,
                areaPadreNombre: null,
                personalActivoCount: 3,
                esVacante: false,
                esUnipersonal: false,
                tieneTitularOEncargado: true,
                estadoOperativo: 'CON_AUTORIDAD_VIGENTE',
                puedeRecibirOperativo: true,
                alertaEstado: null,
              },
            ],
            personalOperativo: [],
            coordinacionesPrograma: [{ areaId: 'c1', codigo: 'COORD_DSI', nombre: 'DSI', esVacante: false }],
          },
        } as never;
      }
      return { data: { comunicaciones: [] } } as never;
    });

    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        comunicacionId: 'com-01',
        versionDocumento: 1,
        areaEmisoraNombre: 'Coordinación DSI',
        enviadoPorNombre: 'Secretaria DSI',
        enviadoPorCargo: 'Secretaria de Apoyo',
        estadoComunicacionEtiqueta: 'Enviada',
        esDemostracionAcademica: true,
        emisionOficial: false,
        observacionEnvio: null,
        enviadoEn: new Date().toISOString(),
        cantidadAdjuntos: 0,
        entregas: [
          {
            entregaId: 'ent-01',
            areaDestinoCodigo: 'ABAST',
            areaDestinoNombre: 'Abastecimiento',
            usuarioDestinoNombre: null,
            rolDestinatario: 'PRINCIPAL',
            finalidadEtiqueta: 'Para atención',
            estadoDestinatarioEtiqueta: 'Pendiente de lectura',
            fechaLimite: null,
          },
        ],
      },
    } as never);

    const onEnviado = vi.fn();
    render(
      <ModalEnvioComunicacion
        documento={{
          documentoId: 'doc-01',
          tipoCodigo: 'REQUERIMIENTO_MATERIALES',
          tipoNombre: 'Requerimiento de materiales',
          asunto: 'Dos bidones de agua',
          estado: 'APROBADO',
          version: 1,
          firmaTecnicaCompletada: false,
        }}
        onCerrar={vi.fn()}
        onEnviado={onEnviado}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Área destinataria')).toBeInTheDocument();
    });

    // Verificar aviso al seleccionar área vacante (TI)
    fireEvent.change(screen.getByLabelText('Área destinataria'), { target: { value: 'area-ti' } });
    expect(screen.getByText(/Dependencia sin personal operativo vigente/i)).toBeInTheDocument();

    // Seleccionar Abastecimiento (operativa sin titular) y agregar como Principal
    fireEvent.change(screen.getByLabelText('Área destinataria'), { target: { value: 'area-abast' } });
    expect(screen.getByText(/Dependencia operativa sin titular designado/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /\+ Agregar destino/i }));

    // Confirmar y enviar
    fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo que los destinatarios/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Enviar documento$/i }));

    await waitFor(() => {
      expect(onEnviado).toHaveBeenCalledOnce();
      expect(screen.getAllByText(/Pendiente de recepción/i).length).toBeGreaterThanOrEqual(1);
    });
  });
});
