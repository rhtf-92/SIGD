import { inflateSync } from 'node:zlib';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { PDFDocument } from 'pdf-lib';
import {
  ANCHO_TERMICO_80MM_PT,
  construirPayloadQrComprobante,
  generarBytesComprobantePagoPdf,
  type DatosComprobantePagoPdf,
} from '../../../../src/domains/tesoreria/comprobantePagoPdf.service.js';
import { crearRouterTesoreria } from '../../../../src/domains/tesoreria/tesoreria.router.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PERSONA_ID = '22222222-2222-4222-8222-222222222222';
const ORDEN_ID = '33333333-3333-4333-8333-333333333333';
const PAGO_ID = '44444444-4444-4444-8444-444444444444';

function decodificarHexOperadores(texto: string): string {
  return texto.replace(/<([0-9a-fA-F]{4,})>/g, (_m, hex: string) => {
    try {
      return Buffer.from(hex, 'hex').toString('latin1');
    } catch {
      return '';
    }
  });
}

function extraerTextoFlujoPdf(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString('latin1');
  const textos: string[] = [raw, decodificarHexOperadores(raw)];
  const regex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(raw)) !== null) {
    try {
      const buf = Buffer.from(m[1], 'latin1');
      const inf = inflateSync(buf).toString('latin1');
      textos.push(inf, decodificarHexOperadores(inf));
    } catch {
      // Stream no Flate o imagen PNG
    }
  }
  return textos.join('\n');
}

const muestraComprobante: DatosComprobantePagoPdf = {
  pagoId: PAGO_ID,
  referencia: 'DEMO-RC-9001',
  numeroRecibo: '9001',
  fechaOperacion: '2026-11-25T16:30:00.000Z',
  cut: 'EXP-2026-999001',
  codigoOrden: 'OP-9001-TEST',
  solicitanteNombre: 'María Elena Paredes Ríos',
  solicitanteDocumento: '71234567',
  concepto: 'Derecho de trámite Certificado de Estudios',
  procedimiento: 'SUZ26-005 - Certificado de Estudios',
  cantidad: 1,
  precioUnitario: '50.00',
  importe: '50.00',
  moneda: 'PEN',
  medio: 'CAJA',
  medioDetalle: 'Efectivo en Caja de Tesorería',
  efectivoRecibido: '100.00',
  vuelto: '50.00',
  estado: 'VERIFICADO',
  cajeroNombre: 'Carlos Mendoza Vega',
  demostracion: true,
  institucionNombre: 'Instituto de Educación Superior Tecnológico Público «Suiza»',
  institucionAbreviatura: 'IESTP SUIZA',
  institucionRuc: '20493237123',
};

describe('Bloque B — Comprobante térmico 80 mm, QR sin PII y reimpresión idempotente', () => {
  it('genera un PDF válido en formato térmico 80 mm (~226.77 pt) con QR sin PII sensible', async () => {
    const bytes = await generarBytesComprobantePagoPdf(muestraComprobante);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const { width, height } = pdf.getPage(0).getSize();
    expect(width).toBeCloseTo(ANCHO_TERMICO_80MM_PT, 1);
    expect(height).toBeGreaterThanOrEqual(320);

    // Verificar payload del QR sin datos personales privados (sin DNI ni nombre completo)
    const payloadQr = construirPayloadQrComprobante(muestraComprobante);
    expect(payloadQr).toContain('cut=EXP-2026-999001');
    expect(payloadQr).toContain('r=9001');
    expect(payloadQr).toMatch(/v=[0-9a-f]{16}/);
    expect(payloadQr).not.toContain('71234567');
    expect(payloadQr).not.toContain('Paredes');

    // Verificar contenido textual real (descomprimiendo FlateDecode) e imagen QR embebida
    const textoDescomprimido = extraerTextoFlujoPdf(bytes);
    expect(textoDescomprimido).toContain('Subtype /Image');
    expect(textoDescomprimido).toContain('20493237123');
    expect(textoDescomprimido).toContain('DEMOSTRACION - SIN VALIDEZ LEGAL');
    expect(textoDescomprimido).toContain('No constituye boleta de venta ni');
    expect(textoDescomprimido).toContain('factura electronica SUNAT');
    expect(textoDescomprimido).toContain('9001');
    expect(textoDescomprimido).toContain('EXP-2026-999001');
  });

  it('reimprimir y recuperar comprobante de orden ya pagada no crea pagos ni incrementa secuencias', async () => {
    const sqlQueries: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        sqlQueries.push(sql);
        if (sql.includes('AS permisos')) {
          return {
            rows: [{
              roles: ['TESORERO'],
              permisos: [{ codigo: 'TESORERIA_LEER', ambito: 'GLOBAL', areaId: null }],
              unidad_organica_id: null,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
          return { rows: [{ id_persona: PERSONA_ID }], rowCount: 1 };
        }
        if (sql.includes("to_regclass('sigd_tes.orden_pago')")) {
          return { rows: [{ tabla: 'sigd_tes.orden_pago' }], rowCount: 1 };
        }
        if (sql.includes('SELECT id, codigo, ciudadano_id FROM sigd_tes.orden_pago')) {
          return { rows: [{ id: ORDEN_ID, codigo: 'OP-9001-TEST', ciudadano_id: USER_ID }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_org.institucion')) {
          return {
            rows: [{
              nombre: 'Instituto de Educación Superior Tecnológico Público «Suiza»',
              abreviatura: 'IESTP SUIZA',
              ruc: '20493237123',
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_tes.pago p')) {
          return {
            rows: [{
              pago_id: PAGO_ID,
              referencia: 'DEMO-RC-9001',
              numero_recibo: 9001,
              fecha_operacion: '2026-11-25T16:30:00.000Z',
              medio: 'CAJA',
              entidad: 'IESTP SUIZA - CAJA',
              efectivo_recibido: '100.00',
              vuelto: '50.00',
              importe_aplicado: '50.00',
              estado_pago: 'VERIFICADO',
              demostracion: true,
              documento_id: '55555555-5555-4555-8555-555555555555',
              orden_id: ORDEN_ID,
              orden_codigo: 'OP-9001-TEST',
              orden_concepto: 'Derecho de trámite',
              orden_importe: '50.00',
              orden_moneda: 'PEN',
              cut: 'EXP-2026-999001',
              solicitante_nombre: 'María Elena Paredes Ríos',
              solicitante_documento: '71234567',
              tupa_codigo: 'SUZ26-005',
              tupa_denominacion: 'Certificado de Estudios',
              cajero_nombre: 'Carlos Mendoza Vega',
              documento_clave: null,
              documento_bucket: null,
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use('/api/v1/tesoreria', crearRouterTesoreria(pool));
    app.use(errorMiddleware);

    const token = firmarTokenAcceso({ sub: USER_ID, roles: ['TESORERO'] });
    const resReimp = await request(app)
      .get(`/api/v1/tesoreria/ordenes/${ORDEN_ID}/comprobante/pdf?reimpresion=1&descargar=1`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((r, callback) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(resReimp.status).toBe(200);
    expect(resReimp.headers['content-type']).toContain('application/pdf');
    expect(resReimp.headers['content-disposition']).toContain('attachment;');
    expect(resReimp.headers['x-sigd-comprobante-formato']).toBe('80mm');
    expect(resReimp.headers['x-sigd-comprobante-recibo']).toBe('9001');
    expect(resReimp.headers['x-sigd-comprobante-reimpresion']).toBe('true');

    const pdf = await PDFDocument.load(resReimp.body as Buffer);
    expect(pdf.getPage(0).getSize().width).toBeCloseTo(ANCHO_TERMICO_80MM_PT, 1);

    // Ningún INSERT/UPDATE ni nextval en recuperación/reimpresión
    expect(sqlQueries.some((q) => /\bINSERT\b|\bUPDATE\b|nextval/i.test(q))).toBe(false);
  });
});
