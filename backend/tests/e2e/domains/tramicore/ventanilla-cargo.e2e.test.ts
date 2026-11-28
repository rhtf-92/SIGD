import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import { construirApp } from '../../../../src/app.js';
import { crearPersonaPrueba, crearTipoTramitePrueba, crearCuentaPrueba, crearSesionPrueba } from '../../../helpers/fixtures.helper.js';
import { TicketTermicoUtil } from '../../../../src/domains/tramicore/ticketTermico.util.js';
import { cerrarPool, obtenerPool, prepararBaseE2e } from '../../../helpers/database.helper.js';

/**
 * E2E de ventanilla y cargo físico sobre las migraciones MGD/RutaDoc reales.
 * El contrato de ventanilla debe adaptarse por su responsable; esta prueba no
 * crea columnas ni tablas sustitutas para ocultar diferencias de esquema.
 */
describe('TramiCore · Ventanilla presencial (#15) y cargo físico (#20) sobre MGD', () => {
  let app: Express;
  let idPersona: string;
  let idTipoTramite: string;
  let tokenOperador: string;
  let tokenCiudadano: string;
  let operadorId: string;

  const DNI = '45678912';
  const CORREO = 'juan.perez@iestpsuiza.edu.pe';
  const NOMBRE = 'Juan Perez Quispe';
  const ASUNTO = 'Solicitud de constancia de matriculacion';

  async function registrarVentanilla() {
    return request(app)
      .post('/api/v1/tramites/ventanilla-presencial')
      .set('Authorization', `Bearer ${tokenOperador}`)
      .send({
        dniSolicitante: DNI,
        datosRemitente: NOMBRE,
        asunto: ASUNTO,
        foliosTotales: 5,
        correo: CORREO,
        nombreSolicitante: NOMBRE,
        idTipoTramiteTupa: idTipoTramite,
      });
  }

  beforeAll(async () => {
    await prepararBaseE2e();
    const pool = obtenerPool();
    app = construirApp(pool);
    const operador = await crearCuentaPrueba(pool, undefined, 'MESA_PARTES');
    operadorId = operador.usuarioId;
    tokenOperador = await crearSesionPrueba(operadorId, pool, 'MESA_PARTES');
    const ciudadano = await crearCuentaPrueba(pool);
    tokenCiudadano = await crearSesionPrueba(ciudadano.usuarioId, pool);
    const persona = await crearPersonaPrueba(pool, DNI);
    idPersona = persona.personaId;
    idTipoTramite = await crearTipoTramitePrueba(pool);
  });

  afterAll(async () => {
    await cerrarPool();
  });

  it('#15 radica en ventanilla y persiste las referencias MGD vigentes', async () => {
    const respuesta = await registrarVentanilla();

    expect(respuesta.status, JSON.stringify(respuesta.body)).toBe(201);
    expect(respuesta.body.cut).toMatch(/^EXP-\d{4}-\d{6}$/);
    expect(respuesta.body.expedienteId).toMatch(/^[0-9a-f-]{36}$/);

    const persistido = await obtenerPool().query(
      `SELECT expediente_id, codigo_expediente, solicitante_id, estado
         FROM sigd_tra.expediente WHERE codigo_expediente = $1`,
      [respuesta.body.cut],
    );
    expect(persistido.rowCount).toBe(1);
    expect(persistido.rows[0]).toMatchObject({
      expediente_id: respuesta.body.expedienteId,
      codigo_expediente: respuesta.body.cut,
      solicitante_id: idPersona,
      estado: 'REGISTRADO',
    });
    const relaciones = await obtenerPool().query(`SELECT d.expediente_id,
      d.tipo_tramite_id, a.canal_ingreso, a.anulado, c.operador_id,
      (SELECT count(*)::int FROM sigd_doc.documento_adjunto da WHERE da.expediente_id=e.expediente_id) AS adjuntos
      FROM sigd_tra.expediente e JOIN sigd_doc.expediente d USING(expediente_id)
      JOIN sigd_tra.tramite t USING(expediente_id) JOIN sigd_tra.asiento_registro a USING(expediente_id)
      JOIN sigd_tra.cargo_fisico c USING(expediente_id) WHERE e.codigo_expediente=$1`, [respuesta.body.cut]);
    expect(relaciones.rows).toEqual([expect.objectContaining({ expediente_id: respuesta.body.expedienteId,
      tipo_tramite_id: idTipoTramite, canal_ingreso: 'MESA_PRESENCIAL', anulado: false,
      operador_id: operadorId, adjuntos: 0 })]);
  });

  it('#20 devuelve el cargo físico para impresión térmica a partir del CUT', async () => {
    const registro = await registrarVentanilla();
    expect(registro.status).toBe(201);
    const cut = registro.body.cut as string;
    expect(cut).toMatch(/^EXP-\d{4}-\d{6}$/);

    const respuesta = await request(app).get(`/api/v1/tramites/ventanilla/cargo/${cut}`)
      .set('Authorization', `Bearer ${tokenOperador}`);
    expect(respuesta.status).toBe(200);
    expect(respuesta.body.cut).toBe(cut);
    expect(respuesta.body.folios).toBe(5);
    expect(respuesta.body.ticketTermicoTexto).toContain(cut);
    const { ticketTermicoTexto, ...cargo } = respuesta.body;
    expect(cargo).toEqual(registro.body.cargo);
    expect(ticketTermicoTexto).toBe(registro.body.ticketImpresion);
    await obtenerPool().query('UPDATE sigd_auth.persona SET id_documento=$1 WHERE id_persona=$2', ['45678913', idPersona]);
    try {
      const posterior = await request(app).get(`/api/v1/tramites/ventanilla/cargo/${cut}`)
        .set('Authorization', `Bearer ${tokenOperador}`);
      expect(posterior.body).toEqual(respuesta.body);
    } finally { await obtenerPool().query('UPDATE sigd_auth.persona SET id_documento=$1 WHERE id_persona=$2', [DNI, idPersona]); }
  });

  it('#20 responde 404 con un CUT bien formado pero inexistente', async () => {
    const respuesta = await request(app).get('/api/v1/tramites/ventanilla/cargo/EXP-2026-999999')
      .set('Authorization', `Bearer ${tokenOperador}`);
    expect(respuesta.status).toBe(404);
  });

  it('protege POST y GET sin sesión y con perfil ciudadano', async () => {
    for (const token of ['', tokenCiudadano]) {
      let post = request(app).post('/api/v1/tramites/ventanilla-presencial');
      let get = request(app).get('/api/v1/tramites/ventanilla/cargo/EXP-2026-000001');
      if (token) { post = post.set('Authorization', `Bearer ${token}`); get = get.set('Authorization', `Bearer ${token}`); }
      const rechazoPost = await post.send({});
      const rechazoGet = await get;
      expect(rechazoPost.status).toBe(token ? 403 : 401);
      expect(rechazoGet.status).toBe(token ? 403 : 401);
      expect(rechazoGet.body.dni).toBeUndefined();
      expect(rechazoGet.body.remitente).toBeUndefined();
    }
  });

  it('no permite modificar el cargo emitido ni recuperar el cargo de un asiento anulado', async () => {
    const registro = await registrarVentanilla();
    expect(registro.status).toBe(201);
    await expect(obtenerPool().query('UPDATE sigd_tra.cargo_fisico SET ticket_texto=$1 WHERE expediente_id=$2',
      ['alterado', registro.body.expedienteId])).rejects.toMatchObject({ code: '23001' });
    await expect(obtenerPool().query('UPDATE sigd_tra.expediente SET total_folios=99 WHERE expediente_id=$1',
      [registro.body.expedienteId])).rejects.toMatchObject({ code: '23001' });
    await expect(obtenerPool().query("UPDATE sigd_tra.asiento_registro SET canal_ingreso='MESA_VIRTUAL' WHERE expediente_id=$1",
      [registro.body.expedienteId])).rejects.toMatchObject({ code: '23001' });
    await obtenerPool().query('UPDATE sigd_tra.asiento_registro SET anulado=TRUE, motivo_anulacion=$1 WHERE expediente_id=$2',
      ['Anulación de prueba', registro.body.expedienteId]);
    const respuesta = await request(app).get(`/api/v1/tramites/ventanilla/cargo/${registro.body.cut}`)
      .set('Authorization', `Bearer ${tokenOperador}`);
    expect(respuesta.status).toBe(404);
  });

  it('revierte todas las cabeceras y el asiento si falla la emisión antes del COMMIT', async () => {
    const contar = async () => (await obtenerPool().query(`SELECT
      (SELECT count(*) FROM sigd_tra.expediente) AS tra,
      (SELECT count(*) FROM sigd_doc.expediente) AS doc,
      (SELECT count(*) FROM sigd_tra.tramite) AS tramites,
      (SELECT count(*) FROM sigd_tra.asiento_registro) AS asientos,
      (SELECT count(*) FROM sigd_tra.cargo_fisico) AS cargos`)).rows[0];
    const antes = await contar();
    const fallo = vi.spyOn(TicketTermicoUtil, 'generarTicketVentanilla').mockImplementationOnce(() => { throw new Error('Fallo de impresión controlado'); });
    try { expect((await registrarVentanilla()).status).toBe(500); } finally { fallo.mockRestore(); }
    expect(await contar()).toEqual(antes);
  });

  it.each(['MESA_VIRTUAL', 'MESA_PRESENCIAL'])('rechaza al COMMIT %s sin adjunto ni evidencia física completa', async (canal) => {
    const cliente = await obtenerPool().connect();
    const id = randomUUID();
    try {
      await cliente.query('BEGIN');
      const { rows } = await cliente.query('SELECT sigd_tra.fn_generar_cut($1) AS cut', [2026]);
      await cliente.query(`INSERT INTO sigd_tra.expediente
        (expediente_id,codigo_expediente,numero,solicitante_id,tipo_documental_id,tipo_tramite_id)
        SELECT $1,$2,$2,$3,tipo_documental_id,$4 FROM sigd_doc.tipo_documento WHERE codigo='SOLICITUD'`,
        [id, rows[0].cut, idPersona, idTipoTramite]);
      await cliente.query(`INSERT INTO sigd_tra.asiento_registro(expediente_id,asunto,canal_ingreso)
        VALUES($1,'Recepción sin evidencia',$2)`, [id, canal]);
      await expect(cliente.query('COMMIT')).rejects.toMatchObject({ code: 'P0001', message: 'La radicacion virtual exige un adjunto confirmado' });
      await cliente.query('ROLLBACK');
      expect((await obtenerPool().query('SELECT 1 FROM sigd_tra.expediente WHERE expediente_id=$1', [id])).rowCount).toBe(0);
    } finally { await cliente.query('ROLLBACK'); cliente.release(); }
  });

  it('rechaza la sesión de operador revocada', async () => {
    const operador = await crearCuentaPrueba(obtenerPool(), undefined, 'MESA_PARTES');
    const token = await crearSesionPrueba(operador.usuarioId, obtenerPool(), 'MESA_PARTES');
    await obtenerPool().query('UPDATE sigd_auth.sesion_usuario SET revocado_en=now() WHERE id_usuario=$1', [operador.usuarioId]);
    const respuesta = await request(app).get('/api/v1/tramites/ventanilla/cargo/EXP-2026-000001')
      .set('Authorization', `Bearer ${token}`);
    expect(respuesta.status).toBe(401);
    expect(respuesta.body.dni).toBeUndefined();
  });
});
