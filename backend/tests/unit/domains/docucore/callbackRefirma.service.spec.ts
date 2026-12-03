import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { registrarCallbackRefirma } from '../../../../src/domains/docucore/callbackRefirma.service.js';

describe('registrarCallbackRefirma', () => {
  it('persiste y devuelve un CVD con el formato público esperado', async () => {
    const documentoId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
    const cvd = 'CVD-2026-RD-000001-A3F2';
    const query = vi.fn()
      .mockResolvedValueOnce({
        rows: [{ documento_adjunto_id: documentoId }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [{ cvd }],
        rowCount: 1,
      });
    const cliente = { query } as unknown as PoolClient;

    const resultado = await registrarCallbackRefirma(cliente, {
      documento_id: documentoId,
      sha256_firmado: `A3F2${'0'.repeat(60)}`,
      firmante: 'Directora de prueba',
      fecha_sello_tsa: '2026-01-01T12:00:00.000Z',
      s3_bucket: 'sigd-docs',
      s3_key: 'firmados/resolucion.pdf',
    });

    expect(resultado).toBe(cvd);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain('WHERE documento_adjunto_id = $1');
    expect(query.mock.calls[1][0]).toContain(
      "to_char($4::timestamptz, 'YYYY') || '-RD-'",
    );
    expect(query.mock.calls[1][0]).toContain(
      "nextval('sigd_doc.firma_digital_cvd_seq')",
    );
    expect(query.mock.calls[1][1]).toEqual([
      documentoId,
      `a3f2${'0'.repeat(60)}`,
      'Directora de prueba',
      '2026-01-01T12:00:00.000Z',
      'sigd-docs',
      'firmados/resolucion.pdf',
    ]);
  });
});
