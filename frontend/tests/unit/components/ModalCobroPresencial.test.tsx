import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ModalCobroPresencial } from '../../../src/components/tesoreria/ModalCobroPresencial';
import type { OrdenFinanciera } from '../../../src/services/tesoreriaService';

const mockOrden: OrdenFinanciera = {
  id: '3acb78b4-0524-412d-bc53-102e3e76763e',
  codigo: 'OP-3ACB78B4',
  importe: '100.00',
  moneda: 'PEN',
  concepto: 'Certificado de Inglés',
  tipo_tramite_id: '34b76005-d658-4e2b-a3c7-d2b7aec7dae5',
  procedimiento: 'SUZ26-006',
  denominacion: 'Certificado de Inglés',
  creado_en: '2026-11-24T21:55:07.992Z',
  cut: 'EXP-2026-000239',
  documento_solicitante: '78945111',
  nombre_solicitante: 'Isai Huaman Salas',
  devoluciones: [],
};

describe('ModalCobroPresencial — Componente de Cobro Presencial en Caja', () => {
  it('1. Renderiza correctamente los datos del solicitante, CUT, procedimiento y tarifa oficial', () => {
    render(
      <ModalCobroPresencial
        orden={mockOrden}
        busy={false}
        onCerrar={vi.fn()}
        onConfirmar={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: /Cobro Presencial en Caja/i })).toBeInTheDocument();
    expect(screen.getByText('EXP-2026-000239')).toBeInTheDocument();
    expect(screen.getByText('Isai Huaman Salas')).toBeInTheDocument();
    expect(screen.getByText('78945111')).toBeInTheDocument();
    expect(screen.getByText(/SUZ26-006 · Certificado de Inglés/i)).toBeInTheDocument();
    expect(screen.getAllByText(/100.00/).length).toBeGreaterThanOrEqual(1);
  });

  it('2. Calcula automáticamente el vuelto cuando el efectivo recibido es superior a la tarifa', () => {
    render(
      <ModalCobroPresencial
        orden={mockOrden}
        busy={false}
        onCerrar={vi.fn()}
        onConfirmar={vi.fn()}
      />
    );

    const inputEfectivo = screen.getByLabelText(/Efectivo Recibido/i);
    fireEvent.change(inputEfectivo, { target: { value: '150.00' } });

    expect(screen.getByText(/Vuelto a entregar al administrado:/i)).toBeInTheDocument();
    expect(screen.getByText('S/ 50.00')).toBeInTheDocument();
  });

  it('3. El botón «Cobrar importe exacto» completa el importe y arroja vuelto S/ 0.00', () => {
    render(
      <ModalCobroPresencial
        orden={mockOrden}
        busy={false}
        onCerrar={vi.fn()}
        onConfirmar={vi.fn()}
      />
    );

    const btnExacto = screen.getByRole('button', { name: /Cobrar importe exacto/i });
    fireEvent.click(btnExacto);

    const inputEfectivo = screen.getByLabelText(/Efectivo Recibido/i);
    expect(inputEfectivo).toHaveValue('100.00');
    expect(screen.getByText('S/ 0.00')).toBeInTheDocument();
  });

  it('4. Bloquea el botón de confirmación si no se marca el checkbox o el importe es insuficiente', () => {
    render(
      <ModalCobroPresencial
        orden={mockOrden}
        busy={false}
        onCerrar={vi.fn()}
        onConfirmar={vi.fn()}
      />
    );

    const btnConfirmar = screen.getByRole('button', { name: /Confirmar cobro y emitir recibo/i });
    expect(btnConfirmar).toBeDisabled();

    // Ingresar importe exacto pero sin checkbox
    const btnExacto = screen.getByRole('button', { name: /Cobrar importe exacto/i });
    fireEvent.click(btnExacto);
    expect(btnConfirmar).toBeDisabled();

    // Marcar checkbox
    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(btnConfirmar).not.toBeDisabled();
  });

  it('5. Invoca onConfirmar con el efectivo recibido al enviar el formulario', () => {
    const onConfirmar = vi.fn();
    render(
      <ModalCobroPresencial
        orden={mockOrden}
        busy={false}
        onCerrar={vi.fn()}
        onConfirmar={onConfirmar}
      />
    );

    const btnExacto = screen.getByRole('button', { name: /Cobrar importe exacto/i });
    fireEvent.click(btnExacto);

    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);

    const btnConfirmar = screen.getByRole('button', { name: /Confirmar cobro y emitir recibo/i });
    fireEvent.click(btnConfirmar);

    expect(onConfirmar).toHaveBeenCalledWith('100.00');
  });

  it('6. Invoca onCerrar al hacer clic en Cancelar o en la X', () => {
    const onCerrar = vi.fn();
    render(
      <ModalCobroPresencial
        orden={mockOrden}
        busy={false}
        onCerrar={onCerrar}
        onConfirmar={vi.fn()}
      />
    );

    const btnCancelar = screen.getByRole('button', { name: /Cancelar/i });
    fireEvent.click(btnCancelar);
    expect(onCerrar).toHaveBeenCalledTimes(1);

    const btnX = screen.getByLabelText(/Cerrar ventana de cobro/i);
    fireEvent.click(btnX);
    expect(onCerrar).toHaveBeenCalledTimes(2);
  });
});
