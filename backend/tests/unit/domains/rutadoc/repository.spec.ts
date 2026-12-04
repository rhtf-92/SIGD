import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { RepositorioPostgresRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.repository.js';

describe('RepositorioPostgresRutaDoc', () => {
  it('devuelve procedimiento y nombres separados para las áreas del expediente', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{
          id_expediente: 'c3401043-807f-41f3-9de8-a042e4b312d4',
          cut: 'EXP-2026-000017',
          asunto: 'Solicitud de certificado',
          fecha_radicacion: new Date('2026-09-24T14:30:00.000Z'),
          estado_actual: 'REGISTRADO',
          area_actual_id: 'mesa-id',
          area_actual_nombre: 'Mesa de Partes',
          area_receptora_id: 'mesa-id',
          area_receptora_nombre: 'Mesa de Partes',
          area_responsable_id: 'academica-id',
          area_responsable_nombre: 'Secretaría Académica',
          procedimiento_nombre: 'Emisión de certificado',
          solicitante_nombre: 'Solicitante de prueba',
          total_folios: 2,
          codigo_serie: null,
          nombre_serie: null,
          solicitante_id: 'solicitante-id',
          id_movimiento: null,
          evento: null,
          fecha_hora: null,
          usuario_operador_id: null,
        }],
      })
      .mockResolvedValueOnce({ rows: [{ existe: null }] });
    const pool = { query } as unknown as Pool;
    const repositorio = new RepositorioPostgresRutaDoc(pool);

    const expediente = await repositorio.obtener('c3401043-807f-41f3-9de8-a042e4b312d4');

    expect(expediente).toMatchObject({
      procedimientoNombre: 'Emisión de certificado',
      areaActualNombre: 'Mesa de Partes',
      areaReceptoraNombre: 'Mesa de Partes',
      areaResponsableId: 'academica-id',
      areaResponsableNombre: 'Secretaría Académica',
    });
    expect(String(query.mock.calls[0][0])).toContain('LEFT JOIN sigd_doc.tipo_tramite_tupa');
  });
});
