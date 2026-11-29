import crypto from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import type { Pool } from 'pg';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';

interface StoredRecord {
  cvd_id: string;
  cvd: string;
  numero_documento: string;
  tipo_documento: string;
  asunto: string;
  codigo_expediente: string | null;
  firmante_nombre: string;
  firmante_cargo: string;
  entidad_certificadora: string;
  sha256_documento: string;
  nombre_archivo: string | null;
  tamano_bytes: number | null;
  pdf_estampado: Buffer | null;
  fecha_emision: Date;
  fecha_sello_tsa: Date;
  estado: string;
  motivo_estado: string | null;
  creado_en: Date;
}

function createFakeCvdPool() {
  let seq = 0;
  const records = new Map<string, StoredRecord>();

  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("nextval('sigd_doc.seq_registro_cvd')")) {
        seq += 1;
        return { rows: [{ seq: String(seq) }], rowCount: 1 };
      }

      if (sql.includes('INSERT INTO sigd_doc.registro_cvd')) {
        const [
          cvd,
          numero_documento,
          tipo_documento,
          asunto,
          codigo_expediente,
          firmante_nombre,
          firmante_cargo,
          entidad_certificadora,
          sha256_documento,
          nombre_archivo,
          tamano_bytes,
          pdf_estampado,
          fecha_emision,
        ] = params as [
          string,
          string,
          string,
          string,
          string | null,
          string,
          string,
          string,
          string,
          string | null,
          number | null,
          Buffer | null,
          string,
        ];

        const now = new Date(fecha_emision);
        const rec: StoredRecord = {
          cvd_id: crypto.randomUUID(),
          cvd,
          numero_documento,
          tipo_documento,
          asunto,
          codigo_expediente,
          firmante_nombre,
          firmante_cargo,
          entidad_certificadora,
          sha256_documento,
          nombre_archivo,
          tamano_bytes,
          pdf_estampado,
          fecha_emision: now,
          fecha_sello_tsa: now,
          estado: 'VIGENTE',
          motivo_estado: null,
          creado_en: now,
        };
        records.set(cvd, rec);
        return { rows: [{ ...rec, tiene_pdf: Boolean(rec.pdf_estampado) }], rowCount: 1 };
      }

      if (sql.includes('SELECT estado, motivo_estado FROM sigd_doc.registro_cvd WHERE cvd = $1')) {
        const rec = records.get(String(params[0]));
        if (!rec) return { rows: [], rowCount: 0 };
        return { rows: [{ estado: rec.estado, motivo_estado: rec.motivo_estado }], rowCount: 1 };
      }

      if (sql.includes('UPDATE sigd_doc.registro_cvd')) {
        const [cvd, estado, motivo_estado] = params as [string, string, string | null];
        const rec = records.get(cvd);
        if (!rec) return { rows: [], rowCount: 0 };
        rec.estado = estado;
        rec.motivo_estado = motivo_estado;
        return { rows: [{ ...rec, tiene_pdf: Boolean(rec.pdf_estampado) }], rowCount: 1 };
      }

      if (sql.includes('SELECT cvd, nombre_archivo, estado, pdf_estampado') && sql.includes('FROM sigd_doc.registro_cvd')) {
        const rec = records.get(String(params[0]));
        if (!rec) return { rows: [], rowCount: 0 };
        return {
          rows: [{ cvd: rec.cvd, nombre_archivo: rec.nombre_archivo, estado: rec.estado, pdf_estampado: rec.pdf_estampado }],
          rowCount: 1,
        };
      }

      if (sql.includes('FROM sigd_doc.registro_cvd') && sql.includes('WHERE cvd = $1')) {
        const rec = records.get(String(params[0]));
        if (!rec) return { rows: [], rowCount: 0 };
        return { rows: [{ ...rec, tiene_pdf: Boolean(rec.pdf_estampado) }], rowCount: 1 };
      }

      if (sql.includes('FROM sigd_doc.registro_cvd') && sql.includes('LOWER(sha256_documento) = $1')) {
        const hash = String(params[0]).toLowerCase();
        const found = Array.from(records.values()).find(
          (r) => r.sha256_documento.toLowerCase() === hash,
        );
        if (!found) return { rows: [], rowCount: 0 };
        return { rows: [{ ...found, tiene_pdf: Boolean(found.pdf_estampado) }], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => {},
    }),
  } as unknown as Pool;

  return { pool, records };
}

describe('Emisión, Verificación Pública y Control de Vigencia CVD', () => {
  const tokenAdmin = firmarTokenAcceso({
    sub: '11111111-1111-1111-1111-111111111111',
    roles: ['ADMINISTRADOR'],
  });

  it('emite PDF estampado con QR/SHA-256, lo valida por código, por archivo y rechaza copias alteradas o revocadas', async () => {
    const { pool } = createFakeCvdPool();
    const app = construirApp(pool);

    const emitirRes = await request(app)
      .post('/api/v1/cvd/emitir')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({
        numeroDocumento: 'RD N. 001-2026',
        tipoDocumento: 'RD',
        asunto: 'Resolucion de prueba para verificacion de firma y CVD',
        codigoExpediente: 'EXP-2026-000001',
        firmanteNombre: 'Usuario Firmante',
        firmanteCargo: 'Direccion General',
      });

    expect(emitirRes.status).toBe(201);
    const cvd = emitirRes.body.registro.cvd as string;
    const shaOriginal = emitirRes.body.registro.sha256Documento as string;
    expect(cvd).toMatch(/^CVD-\d{4}-RD-000001-[A-F0-9]{4}$/);
    expect(shaOriginal).toMatch(/^[a-f0-9]{64}$/);

    // 1. Verificación pública por código
    const getCvdRes = await request(app).get(`/api/v1/validador/cvd/${cvd}`);
    expect(getCvdRes.status).toBe(200);
    expect(getCvdRes.body.esValido).toBe(true);
    expect(getCvdRes.body.estado).toBe('VIGENTE');

    // 2. Descarga del PDF estampado y comprobación de hash real
    const pdfRes = await request(app).get(`/api/v1/validador/cvd/${cvd}/pdf`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    const pdfBuf = Buffer.from(pdfRes.body);
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const loadedPdf = await PDFDocument.load(pdfBuf);
    expect(loadedPdf.getPageCount()).toBe(1);
    expect(loadedPdf.getSubject()).toBe(`CVD:${cvd}`);

    const shaRealDescargado = crypto.createHash('sha256').update(pdfBuf).digest('hex');
    expect(shaRealDescargado).toBe(shaOriginal);

    // 3. Verificación por archivo (SHA coincidente sin enviar CVD)
    const archivoOkRes = await request(app)
      .post('/api/v1/validador/cvd/verificar-archivo')
      .send({ sha256: shaRealDescargado });
    expect(archivoOkRes.status).toBe(200);
    expect(archivoOkRes.body.esValido).toBe(true);
    expect(archivoOkRes.body.integridadArchivo).toBe('COINCIDE');
    expect(archivoOkRes.body.cvd).toBe(cvd);

    // 4. Verificación por archivo alterado con mismo CVD
    const shaAlterado = shaOriginal.startsWith('a') ? 'b'.repeat(64) : 'a'.repeat(64);
    const archivoAlteradoRes = await request(app)
      .post('/api/v1/validador/cvd/verificar-archivo')
      .send({ cvd, sha256: shaAlterado });
    expect(archivoAlteradoRes.status).toBe(200);
    expect(archivoAlteradoRes.body.esValido).toBe(false);
    expect(archivoAlteradoRes.body.integridadArchivo).toBe('ALTERADO');

    // 5. Revocación por administrador
    const revocarRes = await request(app)
      .patch(`/api/v1/cvd/registros/${cvd}/estado`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ estado: 'REVOCADO', motivoEstado: 'Rectificacion administrativa del acto' });
    expect(revocarRes.status).toBe(200);
    expect(revocarRes.body.registro.estado).toBe('REVOCADO');

    // Verificación refleja estado revocado y bloquea PDF
    const getRevocadoRes = await request(app).get(`/api/v1/validador/cvd/${cvd}`);
    expect(getRevocadoRes.status).toBe(200);
    expect(getRevocadoRes.body.esValido).toBe(false);
    expect(getRevocadoRes.body.estado).toBe('REVOCADO');

    const pdfRevocadoRes = await request(app).get(`/api/v1/validador/cvd/${cvd}/pdf`);
    expect(pdfRevocadoRes.status).toBe(404);
  });

  it('devuelve 404 para un CVD inexistente y 401 al intentar emitir sin token', async () => {
    const { pool } = createFakeCvdPool();
    const app = construirApp(pool);

    const noExisteRes = await request(app).get('/api/v1/validador/cvd/CVD-2026-RD-999999-ABCD');
    expect(noExisteRes.status).toBe(404);

    const sinAuthRes = await request(app).post('/api/v1/cvd/emitir').send({});
    expect(sinAuthRes.status).toBe(401);
  });
});
