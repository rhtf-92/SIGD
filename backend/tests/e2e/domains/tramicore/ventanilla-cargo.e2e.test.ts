import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { construirApp } from '../../../../src/app.js';
import { crearPersonaPrueba, crearTipoTramitePrueba } from '../../../helpers/fixtures.helper.js';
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

  const DNI = '45678912';
  const CORREO = 'juan.perez@iestpsuiza.edu.pe';
  const NOMBRE = 'Juan Perez Quispe';
  const ASUNTO = 'Solicitud de constancia de matriculacion';

  async function registrarVentanilla() {
    return request(app)
      .post('/api/v1/tramites/ventanilla-presencial')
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
    const persona = await crearPersonaPrueba(pool, DNI);
    idPersona = persona.personaId;
    idTipoTramite = await crearTipoTramitePrueba(pool);
  });

  afterAll(async () => {
    await cerrarPool();
  });

  it('#15 radica en ventanilla y persiste las referencias MGD vigentes', async () => {
    const respuesta = await registrarVentanilla();

    expect(respuesta.status).toBe(201);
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
  });

  it('#20 devuelve el cargo físico para impresión térmica a partir del CUT', async () => {
    const registro = await registrarVentanilla();
    expect(registro.status).toBe(201);
    const cut = registro.body.cut as string;
    expect(cut).toMatch(/^EXP-\d{4}-\d{6}$/);

    const respuesta = await request(app).get(`/api/v1/tramites/ventanilla/cargo/${cut}`);
    expect(respuesta.status).toBe(200);
    expect(respuesta.body.cut).toBe(cut);
    expect(respuesta.body.folios).toBe(5);
    expect(respuesta.body.ticketTermicoTexto).toContain(cut);
  });

  it('#20 responde 404 con un CUT bien formado pero inexistente', async () => {
    const respuesta = await request(app).get('/api/v1/tramites/ventanilla/cargo/EXP-2026-999999');
    expect(respuesta.status).toBe(404);
  });
});
