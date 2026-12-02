import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { CreateBucketCommand, PutBucketCorsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { PDFDocument } from 'pdf-lib';
import { Pool } from 'pg';
import { GenericContainer, Wait } from 'testcontainers';
import { insertarEvento } from '../../src/audit/evento-outbox.repository.js';
import { Argon2Service } from '../../src/domains/identicore/argon2.service.js';
import { crearContexto, runWithContext } from '../../src/shared/request-context/request-context.js';

/** Acepta únicamente la base generada y marcada por el globalSetup canónico. */
export async function abrirPostgresCasilla() {
  if (!process.env.TEST_DATABASE_URL) throw new Error('Ejecute la suite con vitest.db.config.ts.');
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/^\/sigd_tmp_[a-f\d]{20}$/.test(url.pathname)) {
    throw new Error('Casilla requiere un PostgreSQL temporal local con nombre generado por Testcontainers.');
  }
  const pool = new Pool({ connectionString: url.href, max: 6 });
  try {
    const { rows } = await pool.query<{ verificado: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM public._sigd_integration_identity
         WHERE database_name = current_database()
           AND current_setting('server_version_num')::int BETWEEN 180000 AND 189999
      ) AS verificado`);
    if (!rows[0]?.verificado) throw new Error('No se encontró la marca de la base PostgreSQL 18 temporal.');
    return {
      pool,
      url,
      workerPool: new Pool({ connectionString: url.href, options: '-c role=sigd_worker', max: 2 }),
    };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

export async function crearCiudadanoCasilla(pool: Pool, etiqueta: string) {
  const usuario = `casilla-${etiqueta}-${randomBytes(4).toString('hex')}`;
  const correo = `${usuario}@example.test`;
  const password = randomBytes(16).toString('base64url');
  const hash = await Argon2Service.hash(password);
  const { rows: [persona] } = await pool.query<{ id_persona: string }>(
    "INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona",
    [`QA-${randomBytes(8).toString('hex')}`],
  );
  await pool.query(
    `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo)
     VALUES ($1, 'Ciudadano', $2, $3)`,
    [persona.id_persona, etiqueta, `Ciudadano de prueba ${etiqueta}`],
  );
  const { rows: [cuenta] } = await pool.query<{ id_usuario: string }>(
    `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash)
     VALUES ($1, $2, $3, $4) RETURNING id_usuario`,
    [persona.id_persona, usuario, correo, hash],
  );
  await pool.query(
    `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id)
     SELECT $1, rol_id FROM sigd_org.rol_sistema WHERE codigo = 'CIUDADANO'`,
    [cuenta.id_usuario],
  );
  return { id: cuenta.id_usuario, personaId: persona.id_persona, usuario, correo, password };
}

export async function crearExpedienteCasilla(pool: Pool, personaId: string, areaId: string | null = null) {
  const { rows: [expediente] } = await pool.query<{ id: string; cut: string; tipoId: string }>(
    `INSERT INTO sigd_tra.expediente (numero, tipo_documental_id, solicitante_id, area_destino_id)
     SELECT $1, tipo_documental_id, $2, $3 FROM sigd_doc.tipo_documento WHERE codigo = 'SOLICITUD'
     RETURNING expediente_id AS id, codigo_expediente AS cut, tipo_documental_id AS "tipoId"`,
    [`QA-${randomBytes(8).toString('hex')}`, personaId, areaId],
  );
  await pool.query(
    `INSERT INTO sigd_doc.expediente (expediente_id, tipo_tramite_id, codigo_expediente, asunto, solicitante_id)
     SELECT $1, tipo_tramite_id, $2, 'Expediente ficticio de Casilla', $3
       FROM sigd_doc.tipo_tramite_tupa ORDER BY tipo_tramite_id LIMIT 1`,
    [expediente.id, expediente.cut, personaId],
  );
  return expediente;
}

export async function iniciarS3Casilla(origenCors?: string) {
  // Misma imagen fijada que usa docker-compose.smoke.yml.
  const accessKey = randomBytes(12).toString('hex');
  const secretKey = randomBytes(24).toString('hex');
  const bucket = `sigd-casilla-${randomBytes(5).toString('hex')}`;
  const contenedor = await new GenericContainer(
    'chrislusf/seaweedfs:4.17@sha256:186de7ef977a20343ee9a5544073f081976a29e2d29ecf8379891e7bf177fbe9',
  ).withCommand(['mini', '-dir=/data'])
    .withTmpFs({ '/data': 'rw' })
    .withEnvironment({ AWS_ACCESS_KEY_ID: accessKey, AWS_SECRET_ACCESS_KEY: secretKey })
    .withExposedPorts(8333, 8888)
    .withWaitStrategy(Wait.forHttp('/', 8888))
    .start();
  const endpoint = `http://${contenedor.getHost()}:${contenedor.getMappedPort(8333)}`;
  const region = 'us-east-1';
  const cliente = new S3Client({
    endpoint, region, forcePathStyle: true,
    credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
  });
  try {
    await cliente.send(new CreateBucketCommand({ Bucket: bucket }));
    if (origenCors) {
      await cliente.send(new PutBucketCorsCommand({
        Bucket: bucket, CORSConfiguration: { CORSRules: [{ AllowedOrigins: [origenCors], AllowedMethods: ['GET'] }] },
      }));
    }
  } catch (error) {
    cliente.destroy();
    await contenedor.stop();
    throw error;
  }
  return {
    cliente, bucket,
    env: {
      S3_ENDPOINT: endpoint, S3_PUBLIC_ENDPOINT: endpoint, S3_REGION: region, S3_FORCE_PATH_STYLE: 'true',
      S3_BUCKET: bucket, S3_ACCESS_KEY: accessKey, S3_SECRET_KEY: secretKey, S3_PRESIGN_EXPIRATION_SEGUNDOS: '900',
    },
    async detener() {
      cliente.destroy();
      await contenedor.stop();
    },
  };
}

export async function prepararActoCasilla(
  pool: Pool,
  s3: Awaited<ReturnType<typeof iniciarS3Casilla>>,
  expediente: Awaited<ReturnType<typeof crearExpedienteCasilla>>,
) {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText('Documento ficticio para validar SIGD Casilla');
  const bytes = await pdf.save();
  const hash = createHash('sha256').update(bytes).digest('hex');
  const key = `casilla/${randomUUID()}/acto QA.pdf`;
  await s3.cliente.send(new PutObjectCommand({
    Bucket: s3.bucket, Key: key, Body: bytes, ContentType: 'application/pdf',
  }));
  await pool.query(
    `INSERT INTO sigd_doc.documento_adjunto
       (expediente_id, tipo_documental_id, nombre_archivo, s3_bucket, s3_key, sha256, tamano_bytes, mime_type)
     VALUES ($1, $2, 'acto QA.pdf', $3, $4, $5, $6, 'application/pdf')`,
    [expediente.id, expediente.tipoId, s3.bucket, key, hash, bytes.length],
  );
  return { key, hash, documentoUrl: `s3://${s3.bucket}/${key}` };
}

export async function encolarActoCasilla(
  pool: Pool, correo: string, cut: string, acto: Awaited<ReturnType<typeof prepararActoCasilla>>,
) {
  const cliente = await pool.connect();
  try {
    return await runWithContext(
      crearContexto(),
      () => insertarEvento(cliente, {
        agregado: 'Casilla', tipo_evento: 'casilla_notificacion',
        payload: {
          correo_destinatario: correo, asunto: 'Acto de prueba de Casilla', cuerpo: 'Contenido ficticio',
          cut, tipo_acto: 'OFICIO', numero_documento: 'QA-OF-001',
          documento_url: acto.documentoUrl, hash_sha256: acto.hash,
        },
      }),
    );
  } finally {
    cliente.release();
  }
}
