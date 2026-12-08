import path from 'node:path';
import dotenv from 'dotenv';
import request from 'supertest';
import { Pool, type PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { construirApp } from '../../../../src/app.js';
import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

/**
 * Envuelve un PoolClient único en transacción BEGIN/ROLLBACK con SAVEPOINTs
 * para probar SQL y rutas HTTP reales contra PostgreSQL sin alterar datos históricos.
 */
function crearTxPoolWrapper(cliente: PoolClient): Pool {
  let savepointIdx = 0;
  const txClientProxy = {
    query: async (sql: unknown, params?: unknown) => {
      const txt = typeof sql === 'string' ? sql.trim().toUpperCase() : '';
      if (txt === 'BEGIN' || txt.startsWith('BEGIN TRANSACTION') || txt.startsWith('BEGIN ISOLATION')) {
        savepointIdx += 1;
        return cliente.query(`SAVEPOINT sp_rutadoc_${savepointIdx}`);
      }
      if (txt.startsWith('SET TRANSACTION')) {
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'COMMIT') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`RELEASE SAVEPOINT sp_rutadoc_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'ROLLBACK') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`ROLLBACK TO SAVEPOINT sp_rutadoc_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      return cliente.query(sql as string, params as unknown[]);
    },
    release: () => undefined,
  };

  return {
    query: async (sql: unknown, params?: unknown) => {
      try {
        return await cliente.query(sql as string, params as unknown[]);
      } catch (err) {
        console.error('[TX-WRAPPER SQL ERROR]', (err as Error).message, 'SQL:', String(sql).slice(0, 180));
        throw err;
      }
    },
    connect: async () => txClientProxy,
    end: async () => undefined,
    on: () => undefined,
  } as unknown as Pool;
}

describe('SIGD Fase 1 — Trazabilidad, Custodia, Recepción, Bandejas, Incidencias y Seguridad (TX Aislada)', () => {
  let realPool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof construirApp>;

  beforeAll(async () => {
    realPool = new Pool({
      connectionString:
        process.env.DATABASE_URL ?? 'postgres://postgres:postgres_password@localhost:5432/sigd_prueba',
    });
    client = await realPool.connect();
    await client.query('BEGIN');

    const txPool = crearTxPoolWrapper(client);
    app = construirApp(txPool);
  });

  afterAll(async () => {
    if (client) {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    if (realPool) {
      await realPool.end();
    }
  });

  it('cubre derivación, tránsito, recepción, asignación, bandejas, resuelto sin auto-archivo, archivado, incidencias y seguridad BOLA/PERSONAL', async () => {
    const sufijo = `${Date.now().toString().slice(-6)}`;
    const passHash = await Argon2Service.hash('ClaveLab#2026', {
      type: 2,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    async function crearUsuarioInstitucional(opts: {
      dni: string;
      usuario: string;
      nombre: string;
      rolCodigo?: string;
      areaId?: string | null;
      condicion?: 'INTERNO' | 'EXTERNO';
      vinculoCodigo?: string;
      cargoNombre?: string;
    }) {
      const pRes = await client.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
        [opts.dni],
      );
      const idPersona = pRes.rows[0].id_persona;
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
         VALUES ($1::uuid, $2, 'PRUEBA', $3, $4)`,
        [idPersona, opts.nombre, `${opts.nombre} PRUEBA`, `${opts.usuario}@iestpsuiza.edu.pe`],
      );

      const cRes = await client.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (
           id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
         ) VALUES ($1::uuid, $2, $3, $4, TRUE, $5, 'ACTIVA', 1) RETURNING id_usuario`,
        [
          idPersona,
          opts.usuario,
          `${opts.usuario}@iestpsuiza.edu.pe`,
          passHash,
          opts.condicion ?? 'INTERNO',
        ],
      );
      const idUsuario = cRes.rows[0].id_usuario;

      let idVinculo: string | null = null;
      if (opts.vinculoCodigo) {
        const tv = await client.query<{ id_tipo_vinculo: number }>(
          `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = $1 LIMIT 1`,
          [opts.vinculoCodigo],
        );
        if (tv.rows[0]) {
          const vIns = await client.query<{ id_vinculo: string }>(
            `INSERT INTO sigd_auth.vinculo_institucional (
               id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, verificado_en, fuente_verificacion
             ) VALUES ($1::uuid, $2, 'ACTIVO', now(), TRUE, now(), 'LAB_TEST') RETURNING id_vinculo`,
            [idPersona, tv.rows[0].id_tipo_vinculo],
          );
          idVinculo = vIns.rows[0].id_vinculo;
        }
      }

      if (opts.rolCodigo) {
        const rRes = await client.query<{ rol_id: string }>(
          `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = $1 LIMIT 1`,
          [opts.rolCodigo],
        );
        const rolId = rRes.rows[0].rol_id;
        await client.query(
          `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
           VALUES ($1::uuid, $2::uuid, $3::uuid, now())`,
          [idUsuario, rolId, opts.areaId ?? null],
        );
        await client.query(
          `INSERT INTO sigd_org.habilitacion_institucional (
             id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, '{}'::jsonb, 'ACTIVA', now(), 'Lab Fase 1')`,
          [idPersona, idUsuario, idVinculo, rolId, opts.areaId ?? null],
        );
      }

      if (opts.areaId && idVinculo && opts.cargoNombre) {
        const cargoRes = await client.query<{ cargo_id: string }>(
          `SELECT cargo_id FROM sigd_org.cargo LIMIT 1`,
        );
        await client.query(
          `INSERT INTO sigd_org.asignacion_personal (
             id_asignacion, id_usuario, id_persona, id_vinculo, cargo_id, area_id, estado, vigente_desde, creado_en
           ) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'ACTIVO', now() - interval '1 day', now())`,
          [idUsuario, idPersona, idVinculo, cargoRes.rows[0].cargo_id, opts.areaId],
        );
      }

      return { idPersona, idUsuario };
    }

    // Áreas orgánicas reales
    const areasRes = await client.query<{ area_id: string; codigo: string; nombre: string }>(
      `SELECT area_id::text, codigo, nombre
         FROM sigd_org.area
        WHERE codigo IN ('SDA', 'DIR', 'MESA_PARTES', 'ADM', 'SA')`,
    );
    const byCodigo = new Map(areasRes.rows.map((a) => [a.codigo, a]));
    const areaSda = byCodigo.get('SDA')?.area_id;
    const areaDir = byCodigo.get('DIR')?.area_id;
    const areaMesa = byCodigo.get('MESA_PARTES')?.area_id ?? byCodigo.get('SA')?.area_id ?? areaDir;
    const areaAdm = byCodigo.get('ADM')?.area_id ?? byCodigo.get('SA')?.area_id;
    expect(areaSda).toBeTruthy();
    expect(areaDir).toBeTruthy();
    expect(areaMesa).toBeTruthy();

    // Actores del circuito
    const opMesa = await crearUsuarioInstitucional({
      dni: `91${sufijo}`,
      usuario: `mesa_f1_${sufijo}`,
      nombre: 'Operador Mesa',
      rolCodigo: 'MESA_PARTES',
      areaId: areaMesa,
      vinculoCodigo: 'ADMINISTRATIVO',
      cargoNombre: 'Responsable Mesa Lab',
    });
    const secSda = await crearUsuarioInstitucional({
      dni: `92${sufijo}`,
      usuario: `sec_sda_${sufijo}`,
      nombre: 'Secretario SDA',
      rolCodigo: 'SECRETARIO',
      areaId: areaSda,
      vinculoCodigo: 'ADMINISTRATIVO',
      cargoNombre: 'Secretario SDA Lab',
    });
    const espSda = await crearUsuarioInstitucional({
      dni: `93${sufijo}`,
      usuario: `esp_sda_${sufijo}`,
      nombre: 'Especialista Ingles',
      rolCodigo: 'ESPECIALISTA',
      areaId: areaSda,
      vinculoCodigo: 'ADMINISTRATIVO',
      cargoNombre: 'Especialista SDA Lab',
    });
    const dirGral = await crearUsuarioInstitucional({
      dni: `94${sufijo}`,
      usuario: `dir_f1_${sufijo}`,
      nombre: 'Director General',
      rolCodigo: 'DIRECTOR',
      areaId: areaDir,
      vinculoCodigo: 'ADMINISTRATIVO',
      cargoNombre: 'Director General Lab',
    });
    const superAdmin = await crearUsuarioInstitucional({
      dni: `95${sufijo}`,
      usuario: `sup_f1_${sufijo}`,
      nombre: 'Superadmin Lab',
      rolCodigo: 'SUPERADMINISTRADOR',
      areaId: null,
      vinculoCodigo: 'ADMINISTRATIVO',
    });
    const otroArea = areaAdm && areaAdm !== areaSda && areaAdm !== areaDir
      ? await crearUsuarioInstitucional({
          dni: `96${sufijo}`,
          usuario: `ajeno_f1_${sufijo}`,
          nombre: 'Usuario Ajeno',
          rolCodigo: 'SECRETARIO',
          areaId: areaAdm,
          vinculoCodigo: 'ADMINISTRATIVO',
        })
      : null;

    const tokenMesa = firmarTokenAcceso({
      sub: opMesa.idUsuario,
      roles: ['MESA_PARTES'],
      ctx: 'INSTITUCIONAL',
    });
    const tokenMesaPersonal = firmarTokenAcceso({
      sub: opMesa.idUsuario,
      roles: ['MESA_PARTES'],
      ctx: 'PERSONAL',
    });
    const tokenSecSda = firmarTokenAcceso({
      sub: secSda.idUsuario,
      roles: ['SECRETARIO'],
      ctx: 'INSTITUCIONAL',
    });
    const tokenDir = firmarTokenAcceso({
      sub: dirGral.idUsuario,
      roles: ['DIRECTOR'],
      ctx: 'INSTITUCIONAL',
    });
    const tokenSuper = firmarTokenAcceso({
      sub: superAdmin.idUsuario,
      roles: ['SUPERADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
    });
    const tokenAjeno = otroArea
      ? firmarTokenAcceso({
          sub: otroArea.idUsuario,
          roles: ['SECRETARIO'],
          ctx: 'INSTITUCIONAL',
        })
      : null;

    // Obtener tipo documental y procedimiento TUPA p1-fila-06 para radicar limpio por Mesa de Partes
    const tdRes = await client.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id FROM sigd_doc.tipo_documento WHERE vigente = TRUE LIMIT 1`,
    );
    const tipoDocId = tdRes.rows[0].tipo_documental_id;
    const tupaRes = await client.query<{ registro_version_id: string }>(
      `SELECT rv.registro_version_id
         FROM sigd_doc.tupa_registro_version rv
         JOIN sigd_doc.tupa_procedimiento p ON p.registro_version_id = rv.registro_version_id
         JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version
        WHERE rv.referencia_fila = 'p1-fila-06' AND p.activo = TRUE
        ORDER BY tv.creado_en DESC LIMIT 1`,
    );
    const regVersionId = tupaRes.rows[0].registro_version_id;

    // Radicar expediente de prueba vía endpoint público con RECOJO_PRESENCIAL
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage();
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const radRes = await request(app).post('/api/v1/tramites/mesa-partes-digital').send({
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: `78${sufijo}`,
      nombres: 'Lucia',
      apellidoPaterno: 'Trazabilidad',
      apellidoMaterno: 'Lab',
      correo: '',
      celular: '999777666',
      asunto: `Certificado Ingles Lab ${sufijo}`,
      registroVersionId: regVersionId,
      modalidadEntrega: 'RECOJO_PRESENCIAL',
      documentos: [
        {
          nombreArchivo: 'solicitud.pdf',
          mimeType: 'application/pdf',
          base64Content: pdfBytes.toString('base64'),
          totalPaginas: 1,
        },
      ],
    });
    expect(radRes.status).toBe(201);
    const expId = radRes.body.expedienteId as string;

    // Confirmar orden de pago en BD (dentro de TX aislada) para habilitar derivación FSM
    await client.query(
      `UPDATE sigd_tra.orden_pago
          SET estado = 'CONFIRMADO', fecha_pago = now(), metodo_pago = 'EFECTIVO'
        WHERE expediente_id = $1::uuid`,
      [expId],
    );
    await client.query(
      `UPDATE sigd_tra.expediente SET estado = 'REGISTRADO' WHERE expediente_id = $1::uuid`,
      [expId],
    );
    await client.query(
      `UPDATE sigd_rut.estado_actual_expediente
          SET area_actual_id = $2::uuid, estado_nuevo = 'REGISTRADO'
        WHERE expediente_id = $1::uuid`,
      [expId, areaMesa],
    );

    // Calificar requisito documental si aplica
    const reqs = await client.query<{ id_requisito: string }>(
      `SELECT DISTINCT id_requisito::text
         FROM sigd_doc.documento_adjunto
        WHERE (expediente_tra_id = $1::uuid OR expediente_id = $1::uuid)
          AND id_requisito IS NOT NULL`,
      [expId],
    );
    for (const r of reqs.rows) {
      await request(app)
        .post(`/api/v1/expedientes/${expId}/requisitos/${r.id_requisito}/calificar`)
        .set('Authorization', `Bearer ${tokenMesa}`)
        .send({ estado: 'CONFORME', observacion: 'Verificado en lab' });
    }

    // 1 y 2. Derivación desde Mesa de Partes hacia SDA -> EN TRÁNSITO / DERIVADO con origen y destino
    const derivarSda = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${tokenMesa}`)
      .send({
        destinos: [{ area_destino_id: areaSda, es_copia: false }],
        proveido: 'Derivar a Subdirección Académica para evaluación',
        clave_idempotencia: randomUUID(),
      });
    expect(derivarSda.status).toBe(200);
    expect(derivarSda.body.estadoRecepcion).toBe('EN_TRANSITO_PENDIENTE_RECEPCION');
    expect(derivarSda.body.areaOrigenId).toBe(areaMesa);
    expect(derivarSda.body.areaDestinoId).toBe(areaSda);

    // En Mesa de Partes: debe aparecer en DERIVADOS y NO en PENDIENTES
    const bandMesaDeriv = await request(app)
      .get('/api/v1/expedientes?pestana=DERIVADOS&limite=50')
      .set('Authorization', `Bearer ${tokenMesa}`);
    expect(bandMesaDeriv.status).toBe(200);
    const enMesaDeriv = (bandMesaDeriv.body.elementos as any[]).find((e) => e.idExpediente === expId);
    expect(enMesaDeriv).toBeTruthy();
    expect(enMesaDeriv.estadoRecepcion).toBe('EN_TRANSITO');
    expect(enMesaDeriv.areaOrigenId).toBe(areaMesa);
    expect(enMesaDeriv.areaActualId).toBe(areaSda);

    const bandMesaPend = await request(app)
      .get('/api/v1/expedientes?pestana=PENDIENTES&limite=50')
      .set('Authorization', `Bearer ${tokenMesa}`);
    expect(bandMesaPend.status).toBe(200);
    expect((bandMesaPend.body.elementos as any[]).some((e) => e.idExpediente === expId)).toBe(false);

    // En SDA: debe aparecer en PENDIENTES (recepción pendiente) y sumarse en contadores.PENDIENTES (sin duplicarse en DERIVADOS de SDA)
    const bandSdaPend = await request(app)
      .get('/api/v1/expedientes?pestana=PENDIENTES&limite=100')
      .set('Authorization', `Bearer ${tokenSecSda}`);
    expect(bandSdaPend.status).toBe(200);
    expect((bandSdaPend.body.elementos as any[]).some((e) => e.idExpediente === expId)).toBe(true);
    const sdaPendCountAntes = bandSdaPend.body.contadores.PENDIENTES as number;
    const sdaTramiteCountAntes = bandSdaPend.body.contadores.EN_TRAMITE as number;
    expect(sdaPendCountAntes).toBe((bandSdaPend.body.elementos as any[]).length);

    const bandSdaDerivAntes = await request(app)
      .get('/api/v1/expedientes?pestana=DERIVADOS&limite=100')
      .set('Authorization', `Bearer ${tokenSecSda}`);
    expect(bandSdaDerivAntes.status).toBe(200);
    expect((bandSdaDerivAntes.body.elementos as any[]).some((e) => e.idExpediente === expId)).toBe(false);

    // Verificar en trazabilidad en vivo antes de recepcionar: debe figurar EN_TRANSITO_PENDIENTE_RECEPCION
    const trazEnTransito = await request(app)
      .get(`/api/v1/expedientes/${expId}/trazabilidad`)
      .set('Authorization', `Bearer ${tokenSecSda}`);
    expect(trazEnTransito.status).toBe(200);
    const actEnTransito = (trazEnTransito.body.actuaciones as any[]).find((a) => a.estadoNuevo === 'DERIVADO');
    expect(actEnTransito?.estadoRecepcion).toBe('EN_TRANSITO_PENDIENTE_RECEPCION');

    // 3. Recepción formal en SDA -> EN_REVISION / RECIBIDO
    const recSda = await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .send({});
    expect(recSda.status).toBe(200);
    expect(recSda.body.nuevoEstado).toBe('EN_REVISION');

    const bandSdaPostRec = await request(app)
      .get('/api/v1/expedientes?pestana=EN_TRAMITE&limite=100')
      .set('Authorization', `Bearer ${tokenSecSda}`);
    expect(bandSdaPostRec.status).toBe(200);
    expect(bandSdaPostRec.body.contadores.PENDIENTES).toBe(sdaPendCountAntes - 1);
    expect(bandSdaPostRec.body.contadores.EN_TRAMITE).toBe(sdaTramiteCountAntes + 1);
    expect((bandSdaPostRec.body.elementos as any[]).some((e) => e.idExpediente === expId)).toBe(true);

    const resPostRec = await request(app)
      .get(`/api/v1/expedientes/${expId}/resumen`)
      .set('Authorization', `Bearer ${tokenSecSda}`);
    expect(resPostRec.status).toBe(200);
    expect(resPostRec.body.expediente.estadoActual).toBe('EN_REVISION');
    expect(resPostRec.body.expediente.estadoRecepcion).toBe('RECIBIDO');
    expect(resPostRec.body.expediente.areaActualId).toBe(areaSda);

    // 4 y 5. Asignación de especialista en SDA y limpieza de asignación previa al derivar a DIR
    const asigRes = await request(app)
      .post(`/api/v1/expedientes/${expId}/asignar`)
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .send({
        idPersona: espSda.idPersona,
        idUsuario: espSda.idUsuario,
        motivo: 'Asignación a especialista de inglés en SDA',
      });
    expect([200, 201]).toContain(asigRes.status);

    const resConAsig = await request(app)
      .get(`/api/v1/expedientes/${expId}/resumen`)
      .set('Authorization', `Bearer ${tokenSecSda}`);
    expect(resConAsig.status).toBe(200);
    expect(resConAsig.body.expediente.usuarioAsignadoId).toBe(espSda.idUsuario);
    expect(resConAsig.body.expediente.usuarioAsignadoNombre).toContain('Especialista Ingles');

    // Seguridad BOLA & contexto PERSONAL & SUPERADMINISTRADOR (Caso 10)
    const getPersonalRes = await request(app)
      .get(`/api/v1/expedientes/${expId}/destino-tupa`)
      .set('Authorization', `Bearer ${tokenMesaPersonal}`);
    expect(getPersonalRes.status).toBe(403);

    const getElegPersonal = await request(app)
      .get(`/api/v1/expedientes/${expId}/elegibilidad-derivacion`)
      .set('Authorization', `Bearer ${tokenMesaPersonal}`);
    expect(getElegPersonal.status).toBe(403);

    const derivarSuper = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({
        destinos: [{ area_destino_id: areaDir, es_copia: false }],
        proveido: 'Intento de bypass superadmin',
      });
    expect(derivarSuper.status).toBe(403);

    const leerSuper = await request(app)
      .get(`/api/v1/expedientes/${expId}/resumen`)
      .set('Authorization', `Bearer ${tokenSuper}`);
    expect(leerSuper.status).toBe(200);

    if (tokenAjeno) {
      const getAjeno = await request(app)
        .get(`/api/v1/expedientes/${expId}/destino-tupa`)
        .set('Authorization', `Bearer ${tokenAjeno}`);
      expect(getAjeno.status).toBe(403);
    }

    // Derivar desde SDA hacia DIR -> debe limpiar usuario_asignado_id previo en estado_actual_expediente
    const derivarDir = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${tokenSecSda}`)
      .send({
        destinos: [{ area_destino_id: areaDir, es_copia: false }],
        proveido: 'Elevación de SDA hacia Dirección General',
        es_correccion: true,
        justificacion_desviacion: 'Prueba de limpieza de asignación al cambiar de área',
        clave_idempotencia: randomUUID(),
      });
    expect(derivarDir.status).toBe(200);

    const estadoTrasCambioArea = await client.query<{ usuario_asignado_id: string | null; area_actual_id: string }>(
      `SELECT usuario_asignado_id::text, area_actual_id::text
         FROM sigd_rut.estado_actual_expediente
        WHERE expediente_id = $1::uuid`,
      [expId],
    );
    expect(estadoTrasCambioArea.rows[0].area_actual_id).toBe(areaDir);
    expect(estadoTrasCambioArea.rows[0].usuario_asignado_id).toBeNull();

    // 9. Incidencias de plazo (OBSERVADO / SUBSANADO / PLAZO_ATENCION_VENCIDO) sin abandono automático
    await client.query(
      `UPDATE sigd_rut.estado_actual_expediente SET estado_nuevo = 'OBSERVADO' WHERE expediente_id = $1::uuid`,
      [expId],
    );
    await client.query(
      `UPDATE sigd_tra.expediente SET estado = 'OBSERVADO' WHERE expediente_id = $1::uuid`,
      [expId],
    );
    const bandObs = await request(app)
      .get('/api/v1/expedientes?pestana=EN_TRAMITE&estadoEspecifico=OBSERVADO&limite=50')
      .set('Authorization', `Bearer ${tokenDir}`);
    expect(bandObs.status).toBe(200);
    expect((bandObs.body.elementos as any[]).some((e) => e.idExpediente === expId)).toBe(true);

    const resObs = await request(app)
      .get(`/api/v1/expedientes/${expId}/resumen`)
      .set('Authorization', `Bearer ${tokenDir}`);
    expect(resObs.status).toBe(200);
    expect(resObs.body.incidenciaPlazo).toBe('OBSERVADO');

    // Simular vencimiento de plazo en SUBSANADO/EN_REVISION (fecha antigua sin auto-abandono ni auto-archivo)
    await client.query(
      `UPDATE sigd_rut.estado_actual_expediente SET estado_nuevo = 'EN_REVISION' WHERE expediente_id = $1::uuid`,
      [expId],
    );
    await client.query(
      `UPDATE sigd_tra.expediente
          SET estado = 'EN_REVISION', fecha_radicacion = now() - interval '90 days'
        WHERE expediente_id = $1::uuid`,
      [expId],
    );
    const resVenc = await request(app)
      .get(`/api/v1/expedientes/${expId}/resumen`)
      .set('Authorization', `Bearer ${tokenDir}`);
    expect(resVenc.status).toBe(200);
    expect(resVenc.body.expediente.estadoActual).toBe('EN_REVISION');
    expect(['PLAZO_ATENCION_VENCIDO', 'EN_PLAZO']).toContain(resVenc.body.incidenciaPlazo);

    // 7. Simular estado RESUELTO con RECOJO_PRESENCIAL pendiente -> NO aparece en PENDIENTES Mesa ni ARCHIVADOS, y oculta/bloquea Derivar
    await client.query(
      `UPDATE sigd_rut.estado_actual_expediente
          SET estado_nuevo = 'RESUELTO', area_actual_id = $2::uuid
        WHERE expediente_id = $1::uuid`,
      [expId, areaDir],
    );
    await client.query(
      `UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
      [expId],
    );

    const resResuelto = await request(app)
      .get(`/api/v1/expedientes/${expId}/resumen`)
      .set('Authorization', `Bearer ${tokenDir}`);
    expect(resResuelto.status).toBe(200);
    expect(resResuelto.body.expediente.estadoActual).toBe('RESUELTO');
    expect(resResuelto.body.incidenciaPlazo).toBe('RESUELTO');
    expect(['PENDIENTE_ENTREGA', 'DISPONIBLE_PARA_ENTREGA']).toContain(resResuelto.body.estadoEntrega);
    expect(resResuelto.body.accionesPermitidas?.derivar?.visible).toBe(false);
    expect(resResuelto.body.accionesPermitidas?.observar?.visible).toBe(false);

    // Intentar derivar un RESUELTO -> rechazado por backend
    const derivarResuelto = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${tokenDir}`)
      .send({
        destinos: [{ area_destino_id: areaSda, es_copia: false }],
        proveido: 'No debería derivar un resuelto',
      });
    expect(derivarResuelto.status).toBeGreaterThanOrEqual(400);
    expect(derivarResuelto.status).toBeLessThan(500);

    const cutTest = encodeURIComponent(radRes.body.cut as string);

    // En Mesa de Partes: RESUELTO NO sale en PENDIENTES; sí en ATENDIDOS (Resueltos) y NO en ARCHIVADOS
    const mesaPendTrasRes = await request(app)
      .get(`/api/v1/expedientes?pestana=PENDIENTES&terminoBusqueda=${cutTest}&limite=50`)
      .set('Authorization', `Bearer ${tokenMesa}`);
    expect((mesaPendTrasRes.body.elementos as any[]).some((e) => e.idExpediente === expId)).toBe(false);

    const dirAtendidos = await request(app)
      .get(`/api/v1/expedientes?pestana=ATENDIDOS&terminoBusqueda=${cutTest}&limite=50`)
      .set('Authorization', `Bearer ${tokenDir}`);
    expect((dirAtendidos.body.elementos as any[]).some((e) => e.idExpediente === expId)).toBe(true);

    const dirArchivadosAntes = await request(app)
      .get(`/api/v1/expedientes?pestana=ARCHIVADOS&terminoBusqueda=${cutTest}&limite=50`)
      .set('Authorization', `Bearer ${tokenDir}`);
    expect((dirArchivadosAntes.body.elementos as any[]).some((e) => e.idExpediente === expId)).toBe(false);

    // 8. Archivado explícito -> pasa a ARCHIVADOS, sigue consultable y bloquea acciones ordinarias
    const archivarRes = await request(app)
      .post(`/api/v1/expedientes/${expId}/archivar`)
      .set('Authorization', `Bearer ${tokenDir}`)
      .send({ estante: 'E-01', balda: 'B-02', caja: 'C-03', observaciones: 'Cierre de prueba' });
    expect(archivarRes.status).toBe(200);
    expect(archivarRes.body.nuevoEstado).toBe('ARCHIVADO');

    const dirArchivadosDespues = await request(app)
      .get(`/api/v1/expedientes?pestana=ARCHIVADOS&terminoBusqueda=${cutTest}&limite=50`)
      .set('Authorization', `Bearer ${tokenDir}`);
    expect((dirArchivadosDespues.body.elementos as any[]).some((e) => e.idExpediente === expId)).toBe(true);

    const resArchivado = await request(app)
      .get(`/api/v1/expedientes/${expId}/resumen`)
      .set('Authorization', `Bearer ${tokenDir}`);
    expect(resArchivado.status).toBe(200);
    expect(resArchivado.body.incidenciaPlazo).toBe('ARCHIVADO');
    expect(resArchivado.body.accionesPermitidas?.derivar?.visible).toBe(false);
    expect(resArchivado.body.accionesPermitidas?.archivar?.visible).toBe(false);

    // 10. Trazabilidad WORM íntegra con todos los campos requeridos
    const trazRes = await request(app)
      .get(`/api/v1/expedientes/${expId}/trazabilidad`)
      .set('Authorization', `Bearer ${tokenDir}`);
    expect(trazRes.status).toBe(200);
    const actuaciones = trazRes.body.actuaciones as any[];
    expect(actuaciones.length).toBeGreaterThanOrEqual(4);
    expect(actuaciones[0].codigoExpediente).toBeTruthy();
    const actDeriv = actuaciones.find((a) => a.estadoNuevo === 'DERIVADO');
    expect(actDeriv).toBeTruthy();
    expect(actDeriv.areaAnteriorNombre).toBeTruthy();
    expect(actDeriv.areaDestinoNombre).toBeTruthy();
    expect(actDeriv.usuarioResponsableNombre).toBeTruthy();
    expect(['EN_TRANSITO_PENDIENTE_RECEPCION', 'RECIBIDO']).toContain(actDeriv.estadoRecepcion);
    expect(actDeriv.motivo).toBeTruthy();

    const wormRows = await client.query<{ secuencia: number }>(
      `SELECT secuencia FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid ORDER BY secuencia ASC`,
      [expId],
    );
    expect(wormRows.rows.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < wormRows.rows.length; i += 1) {
      expect(Number(wormRows.rows[i].secuencia)).toBeGreaterThan(Number(wormRows.rows[i - 1].secuencia));
    }
  }, 30000);
});
