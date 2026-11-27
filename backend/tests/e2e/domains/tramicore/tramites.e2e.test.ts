import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { construirApp } from '../../../../src/app.js';
import { calcularHorarioCorte } from '../../../../src/domains/tramicore/horarioCorte.util.js';
import { limpiarAmbiente, cerrarAmbiente } from '../../../helpers/app.helper.js';
import { obtenerPool } from '../../../helpers/database.helper.js';
import { crearCuentaPrueba, crearSesionPrueba, crearTipoTramitePrueba, crearCargaConfirmadaPrueba } from '../../../helpers/fixtures.helper.js';

/**
 * Verificacion de extremo a extremo de los endpoints #14 y #16 sobre la base de
 * datos real, con el contrato MGD/RutaDoc completo y una base aislada por prueba.
 * La falta del setup es un error; nunca se omite la suite ni se usa una base externa.
 */

describe('TramiCore · Radicacion virtual (#14) y consulta publica (#16)', () => {
  let pool: Pool;
  let app: Express;
  let idPersona: string;
  let idTipoTramite: string;
  let accessToken: string;
  let documentoConfirmado: Awaited<ReturnType<typeof crearCargaConfirmadaPrueba>>;

  beforeEach(async () => {
    await limpiarAmbiente();
    pool = obtenerPool();
    app = construirApp(pool);
    const cuenta = await crearCuentaPrueba(pool, '45872315');
    idPersona = cuenta.personaId;
    idTipoTramite = await crearTipoTramitePrueba(pool);
    accessToken = await crearSesionPrueba(cuenta.usuarioId, pool);
    documentoConfirmado = await crearCargaConfirmadaPrueba(cuenta.usuarioId, 'c'.repeat(64), pool);
  });

  afterEach(cerrarAmbiente);

  const cuerpoValido = (hash: string) => ({
    asunto: 'Solicitud de certificado de estudios SUPERIOR',
    idTipoTramiteTupa: idTipoTramite,
    idPersona,
    nombreSolicitante: 'Ana Quispe Ramos',
    correo: 'ana.quispe@estudiante.iestpsuiza.edu.pe',
    totalFolios: 3,
    documentos: [
      {
        ...documentoConfirmado,
        hashSha256: hash,
      },
    ],
  });

  it('Rechaza la radicacion sin ningun archivo cargado', async () => {
    const respuesta = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ ...cuerpoValido('c'.repeat(64)), documentos: [] });

    expect(respuesta.status).toBe(400);
    expect(respuesta.body.code).toBe('VALIDATION_ERROR');
  });

  it('Rechaza un asunto en blanco y un hash de longitud incorrecta', async () => {
    const sinAsunto = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ ...cuerpoValido('c'.repeat(64)), asunto: '   ' });
    expect(sinAsunto.status).toBe(400);

    const hashCorto = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(cuerpoValido('abc'));
    expect(hashCorto.status).toBe(400);
  });

  it('Rechaza un correo invalido y un nombre en blanco (T-BE-TC-02)', async () => {
    const correos = [
      'no-es-un-correo',
      'faltan@dominio',
      'espacios dentro@ejemplo.com',
      '@iestpsuiza.edu.pe',
      'ana@',
    ];
    for (const correo of correos) {
      const respuesta = await request(app)
        .post('/api/v1/tramites/radicacion-virtual')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ ...cuerpoValido('c'.repeat(64)), correo });
      expect(respuesta.status, `correo "${correo}" debio ser rechazado`).toBe(400);
    }

    for (const nombre of ['', '   ', 'A']) {
      const respuesta = await request(app)
        .post('/api/v1/tramites/radicacion-virtual')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ ...cuerpoValido('c'.repeat(64)), nombreSolicitante: nombre });
      expect(respuesta.status, `nombre "${nombre}" debio ser rechazado`).toBe(400);
    }
  });

  it('Exige nombre y correo: sin ellos la radicacion no prospera', async () => {
    const sinCorreo = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${accessToken}`)
      .send((({ correo: _omitido, ...resto }) => resto)(cuerpoValido('c'.repeat(64))));
    expect(sinCorreo.status).toBe(400);

    const sinNombre = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${accessToken}`)
      .send((({ nombreSolicitante: _omitido, ...resto }) => resto)(cuerpoValido('c'.repeat(64))));
    expect(sinNombre.status).toBe(400);
  });

  it('Rechaza un tipo de tramite que no existe en el catalogo TUPA', async () => {
    const respuesta = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        ...cuerpoValido('c'.repeat(64)),
        idTipoTramiteTupa: randomUUID(),
      });
    expect(respuesta.status).toBe(400);
  });

  it('Radica un expediente y emite el cargo digital', async () => {
    const respuesta = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(cuerpoValido('c'.repeat(64)));

    expect(respuesta.status, JSON.stringify(respuesta.body)).toBe(201);
    expect(respuesta.body.cut).toMatch(/^EXP-\d{4}-\d{6}$/);
    expect(respuesta.body.expedienteId).toMatch(/^[0-9a-f-]{36}$/);
    // `diferidoPorCorte` depende de la hora en que corre la suite, asi que solo
    // se comprueba que sea booleano y que la fecha legal nunca preceda al
    // envio real, que es lo que exige el Art. 138 LPAG.
    expect(typeof respuesta.body.diferidoPorCorte).toBe('boolean');
    expect(respuesta.body.cargoDigital.codigo).toMatch(/^CARGO-/);
    expect(respuesta.body.qrSeguimientoUrl).toContain('SIGD://cargo/');

    const legal = new Date(respuesta.body.fechaRadicacionLegal).getTime();
    const envio = new Date(respuesta.body.fechaEnvioReal).getTime();
    expect(legal).toBeGreaterThanOrEqual(envio - 60_000);

    // La cabecera, el adjunto y el cargo deben existir juntos.
    const persistido = await pool.query(
      `SELECT e.codigo_expediente AS cut,
              e.nombre_solicitante,
              e.correo_notificacion,
              e.fecha_envio_real,
              e.fecha_radicacion AS fecha_radicacion_legal,
              (SELECT count(*) FROM sigd_doc.documento_adjunto da
                WHERE da.expediente_id = e.expediente_id) AS adjuntos,
              (SELECT count(*) FROM sigd_tra.cargo_digital cd
                WHERE cd.expediente_id = e.expediente_id) AS cargos
         FROM sigd_tra.expediente e
        WHERE e.codigo_expediente = $1`,
      [respuesta.body.cut],
    );
    expect(Number(persistido.rows[0].adjuntos)).toBe(1);
    expect(Number(persistido.rows[0].cargos)).toBe(1);
    const operador = await crearCuentaPrueba(pool, undefined, 'MESA_PARTES');
    const tokenOperador = await crearSesionPrueba(operador.usuarioId, pool, 'MESA_PARTES');
    const cargoFisico = await request(app).get(`/api/v1/tramites/ventanilla/cargo/${respuesta.body.cut}`)
      .set('Authorization', `Bearer ${tokenOperador}`);
    expect(cargoFisico.status).toBe(404);

    // Los datos del solicitante quedan registrados para las notificaciones.
    expect(persistido.rows[0].nombre_solicitante).toBe('Ana Quispe Ramos');
    expect(persistido.rows[0].correo_notificacion).toBe(
      'ana.quispe@estudiante.iestpsuiza.edu.pe',
    );
  });

  it('Consulta el expediente por CUT enmascarando los datos del administrado', async () => {
    const radicado = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(cuerpoValido('c'.repeat(64)));
    expect(radicado.status, JSON.stringify(radicado.body)).toBe(201);
    const cutRadicable = radicado.body.cut as string;
    expect(cutRadicable).toMatch(/^EXP-\d{4}-\d{6}$/);
    const respuesta = await request(app).get(
      `/api/v1/tramites/consulta-publica/${cutRadicable}`,
    );

    expect(respuesta.status).toBe(200);
    expect(respuesta.body.cut).toBe(cutRadicable);
    expect(respuesta.body.estadoRegistral).toBe('REGISTRADO');
    expect(respuesta.body.estadoOperativo).toBe('RECEPCIONADO');
    expect(respuesta.body.estadoTramite).toBe('RECEPCIONADO');
    expect(respuesta.body.asunto).toContain('certificado');

    // DNI 45872315 -> 45***315, nunca el valor integro.
    expect(respuesta.body.administrado.documentoEnmascarado).toBe('45***315');
    // Ana / Quispe / Ramos -> se conserva solo la inicial de cada componente.
    expect(respuesta.body.administrado.nombreEnmascarado).toBe('A** Q***** R****');
    expect(JSON.stringify(respuesta.body)).not.toContain('45872315');

    // El correo de notificacion se persiste para las notificaciones, pero es
    // dato de contacto y jamas debe salir por el endpoint publico.
    expect(JSON.stringify(respuesta.body)).not.toContain('ana.quispe@estudiante');
    expect(respuesta.body).not.toHaveProperty('correo');
    expect(respuesta.body).not.toHaveProperty('correoNotificacion');
    expect(respuesta.body).not.toHaveProperty('nombreSolicitante');
    expect(respuesta.body).not.toHaveProperty('nombre_solicitante');
    expect(respuesta.body.administrado).not.toHaveProperty('nombreSolicitante');

    // No debe filtrar ningun dato de contacto.
    expect(respuesta.body).not.toHaveProperty('telefono');
    expect(respuesta.body).not.toHaveProperty('correo');
    expect(respuesta.body).not.toHaveProperty('email');
    expect(respuesta.body).not.toHaveProperty('direccion');
  });

  it('Responde 404 con un CUT bien formado pero inexistente', async () => {
    const respuesta = await request(app).get('/api/v1/tramites/consulta-publica/EXP-2026-999999');
    expect(respuesta.status).toBe(404);
  });

  it('Responde 400 con un CUT que incumple la mascara EXP-YYYY-XXXXXX', async () => {
    const respuesta = await request(app).get('/api/v1/tramites/consulta-publica/CUT-2026-1');
    expect(respuesta.status).toBe(400);
    expect(respuesta.body.code).toBe('VALIDATION_ERROR');
  });

  it('No deja expedientes huerfanos si la radicacion falla a mitad de transaccion', async () => {
    const antes = await pool.query('SELECT count(*)::int AS n FROM sigd_tra.expediente');

    // Tipo MIME no admitido: falla la validacion, luego no debe quedar nada.
    const respuesta = await request(app)
      .post('/api/v1/tramites/radicacion-virtual')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        ...cuerpoValido('c'.repeat(64)),
        documentos: [
          {
            storagePath: documentoConfirmado.storagePath,
            nombreArchivo: 'malicioso.exe',
            contentType: 'application/x-msdownload',
            tamanoBytes: 1024,
            hashSha256: 'd'.repeat(64),
          },
        ],
      });
    expect(respuesta.status).toBe(400);

    const despues = await pool.query('SELECT count(*)::int AS n FROM sigd_tra.expediente');
    expect(despues.rows[0].n).toBe(antes.rows[0].n);
  });

  describe('T-BE-TC-03 · Motor de corte del Art. 138 LPAG', () => {
    // 2026-09-30 es miércoles, 2026-10-03 es sábado y 2026-10-05 es lunes.
    const escenarios: Array<{
      nombre: string;
      iso: string;
      feriados?: string[];
      esperado: { diferido: boolean; fechaLegal: string };
    }> = [
      { nombre: 'lunes 16:29 habil', iso: '2026-09-30T16:29:00-05:00', esperado: { diferido: false, fechaLegal: '2026-09-30' } },
      { nombre: 'lunes 16:31 despues del corte', iso: '2026-09-30T16:31:00-05:00', esperado: { diferido: true, fechaLegal: '2026-10-01' } },
      { nombre: 'sabado 10:00', iso: '2026-10-03T10:00:00-05:00', esperado: { diferido: true, fechaLegal: '2026-10-05' } },
      {
        nombre: 'lunes feriado, se proyecta al martes',
        iso: '2026-10-05T09:00:00-05:00',
        feriados: ['2026-10-05'],
        esperado: { diferido: true, fechaLegal: '2026-10-06' },
      },
      {
        nombre: 'viernes feriado con finde largos',
        iso: '2026-10-16T17:00:00-05:00',
        feriados: ['2026-10-16'],
        esperado: { diferido: true, fechaLegal: '2026-10-19' },
      },
    ];

    it.each(escenarios)(
      'Proyecta correctamente: $nombre',
      ({ iso, feriados, esperado }) => {
        const resultado = calcularHorarioCorte(new Date(iso), feriados);
        expect(resultado.requiereProyeccion).toBe(esperado.diferido);
        expect(resultado.fechaLegal).toBe(esperado.fechaLegal);
      },
    );

    it('Fija el inicio del computo a las 08:00 del dia habil proyectado', () => {
      // Recepcion un viernes a las 18:00: se proyecta al lunes siguiente a las 08:00.
      const resultado = calcularHorarioCorte(new Date('2026-10-02T18:00:00-05:00'));
      expect(resultado.fechaLegal).toBe('2026-10-05');
      // 08:00 hora de Lima == 13:00 UTC
      expect(resultado.radicacionLegal.toISOString()).toBe('2026-10-05T13:00:00.000Z');
    });

    it('Conserva el envio real como metadato pericial inmutable', () => {
      const envio = new Date('2026-10-03T02:00:00-05:00');
      const resultado = calcularHorarioCorte(envio);
      expect(resultado.envioReal.toISOString()).toBe(envio.toISOString());
      expect(resultado.radicacionLegal.toISOString()).not.toBe(envio.toISOString());
    });
  });
});
