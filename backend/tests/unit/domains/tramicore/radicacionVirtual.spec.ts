import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import {
  RadicacionVirtualService,
  type ProveedorFeriados,
} from '../../../../src/domains/tramicore/radicacionVirtual.service.js';
import type { RadicacionVirtualInput } from '../../../../src/domains/tramicore/tramites.schemas.js';

describe('RadicacionVirtualService', () => {
  it('persiste el cargo digital dentro de la transaccion del expediente', async () => {
    const query = vi.fn(async (sql: string, _values?: unknown[]) => {
      if (sql.includes('FROM sigd_doc.tipo_tramite_tupa')) {
        return {
          rows: [{
            tipo_tramite_id: '00000000-0000-4000-8000-000000000001',
            codigo: 'TUPA-01',
            denominacion: 'Constancia de estudios',
            unidad_organica: 'Secretaría Académica',
            area_responsable_id: '00000000-0000-4000-8000-000000000007',
            plazo_dias: 10,
            vigente: true,
          }],
        };
      }
      if (sql.includes('FROM sigd_auth.persona')) {
        return { rows: [{ id_persona: '00000000-0000-4000-8000-000000000002' }] };
      }
      if (sql.includes("FROM sigd_org.area") && sql.includes("codigo = 'MESA_PARTES'")) {
        return { rows: [{ area_id: '00000000-0000-4000-8000-000000000008' }] };
      }
      if (sql.includes('fn_generar_cut')) {
        return { rows: [{ cut: 'EXP-2026-000123' }] };
      }
      if (sql.includes('INSERT INTO sigd_doc.expediente')) {
        return { rows: [{ expediente_id: '00000000-0000-4000-8000-000000000003' }] };
      }
      if (sql.includes('FROM sigd_doc.tipo_documento')) {
        return { rows: [{ tipo_documental_id: '00000000-0000-4000-8000-000000000004' }] };
      }
      if (sql.includes('INSERT INTO sigd_tra.expediente')) {
        return { rows: [{ expediente_id: '00000000-0000-4000-8000-000000000005' }] };
      }
      if (sql.includes('INSERT INTO sigd_doc.documento_adjunto')) {
        return { rows: [{ documento_adjunto_id: '00000000-0000-4000-8000-000000000006' }] };
      }
      return { rows: [] };
    });
    const cliente = { query, release: vi.fn() } as unknown as PoolClient;
    const pool = { connect: vi.fn().mockResolvedValue(cliente) } as unknown as Pool;
    const feriados: ProveedorFeriados = async () => [];
    const service = new RadicacionVirtualService(pool, feriados);
    const datos: RadicacionVirtualInput = {
      asunto: 'Solicitud de constancia de estudios',
      idTipoTramiteTupa: '00000000-0000-4000-8000-000000000001',
      idPersona: '00000000-0000-4000-8000-000000000002',
      nombreSolicitante: 'Ana Quispe',
      correo: 'ana@example.edu.pe',
      totalFolios: 1,
      documentos: [{
        nombreArchivo: 'solicitud.pdf',
        contentType: 'application/pdf',
        tamanoBytes: 1200,
        hashSha256: 'a'.repeat(64),
        storagePath: 'expedientes/solicitud.pdf',
      }],
    };

    const resultado = await service.radicar(datos, new Date('2026-06-10T15:00:00.000Z'));

    const cargoInsert = query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO sigd_tra.cargo_digital'),
    );
    expect(resultado.cut).toBe('EXP-2026-000123');
    expect(resultado.cargoDigital.codigo).toMatch(/^CARGO-[A-F0-9]{12}$/);
    expect(cargoInsert).toBeDefined();
    expect(cargoInsert?.[1]?.[1]).toBe(resultado.cargoDigital.codigo);
    expect(JSON.parse(String(cargoInsert?.[1]?.[2]))).toMatchObject({
      codigo: resultado.cargoDigital.codigo,
      cut: resultado.cut,
    });
    const expedienteDocumento = query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO sigd_doc.expediente'),
    );
    const expedienteTramite = query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO sigd_tra.expediente'),
    );
    expect(expedienteDocumento?.[1]?.[3]).toBe('00000000-0000-4000-8000-000000000008');
    expect(expedienteTramite?.[1]?.[3]).toBe('00000000-0000-4000-8000-000000000008');
    expect(expedienteTramite?.[1]?.[4]).toBe('00000000-0000-4000-8000-000000000007');
    expect(query.mock.calls.at(-1)?.[0]).toBe('COMMIT');
  });
});
