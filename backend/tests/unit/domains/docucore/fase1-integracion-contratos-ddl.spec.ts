import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import {
  calcularChecksumSha256,
  validarEstructuraTransaccional,
} from '../../../../src/db/migrate.js';
import { derivarExpediente } from '../../../../src/domains/rutadoc/derivaciones.service.js';

const ROOT_BACKEND = process.cwd();

function leerArchivo(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_BACKEND, relPath), 'utf8');
}

describe('FASE 1 — Revisión de integración DDL (Migraciones 59 y 60) y Contratos SQL reales', () => {
  it('1. Migraciones 59 y 60 cumplen arquitectura DDL > 21 (sin BEGIN/COMMIT, sin auto-registro, sin DROP CASCADE)', () => {
    for (const archivo of [
      '59_sigd_doc_tipos_trazabilidad_institucional.sql',
      '60_sigd_doc_asignaciones_observaciones_digitalizacion.sql',
    ]) {
      const sql = leerArchivo(`migraciones/${archivo}`);
      expect(() => validarEstructuraTransaccional(sql, archivo)).not.toThrow();
      expect(sql).not.toMatch(/INSERT\s+INTO\s+public\.sigd_migraciones/i);
      expect(sql).not.toMatch(/DROP\s+TABLE|DROP\s+SCHEMA|CASCADE/i);
      expect(calcularChecksumSha256(sql)).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('2. Migración 59 respeta VARCHAR(30) en sigd_doc.tipo_documento e índices sobre columnas reales de Migraciones 42 y 50', () => {
    const m59 = leerArchivo('migraciones/59_sigd_doc_tipos_trazabilidad_institucional.sql');
    const codigos = [
      'OBSERVACION_DOCUMENTAL',
      'SUBSANACION_DOCUMENTAL',
      'DOCUMENTO_DIGITALIZADO',
      'ACTA_CIERRE_ARCHIVO',
    ];
    for (const c of codigos) {
      expect(c.length).toBeLessThanOrEqual(30);
      expect(m59).toContain(`'${c}'`);
    }
    expect(m59).toContain('ON CONFLICT (codigo) DO UPDATE');
    expect(m59).toContain('ON sigd_doc.comunicacion_institucional (UPPER(cut_referencia), enviado_en DESC)');
    expect(m59).toContain('ON sigd_doc.documento_institucional (expediente_id, creado_en DESC)');
  });

  it('3. Migración 60 referencia únicamente tablas/columnas existentes y mantiene CHECK físico != firma criptográfica', () => {
    const m60 = leerArchivo('migraciones/60_sigd_doc_asignaciones_observaciones_digitalizacion.sql');
    expect(m60).toContain('REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT');
    expect(m60).toContain('REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT');
    expect(m60).toContain('REFERENCES sigd_doc.comunicacion_destinatario(entrega_id) ON DELETE RESTRICT');
    expect(m60).toContain('REFERENCES sigd_doc.comunicacion_institucional(comunicacion_id) ON DELETE RESTRICT');
    expect(m60).toContain('REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT');
    expect(m60).toContain('REFERENCES sigd_doc.documento_adjunto(documento_adjunto_id) ON DELETE RESTRICT');
    expect(m60).toContain('REFERENCES sigd_doc.expediente(expediente_id) ON DELETE RESTRICT');
    expect(m60).toContain("modalidad_origen = 'ELECTRONICO_SIGD' OR es_firma_digital_criptografica = FALSE");
    expect(m60).toContain('ADD COLUMN IF NOT EXISTS');
    expect(m60).toContain('CREATE TABLE IF NOT EXISTS');
    expect(m60).toContain('CREATE INDEX IF NOT EXISTS');
  });

  it('4. Contratos SQL reales en servicios FASE 1 no referencian tablas ni columnas inexistentes', () => {
    const sustento = leerArchivo('src/domains/rutadoc/sustentoDocumentalDerivacion.service.ts');
    const asigObs = leerArchivo('src/domains/docucore/asignacionObservacionDigitalizacion.service.ts');
    const trazab = leerArchivo('src/domains/docucore/trazabilidadExpedienteDocumental.service.ts');
    const envio = leerArchivo('src/domains/docucore/comunicacionEnvio.service.ts');

    // Sustento / Proveído: columnas reales de sigd_org.institucion y sigd_doc.documento_institucional (M24, M42)
    expect(sustento).not.toMatch(/sigd_org\.institucion\s+WHERE\s+vigente/i);
    expect(sustento).toContain('FROM sigd_org.institucion WHERE activo = TRUE');
    expect(sustento).not.toContain('autorizado_por');
    expect(sustento).toContain('autoridad_emisora_id');
    expect(sustento).toContain("'PROVEIDO_DERIVACION', 'EMITIDO', 1");
    expect(sustento).toContain('serie_id, numero_correlativo, numero_oficial');

    // Asignaciones / Observaciones: tablas y columnas reales (M03, M22, M50)
    expect(asigObs).not.toMatch(/JOIN\s+sigd_org\.rol\s+r\b/i);
    expect(asigObs).toContain('JOIN sigd_org.rol_sistema r');
    expect(asigObs).not.toContain('sigd_rut.evaluador_asignado');
    expect(asigObs).toContain('sigd_rut.expediente_evaluador');
    expect(asigObs).not.toContain('documento_relacionado_id');
    expect(asigObs).toContain('documento_destino_id');

    // Trazabilidad: tablas y columnas reales (M06, M50)
    expect(trazab).not.toContain('sigd_rut.derivacion_tramite');
    expect(trazab).toContain('FROM sigd_rut.movimiento_tramite mt');
    expect(trazab).toContain('r.documento_destino_id');
    expect(trazab).not.toMatch(/JOIN\s+sigd_doc\.documento_institucional\s+d_rel\s+ON\s+d_rel\.documento_id\s*=\s*r\.documento_relacionado_id/i);
    expect(trazab).not.toMatch(/OR\s+r\.documento_relacionado_id\s*=\s*ANY/i);

    // confirmarDocumentoOperativoParaEnvio cumple chk_doc_inst_correlativo_no_borrador (M42)
    const bloqueConfirm = envio.slice(
      envio.indexOf('export async function confirmarDocumentoOperativoParaEnvio'),
      envio.indexOf('function calcularPayloadIdempotenciaSha256'),
    );
    expect(bloqueConfirm).toContain("SET estado = 'APROBADO'");
    expect(bloqueConfirm).not.toMatch(/numero_oficial\s*=\s*COALESCE/i);
  });

  it('5. Idempotencia en derivarExpediente devuelve reutilizadoPorIdempotencia=true incluso cuando el expediente ya está en DERIVADO', async () => {
    const EXP_ID = '11111111-1111-4111-8111-111111111111';
    const AREA_DEST = '33333333-3333-4333-8333-333333333333';
    const DOC_ID = '44444444-4444-4444-8444-444444444444';
    const USER_ID = '55555555-5555-4555-8555-555555555555';

    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('sigd_tra.expediente_habilitacion')) return { rows: [], rowCount: 0 };
        if (sql.includes('FROM sigd_tra.expediente e')) {
          return {
            rowCount: 1,
            rows: [
              {
                expediente_id: EXP_ID,
                codigo_expediente: 'EXP-2026-000123',
                estado_actual: 'DERIVADO', // Ya derivado en el primer intento!
                area_actual_id: AREA_DEST,
                secuencia: '4',
                es_propio_actor: false,
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_rut.movimiento_tramite') && sql.includes('clave_idempotencia')) {
          return {
            rowCount: 1,
            rows: [
              {
                id_movimiento: '77777777-7777-4777-8777-777777777777',
                datos: {
                  documentoSustentoId: DOC_ID,
                  numeroDocumentoSustento: 'MEM-2026-SEC_AC-0001',
                },
              },
            ],
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as PoolClient;

    const res = await derivarExpediente(
      client,
      EXP_ID,
      {
        destinos: [{ area_destino_id: AREA_DEST, es_copia: false }],
        proveido: 'Reintento idempotente de derivación ya ejecutada.',
        tipo_documento_sustento: 'MEMORANDO',
        documento_sustento_id: DOC_ID,
        idempotency_key: 'IDEMP-REINTENTO-001',
      },
      { exigirSustentoReal: true, usuarioActorIdOverride: USER_ID },
    );

    expect(res.reutilizadoPorIdempotencia).toBe(true);
    expect(res.derivacionId).toBe('77777777-7777-4777-8777-777777777777');
    expect(res.documentoSustentoId).toBe(DOC_ID);
    expect(res.numeroDocumentoSustento).toBe('MEM-2026-SEC_AC-0001');
  });
});
