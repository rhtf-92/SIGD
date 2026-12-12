import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ComprobantePreviewModal } from '../../components/tesoreria/ComprobantePreviewModal';
import * as descargaService from '../../services/descargaDocumentoService';

vi.mock('../../services/descargaDocumentoService', () => ({
  descargarDocumentoSeguro: vi.fn(),
}));

describe('Bloque B — ComprobantePreviewModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(descargaService.descargarDocumentoSeguro).mockResolvedValue({
      ok: true,
      status: 200,
      mensaje: 'ok',
      detalle: 'ok',
      urlBlob: 'blob:http://localhost:5178/recibo-80mm',
    });
  });

  it('muestra aviso de pago verificado sin nuevo cobro y permite descargar y reimprimir', async () => {
    const user = userEvent.setup();
    render(
      <ComprobantePreviewModal
        orden={{
          id: '33333333-3333-4333-8333-333333333333',
          codigo: 'OP-9001',
          importe: '100.00',
          moneda: 'PEN',
          concepto: 'Certificado de Inglés',
          tipo_tramite_id: '11111111-1111-4111-8111-111111111111',
          procedimiento: 'SUZ26-006',
          denominacion: 'Certificado de Inglés',
          creado_en: '2026-11-25T10:00:00Z',
          estado_pago: 'VERIFICADO',
          referencia: 'DEMO-RC-32',
          documento_id: '44444444-4444-4444-8444-444444444444',
          cut: 'EXP-2026-000239',
          devoluciones: [],
        }}
        onCerrar={vi.fn()}
      />,
    );

    expect(await screen.findByTitle('Vista previa PDF de comprobante de pago')).toBeInTheDocument();
    expect(screen.getByText(/No constituye boleta ni factura electrónica SUNAT/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Reimprimir mismo comprobante/i }));
    await waitFor(() => {
      expect(vi.mocked(descargaService.descargarDocumentoSeguro)).toHaveBeenCalledWith(
        expect.stringContaining('reimpresion=1'),
        expect.any(String),
        expect.objectContaining({ soloBlob: true }),
      );
    });

    await user.click(screen.getByRole('button', { name: /Descargar PDF/i }));
    await waitFor(() => {
      expect(vi.mocked(descargaService.descargarDocumentoSeguro)).toHaveBeenCalledWith(
        expect.stringContaining('descargar=1'),
        expect.stringContaining('Comprobante_80mm_EXP-2026-000239.pdf'),
        expect.objectContaining({ abrirEnPestaña: false }),
      );
    });
  });
});
