import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import supertest from 'supertest';
import crypto from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import type { Express } from 'express';
import { construirApp } from '../../../../src/app.js';

describe('Integración Real PostgreSQL — Habilitación Integral TUPA 2026 (Catálogo, Requisitos, Servicios SOL y Seguridad)', () => {
  let pool: Pool;
  let app: Express;

  const docSintetico = '78889911';
  const codigosSolicitudesCreadas: string[] = [];

  const limpiarDatosPrueba = async () => {
    if (codigosSolicitudesCreadas.length > 0) {
      await pool.query(
        `DELETE FROM sigd_doc.solicitud_tramite_dinamico WHERE codigo_solicitud = ANY($1::text[])`,
        [codigosSolicitudesCreadas],
      );
    }
    await pool.query(
      `DELETE FROM sigd_doc.solicitud_tramite_dinamico
        WHERE id_persona IN (SELECT id_persona FROM sigd_auth.persona WHERE id_documento = $1)`,
      [docSintetico],
    );
    await pool.query(
      `DELETE FROM sigd_auth.persona_natural
        WHERE id_persona IN (
          SELECT p.id_persona FROM sigd_auth.persona p
           LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = p.id_persona
           WHERE p.id_documento = $1 AND cu.id_usuario IS NULL
        )`,
      [docSintetico],
    );
    await pool.query(
      `DELETE FROM sigd_auth.persona
        WHERE id_documento = $1
          AND NOT EXISTS (SELECT 1 FROM sigd_auth.cuenta_usuario cu WHERE cu.id_persona = persona.id_persona)`,
      [docSintetico],
    );
  };

  beforeAll(async () => {
    const databaseUrl =
      process.env.DATABASE_URL ||
      'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_prueba';
    pool = new Pool({ connectionString: databaseUrl });
    app = construirApp(pool);
    await limpiarDatosPrueba();
  });

  afterAll(async () => {
    try {
      await limpiarDatosPrueba();
    } finally {
      await pool.end();
    }
  });

  it('expone en /api/v1/tramites/tupa?publico=true modalidades, plazos y conteos reales sin actuaciones internas ni 30 días falsos en servicios', async () => {
    const res = await supertest(app).get('/api/v1/tramites/tupa?publico=true');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(67);

    const ingles = res.body.find((p: Record<string, unknown>) => p.codigoRef === 'p1-fila-06');
    expect(ingles).toBeTruthy();
    expect(ingles.modalidadAtencion).toBe('TRAMITE_CUT');
    expect(ingles.plazo).toBe('Hasta 15 días hábiles');
    expect(ingles.totalRequisitos).toBeGreaterThanOrEqual(1);

    const centroIdiomas = res.body.find((p: Record<string, unknown>) => p.codigoRef === 'p1-fila-07');
    expect(centroIdiomas).toBeTruthy();
    expect(centroIdiomas.modalidadAtencion).toBe('SOLICITUD_ACADEMICA');
    expect(centroIdiomas.habilitadoDigital).toBe(true);
    expect(centroIdiomas.plazo).not.toMatch(/30 días hábiles/i);

    const auditorio = res.body.find((p: Record<string, unknown>) => p.codigoRef === 'p2-fila-06');
    expect(auditorio).toBeTruthy();
    expect(auditorio.modalidadAtencion).toBe('SOLICITUD_COMERCIAL');
    expect(auditorio.habilitadoDigital).toBe(true);
    expect(auditorio.totalAnexosDigitales).toBeGreaterThanOrEqual(1);

    const mangos = res.body.find((p: Record<string, unknown>) => p.codigoRef === 'p2-fila-09');
    expect(mangos?.modalidadAtencion).toBe('SOLICITUD_COMERCIAL');
    expect(mangos?.habilitadoDigital).toBe(true);

    const pendiente = res.body.find((p: Record<string, unknown>) => p.codigoRef === 'p5-fila-05');
    expect(pendiente?.modalidadAtencion).toBe('NO_HABILITADO');
    expect(pendiente?.motivoNoHabilitado).toBeTruthy();

    const interna = res.body.find((p: Record<string, unknown>) => p.codigoRef === 'p1-fila-01');
    expect(interna).toBeUndefined();
  });

  it('devuelve requisitos estructurados específicos por procedimiento y 404 honesto cuando no hay plantilla descargable', async () => {
    const resReq = await supertest(app).get('/api/v1/tramites/tupa/procedimientos/p2-fila-06/requisitos');
    expect(resReq.status).toBe(200);
    expect(resReq.body.codigoRef).toBe('p2-fila-06');
    expect(resReq.body.totalRequisitos).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(resReq.body.requisitos)).toBe(true);

    const resAnexo = await supertest(app).get('/api/v1/tramites/tupa/anexos/PLANTILLA-INEXISTENTE/descargar');
    expect(resAnexo.status).toBe(404);
    expect(resAnexo.body.error).toBe('ANEXO_SIN_ARCHIVO_OFICIAL');
  });

  it('registra solicitud académica pública (sin cuenta) y valida anexo PDF real, dejando intacta sigd_auth.cuenta_usuario', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const pdfBuf = Buffer.from(await pdf.save());
    const shaPdf = crypto.createHash('sha256').update(pdfBuf).digest('hex');

    const resSol = await supertest(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .send({
        tipoFormulario: 'ACADEMICO',
        codigoTupa: 'p1-fila-07',
        denominacion: 'Centro de Idiomas',
        montoTotal: 300,
        solicitante: {
          tipoPersona: 'NATURAL',
          numeroDocumento: docSintetico,
          nombreCompleto: 'Estudiante Prueba Integral Tupa',
          correo: 'prueba.tupa.int@example.pe',
        },
        datosFormulario: {
          idioma: 'INGLES',
          nivel: 'Básico (4 meses)',
          turnoPreferido: 'Mañana',
          programaEstudios: 'Contabilidad',
        },
        anexosAdjuntos: [
          {
            nombreArchivo: 'solicitud-idiomas.pdf',
            contenidoBase64: pdfBuf.toString('base64'),
            sha256: shaPdf,
          },
        ],
      });

    expect(resSol.status).toBe(201);
    expect(resSol.body.codigoSolicitud).toMatch(/^SOL-\d{4}-\d{6}$/);
    codigosSolicitudesCreadas.push(resSol.body.codigoSolicitud);
    expect(resSol.body.datosFormulario.anexosAdjuntos[0].sha256).toBe(shaPdf);

    // No debe haberse creado ninguna cuenta de usuario automática ni vinculado expedientes históricos
    const cuentas = await pool.query(
      `SELECT 1 FROM sigd_auth.cuenta_usuario cu
        JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
       WHERE p.id_documento = $1`,
      [docSintetico],
    );
    expect(cuentas.rowCount).toBe(0);
  });

  it('bloquea en BD real actuaciones internas (403) y procedimientos pendientes (403) para externos', async () => {
    const resInterna = await supertest(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .send({
        tipoFormulario: 'ACTUACION_INTERNA',
        codigoTupa: 'p1-fila-01',
        denominacion: 'Prácticas Iniciales',
        montoTotal: 35,
        datosFormulario: {},
      });
    expect(resInterna.status).toBe(403);

    const resPendiente = await supertest(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .send({
        tipoFormulario: 'DOCUMENTARIO',
        codigoTupa: 'p5-fila-05',
        denominacion: 'Derecho de Reincorporación (Reingreso)',
        montoTotal: 300,
        datosFormulario: {},
      });
    expect(resPendiente.status).toBe(403);
  });
});
