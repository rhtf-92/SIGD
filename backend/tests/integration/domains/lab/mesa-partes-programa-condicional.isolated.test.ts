import crypto from 'node:crypto';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import type { Pool } from 'pg';
import type express from 'express';

async function crearPdfBase64Valido(): Promise<string> {
  const pdf = await PDFDocument.create();
  pdf.addPage([595, 842]);
  const bytes = await pdf.save();
  return Buffer.from(bytes).toString('base64');
}

describe('Mesa de Partes Digital - Programa de estudios condicional TUPA (sigd_lab)', () => {
  let app: express.Express;
  let pool: Pool;
  let busSse: BusSse;
  let validPdfBase64: string;

  let regCertEstudios: string;
  let regCertIngles: string;
  let regNoAdeudar: string;
  let regDevolucion: string;
  let regCertModular: string;

  beforeAll(async () => {
    validPdfBase64 = await crearPdfBase64Valido();
    cargarYValidarEntornoLab({ exigirPuertosLab: true });
    pool = crearPool(process.env.DATABASE_URL!);
    busSse = new BusSse();
    app = construirApp(pool, busSse);

    const { rows } = await pool.query<{ codigo_ref: string; registro_version_id: string }>(`
      SELECT codigo_ref, registro_version_id::text
        FROM sigd_doc.tupa_procedimiento
       WHERE codigo_ref IN ('p4-fila-06', 'p1-fila-06', 'p4-fila-02', 'p5-fila-11', 'p1-fila-05')
         AND activo = true
    `);

    const porCodigo = new Map(rows.map((r) => [r.codigo_ref, r.registro_version_id]));
    regCertEstudios = porCodigo.get('p4-fila-06') ?? '';
    regCertIngles = porCodigo.get('p1-fila-06') ?? '';
    regNoAdeudar = porCodigo.get('p4-fila-02') ?? '';
    regDevolucion = porCodigo.get('p5-fila-11') ?? '';
    regCertModular = porCodigo.get('p1-fila-05') ?? '';
  });

  afterAll(async () => {
    await cerrarRecursosApp(app);
    await pool?.end();
  });

  it('1. GET /api/v1/tramites/tupa?aprobados=true diferencia requiereProgramaEstudios según metadatos TUPA reales', async () => {
    const res = await request(app).get('/api/v1/tramites/tupa?aprobados=true');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);

    const lista = res.body as Array<{
      codigoRef: string;
      requiereProgramaEstudios: boolean;
      unidadResponsableCodigo: string | null;
    }>;

    const certEstudios = lista.find((p) => p.codigoRef === 'p4-fila-06');
    const certModular = lista.find((p) => p.codigoRef === 'p1-fila-05');
    const certIngles = lista.find((p) => p.codigoRef === 'p1-fila-06');
    const noAdeudar = lista.find((p) => p.codigoRef === 'p4-fila-02');
    const devolucion = lista.find((p) => p.codigoRef === 'p5-fila-11');

    expect(certEstudios?.requiereProgramaEstudios).toBe(true);
    expect(certModular?.requiereProgramaEstudios).toBe(true);
    expect(certIngles?.unidadResponsableCodigo).toBe('CI');
    expect(certIngles?.requiereProgramaEstudios).toBe(false);
    expect(noAdeudar?.unidadResponsableCodigo).toBe('TES');
    expect(noAdeudar?.requiereProgramaEstudios).toBe(false);
    expect(devolucion?.requiereProgramaEstudios).toBe(false);
  });

  it('2. GET /api/v1/tramites/programas-estudio expone exactamente las 11 carreras reales vigentes incluyendo MAUT Mecatrónica Automotriz', async () => {
    const res = await request(app).get('/api/v1/tramites/programas-estudio');
    expect(res.status).toBe(200);
    const programas = (res.body?.programas ?? []) as Array<{ codigo: string; nombreOficial: string }>;
    expect(programas.length).toBe(11);
    const maut = programas.find((p) => p.codigo === 'MAUT');
    expect(maut?.nombreOficial).toBe('Mecatrónica Automotriz');
  });

  it('3. Certificado de Estudios (p4-fila-06) exige programa de estudios válido y persiste MAUT', async () => {
    expect(regCertEstudios).toBeTruthy();

    const sinPrograma = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '70112233',
        nombres: 'Rosa',
        apellidoPaterno: 'Lopez',
        apellidoMaterno: 'Vega',
        correo: 'rosa.vega.lab@suiza.test',
        celular: '961112233',
        asunto: 'Solicitud de Certificado de Estudios Superiores',
        registroVersionId: regCertEstudios,
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            nombreArchivo: 'Solicitud_Certificado.pdf',
            mimeType: 'application/pdf',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(sinPrograma.status).toBe(400);

    const conPrograma = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `70${crypto.randomInt(100000, 999999)}`,
        nombres: 'Carlos',
        apellidoPaterno: 'Rojas',
        apellidoMaterno: 'Perez',
        correo: 'carlos.rojas.lab@suiza.test',
        celular: '961223344',
        asunto: 'Solicitud de Certificado de Estudios Superiores MAUT',
        registroVersionId: regCertEstudios,
        programaEstudios: 'MAUT',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            nombreArchivo: 'Solicitud_Certificado_MAUT.pdf',
            mimeType: 'application/pdf',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(conPrograma.status).toBe(201);
    expect(conPrograma.body.codigoPrograma).toBe('MAUT');
    expect(conPrograma.body.nombrePrograma).toBe('Mecatrónica Automotriz');
  });

  it('4. Certificado de Inglés (p1-fila-06), No Adeudar (p4-fila-02) y Devolución (p5-fila-11) no exigen carrera y guardan programa_estudios_id = NULL incluso con residuo', async () => {
    expect(regCertIngles).toBeTruthy();
    expect(regNoAdeudar).toBeTruthy();
    expect(regDevolucion).toBeTruthy();
    expect(regCertModular).toBeTruthy();

    // Even if residual 'DSI' is sent for Certificado de Inglés, backend ignores it and leaves NULL
    const resIngles = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `71${crypto.randomInt(100000, 999999)}`,
        nombres: 'Elena',
        apellidoPaterno: 'Diaz',
        apellidoMaterno: 'Silva',
        correo: 'elena.diaz.lab@suiza.test',
        celular: '961334455',
        asunto: 'Solicitud de Certificado de Inglés',
        registroVersionId: regCertIngles,
        programaEstudios: 'DSI',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            nombreArchivo: 'Solicitud_Ingles.pdf',
            mimeType: 'application/pdf',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(resIngles.status).toBe(201);
    expect(resIngles.body.programaEstudiosId).toBeNull();

    const resNoAdeudar = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `72${crypto.randomInt(100000, 999999)}`,
        nombres: 'Mario',
        apellidoPaterno: 'Castro',
        apellidoMaterno: 'Leon',
        correo: 'mario.castro.lab@suiza.test',
        celular: '961445566',
        asunto: 'Solicitud de Constancia de No Adeudar',
        registroVersionId: regNoAdeudar,
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            nombreArchivo: 'Solicitud_No_Adeudar.pdf',
            mimeType: 'application/pdf',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(resNoAdeudar.status).toBe(201);
    expect(resNoAdeudar.body.programaEstudiosId).toBeNull();

    const resDevolucion = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `73${crypto.randomInt(100000, 999999)}`,
        nombres: 'Lucia',
        apellidoPaterno: 'Torres',
        apellidoMaterno: 'Mendoza',
        correo: 'lucia.torres.lab@suiza.test',
        celular: '961556677',
        asunto: 'Solicitud de Devolución de Expediente',
        registroVersionId: regDevolucion,
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            nombreArchivo: 'Solicitud_Devolucion.pdf',
            mimeType: 'application/pdf',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(resDevolucion.status).toBe(201);
    expect(resDevolucion.body.programaEstudiosId).toBeNull();
  });
});
