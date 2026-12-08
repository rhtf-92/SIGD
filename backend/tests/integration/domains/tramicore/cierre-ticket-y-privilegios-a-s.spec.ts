import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import request from 'supertest';
import { Pool, type PoolClient } from 'pg';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { construirApp } from '../../../../src/app.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

/**
 * Envuelve un PoolClient único en transacción BEGIN/ROLLBACK para que supertest(app)
 * ejecute SQL real contra PostgreSQL 18 sin dejar ningún residuo ni tocar datos históricos.
 */
function crearTxPoolWrapper(cliente: PoolClient): Pool {
  let savepointIdx = 0;
  const txClientProxy = {
    query: async (sql: any, params?: any) => {
      const txt = typeof sql === 'string' ? sql.trim().toUpperCase() : '';
      if (txt === 'BEGIN' || txt === 'BEGIN TRANSACTION') {
        savepointIdx += 1;
        return cliente.query(`SAVEPOINT sp_tx_${savepointIdx}`);
      }
      if (txt === 'COMMIT') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`RELEASE SAVEPOINT sp_tx_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'ROLLBACK') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`ROLLBACK TO SAVEPOINT sp_tx_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      return cliente.query(sql, params);
    },
    release: () => undefined,
  };

  return {
    query: (sql: any, params?: any) => cliente.query(sql, params),
    connect: async () => txClientProxy,
    end: async () => undefined,
    on: () => undefined,
  } as unknown as Pool;
}

describe('Fase 7 (A–S) — Ticket Presencial, Identidad, Habilitaciones, Jerarquía y Revocación JWT', () => {
  let realPool: Pool;
  let client: PoolClient;
  let app: ReturnType<typeof construirApp>;
  let s3Client: S3Client;
  const s3KeysCleanup: string[] = [];

  beforeAll(async () => {
    realPool = new Pool({
      connectionString:
        process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/sigd_prueba',
    });
    client = await realPool.connect();
    await client.query('BEGIN');

    const s3Cfg = obtenerConfiguracionS3();
    s3Client = new S3Client({
      region: s3Cfg.region,
      endpoint: s3Cfg.endpoint,
      credentials: { accessKeyId: s3Cfg.accessKey, secretAccessKey: s3Cfg.secretKey },
      forcePathStyle: true,
    });

    const txPool = crearTxPoolWrapper(client);
    app = construirApp(txPool, { s3Client });
  });

  afterAll(async () => {
    if (client) {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    const s3Cfg = obtenerConfiguracionS3();
    for (const key of s3KeysCleanup) {
      await s3Client.send(new DeleteObjectCommand({ Bucket: s3Cfg.bucket, Key: key })).catch(() => undefined);
    }
    if (realPool) await realPool.end();
  });

  it('valida de extremo a extremo los escenarios obligatorios A hasta S contra PostgreSQL + MinIO reales', async () => {
    const sufijo = Date.now().toString().slice(-6);
    const passHash = await Argon2Service.hash('ClaveLab#2026', {
      type: 2,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    // Helper para crear personas/cuentas de laboratorio dentro de la transacción
    async function crearUsuarioLab(opts: {
      dni: string;
      usuario: string;
      correo: string;
      nombre: string;
      condicion: 'EXTERNO' | 'INTERNO';
      vinculoCodigo?: string;
      rolCodigo?: string;
      areaId?: string | null;
      ambitoDelegado?: Record<string, unknown>;
      conHabilitacion?: boolean;
    }) {
      const pRes = await client.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
        [opts.dni],
      );
      const idPersona = pRes.rows[0].id_persona;
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
         VALUES ($1::uuid, $2, 'LAB', $3, $4)`,
        [idPersona, opts.nombre, `${opts.nombre} LAB`, opts.correo],
      );
      const cRes = await client.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (
           id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
         ) VALUES ($1::uuid, $2, $3, $4, TRUE, $5, 'ACTIVA', 1) RETURNING id_usuario`,
        [idPersona, opts.usuario, opts.correo, passHash, opts.condicion],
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

      if (opts.conHabilitacion && opts.rolCodigo) {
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
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::jsonb, 'ACTIVA', now(), 'Lab inicial')`,
          [idPersona, idUsuario, idVinculo, rolId, opts.areaId ?? null, JSON.stringify(opts.ambitoDelegado ?? {})],
        );
      }
      return { idPersona, idUsuario, idVinculo, dni: opts.dni, usuario: opts.usuario };
    }

    const areaSda = await client.query<{ area_id: string }>(
      `SELECT area_id FROM sigd_org.area WHERE codigo = 'SDA' LIMIT 1`,
    );
    const areaIdSda = areaSda.rows[0]?.area_id ?? null;

    // Actores K, J, B, C, D, E, H, I
    const superAdmin = await crearUsuarioLab({
      dni: `81${sufijo}`,
      usuario: `super_lab_${sufijo}`,
      correo: `super_${sufijo}@iestpsuiza.edu.pe`,
      nombre: 'Super Lab',
      condicion: 'INTERNO',
      vinculoCodigo: 'ADMINISTRATIVO',
      rolCodigo: 'SUPERADMINISTRADOR',
      conHabilitacion: true,
    });
    const adminLimitado = await crearUsuarioLab({
      dni: `82${sufijo}`,
      usuario: `admin_lim_${sufijo}`,
      correo: `admin_lim_${sufijo}@iestpsuiza.edu.pe`,
      nombre: 'Admin Limitado',
      condicion: 'INTERNO',
      vinculoCodigo: 'ADMINISTRATIVO',
      rolCodigo: 'ADMINISTRADOR',
      ambitoDelegado: { rolesPermitidos: ['MESA_PARTES', 'ESPECIALISTA'] },
      conHabilitacion: true,
    });
    const ciuRegistrado = await crearUsuarioLab({
      dni: `83${sufijo}`,
      usuario: `ciu_lab_${sufijo}`,
      correo: `ciu_${sufijo}@gmail.com`,
      nombre: 'Ciudadano Lab',
      condicion: 'EXTERNO',
      vinculoCodigo: 'EXTERNO',
      conHabilitacion: false,
    });
    const postulante = await crearUsuarioLab({
      dni: `84${sufijo}`,
      usuario: `post_lab_${sufijo}`,
      correo: `post_${sufijo}@gmail.com`,
      nombre: 'Postulante Lab',
      condicion: 'EXTERNO',
      vinculoCodigo: 'POSTULANTE',
      conHabilitacion: false,
    });
    const estudiante = await crearUsuarioLab({
      dni: `85${sufijo}`,
      usuario: `est_lab_${sufijo}`,
      correo: `est_${sufijo}@iestpsuiza.edu.pe`,
      nombre: 'Estudiante Lab',
      condicion: 'INTERNO',
      vinculoCodigo: 'ESTUDIANTE_ACTIVO',
      conHabilitacion: false,
    });
    const egresado = await crearUsuarioLab({
      dni: `86${sufijo}`,
      usuario: `egr_lab_${sufijo}`,
      correo: `egr_${sufijo}@gmail.com`,
      nombre: 'Egresado Lab',
      condicion: 'INTERNO',
      vinculoCodigo: 'EGRESADO',
      conHabilitacion: false,
    });
    const docenteSinCargo = await crearUsuarioLab({
      dni: `87${sufijo}`,
      usuario: `doc_lab_${sufijo}`,
      correo: `doc_${sufijo}@iestpsuiza.edu.pe`,
      nombre: 'Docente Lab',
      condicion: 'INTERNO',
      vinculoCodigo: 'DOCENTE',
      conHabilitacion: false,
    });
    const funcDual = await crearUsuarioLab({
      dni: `88${sufijo}`,
      usuario: `dual_lab_${sufijo}`,
      correo: `dual_${sufijo}@iestpsuiza.edu.pe`,
      nombre: 'Funcionario Dual',
      condicion: 'INTERNO',
      vinculoCodigo: 'ADMINISTRATIVO',
      rolCodigo: 'ESPECIALISTA',
      areaId: areaIdSda,
      conHabilitacion: true,
    });

    async function login(identificador: string, contexto?: 'PERSONAL' | 'INSTITUCIONAL') {
      return request(app)
        .post('/api/v1/auth/login')
        .send({ identificador, password: 'ClaveLab#2026', ...(contexto ? { contexto } : {}) });
    }

    const logSuper = await login(superAdmin.usuario);
    expect(logSuper.status).toBe(200);
    const tokenSuper = logSuper.body.accessToken as string;

    const logAdminLim = await login(adminLimitado.usuario);
    expect(logAdminLim.status).toBe(200);
    const tokenAdminLim = logAdminLim.body.accessToken as string;

    // A. Ciudadano externo sin cuenta radica con RECOJO_PRESENCIAL SIN correo electrónico
    const tupaRes = await client.query<{ registro_version_id: string }>(
      `SELECT rv.registro_version_id
         FROM sigd_doc.tupa_registro_version rv
         JOIN sigd_doc.tupa_procedimiento p ON p.registro_version_id = rv.registro_version_id
         JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version
        WHERE rv.referencia_fila = 'p1-fila-06'
          AND p.activo = TRUE
        ORDER BY tv.creado_en DESC
        LIMIT 1`,
    );
    const registroVersionId = tupaRes.rows[0].registro_version_id;
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage();
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const dniSinCuenta = `79${sufijo}`;
    const radSinCorreo = await request(app).post('/api/v1/tramites/mesa-partes-digital').send({
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: dniSinCuenta,
      nombres: 'Pedro',
      apellidoPaterno: 'SinCorreo',
      apellidoMaterno: 'Lab',
      correo: '',
      celular: '999888777',
      asunto: 'Solicitud de certificado de inglés para recojo presencial sin correo',
      registroVersionId,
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
    expect(radSinCorreo.status).toBe(201);
    expect(radSinCorreo.body.modalidadEntrega).toBe('RECOJO_PRESENCIAL');
    const expSinCorreoId = radSinCorreo.body.expedienteId as string;
    const cutSinCorreo = radSinCorreo.body.cut as string;

    // A + S: Externo sin token bloqueado en rutas internas
    const extSinToken = await request(app).get('/api/v1/tramites/recojo-presencial/tickets');
    expect(extSinToken.status).toBe(401);

    // B, C, D, E, H, S: Externos, Postulante, Estudiante, Egresado sin cargo y Docente sin cargo solo PERSONAL
    for (const actor of [ciuRegistrado, postulante, estudiante, egresado, docenteSinCargo]) {
      const l = await login(actor.usuario);
      expect(l.status).toBe(200);
      expect(l.body.contextoActivo).toBe('PERSONAL');
      expect(l.body.usuario.rol).toBe('CIUDADANO');

      // Intento pedir contexto INSTITUCIONAL -> 403
      const lInst = await login(actor.usuario, 'INSTITUCIONAL');
      expect(lInst.status).toBe(403);

      // Intento entrar a bandeja administrativa o entregas presenciales -> 403
      const rAdmin = await request(app)
        .get('/api/v1/admin/usuarios')
        .set('Authorization', `Bearer ${l.body.accessToken}`);
      expect(rAdmin.status).toBe(403);

      const rTickets = await request(app)
        .get('/api/v1/tramites/recojo-presencial/tickets')
        .set('Authorization', `Bearer ${l.body.accessToken}`);
      expect(rTickets.status).toBe(403);
    }

    // I. Funcionario dual: cambia PERSONAL <-> INSTITUCIONAL
    const lDual = await login(funcDual.usuario);
    expect(lDual.status).toBe(200);
    expect(lDual.body.contextoActivo).toBe('INSTITUCIONAL');
    const swPers = await request(app)
      .post('/api/v1/auth/contexto')
      .set('Authorization', `Bearer ${lDual.body.accessToken}`)
      .send({ contexto: 'PERSONAL' });
    expect(swPers.status).toBe(200);
    expect(swPers.body.contextoActivo).toBe('PERSONAL');
    expect(swPers.body.usuario.rol).toBe('CIUDADANO');
    expect(swPers.body.usuario.permisos).toEqual([]);

    // L. Intento de escalada de privilegios por ADMINISTRADOR limitado
    // 1) Buscar persona egresada antes de habilitar (evita duplicados)
    const busqEgr = await request(app)
      .get(`/api/v1/admin/usuarios/buscar-persona?documento=${egresado.dni}`)
      .set('Authorization', `Bearer ${tokenAdminLim}`);
    expect(busqEgr.status).toBe(200);
    expect(busqEgr.body.encontrada).toBe(true);
    expect(busqEgr.body.vinculos[0]?.codigo).toBe('EGRESADO');

    // 2) J intenta asignarle TESORERIA (fuera de su ámbito delegado) o SUPERADMINISTRADOR -> 403 + auditoría
    const rEscRole = await request(app)
      .post(`/api/v1/admin/usuarios/${egresado.idUsuario}/habilitaciones`)
      .set('Authorization', `Bearer ${tokenAdminLim}`)
      .send({ rolId: 'SUPERADMINISTRADOR', motivo: 'Intento escalada prueba L' });
    expect(rEscRole.status).toBe(403);

    const rFueraAmbito = await request(app)
      .post(`/api/v1/admin/usuarios/${egresado.idUsuario}/habilitaciones`)
      .set('Authorization', `Bearer ${tokenAdminLim}`)
      .send({ rolId: 'TESORERIA', motivo: 'Intento rol fuera de ámbito delegado' });
    expect(rFueraAmbito.status).toBe(403);

    // 3) J intenta suspender a SUPERADMINISTRADOR -> 403
    const rSuspSuper = await request(app)
      .patch(`/api/v1/admin/usuarios/${superAdmin.idUsuario}/estado-cuenta`)
      .set('Authorization', `Bearer ${tokenAdminLim}`)
      .send({ accion: 'SUSPENDER', motivo: 'Intento no autorizado sobre superadmin' });
    expect(rSuspSuper.status).toBe(403);

    // K. SUPERADMINISTRADOR consulta auditoría global y verifica el intento bloqueado
    const audGlobal = await request(app)
      .get('/api/v1/admin/autorizaciones/auditoria')
      .set('Authorization', `Bearer ${tokenSuper}`);
    expect(audGlobal.status).toBe(200);
    expect(
      audGlobal.body.registros.some((r: any) => r.accion === 'INTENTO_ESCALADA_BLOQUEADO'),
    ).toBe(true);

    // F. Egresado habilitado temporalmente como MESA_PARTES (dentro del ámbito de adminLimitado)
    const rHabEgr = await request(app)
      .post(`/api/v1/admin/usuarios/${egresado.idUsuario}/habilitaciones`)
      .set('Authorization', `Bearer ${tokenAdminLim}`)
      .send({
        rolId: 'MESA_PARTES',
        areaId: areaIdSda,
        idVinculoOrigen: egresado.idVinculo,
        motivo: 'Apoyo temporal de egresado en Mesa de Partes 2026',
      });
    expect(rHabEgr.status).toBe(201);
    const habilitacionEgrId = rHabEgr.body.habilitaciones[0].habilitacionId as string;

    const lEgrMesa = await login(egresado.usuario, 'INSTITUCIONAL');
    expect(lEgrMesa.status).toBe(200);
    expect(lEgrMesa.body.usuario.rol).toBe('MESA_PARTES');
    expect(lEgrMesa.body.usuario.vinculos.some((v: any) => v.codigo === 'EGRESADO')).toBe(true);
    const jwtEgrPrevio = lEgrMesa.body.accessToken as string;

    // Egresado crea también un expediente personal en contexto PERSONAL antes de ser revocado
    const swEgrPers = await request(app)
      .post('/api/v1/auth/contexto')
      .set('Authorization', `Bearer ${jwtEgrPrevio}`)
      .send({ contexto: 'PERSONAL' });
    expect(swEgrPers.status).toBe(200);
    const radEgrPers = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${swEgrPers.body.accessToken}`)
      .set('x-contexto-operacion', 'PERSONAL')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: egresado.dni,
        nombres: 'Egresado',
        apellidoPaterno: 'Lab',
        apellidoMaterno: 'Test',
        correo: `egr_${sufijo}@gmail.com`,
        celular: '999777666',
        asunto: 'Solicitud personal propia de egresado',
        registroVersionId,
        modalidadEntrega: 'RECOJO_PRESENCIAL',
        documentos: [
          {
            nombreArchivo: 'peticion.pdf',
            mimeType: 'application/pdf',
            base64Content: pdfBytes.toString('base64'),
            totalPaginas: 1,
          },
        ],
      });
    expect(radEgrPers.status).toBe(201);

    // Re-login institucional para obtener token antes de revocar
    const lEgrAntesRevocar = await login(egresado.usuario, 'INSTITUCIONAL');
    const tokenAnteriorARevocacion = lEgrAntesRevocar.body.accessToken as string;

    // M + G. Ticket antes de resolución disponible -> 409 DOCUMENTO_NO_ENTREGABLE (Req 3 & 12)
    const ticketPrematuro = await request(app)
      .get(`/api/v1/tramites/expedientes/${expSinCorreoId}/ticket-recojo`)
      .set('Authorization', `Bearer ${tokenAnteriorARevocacion}`);
    expect(ticketPrematuro.status).toBe(409);
    expect(ticketPrematuro.body.code).toBe('DOCUMENTO_NO_ENTREGABLE');

    // Emitir resolución + firma + subir PDF a MinIO para expSinCorreoId (Caso O, P, Q)
    const resId = crypto.randomUUID();
    const s3Cfg = obtenerConfiguracionS3();
    const pdfResolutivoBytes = Buffer.concat([pdfBytes, Buffer.from(`\n% RESOLUTIVO-${resId}\n`)]);
    const pdfKey = `firmados/test-${resId}.pdf`;
    s3KeysCleanup.push(pdfKey);
    await s3Client.send(
      new PutObjectCommand({ Bucket: s3Cfg.bucket, Key: pdfKey, Body: pdfResolutivoBytes, ContentType: 'application/pdf' }),
    );
    const sha256Pdf = crypto.createHash('sha256').update(pdfResolutivoBytes).digest('hex');

    const tipoDocQ = await client.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id FROM sigd_doc.tipo_documento LIMIT 1`,
    );
    const tipoDocId = tipoDocQ.rows[0].tipo_documental_id;

    await client.query(
      `INSERT INTO sigd_doc.resolucion (
         resolucion_id, expediente_id, expediente_tra_id, numero_borrador, numero_resolucion,
         tipo_resolucion, asunto, estado, fecha_proyeccion, proyectado_por, firmado_por, firmado_en
       ) VALUES ($1::uuid, NULL, $2::uuid, $3, $4, 'DIRECTORAL_ADMINISTRATIVA', 'Certificado de Inglés Lab', 'FIRMADA', CURRENT_DATE, $5::uuid, $5::uuid, now())`,
      [resId, expSinCorreoId, `BOR-LAB-${sufijo}`, `RD-2026-LAB${sufijo}`, superAdmin.idUsuario],
    );
    await client.query(
      `INSERT INTO sigd_doc.documento_adjunto (
         documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
         s3_bucket, s3_key, sha256, tamano_bytes, mime_type
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'res-lab.pdf', $4, $5, $6, $7, 'application/pdf')`,
      [resId, expSinCorreoId, tipoDocId, s3Cfg.bucket, pdfKey, sha256Pdf, pdfResolutivoBytes.length],
    );
    await client.query(
      `INSERT INTO sigd_doc.firma_digital_documento (
         documento_id, cvd, sha256_firmado, firmante, fecha_sello_tsa, s3_bucket, s3_key, estado, proveedor_firma, cuenta_usuario_id
       ) VALUES ($1::uuid, $2, $3, 'Director General Lab', now(), $4, $5, 'FIRMADO_DIGITALMENTE', 'MOCK_TEST', $6::uuid)`,
      [resId, `CVD-LAB-${sufijo}`, sha256Pdf, s3Cfg.bucket, pdfKey, superAdmin.idUsuario],
    );
    await client.query(`UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`, [
      expSinCorreoId,
    ]);

    // O. Consulta pública CUT muestra ticket + descargar Ticket PDF (con escudo)
    const consCut = await request(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutSinCorreo, documento: dniSinCuenta });
    expect(consCut.status).toBe(200);
    // Asegurar ticket emitido por operador autorizado
    const ticketEmitRes = await request(app)
      .get(`/api/v1/tramites/expedientes/${expSinCorreoId}/ticket-recojo`)
      .set('Authorization', `Bearer ${tokenAnteriorARevocacion}`);
    expect(ticketEmitRes.status).toBe(200);
    const codigoOriginal = ticketEmitRes.body.codigoRecojo as string;

    const ticketPdfRes = await request(app)
      .post('/api/v1/tramites/consulta-publica/ticket-pdf')
      .send({ cut: cutSinCorreo, documento: dniSinCuenta });
    expect(ticketPdfRes.status).toBe(200);
    expect(ticketPdfRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(ticketPdfRes.body).toString('utf8', 0, 5)).toBe('%PDF-');

    // Q (Req 13): Conocer solo codigoOriginal NO da acceso al PDF resolutivo privado ni al endpoint sin DNI
    const consSoloCodigo = await request(app)
      .post('/api/v1/tramites/consulta-publica/ticket-pdf')
      .send({ cut: cutSinCorreo, documento: '00000000' });
    expect([403, 404]).toContain(consSoloCodigo.status);

    // Q (Req 11): Reemitir ticket por pérdida (anula el anterior sin perder auditoría)
    const reemitRes = await request(app)
      .post(`/api/v1/tramites/expedientes/${expSinCorreoId}/ticket-recojo/reemitir`)
      .set('Authorization', `Bearer ${tokenAnteriorARevocacion}`)
      .send({ motivo: 'Titular reportó pérdida del ticket original con DNI' });
    expect(reemitRes.status).toBe(200);
    const codigoNuevo = reemitRes.body.codigoRecojo as string;
    expect(codigoNuevo).not.toBe(codigoOriginal);

    // Intentar usar el código perdido/anulado -> 409 TICKET_ANULADO
    const intentoCodigoAnulado = await request(app)
      .post(`/api/v1/tramites/expedientes/${expSinCorreoId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenAnteriorARevocacion}`)
      .send({
        codigoRecojo: codigoOriginal,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Pedro SinCorreo Lab',
        receptorDocumento: dniSinCuenta,
      });
    expect(intentoCodigoAnulado.status).toBe(409);
    expect(intentoCodigoAnulado.body.code).toBe('TICKET_ANULADO');

    // R. Entrega por usuario no autorizado (estudiante sin cargo / funcionario en PERSONAL) -> 403
    const lEst = await login(estudiante.usuario);
    const entregaNoAut = await request(app)
      .post(`/api/v1/tramites/expedientes/${expSinCorreoId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${lEst.body.accessToken}`)
      .send({
        codigoRecojo: codigoNuevo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Pedro SinCorreo Lab',
        receptorDocumento: dniSinCuenta,
      });
    expect(entregaNoAut.status).toBe(403);

    // O. Entrega física válida con el nuevo código -> 200 ENTREGADO
    const entregaOk = await request(app)
      .post(`/api/v1/tramites/expedientes/${expSinCorreoId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenAnteriorARevocacion}`)
      .send({
        codigoRecojo: codigoNuevo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Pedro SinCorreo Lab',
        receptorDocumento: dniSinCuenta,
      });
    expect(entregaOk.status).toBe(200);
    expect(entregaOk.body.estado).toBe('ENTREGADO');
    expect(entregaOk.body.evidenciaRecepcion).toMatch(/^ACTA-ENT-/);

    // P. Reutilizar el ticket ya entregado -> 409 TICKET_YA_ENTREGADO
    const entregaDup = await request(app)
      .post(`/api/v1/tramites/expedientes/${expSinCorreoId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenAnteriorARevocacion}`)
      .send({
        codigoRecojo: codigoNuevo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Pedro SinCorreo Lab',
        receptorDocumento: dniSinCuenta,
      });
    expect(entregaDup.status).toBe(409);
    expect(entregaDup.body.code).toBe('TICKET_YA_ENTREGADO');

    // Verificar auditoría completa del ticket
    const audTicket = await request(app)
      .get(`/api/v1/tramites/expedientes/${expSinCorreoId}/ticket-recojo/auditoria`)
      .set('Authorization', `Bearer ${tokenAnteriorARevocacion}`);
    expect(audTicket.status).toBe(200);
    const acciones = audTicket.body.eventos.map((e: any) => e.accion);
    expect(acciones).toContain('EMITIDO');
    expect(acciones).toContain('ANULADO');
    expect(acciones).toContain('REEMITIDO_POR_PERDIDA');
    expect(acciones).toContain('ENTREGADO');
    expect(acciones).toContain('INTENTO_DUPLICADO_BLOQUEADO');

    // N. BOLA: egresado (en modo personal) o ciudadano registrado intentando bajar resolución ajena -> 403
    const lCiu = await login(ciuRegistrado.usuario);
    const bolaRes = await request(app)
      .get(`/api/v1/tramites/expedientes/${expSinCorreoId}/resolucion/descargar`)
      .set('Authorization', `Bearer ${lCiu.body.accessToken}`);
    expect(bolaRes.status).toBe(403);

    // G + M. REVOCACIÓN DE CARGO DEL EGRESADO -> invalidación inmediata del JWT anterior, conserva cuenta y vínculo EGRESADO
    const revocarRes = await request(app)
      .patch(`/api/v1/admin/usuarios/${egresado.idUsuario}/habilitaciones/${habilitacionEgrId}/estado`)
      .set('Authorization', `Bearer ${tokenAdminLim}`)
      .send({
        estado: 'REVOCADA',
        motivo: 'Término de contrato temporal en Mesa de Partes',
      });
    expect(revocarRes.status).toBe(200);

    // M: Token anterior utilizado después de la revocación es rechazado inmediatamente (401/403)!
    const usoTokenRevocadoAuthMe = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenAnteriorARevocacion}`);
    expect([401, 403]).toContain(usoTokenRevocadoAuthMe.status);

    const usoTokenRevocadoTickets = await request(app)
      .get('/api/v1/tramites/recojo-presencial/tickets')
      .set('Authorization', `Bearer ${tokenAnteriorARevocacion}`);
    expect([401, 403]).toContain(usoTokenRevocadoTickets.status);

    // G: Al volver a iniciar sesión, conserva cuenta, vínculo EGRESADO y expedientes personales, pero SIN acceso a Mesa de Partes!
    const lEgrPost = await login(egresado.usuario);
    expect(lEgrPost.status).toBe(200);
    expect(lEgrPost.body.contextoActivo).toBe('PERSONAL');
    expect(lEgrPost.body.usuario.rol).toBe('CIUDADANO');
    expect(lEgrPost.body.usuario.vinculos.some((v: any) => v.codigo === 'EGRESADO')).toBe(true);

    const misExpEgr = await request(app)
      .get('/api/v1/tramites/mis-expedientes')
      .set('Authorization', `Bearer ${lEgrPost.body.accessToken}`);
    expect(misExpEgr.status).toBe(200);
    expect(misExpEgr.body.length).toBeGreaterThanOrEqual(1);
  });
});
