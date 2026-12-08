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

async function crearPdfBase64Valido(marcaTexto = 'SIGD Lab Documento'): Promise<string> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  page.drawText(marcaTexto, { x: 50, y: 780, size: 12 });
  const bytes = await pdf.save();
  return Buffer.from(bytes).toString('base64');
}

describe('Mesa de Partes Digital - Adjuntos condicionales TUPA en sigd_lab', () => {
  let app: express.Express;
  let pool: Pool;
  let busSse: BusSse;
  let validPdfBase64: string;

  let procConvalidacionId: string;
  let regConvalidacion: string;
  let regCertIngles: string;
  let regCertEstudios: string;
  let reqHomologadoLabId: string | null = null;
  let reqCondicionalLabId: string | null = null;
  let reqOtroProcId: string;

  beforeAll(async () => {
    validPdfBase64 = await crearPdfBase64Valido();
    cargarYValidarEntornoLab({ exigirPuertosLab: true });
    pool = crearPool(process.env.DATABASE_URL!);
    busSse = new BusSse();
    app = construirApp(pool, busSse);

    const { rows } = await pool.query<{
      id_procedimiento: string;
      codigo_ref: string;
      registro_version_id: string;
    }>(`
      SELECT id_procedimiento::text, codigo_ref, registro_version_id::text
        FROM sigd_doc.tupa_procedimiento
       WHERE codigo_ref IN ('p1-fila-06', 'p4-fila-06', 'p5-fila-09', 'p5-fila-21')
         AND activo = true
    `);

    const mapa = new Map(rows.map((r) => [r.codigo_ref, r]));
    regCertIngles = mapa.get('p1-fila-06')?.registro_version_id ?? '';
    regCertEstudios = mapa.get('p4-fila-06')?.registro_version_id ?? '';
    procConvalidacionId = mapa.get('p5-fila-09')?.id_procedimiento ?? '';
    regConvalidacion = mapa.get('p5-fila-09')?.registro_version_id ?? '';

    const otroReq = await pool.query<{ id_requisito: string }>(`
      SELECT id_requisito::text
        FROM sigd_doc.tupa_requisito_documental
       WHERE id_procedimiento = $1::uuid
       LIMIT 1
    `, [mapa.get('p1-fila-06')?.id_procedimiento]);
    reqOtroProcId = otroReq.rows[0]?.id_requisito ?? '';

    // Insertar requisito HOMOLOGADO temporal exclusivo en sigd_lab para verificar bloqueo estricto y limpieza posterior
    const insReq = await pool.query<{ id_requisito: string }>(`
      INSERT INTO sigd_doc.tupa_requisito_documental (
        id_procedimiento, registro_version_id, nombre, descripcion, tipo_requisito,
        es_anexo_digital, obligatorio, orden, formatos_permitidos, activo,
        fuente_original, proveniencia, estado_homologacion
      ) VALUES (
        $1::uuid, $2::uuid, 'Certificado Visado Lab Prueba', 'Solo prueba aislada lab',
        'DOCUMENTAL', true, true, 99, 'application/pdf', true,
        'Lab test', 'OFICIAL_SUIZA', 'HOMOLOGADO'
      )
      RETURNING id_requisito::text
    `, [procConvalidacionId, regConvalidacion]);
    reqHomologadoLabId = insReq.rows[0].id_requisito;

    const insCond = await pool.query<{ id_requisito: string }>(`
      INSERT INTO sigd_doc.tupa_requisito_documental (
        id_procedimiento, registro_version_id, nombre, descripcion, tipo_requisito,
        es_anexo_digital, obligatorio, orden, formatos_permitidos, activo,
        fuente_original, proveniencia, estado_homologacion, regla_condicional
      ) VALUES (
        $1::uuid, $2::uuid, 'Constancia Condicional Contabilidad Lab', 'Solo exigible si programaEstudios = CONT',
        'CONDICIONAL', true, true, 100, 'application/pdf', true,
        'Lab test condicional', 'OFICIAL_SUIZA', 'HOMOLOGADO',
        '{"campo":"programaEstudios","operador":"EQ","valor":"CONT"}'::jsonb
      )
      RETURNING id_requisito::text
    `, [procConvalidacionId, regConvalidacion]);
    reqCondicionalLabId = insCond.rows[0].id_requisito;
  });

  afterAll(async () => {
    for (const reqId of [reqHomologadoLabId, reqCondicionalLabId].filter(
      (id): id is string => Boolean(id),
    )) {
      await pool.query(`DELETE FROM sigd_doc.expediente_evidencia_requisito WHERE id_requisito = $1::uuid`, [
        reqId,
      ]);
      await pool.query(`UPDATE sigd_doc.documento_adjunto SET id_requisito = NULL WHERE id_requisito = $1::uuid`, [
        reqId,
      ]);
      await pool.query(`DELETE FROM sigd_doc.tupa_requisito_documental WHERE id_requisito = $1::uuid`, [
        reqId,
      ]);
    }
    await cerrarRecursosApp(app);
    await pool?.end();
  });

  it('1. Permite radicar con 0 documentos adjuntos cuando el procedimiento no tiene obligatorios homologados (p1-fila-06 y p4-fila-06)', async () => {
    const resIngles = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `74${crypto.randomInt(100000, 999999)}`,
        nombres: 'Luciana',
        apellidoPaterno: 'Mendoza',
        apellidoMaterno: 'Paredes',
        correo: 'luciana.lab@suiza.test',
        celular: '961111222',
        asunto: 'Solicitud de Certificado de Inglés sin PDF duplicado',
        registroVersionId: regCertIngles,
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [],
      });

    expect(resIngles.status).toBe(201);
    expect(resIngles.body.cut).toMatch(/^EXP-2026-\d{6}$/);
    expect(resIngles.body.totalFolios).toBe(0);
    expect(resIngles.body.ordenPago?.codigoPago).toMatch(/^PAG-2026-\d{6}$/);
    expect(resIngles.body.estadoHomologacionRequisitos).toBe('HOMOLOGADO_SIN_ADJUNTOS');
    expect(resIngles.body.advertenciasRequisitos).toEqual([]);
    expect(resIngles.body.areaResponsableNombre).toBe('Centro de Idiomas');
    expect(resIngles.body.responsableTramite).toBeTruthy();
    expect(resIngles.body.responsableTramite).not.toContain('[LABORATORIO]');

    const resReqsIngles = await request(app).get(
      `/api/v1/tramites/tupa/procedimientos/${regCertIngles}/requisitos`,
    );
    expect(resReqsIngles.status).toBe(200);
    expect(resReqsIngles.body.estadoHomologacionCatalogo).toBe('HOMOLOGADO_SIN_ADJUNTOS');
    expect(resReqsIngles.body.confirmadoSinAdjuntosObligatorios).toBe(true);

    const resEstudios = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `75${crypto.randomInt(100000, 999999)}`,
        nombres: 'Pedro',
        apellidoPaterno: 'Salazar',
        apellidoMaterno: 'Ruiz',
        correo: 'pedro.lab@suiza.test',
        celular: '961222333',
        asunto: 'Certificado de Estudios Superiores cubierto por formulario digital',
        registroVersionId: regCertEstudios,
        programaEstudios: 'DSI',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [],
      });

    expect(resEstudios.status).toBe(201);
    expect(resEstudios.body.codigoPrograma).toBe('DSI');
    expect(resEstudios.body.totalFolios).toBe(0);
    expect(resEstudios.body.areaResponsableNombre).toBe('Secretaría Académica');
    expect(resEstudios.body.responsableTramite).toBe('Secretario Académico');
  });

  it('2. Rechaza mimeType distinto de application/pdf (validación de formato)', async () => {
    const resInvalido = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '76112233',
        nombres: 'Jorge',
        apellidoPaterno: 'Campos',
        correo: 'jorge.lab@suiza.test',
        asunto: 'Intento con archivo PNG no permitido',
        registroVersionId: regCertIngles,
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            nombreArchivo: 'foto.png',
            mimeType: 'image/png',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(resInvalido.status).toBe(400);
  });

  it('3. Procedimiento con requisito documental HOMOLOGADO obligatorio bloquea sin archivo y acepta con PDF adjunto', async () => {
    expect(reqHomologadoLabId).toBeTruthy();

    const sinObligatorio = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '77112233',
        nombres: 'Sofia',
        apellidoPaterno: 'Quispe',
        correo: 'sofia.lab@suiza.test',
        asunto: 'Convalidación sin certificado obligatorio',
        registroVersionId: regConvalidacion,
        programaEstudios: 'ADE',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [],
      });

    expect(sinObligatorio.status).toBe(400);
    expect(sinObligatorio.body.code || JSON.stringify(sinObligatorio.body)).toContain(
      'REQUISITO_DOCUMENTAL_FALTANTE',
    );

    const conObligatorio = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `77${crypto.randomInt(100000, 999999)}`,
        nombres: 'Sofia',
        apellidoPaterno: 'Quispe',
        correo: 'sofia.lab@suiza.test',
        asunto: 'Convalidación con certificado obligatorio adjunto',
        registroVersionId: regConvalidacion,
        programaEstudios: 'ADE',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            idRequisito: reqHomologadoLabId!,
            nombreArchivo: 'Certificado_Visado.pdf',
            mimeType: 'application/pdf',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(conObligatorio.status).toBe(201);
    expect(conObligatorio.body.totalFolios).toBe(1);
    expect(conObligatorio.body.codigoPrograma).toBe('ADE');
  });

  it('4. Protección BOLA: rechaza idRequisito perteneciente a otro procedimiento TUPA', async () => {
    expect(reqOtroProcId).toBeTruthy();

    const resBola = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '78112233',
        nombres: 'Diego',
        apellidoPaterno: 'Cruz',
        correo: 'diego.lab@suiza.test',
        asunto: 'Intento de adjuntar requisito de otro procedimiento',
        registroVersionId: regConvalidacion,
        programaEstudios: 'CONT',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            idRequisito: reqOtroProcId,
            nombreArchivo: 'Ajeno.pdf',
            mimeType: 'application/pdf',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(resBola.status).toBe(400);
    expect(resBola.body.code || JSON.stringify(resBola.body)).toContain('REQUISITO_AJENO_PROCEDIMIENTO');
  });

  it('5. Requisito CONDICIONAL homologado: se omite si programa=ADE y bloquea si programa=CONT hasta adjuntarlo', async () => {
    expect(reqHomologadoLabId).toBeTruthy();
    expect(reqCondicionalLabId).toBeTruthy();

    // Con ADE (condición NO aplica) -> NO exige Constancia Condicional Contabilidad Lab
    const conAdeSinCondicional = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `79${crypto.randomInt(100000, 999999)}`,
        nombres: 'Mateo',
        apellidoPaterno: 'Paredes',
        correo: 'mateo.lab@suiza.test',
        asunto: 'Convalidación ADE sin requisito condicional de Contabilidad',
        registroVersionId: regConvalidacion,
        programaEstudios: 'ADE',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            idRequisito: reqHomologadoLabId!,
            nombreArchivo: 'Certificado_Visado.pdf',
            mimeType: 'application/pdf',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(conAdeSinCondicional.status).toBe(201);
    expect(conAdeSinCondicional.body.totalFolios).toBe(1);
    expect(conAdeSinCondicional.body.codigoPrograma).toBe('ADE');

    // Con CONT y sin el condicional -> debe bloquear específicamente por el requisito condicional
    const sinCondicional = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `79${crypto.randomInt(100000, 999999)}`,
        nombres: 'Valeria',
        apellidoPaterno: 'Torres',
        correo: 'valeria.lab@suiza.test',
        asunto: 'Convalidación Contabilidad sin condicional',
        registroVersionId: regConvalidacion,
        programaEstudios: 'CONT',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            idRequisito: reqHomologadoLabId!,
            nombreArchivo: 'Certificado_Visado.pdf',
            mimeType: 'application/pdf',
            base64Content: validPdfBase64,
          },
        ],
      });

    expect(sinCondicional.status).toBe(400);
    expect(JSON.stringify(sinCondicional.body)).toContain('Constancia Condicional Contabilidad Lab');

    // Con CONT y ambos adjuntos -> debe radicar con éxito
    const conCondicional = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: `79${crypto.randomInt(100000, 999999)}`,
        nombres: 'Valeria',
        apellidoPaterno: 'Torres',
        correo: `valeria.${Date.now()}.lab@suiza.test`,
        asunto: 'Convalidación Contabilidad con ambos adjuntos',
        registroVersionId: regConvalidacion,
        programaEstudios: 'CONT',
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            idRequisito: reqHomologadoLabId!,
            nombreArchivo: 'Certificado_Visado.pdf',
            mimeType: 'application/pdf',
            base64Content: await crearPdfBase64Valido(`Visado ${Date.now()}`),
          },
          {
            idRequisito: reqCondicionalLabId!,
            nombreArchivo: 'Condicional_CONT.pdf',
            mimeType: 'application/pdf',
            base64Content: await crearPdfBase64Valido(`Condicional CONT ${Date.now()}`),
          },
        ],
      });

    expect(conCondicional.status).toBe(201);
    expect(conCondicional.body.totalFolios).toBe(2);
    expect(conCondicional.body.codigoPrograma).toBe('CONT');
    expect(conCondicional.body.estadoHomologacionRequisitos).toBe('HOMOLOGADO_CON_ADJUNTOS');
  });
});
