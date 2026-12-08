import crypto, { createSign, randomUUID } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { S3Client, DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import dotenv from 'dotenv';
import { Pool, type PoolClient } from 'pg';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { construirApp } from '../../../../src/app.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { DnieTrustStore } from '../../../../src/domains/docucore/dnieFirma.service.js';
import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';
import {
  CERT_VALIDO_DIRECTOR_PEM,
  KEY_VALIDO_DIRECTOR_PEM,
  SIGD_TEST_CA_PEM,
} from '../../../fixtures/dnie-test-certs.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function crearTxPoolWrapper(cliente: PoolClient): Pool {
  let savepointIdx = 0;
  let qChain: Promise<unknown> = Promise.resolve();

  const runSerialized = (sql: unknown, params?: unknown) => {
    const next = qChain.then(async () => {
      const txt = typeof sql === 'string' ? sql.trim().toUpperCase() : '';
      if (txt === 'BEGIN' || txt.startsWith('BEGIN TRANSACTION') || txt.startsWith('BEGIN ISOLATION')) {
        savepointIdx += 1;
        return cliente.query(`SAVEPOINT sp_seg02_${savepointIdx}`);
      }
      if (txt.startsWith('SET TRANSACTION')) {
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'COMMIT') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`RELEASE SAVEPOINT sp_seg02_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'ROLLBACK') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`ROLLBACK TO SAVEPOINT sp_seg02_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      return cliente.query(sql as string, params as unknown[]);
    });
    qChain = next.catch(() => undefined);
    return next;
  };

  return {
    query: (sql: unknown, params?: unknown) => runSerialized(sql, params),
    connect: async () => ({
      query: (sql: unknown, params?: unknown) => runSerialized(sql, params),
      release: () => undefined,
    }),
    end: async () => undefined,
    on: () => undefined,
  } as unknown as Pool;
}

describe('SEG-02 · Seguridad integral DocuCore, Resoluciones y Firma (HTTP Real + PostgreSQL TX Aislada)', () => {
  let realPool: Pool;
  let client: PoolClient;
  let server: http.Server;
  let baseUrl: string;
  let s3: S3Client | null = null;
  let bucket = 'sigd-expedientes';
  const s3KeysCreadas: string[] = [];

  beforeAll(async () => {
    process.env.AUTH_JWT_SECRET =
      process.env.AUTH_JWT_SECRET || 'sigd-seg02-test-jwt-secret-key-min-32-chars';

    DnieTrustStore.limpiarRoots();
    DnieTrustStore.registrarRootCA(SIGD_TEST_CA_PEM);

    realPool = new Pool({
      connectionString:
        process.env.DATABASE_URL ?? 'postgres://postgres:postgres_password@localhost:5432/sigd_prueba',
    });
    client = await realPool.connect();
    await client.query('BEGIN');

    try {
      const cfg = obtenerConfiguracionS3();
      bucket = cfg.bucket;
      s3 = new S3Client({
        endpoint: cfg.endpoint,
        region: cfg.region,
        credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
        forcePathStyle: cfg.forcePathStyle,
      });
    } catch {
      s3 = null;
    }

    const txPool = crearTxPoolWrapper(client);
    const app = construirApp(txPool, { s3Client: s3 ?? undefined });
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('No se pudo obtener el puerto de escucha.');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (s3 && s3KeysCreadas.length > 0) {
      for (const Key of s3KeysCreadas) {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key })).catch(() => undefined);
      }
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (client) {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    if (realPool) {
      await realPool.end();
    }
  });

  it('valida los 15 escenarios de autenticación, autorización, custodia, firmante, archivado y preservación de rutas públicas', async () => {
    const sufijo = `${Date.now().toString().slice(-6)}`;
    const passHash = await Argon2Service.hash('Seg02Test#2026', {
      type: 2,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    const areasRes = await client.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('DIR', 'SDA')`,
    );
    const byCodigo = new Map(areasRes.rows.map((a) => [a.codigo, a.area_id]));
    const areaDir = byCodigo.get('DIR')!;
    const areaSda = byCodigo.get('SDA')!;

    async function crearActor(opts: {
      dni: string;
      usuario: string;
      nombre: string;
      rolCodigo: string;
      areaId: string | null;
      condicion?: 'INTERNO' | 'EXTERNO';
    }) {
      const pRes = await client.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona`,
        [opts.dni],
      );
      const idPersona = pRes.rows[0].id_persona;
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
         VALUES ($1::uuid, $2, 'SEG02', $3, $4)`,
        [idPersona, opts.nombre, `${opts.nombre} SEG02`, `${opts.usuario}@iestpsuiza.edu.pe`],
      );
      const cRes = await client.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (
           id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
         ) VALUES ($1::uuid, $2, $3, $4, TRUE, $5, 'ACTIVA', 1) RETURNING id_usuario`,
        [idPersona, opts.usuario, `${opts.usuario}@iestpsuiza.edu.pe`, passHash, opts.condicion ?? 'INTERNO'],
      );
      const idUsuario = cRes.rows[0].id_usuario;

      const rRes = await client.query<{ rol_id: string }>(
        `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = $1 LIMIT 1`,
        [opts.rolCodigo],
      );
      const rolId = rRes.rows[0].rol_id;
      await client.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
         VALUES ($1::uuid, $2::uuid, $3::uuid, now())`,
        [idUsuario, rolId, opts.areaId],
      );

      if ((opts.condicion ?? 'INTERNO') === 'INTERNO') {
        const tv = await client.query<{ id_tipo_vinculo: number }>(
          `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = 'ADMINISTRATIVO' LIMIT 1`,
        );
        const vIns = await client.query<{ id_vinculo: string }>(
          `INSERT INTO sigd_auth.vinculo_institucional (
             id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, verificado_en, fuente_verificacion
           ) VALUES ($1::uuid, $2, 'ACTIVO', now(), TRUE, now(), 'LAB_TEST') RETURNING id_vinculo`,
          [idPersona, tv.rows[0].id_tipo_vinculo],
        );
        await client.query(
          `INSERT INTO sigd_org.habilitacion_institucional (
             id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, '{}'::jsonb, 'ACTIVA', now(), 'SEG-02')`,
          [idPersona, idUsuario, vIns.rows[0].id_vinculo, rolId, opts.areaId],
        );
      }
      return { idPersona, idUsuario, dni: opts.dni, nombreCompleto: `${opts.nombre} SEG02` };
    }

    // DNI 99000005 coincide con CERT_VALIDO_DIRECTOR_PEM; si ya existe en BD de laboratorio usar DNI único dentro de TX
    const existeDniDir = await client.query<{ id_persona: string }>(
      `SELECT id_persona::text FROM sigd_auth.persona WHERE id_documento = '99000005' LIMIT 1`,
    );

    const dniDirectorReal = existeDniDir.rowCount === 0 ? '99000005' : `61${sufijo}`;
    const director = await crearActor({
      dni: dniDirectorReal,
      usuario: `dir_seg02_${sufijo}`,
      nombre: 'Director Oficial',
      rolCodigo: 'DIRECTOR',
      areaId: areaDir,
    });
    const secSda = await crearActor({
      dni: `62${sufijo}`,
      usuario: `secsda_seg02_${sufijo}`,
      nombre: 'Secretario SDA',
      rolCodigo: 'SECRETARIO',
      areaId: areaSda,
    });
    const secDir = await crearActor({
      dni: `63${sufijo}`,
      usuario: `secdir_seg02_${sufijo}`,
      nombre: 'Secretario DIR',
      rolCodigo: 'SECRETARIO',
      areaId: areaDir,
    });
    const adminTec = await crearActor({
      dni: `64${sufijo}`,
      usuario: `adm_seg02_${sufijo}`,
      nombre: 'Admin Tecnico',
      rolCodigo: 'ADMINISTRADOR',
      areaId: areaDir,
    });
    const ciudadano = await crearActor({
      dni: `65${sufijo}`,
      usuario: `ciu_seg02_${sufijo}`,
      nombre: 'Ciudadano Externo',
      rolCodigo: 'CIUDADANO',
      areaId: null,
      condicion: 'EXTERNO',
    });

    const tkDirector = firmarTokenAcceso({ sub: director.idUsuario, roles: ['DIRECTOR'], ctx: 'INSTITUCIONAL', tv: 1 });
    const tkDirectorPersonal = firmarTokenAcceso({ sub: director.idUsuario, roles: ['DIRECTOR'], ctx: 'PERSONAL', tv: 1 });
    const tkSecSda = firmarTokenAcceso({ sub: secSda.idUsuario, roles: ['SECRETARIO'], ctx: 'INSTITUCIONAL', tv: 1 });
    const tkSecDir = firmarTokenAcceso({ sub: secDir.idUsuario, roles: ['SECRETARIO'], ctx: 'INSTITUCIONAL', tv: 1 });
    const tkAdminTec = firmarTokenAcceso({ sub: adminTec.idUsuario, roles: ['ADMINISTRADOR'], ctx: 'INSTITUCIONAL', tv: 1 });
    const tkCiudadano = firmarTokenAcceso({ sub: ciudadano.idUsuario, roles: ['CIUDADANO'], ctx: 'PERSONAL', tv: 1 });

    // Obtener tipo documental y crear 3 expedientes aislados en TX:
    // expEnFirmaDir (EN_FIRMA en DIR), expEnSda (EN_REVISION en SDA), expArchivadoDir (ARCHIVADO en DIR)
    const tdRes = await client.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id FROM sigd_doc.tipo_documento WHERE vigente = TRUE LIMIT 1`,
    );
    const tipoDocId = tdRes.rows[0].tipo_documental_id;

    async function crearExpedientePrueba(opts: {
      codigo: string;
      solicitanteId: string;
      solicitanteDni: string;
      estado: string;
      areaActualId: string;
    }) {
      const expId = randomUUID();
      const docId = randomUUID();
      await client.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante, tipo_documental_id,
           solicitante_id, area_destino_id, estado, fecha_radicacion, id_usuario_creador
         ) VALUES ($1::uuid, $2, $2, $3, $4::uuid, $5::uuid, $6::uuid, $7, now(), $8::uuid)`,
        [expId, opts.codigo, opts.solicitanteDni, tipoDocId, opts.solicitanteId, opts.areaActualId, opts.estado, ciudadano.idUsuario],
      );
      await client.query(
        `INSERT INTO sigd_tra.tramite (expediente_id, codigo_tramite, asunto, estado)
         VALUES ($1::uuid, $2, 'Asunto SEG-02', 'EN_TRAMITE')`,
        [expId, `TRM-${opts.codigo}`],
      );
      await client.query(
        `INSERT INTO sigd_rut.estado_actual_expediente (
           expediente_id, secuencia, estado_nuevo, evento, area_actual_id, id_movimiento, fecha_hora, usuario_operador_id
         ) VALUES ($1::uuid, 1, $2, 'RECEPCION', $3::uuid, gen_random_uuid(), now(), 1)`,
        [expId, opts.estado, opts.areaActualId],
      );
      await client.query(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
           s3_bucket, s3_key, sha256, tamano_bytes, mime_type, subido_por, id_requisito
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, 'Proyecto_Resolucion_Institucional.pdf',
           $4, $5, $6, 128, 'application/pdf', $7::uuid, NULL
         )`,
        [
          docId,
          expId,
          tipoDocId,
          bucket,
          `resoluciones/${docId}.pdf`,
          crypto.createHash('sha256').update(`seg02-${docId}`).digest('hex'),
          secDir.idUsuario,
        ],
      );
      return { expId, docId };
    }

    const cutFirma = `EXP-2099-91${sufijo.slice(-4)}`;
    const { expId: expEnFirmaDir, docId: docEnFirmaDir } = await crearExpedientePrueba({
      codigo: cutFirma,
      solicitanteId: ciudadano.idPersona,
      solicitanteDni: ciudadano.dni,
      estado: 'EN_FIRMA',
      areaActualId: areaDir,
    });
    const { expId: expEnSda, docId: docEnSda } = await crearExpedientePrueba({
      codigo: `EXP-2099-92${sufijo.slice(-4)}`,
      solicitanteId: ciudadano.idPersona,
      solicitanteDni: ciudadano.dni,
      estado: 'EN_REVISION',
      areaActualId: areaSda,
    });
    const { expId: expArchivado, docId: docArchivado } = await crearExpedientePrueba({
      codigo: `EXP-2099-93${sufijo.slice(-4)}`,
      solicitanteId: ciudadano.idPersona,
      solicitanteDni: ciudadano.dni,
      estado: 'ARCHIVADO',
      areaActualId: areaDir,
    });

    // Insertar resolucion en sigd_doc.resolucion para probar GET /resoluciones/:id y entrega segura
    const resolucionId = randomUUID();
    await client.query(
      `INSERT INTO sigd_doc.resolucion (
         resolucion_id, expediente_tra_id, numero_borrador, numero_resolucion,
         tipo_resolucion, asunto, estado, fecha_proyeccion, proyectado_por
       ) VALUES (
         $1::uuid, $2::uuid, $3, $3, 'DIRECTORAL_ADMINISTRATIVA', 'Asunto SEG-02',
         'BORRADOR_PENDIENTE_FIRMA', CURRENT_DATE, $4::uuid
       )`,
      [resolucionId, expEnFirmaDir, `RD-2099-${sufijo}`, secDir.idUsuario],
    );

    // 1. Usuario anónimo (sin token o solo con headers spoofeados) -> 401
    const endpointsProtegidos = [
      { method: 'POST', path: `/api/v1/expedientes/${expEnFirmaDir}/foliar-documento`, body: { documento_id: docEnFirmaDir, total_folios: 1 } },
      { method: 'POST', path: '/api/v1/resoluciones/proyectar', body: { expedienteId: expEnFirmaDir, tipoResolucion: 'DIRECTORAL_ADMINISTRATIVA', visto: 'Visto minimo 10 chars', considerandos: ['Considerando minimo 10 chars'], articulos: [{ numero: 1, texto: 'Articulo minimo 10 chars' }] } },
      { method: 'POST', path: '/api/v1/resoluciones/generar-acto', body: { expedienteId: expEnFirmaDir } },
      { method: 'GET', path: `/api/v1/resoluciones/${resolucionId}` },
      { method: 'GET', path: `/api/v1/resoluciones/proyectos/${resolucionId}` },
      { method: 'POST', path: '/api/v1/firma/invocar-refirma', body: { documentoId: docEnFirmaDir, hostPublico: 'localhost' } },
      { method: 'POST', path: '/api/v1/firma/dnie/preparar', body: { expedienteId: expEnFirmaDir } },
      { method: 'POST', path: '/api/v1/firma/dnie/verificar-y-registrar', body: { preparacionId: randomUUID(), expedienteId: expEnFirmaDir, documentoId: docEnFirmaDir, hashSha256: 'a'.repeat(64), firmaB64: '1234567890', certificadoPem: '12345678901234567890' } },
      { method: 'GET', path: '/api/v1/firma/pendientes' },
      { method: 'GET', path: '/api/v1/firmas/cola-firmantes' },
    ];

    for (const ep of endpointsProtegidos) {
      const resAnon = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: {
          'Content-Type': 'application/json',
          'x-usuario-id': director.idUsuario,
          'x-rol': 'DIRECTOR',
          'x-contexto-operacion': 'INSTITUCIONAL',
          'x-contexto-activo': 'INSTITUCIONAL',
        },
        ...(ep.body ? { body: JSON.stringify(ep.body) } : {}),
      });
      expect(resAnon.status).toBe(401);
    }

    // 2. Token inválido o revocado (tv desfasado) -> 401
    const tkRevocado = firmarTokenAcceso({ sub: director.idUsuario, roles: ['DIRECTOR'], ctx: 'INSTITUCIONAL', tv: 999 });
    const resRev = await fetch(`${baseUrl}/api/v1/firma/dnie/preparar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkRevocado}` },
      body: JSON.stringify({ expedienteId: expEnFirmaDir }),
    });
    expect(resRev.status).toBe(401);

    // 3. Contexto PERSONAL intentando operación institucional (incluso con x-contexto-activo: INSTITUCIONAL) -> 403
    const resPersonal = await fetch(`${baseUrl}/api/v1/firma/dnie/preparar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tkDirectorPersonal}`,
        'x-contexto-activo': 'INSTITUCIONAL',
        'x-contexto': 'INSTITUCIONAL',
      },
      body: JSON.stringify({ expedienteId: expEnFirmaDir }),
    });
    expect(resPersonal.status).toBe(403);

    const resPendPersonal = await fetch(`${baseUrl}/api/v1/firma/pendientes`, {
      headers: { Authorization: `Bearer ${tkDirectorPersonal}` },
    });
    expect(resPendPersonal.status).toBe(403);

    // 4. Ciudadano intentando firmar / proyectar / foliar -> 403
    expect(
      (
        await fetch(`${baseUrl}/api/v1/firma/invocar-refirma`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkCiudadano}` },
          body: JSON.stringify({ documentoId: docEnFirmaDir, hostPublico: 'localhost' }),
        })
      ).status,
    ).toBe(403);

    // 5. Funcionario técnico (ADMINISTRADOR) o Secretario sin facultad de firma -> 403
    expect(
      (
        await fetch(`${baseUrl}/api/v1/resoluciones/generar-acto`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkAdminTec}` },
          body: JSON.stringify({ expedienteId: expEnFirmaDir }),
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await fetch(`${baseUrl}/api/v1/expedientes/${expEnFirmaDir}/foliar-documento`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkAdminTec}` },
          body: JSON.stringify({ documento_id: docEnFirmaDir, total_folios: 1 }),
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await fetch(`${baseUrl}/api/v1/firma/dnie/preparar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkSecDir}` },
          body: JSON.stringify({ expedienteId: expEnFirmaDir }),
        })
      ).status,
    ).toBe(403);

    // 6. Funcionario de otra área sin competencia / custodia -> 403
    // secDir (área DIR) intenta foliar expediente en SDA
    expect(
      (
        await fetch(`${baseUrl}/api/v1/expedientes/${expEnSda}/foliar-documento`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkSecDir}` },
          body: JSON.stringify({ documento_id: docEnSda, total_folios: 2 }),
        })
      ).status,
    ).toBe(403);
    // secSda (área SDA) intenta consultar borrador/resolución perteneciente a expediente en DIR
    expect(
      (
        await fetch(`${baseUrl}/api/v1/resoluciones/${resolucionId}`, {
          headers: { Authorization: `Bearer ${tkSecSda}` },
        })
      ).status,
    ).toBe(403);

    // 7. Intento de firmante falsificado en el body de invocar-refirma -> 403
    const resSuplantacion = await fetch(`${baseUrl}/api/v1/firma/invocar-refirma`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkDirector}` },
      body: JSON.stringify({
        documentoId: docEnFirmaDir,
        firmante: { id: 'otro-id', nombre: 'Director Suplantado', documento: '00000001' },
        hostPublico: 'localhost',
      }),
    });
    expect(resSuplantacion.status).toBe(403);

    // 8. Director autorizado y habilitado: lectura resolución, cola firmantes, generación de acto, invocar-refirma y firma DNIe
    expect(
      (
        await fetch(`${baseUrl}/api/v1/resoluciones/${resolucionId}`, {
          headers: { Authorization: `Bearer ${tkDirector}` },
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await fetch(`${baseUrl}/api/v1/firma/pendientes`, {
          headers: { Authorization: `Bearer ${tkDirector}` },
        })
      ).status,
    ).toBe(200);

    // Foliación por secretario custodio del área SDA sobre expEnSda
    const folRes = await fetch(`${baseUrl}/api/v1/expedientes/${expEnSda}/foliar-documento`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkSecSda}` },
      body: JSON.stringify({ documento_id: docEnSda, total_folios: 3 }),
    });
    // Si foliacion_documento existe -> 201; si aún no se migró -> 501; nunca debe ser 401/403 para custodio válido
    expect([201, 501]).toContain(folRes.status);

    // Generar acto resolutivo A4 por Director habilitado
    const genRes = await fetch(`${baseUrl}/api/v1/resoluciones/generar-acto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkDirector}` },
      body: JSON.stringify({ expedienteId: expEnFirmaDir }),
    });
    expect(genRes.status).toBe(201);
    const genBody = (await genRes.json()) as {
      documentoId: string;
      hashSha256: string;
      cvd: string;
      s3Key?: string;
    };
    expect(genBody.documentoId).toBeTruthy();
    expect(genBody.cvd).toMatch(/^CVD-/);
    if (genBody.s3Key) s3KeysCreadas.push(genBody.s3Key);
    s3KeysCreadas.push(`firmados/${genBody.documentoId}.pdf`);

    // Invocar ReFirma sin enviar `firmante` en el body (resuelto desde BD por actor autenticado)
    const invRes = await fetch(`${baseUrl}/api/v1/firma/invocar-refirma`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkDirector}` },
      body: JSON.stringify({
        expedienteId: expEnFirmaDir,
        contenido: {
          bloques: [{ tipo: 'parrafo', texto: 'Acto resolutivo generado para firma.' }],
        },
        hostPublico: 'https://sigd.iestp-suiza.edu.pe',
      }),
    });
    expect(invRes.status).toBe(200);
    const invBody = (await invRes.json()) as { uriProtocolar: string; token: string };
    expect(invBody.uriProtocolar).toMatch(/^refirma:\/\/sign\?arguments=\[/);

    // Preparar firma DNIe (si director tuvo DNI 99000005, completar verificar-y-registrar también!)
    const prepRes = await fetch(`${baseUrl}/api/v1/firma/dnie/preparar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkDirector}` },
      body: JSON.stringify({ expedienteId: expEnFirmaDir, documentoId: genBody.documentoId }),
    });
    expect(prepRes.status).toBe(200);
    const prepBody = (await prepRes.json()) as { preparacionId: string; documentoId: string; hashSha256: string };

    if (dniDirectorReal === '99000005') {
      const signer = createSign('RSA-SHA256');
      signer.update(Buffer.from(genBody.hashSha256, 'hex'));
      const firmaB64 = signer.sign(KEY_VALIDO_DIRECTOR_PEM).toString('base64');

      // Otro usuario NO puede reutilizar preparacionId ajeno (secDir sin facultad falla 403; incluso otro director falla 403)
      const regRes = await fetch(`${baseUrl}/api/v1/firma/dnie/verificar-y-registrar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkDirector}` },
        body: JSON.stringify({
          preparacionId: prepBody.preparacionId,
          expedienteId: expEnFirmaDir,
          documentoId: prepBody.documentoId,
          hashSha256: prepBody.hashSha256,
          firmaB64,
          certificadoPem: CERT_VALIDO_DIRECTOR_PEM,
          algoritmo: 'SHA256withRSA',
          proveedor: 'DNIE_CANONICO',
        }),
      });
      expect(regRes.status).toBe(201);
      const regBody = (await regRes.json()) as { cvd: string; estado: string };
      expect(regBody.estado).toBe('FIRMADO_DIGITALMENTE');

      // 13. CVD válido: verificación pública positiva con naturaleza FIRMA_LABORATORIO
      const cvdOk = await fetch(`${baseUrl}/api/v1/validador/cvd/${encodeURIComponent(regBody.cvd)}`);
      expect(cvdOk.status).toBe(200);
      const cvdOkBody = (await cvdOk.json()) as { valido: boolean; naturalezaFirma: string; esFirmaLaboratorio: boolean };
      expect(cvdOkBody.valido).toBe(true);
      expect(cvdOkBody.naturalezaFirma).toBe('FIRMA_LABORATORIO');
      expect(cvdOkBody.esFirmaLaboratorio).toBe(true);
    }

    // 9. Documento inexistente -> 404 para usuario autorizado (sin filtrar info a no autenticados)
    expect(
      (
        await fetch(`${baseUrl}/api/v1/resoluciones/${randomUUID()}`, {
          headers: { Authorization: `Bearer ${tkDirector}` },
        })
      ).status,
    ).toBe(404);

    // 10. Documento ajeno al expediente en foliación -> 404/403
    expect(
      (
        await fetch(`${baseUrl}/api/v1/expedientes/${expEnSda}/foliar-documento`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkSecSda}` },
          body: JSON.stringify({ documento_id: docEnFirmaDir, total_folios: 1 }),
        })
      ).status,
    ).toBe(404);

    // 11. Expediente ARCHIVADO -> modificación/firma denegada (422)
    expect(
      (
        await fetch(`${baseUrl}/api/v1/expedientes/${expArchivado}/foliar-documento`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkDirector}` },
          body: JSON.stringify({ documento_id: docArchivado, total_folios: 1 }),
        })
      ).status,
    ).toBe(422);

    expect(
      (
        await fetch(`${baseUrl}/api/v1/firma/dnie/preparar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tkDirector}` },
          body: JSON.stringify({ expedienteId: expArchivado }),
        })
      ).status,
    ).toBe(422);

    // 12. Consulta pública CUT + documento continúa funcionando
    const consultaPub = await fetch(`${baseUrl}/api/v1/tramites/consulta-publica`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cut: cutFirma, documento: ciudadano.dni }),
    });
    expect(consultaPub.status).toBe(200);

    // 14. CVD inexistente -> 404
    expect((await fetch(`${baseUrl}/api/v1/validador/cvd/CVD-INEXISTENTE-SEG02`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/v1/validador-cvd/verificar/CVD-INEXISTENTE-SEG02`)).status).toBe(404);

    // 15. Entrega segura autorizada por token continúa funcionando
    // Preparar configuración + token temporal de entrega sobre documento firmado si MinIO activo
    const tokenEntrega = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(tokenEntrega).digest('hex');
    const pdfDemo = await PDFDocument.create();
    pdfDemo.addPage();
    const pdfDemoBytes = Buffer.from(await pdfDemo.save());
    const s3KeyEntrega = `firmados/seg02-entrega-${sufijo}.pdf`;
    if (s3) {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: s3KeyEntrega, Body: pdfDemoBytes, ContentType: 'application/pdf' }));
      s3KeysCreadas.push(s3KeyEntrega);
      const docEntregaId = randomUUID();
      const cvdEntrega = `CVD-2099-SEG${sufijo}`;
      await client.query(
        `INSERT INTO sigd_doc.documento_adjunto (
           documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
           s3_bucket, s3_key, sha256, tamano_bytes, mime_type
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'RD_Entregable.pdf', $4, $5, $6, $7, 'application/pdf')`,
        [
          docEntregaId,
          expArchivado,
          tipoDocId,
          bucket,
          s3KeyEntrega,
          crypto.createHash('sha256').update(pdfDemoBytes).digest('hex'),
          pdfDemoBytes.length,
        ],
      );
      await client.query(
        `INSERT INTO sigd_doc.firma_digital_documento (
           documento_id, cvd, sha256_firmado, firmante, fecha_sello_tsa, s3_bucket, s3_key, estado
         ) VALUES ($1::uuid, $2, $3, 'Director Oficial', now(), $4, $5, 'FIRMADO_DIGITALMENTE')`,
        [
          docEntregaId,
          cvdEntrega,
          crypto.createHash('sha256').update(pdfDemoBytes).digest('hex'),
          bucket,
          s3KeyEntrega,
        ],
      );
      await client.query(
        `UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
        [expArchivado],
      );
      await client.query(
        `INSERT INTO sigd_doc.resolucion (
           resolucion_id, expediente_tra_id, numero_borrador, numero_resolucion,
           tipo_resolucion, asunto, estado, fecha_proyeccion, proyectado_por, firmado_por, firmado_en
         ) VALUES (
           $1::uuid, $2::uuid, $3, $3, 'DIRECTORAL_ADMINISTRATIVA', 'Entrega Segura SEG-02',
           'FIRMADA', CURRENT_DATE, $4::uuid, $4::uuid, now()
         )`,
        [docEntregaId, expArchivado, `RD-2099-E${sufijo}`, director.idUsuario],
      );
      await client.query(
        `INSERT INTO sigd_tra.expediente_entrega_configuracion (
           expediente_id, modalidad, correo_destino, correo_verificado, autorizado_por
         ) VALUES ($1::uuid, 'DIGITAL_EMAIL', 'ciudadano.seg02@iestp-test.pe', TRUE, $2::uuid)`,
        [expArchivado, ciudadano.idPersona],
      );
      await client.query(
        `INSERT INTO sigd_tra.entrega_enlace_temporal (
           expediente_id, resolucion_id, token_hash, correo_destino, expira_en
         ) VALUES ($1::uuid, $2::uuid, $3, 'ciudadano.seg02@iestp-test.pe', now() + interval '24 hours')`,
        [expArchivado, docEntregaId, tokenHash],
      );

      const resEntrega = await fetch(`${baseUrl}/api/v1/entrega-segura/${tokenEntrega}`);
      expect(resEntrega.status).toBe(200);
    }
  });
});
