/**
 * Suite Integral E2E — Bloque 2: Subsanación Ciudadana de Expedientes (`sigd_lab`)
 *
 * REGLAS DE INTEGRIDAD:
 * - Ejecución EXCLUSIVA contra `sigd_lab` (`RBAC_STRICT_MODE=true`). JAMÁS modifica `sigd_prueba`.
 * - Reutiliza TramiCore + RutaDoc + EntregaExterna + Outbox + Mailpit + MinIO reales.
 * - Valida los 10 criterios obligatorios (con cuenta, sin cuenta OTP, con PDF, solo texto,
 *   rechazo no-PDF, estado != OBSERVADO, doble envío 409, BOLA 403, preservación custodia y
 *   revisión/cierre operativo, e integridad de `sigd_prueba`).
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { OutboxWorker } from '../../../../src/audit/outbox-worker.js';
import { crearDespachadorPorDefecto } from '../../../../src/audit/despachador-notificaciones.js';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import {
  SIGD_TEST_CA_KEY_PEM,
  SIGD_TEST_CA_PEM,
} from '../../../fixtures/dnie-test-certs.js';
import { generarCertificadoX509Laboratorio } from '../../../helpers/labPadesSigner.helper.js';

interface ResultadoCaso {
  nombre: string;
  ok: boolean;
  detalle?: string;
}

const resultados: ResultadoCaso[] = [];

function afirmar(nombre: string, condicion: boolean, detalle?: string): void {
  if (condicion) {
    console.log(`  [PASS] ${nombre}`);
    resultados.push({ nombre, ok: true });
  } else {
    console.error(`  [FAIL] ${nombre}: ${detalle ?? 'Condición no cumplida'}`);
    resultados.push({ nombre, ok: false, detalle });
  }
}

function leerSnapshotSigdPrueba(): string {
  return execFileSync(
    'docker',
    [
      'exec',
      'sigd_postgres',
      'psql',
      '-U',
      'postgres',
      '-d',
      'sigd_prueba',
      '-t',
      '-A',
      '-F',
      '|',
      '-c',
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.documento_adjunto), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM sigd_rut.expediente_observacion);',
    ],
    { encoding: 'utf8' },
  ).trim();
}

async function crearPdfBase64(titulo: string): Promise<string> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(titulo, { x: 50, y: 760, size: 12, font });
  const bytes = await doc.save();
  return Buffer.from(bytes).toString('base64');
}

async function loginLab(
  app: ReturnType<typeof construirApp>,
  identificador: string,
  password: string,
  contexto: 'INSTITUCIONAL' | 'PERSONAL',
  ipCliente: string,
): Promise<{ status: number; token: string; usuarioId: string }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ipCliente)
    .send({ identificador, password, contexto });
  return {
    status: res.status,
    token: res.body?.accessToken ?? res.body?.token ?? '',
    usuarioId: res.body?.usuario?.id ?? '',
  };
}

async function consultarMailpitPorCorreo(correoDestino: string): Promise<{
  total: number;
  ultimoTexto: string;
  ultimoAsunto: string;
  todosAsuntos: string[];
}> {
  const mailpitApi = (process.env.MAILPIT_API_URL || 'http://127.0.0.1:8025').replace(/\/+$/, '');
  const resp = await fetch(`${mailpitApi}/api/v1/search?query=${encodeURIComponent(correoDestino)}`);
  if (!resp.ok) return { total: 0, ultimoTexto: '', ultimoAsunto: '', todosAsuntos: [] };
  const data = (await resp.json()) as {
    messages?: Array<{ ID: string; Subject?: string; Snippet?: string }>;
  };
  const msgs = data.messages ?? [];
  if (msgs.length === 0) return { total: 0, ultimoTexto: '', ultimoAsunto: '', todosAsuntos: [] };

  const detalleResp = await fetch(`${mailpitApi}/api/v1/message/${encodeURIComponent(msgs[0].ID)}`);
  const detalle = detalleResp.ok
    ? ((await detalleResp.json()) as { Text?: string; Subject?: string })
    : { Text: msgs[0].Snippet ?? '', Subject: msgs[0].Subject ?? '' };

  return {
    total: msgs.length,
    ultimoTexto: detalle.Text ?? '',
    ultimoAsunto: detalle.Subject ?? msgs[0].Subject ?? '',
    todosAsuntos: msgs.map((m) => m.Subject ?? ''),
  };
}

async function radicarYDerivarASecAcad(params: {
  app: ReturnType<typeof construirApp>;
  pool: ReturnType<typeof crearPool>;
  tokenCiudadano: string;
  tokenMesa: string;
  tokenTesorero: string;
  tokenSecAcad: string;
  idSecAcad: string;
  idReqDocumental?: string;
  regVersionId: string;
  tipoDocumentalId: string;
}): Promise<{ expedienteId: string; cut: string; estadoTrasDerivar: string }> {
  const pdfInitB64 = await crearPdfBase64('Solicitud inicial TUPA - Bloque 2');
  const rad = await request(params.app)
    .post('/api/v1/tramites/mesa-partes-digital')
    .set('Authorization', `Bearer ${params.tokenCiudadano}`)
    .send({
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: '90000010',
      nombres: 'Ciudadano Solicitante',
      apellidoPaterno: '[LABORATORIO]',
      correo: 'ciudadano.lab@sigd-lab.local',
      asunto: 'Certificado de estudios técnicos [Bloque 2 Lab]',
      registroVersionId: params.regVersionId,
      programaEstudios: 'Administración de Empresas',
      modalidadEntrega: 'CASILLA_CUENTA',
      documentos: params.idReqDocumental
        ? [
            {
              nombreArchivo: 'requisito_inicial.pdf',
              mimeType: 'application/pdf',
              base64Content: pdfInitB64,
              totalPaginas: 1,
              idRequisito: params.idReqDocumental,
            },
          ]
        : [],
    });

  if (rad.status !== 201) {
    throw new Error(`Fallo radicación lab: ${rad.status} ${JSON.stringify(rad.body)}`);
  }

  const expedienteId = rad.body.expedienteId as string;
  const cut = (rad.body.cut ?? rad.body.codigoExpediente) as string;

  // Asegurar id_usuario_creador vinculado a ciudadano_lab cuando radicó autenticado
  await params.pool.query(
    `UPDATE sigd_tra.expediente e
        SET id_usuario_creador = COALESCE(e.id_usuario_creador, (SELECT id_usuario FROM sigd_auth.cuenta_usuario WHERE usuario = 'ciudadano_lab' LIMIT 1))
      WHERE e.expediente_id = $1::uuid`,
    [expedienteId],
  );

  // Validar pago si generó orden de pago
  const ordRes = await params.pool.query<{ orden_pago_id: string; monto: string }>(
    `SELECT orden_pago_id::text, monto::text
       FROM sigd_tra.orden_pago
      WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE'
      LIMIT 1`,
    [expedienteId],
  );
  if (ordRes.rowCount && ordRes.rows[0]) {
    await request(params.app)
      .post(`/api/v1/tesoreria/ordenes/${ordRes.rows[0].orden_pago_id}/confirmar`)
      .set('Authorization', `Bearer ${params.tokenTesorero}`)
      .send({
        metodoPago: 'EFECTIVO',
        montoRecibido: Number(ordRes.rows[0].monto),
        referenciaOperacion: `B2-${expedienteId.slice(0, 8)}`,
      });
  }

  // Validar requisitos previos por Mesa de Partes si hubiera obligatorios
  if (params.idReqDocumental) {
    const evRes = await params.pool.query<{ id_evidencia: string }>(
      `SELECT id_evidencia::text FROM sigd_doc.expediente_evidencia_requisito
        WHERE expediente_id = $1::uuid AND id_requisito = $2::uuid
        ORDER BY creado_en DESC LIMIT 1`,
      [expedienteId, params.idReqDocumental],
    );
    if (evRes.rows[0]?.id_evidencia) {
      await request(params.app)
        .post(`/api/v1/tramites/expedientes/${expedienteId}/requisitos/${params.idReqDocumental}/validar`)
        .set('Authorization', `Bearer ${params.tokenMesa}`)
        .send({ estadoValidacion: 'VALIDADO', observacion: 'Conforme para pase técnico lab' });
    }
  }

  // Derivar desde MP hacia SEC_ACAD y recepcionar en SEC_ACAD (queda EN_REVISION bajo SEC_ACAD)
  await request(params.app)
    .post(`/api/v1/expedientes/${expedienteId}/derivar`)
    .set('Authorization', `Bearer ${params.tokenMesa}`)
    .send({
      destinos: [{ area_destino_id: params.idSecAcad, es_copia: false }],
      proveido: 'Pase a Secretaría Académica para calificación.',
    });

  const rec = await request(params.app)
    .post(`/api/v1/expedientes/${expedienteId}/recepcionar`)
    .set('Authorization', `Bearer ${params.tokenSecAcad}`)
    .send({});

  return {
    expedienteId,
    cut,
    estadoTrasDerivar: rec.body?.nuevoEstado ?? rec.body?.estado ?? String(rec.status),
  };
}

async function ejecutar(): Promise<void> {
  console.log('\n===========================================================================');
  console.log(' SIGD — BLOQUE 2: SUBSANACIÓN CIUDADANA DE EXPEDIENTES (sigd_lab)');
  console.log('===========================================================================\n');

  const cfgLab = cargarYValidarEntornoLab();
  const snapshotAntes = leerSnapshotSigdPrueba();
  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const app = construirApp(pool, busSse);
  const s3Cfg = obtenerConfiguracionS3();
  const s3 = new S3Client({
    endpoint: s3Cfg.endpoint,
    region: s3Cfg.region,
    credentials: { accessKeyId: s3Cfg.accessKey, secretAccessKey: s3Cfg.secretKey },
    forcePathStyle: s3Cfg.forcePathStyle,
  });
  const outboxWorker = new OutboxWorker(
    pool,
    crearDespachadorPorDefecto(busSse, pool),
    { lote: 20, intervaloPollMs: 5000 },
  );

  // Captura en memoria de eventos SSE reales emitidos durante las pruebas
  const eventosSse: Array<{ tipo: string; datos: any }> = [];
  const fakeSseRes: any = {
    write: (chunk: string) => {
      const mEvent = chunk.match(/event:\s*(.+)/);
      const mData = chunk.match(/data:\s*(.+)/);
      if (mEvent && mData) {
        try {
          eventosSse.push({ tipo: mEvent[1].trim(), datos: JSON.parse(mData[1].trim()) });
        } catch {
          // ignore parse
        }
      }
      return true;
    },
  };
  busSse.suscribir(fakeSseRes, ['expedientes', 'casilla']);

  let personaSinCuentaId: string | null = null;
  let personaAjenaId: string | null = null;
  let usuarioAjenoId: string | null = null;
  let expedienteConPdfId: string | null = null;
  let expedienteTextoId: string | null = null;
  let expedienteSinCuentaId: string | null = null;

  try {
    // 0. Verificar M66 + logins
    const dbCheck = await pool.query<{ db: string; has_col: boolean }>(
      `SELECT current_database() AS db,
              EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'sigd_rut' AND table_name = 'expediente_observacion' AND column_name = 'numero_constancia') AS has_col`,
    );

    const loginCiudadano = await loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.98.1.1');
    const loginMesa = await loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.98.1.2');
    const loginTesorero = await loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.98.1.3');
    const loginSecAcad = await loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.98.1.4');
    const loginDirector = await loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.5');

    // Crear un segundo ciudadano autenticado temporal ("ajeno") para probar BOLA 403
    const sufijo = Date.now().toString().slice(-6);
    const dniAjeno = `88${sufijo}`.slice(0, 8);
    const resPerAj = await pool.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento)
       VALUES (gen_random_uuid(), 'NATURAL', $1) RETURNING id_persona::text`,
      [dniAjeno],
    );
    personaAjenaId = resPerAj.rows[0].id_persona;
    await pool.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, 'Ciudadano', 'Ajeno B2', 'Ciudadano Ajeno B2', $2)`,
      [personaAjenaId, `ajeno.b2.${sufijo}@sigd-lab.local`],
    );
    const passRefRes = await pool.query<{ password_hash: string }>(
      `SELECT password_hash FROM sigd_auth.cuenta_usuario WHERE usuario = 'ciudadano_lab' LIMIT 1`,
    );
    const passHashReal = passRefRes.rows[0].password_hash;
    const resUsrAj = await pool.query<{ id_usuario: string }>(
      `INSERT INTO sigd_auth.cuenta_usuario (id_usuario, id_persona, usuario, correo, password_hash, activo)
       VALUES (gen_random_uuid(), $1::uuid, $2, $3, $4, true) RETURNING id_usuario::text`,
      [personaAjenaId, `ajeno_b2_${sufijo}`, `ajeno.b2.${sufijo}@sigd-lab.local`, passHashReal],
    );
    usuarioAjenoId = resUsrAj.rows[0].id_usuario;
    await pool.query(
      `INSERT INTO sigd_auth.perfil_usuario (id_usuario) VALUES ($1::uuid) ON CONFLICT DO NOTHING`,
      [usuarioAjenoId],
    );
    const loginAjeno = await loginLab(app, `ajeno_b2_${sufijo}`, process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.98.1.6');

    afirmar(
      '0. Aislamiento sigd_lab + M66 aplicada + cuentas autenticadas listas',
      cfgLab.databaseName === 'sigd_lab' &&
        dbCheck.rows[0]?.db === 'sigd_lab' &&
        dbCheck.rows[0]?.has_col &&
        loginCiudadano.status === 200 &&
        loginMesa.status === 200 &&
        loginSecAcad.status === 200 &&
        loginDirector.status === 200 &&
        loginAjeno.status === 200,
    );

    // Localizar procedimiento p4-fila-06 (SEC_ACAD -> DIR) y SEC_ACAD area_id + requisito documental
    const procRes = await pool.query<{
      registro_version_id: string;
      tipo_documental_id: string;
      area_sec_acad: string;
      id_requisito_doc: string | null;
    }>(
      `SELECT v.registro_version_id::text,
              (SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE vigente = true ORDER BY nombre LIMIT 1) AS tipo_documental_id,
              (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'SEC_ACAD' LIMIT 1) AS area_sec_acad,
              (SELECT tr.id_requisito::text
                 FROM sigd_doc.tupa_requisito_documental tr
                WHERE (tr.registro_version_id = v.registro_version_id OR tr.id_procedimiento = v.registro_version_id)
                  AND tr.tipo_requisito = 'DOCUMENTAL'
                  AND tr.activo = true
                ORDER BY tr.obligatorio DESC, tr.orden ASC
                LIMIT 1) AS id_requisito_doc
         FROM sigd_doc.tupa_procedimiento tp
         JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = tp.registro_version_id
        WHERE tp.codigo_ref = 'p4-fila-06'
        LIMIT 1`,
    );
    const metaProc = procRes.rows[0];
    if (!metaProc) throw new Error('No se encontró procedimiento p4-fila-06 en sigd_lab');

    // =========================================================================
    // CASO 1 & 2: Ciudadano con cuenta consulta OBSERVADO + subsana CON PDF válido
    // =========================================================================
    const exp1 = await radicarYDerivarASecAcad({
      app,
      pool,
      tokenCiudadano: loginCiudadano.token,
      tokenMesa: loginMesa.token,
      tokenTesorero: loginTesorero.token,
      tokenSecAcad: loginSecAcad.token,
      idSecAcad: metaProc.area_sec_acad,
      idReqDocumental: metaProc.id_requisito_doc ?? undefined,
      regVersionId: metaProc.registro_version_id,
      tipoDocumentalId: metaProc.tipo_documental_id,
    });
    expedienteConPdfId = exp1.expedienteId;

    // SEC_ACAD observa el expediente indicando requisito documental afectado
    const obsRes1 = await request(app)
      .post(`/api/v1/expedientes/${expedienteConPdfId}/observar`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({
        motivo: 'El comprobante o solicitud adjunta presenta páginas borrosas; adjuntar PDF nítido.',
        ...(metaProc.id_requisito_doc ? { requisitosAfectados: [metaProc.id_requisito_doc] } : {}),
      });

    // Ejecutar outbox para verificar envío Casilla/Email de observación
    while ((await outboxWorker.ciclo()) > 0) {
      // drenar cola outbox
    }

    // Check 1: Ciudadano consulta observación activa
    const getObs1 = await request(app)
      .get(`/api/v1/tramites/expedientes/${expedienteConPdfId}/observacion-actual`)
      .set('Authorization', `Bearer ${loginCiudadano.token}`);

    afirmar(
      '1. Ciudadano con cuenta consulta expediente OBSERVADO, lee motivo, unidad observadora y requisitos afectados',
      obsRes1.status === 200 &&
        getObs1.status === 200 &&
        getObs1.body?.estadoExpediente === 'OBSERVADO' &&
        getObs1.body?.puedeSubsanar === true &&
        String(getObs1.body?.observacionActual?.motivo).includes('borrosas') &&
        Boolean(getObs1.body?.observacionActual?.areaObservacionNombre),
      `obs=${obsRes1.status}, getObs=${getObs1.status}, estado=${getObs1.body?.estadoExpediente}`,
    );

    // Check 5a & 7a antes de subsanar exp1: archivo corrupto -> 400; BOLA otro ciudadano -> 403; sin token -> 401
    const resSinToken = await request(app)
      .get(`/api/v1/tramites/expedientes/${expedienteConPdfId}/observacion-actual`);
    const resBolaGet = await request(app)
      .get(`/api/v1/tramites/expedientes/${expedienteConPdfId}/observacion-actual`)
      .set('Authorization', `Bearer ${loginAjeno.token}`);
    const resBolaPost = await request(app)
      .post(`/api/v1/tramites/expedientes/${expedienteConPdfId}/subsanaciones`)
      .set('Authorization', `Bearer ${loginAjeno.token}`)
      .send({ textoRespuesta: 'Intento ajeno de subsanar' });
    const resPdfInvalido = await request(app)
      .post(`/api/v1/tramites/expedientes/${expedienteConPdfId}/subsanaciones`)
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({
        textoRespuesta: 'Intento con archivo inválido',
        documentosAdjuntos: [
          {
            nombreArchivo: 'falso.pdf',
            contenidoBase64: Buffer.from('NOT_A_REAL_PDF_FILE').toString('base64'),
          },
        ],
      });

    // Check 2: Ciudadano subsana exp1 CON PDF válido
    const pdfCorregidoB64 = await crearPdfBase64('Documento Corregido Nitido - Bloque 2');
    const subPdfRes = await request(app)
      .post(`/api/v1/tramites/expedientes/${expedienteConPdfId}/subsanaciones`)
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({
        textoRespuesta: 'Se adjunta documento corregido y legible en formato PDF A4.',
        documentosAdjuntos: [
          {
            nombreArchivo: 'documento_corregido.pdf',
            contenidoBase64: pdfCorregidoB64,
            ...(metaProc.id_requisito_doc ? { idRequisito: metaProc.id_requisito_doc } : {}),
          },
        ],
      });

    // Verificar MinIO + BD + WORM
    const docIdSub = subPdfRes.body?.documentosAdjuntos?.[0]?.documentoAdjuntoId as string | undefined;
    const docDbRes = docIdSub
      ? await pool.query<{ s3_bucket: string; s3_key: string; sha256: string }>(
          `SELECT s3_bucket, s3_key, sha256 FROM sigd_doc.documento_adjunto WHERE documento_adjunto_id = $1::uuid`,
          [docIdSub],
        )
      : { rows: [] };
    let existeEnMinio = false;
    if (docDbRes.rows[0]?.s3_key) {
      try {
        await s3.send(new HeadObjectCommand({ Bucket: docDbRes.rows[0].s3_bucket, Key: docDbRes.rows[0].s3_key }));
        existeEnMinio = true;
      } catch {
        existeEnMinio = false;
      }
    }

    const wormRes = await pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM sigd_rut.movimiento_tramite
        WHERE expediente_id = $1::uuid AND estado_anterior = 'OBSERVADO' AND evento = 'CORRECCION' AND estado_nuevo = 'SUBSANADO'`,
      [expedienteConPdfId],
    );

    const constanciaPdfRes = subPdfRes.body?.numeroConstancia
      ? await request(app)
          .get(`/api/v1/tramites/expedientes/${expedienteConPdfId}/subsanaciones/${encodeURIComponent(subPdfRes.body.numeroConstancia)}/constancia`)
          .set('Authorization', `Bearer ${loginCiudadano.token}`)
      : { status: 0, headers: {} as any };

    afirmar(
      '2. Ciudadano con cuenta subsana CON PDF válido -> SUBSANADO + archivo MinIO/BD + WORM + constancia PDF',
      subPdfRes.status === 201 &&
        subPdfRes.body?.estado === 'SUBSANADO' &&
        Boolean(subPdfRes.body?.numeroConstancia) &&
        Boolean(docDbRes.rows[0]?.s3_key) &&
        existeEnMinio &&
        Number(wormRes.rows[0]?.cnt ?? 0) === 1 &&
        constanciaPdfRes.status === 200 &&
        String(constanciaPdfRes.headers['content-type']).includes('application/pdf'),
      `status=${subPdfRes.status}, minio=${existeEnMinio}, worm=${wormRes.rows[0]?.cnt}, constancia=${constanciaPdfRes.status}`,
    );

    // Check 6: Prevenir doble subsanación cuando ya está SUBSANADO (409)
    const dobleEnvioRes = await request(app)
      .post(`/api/v1/tramites/expedientes/${expedienteConPdfId}/subsanaciones`)
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({ textoRespuesta: 'Segundo intento cuando ya está subsanado' });

    afirmar(
      '6. Prevención de doble envío / subsanación cuando el expediente ya está SUBSANADO (409)',
      dobleEnvioRes.status === 409,
      `status=${dobleEnvioRes.status} body=${JSON.stringify(dobleEnvioRes.body)}`,
    );

    afirmar(
      '7. Protección de titularidad y BOLA (sin token 401, ajeno 403 en consulta y subsanación)',
      resSinToken.status === 401 && resBolaGet.status === 403 && resBolaPost.status === 403,
      `sinToken=${resSinToken.status}, bolaGet=${resBolaGet.status}, bolaPost=${resBolaPost.status}`,
    );

    // =========================================================================
    // CASO 3: Ciudadano subsana únicamente con respuesta textual SIN archivos
    // =========================================================================
    const exp2 = await radicarYDerivarASecAcad({
      app,
      pool,
      tokenCiudadano: loginCiudadano.token,
      tokenMesa: loginMesa.token,
      tokenTesorero: loginTesorero.token,
      tokenSecAcad: loginSecAcad.token,
      idSecAcad: metaProc.area_sec_acad,
      regVersionId: metaProc.registro_version_id,
      tipoDocumentalId: metaProc.tipo_documental_id,
    });
    expedienteTextoId = exp2.expedienteId;

    // Rechazar subsanación cuando todavía está en EN_REVISION (antes de observar)
    const resFueraEstado = await request(app)
      .post(`/api/v1/tramites/expedientes/${expedienteTextoId}/subsanaciones`)
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({ textoRespuesta: 'Intento de subsanar antes de ser observado' });

    await request(app)
      .post(`/api/v1/expedientes/${expedienteTextoId}/observar`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({
        motivo: 'Precisar por escrito el semestre de egreso exacto (no requiere adjuntar PDF).',
        requisitosAfectados: [],
      });

    const subTextoRes = await request(app)
      .post(`/api/v1/tramites/expedientes/${expedienteTextoId}/subsanaciones`)
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({
        textoRespuesta: 'Aclaro por escrito que mi semestre de egreso corresponde al periodo 2025-II.',
        documentosAdjuntos: [],
      });

    afirmar(
      '3. Ciudadano subsana observación únicamente textual SIN archivos (0 PDFs) -> SUBSANADO + constancia',
      subTextoRes.status === 201 &&
        subTextoRes.body?.estado === 'SUBSANADO' &&
        Array.isArray(subTextoRes.body?.documentosAdjuntos) &&
        subTextoRes.body.documentosAdjuntos.length === 0 &&
        Boolean(subTextoRes.body?.numeroConstancia),
      `status=${subTextoRes.status}, adj=${JSON.stringify(subTextoRes.body?.documentosAdjuntos)}`,
    );

    afirmar(
      '5. Rechazo de archivo no-PDF (400) y rechazo cuando estado != OBSERVADO (409/422)',
      resPdfInvalido.status === 400 && [400, 409, 422].includes(resFueraEstado.status),
      `pdfInvalido=${resPdfInvalido.status}, fueraEstado=${resFueraEstado.status}`,
    );

    // =========================================================================
    // CASO 4: Ciudadano SIN cuenta accede vía CUT + DNI + OTP Mailpit (nunca solo CUT)
    // =========================================================================
    const dniSinCuenta = `79${sufijo}`.slice(0, 8);
    const correoSinCuenta = `sincuenta.b2.${sufijo}@sigd-lab.local`;
    const ventRes = await request(app)
      .post('/api/v1/tramites/ventanilla-presencial')
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        tipoDocumento: 'DNI',
        numeroDocumento: dniSinCuenta,
        datosRemitente: 'Ciudadano SinCuenta Ventanilla B2',
        nombres: 'Ciudadano SinCuenta',
        apellidos: 'Ventanilla B2',
        correo: correoSinCuenta,
        asunto: '[Bloque 2 Ventanilla Sin Cuenta] Certificado de Estudios',
        foliosTotales: 2,
        registroVersionId: metaProc.registro_version_id,
      });
    if (ventRes.status !== 201) {
      throw new Error(`Fallo ventanilla caso 4: ${ventRes.status} ${JSON.stringify(ventRes.body)}`);
    }

    expedienteSinCuentaId = (ventRes.body.expedienteId ?? ventRes.body.expediente_id) as string;
    const cutSinCuenta = (ventRes.body.cut ?? ventRes.body.codigoExpediente) as string;

    const ordVent = await pool.query<{ orden_pago_id: string; monto: string }>(
      `SELECT orden_pago_id::text, monto::text FROM sigd_tra.orden_pago WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE' LIMIT 1`,
      [expedienteSinCuentaId],
    );
    if (ordVent.rows[0]) {
      await request(app)
        .post(`/api/v1/tesoreria/ordenes/${ordVent.rows[0].orden_pago_id}/confirmar`)
        .set('Authorization', `Bearer ${loginTesorero.token}`)
        .send({ metodoPago: 'EFECTIVO', montoRecibido: Number(ordVent.rows[0].monto), referenciaOperacion: `B2V-${sufijo}` });
    }
    if (metaProc.id_requisito_doc) {
      await request(app)
        .post(`/api/v1/tramites/expedientes/${expedienteSinCuentaId}/requisitos/${metaProc.id_requisito_doc}/validar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({ estadoValidacion: 'VALIDADO', observacion: 'Conforme para pase técnico lab' });
    }
    await request(app)
      .post(`/api/v1/expedientes/${expedienteSinCuentaId}/derivar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        destinos: [{ area_destino_id: metaProc.area_sec_acad, es_copia: false }],
        proveido: 'A SEC_ACAD para atención.',
      });
    await request(app)
      .post(`/api/v1/expedientes/${expedienteSinCuentaId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({});

    // SEC_ACAD observa el expediente presentado sin cuenta
    const obsSinCuenta = await request(app)
      .post(`/api/v1/expedientes/${expedienteSinCuentaId}/observar`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({ motivo: 'Aclarar dirección domiciliaria declarada en ventanilla.' });

    // Intento fallido solo con CUT + DNI equivocado -> 404 genérico (sin enumeración)
    const reqDniMalo = await request(app)
      .post(`/api/v1/tramites/consulta-publica/${encodeURIComponent(cutSinCuenta)}/subsanacion/solicitar-acceso`)
      .send({ numeroDocumento: '00000000', correo: correoSinCuenta });

    // Intento fallido con CUT + DNI correcto pero correo distinto -> mismo 404 genérico (cero enumeración)
    const reqCorreoMalo = await request(app)
      .post(`/api/v1/tramites/consulta-publica/${encodeURIComponent(cutSinCuenta)}/subsanacion/solicitar-acceso`)
      .send({ numeroDocumento: dniSinCuenta, correo: 'otro.correo@sigd-lab.local' });

    // Intento fallido sobre CUT inexistente -> idéntico status y mensaje genérico
    const reqCutMalo = await request(app)
      .post('/api/v1/tramites/consulta-publica/EXP-2099-999999/subsanacion/solicitar-acceso')
      .send({ numeroDocumento: dniSinCuenta, correo: correoSinCuenta });

    const respuestasNoEnum = [reqDniMalo, reqCorreoMalo, reqCutMalo];
    const antiEnumeracionOk = respuestasNoEnum.every(
      (r) =>
        r.status === 404 &&
        String(r.body?.detail ?? r.body?.message ?? '') === String(reqDniMalo.body?.detail ?? reqDniMalo.body?.message ?? ''),
    );

    // Solicitud OTP válida -> OTP enviado por Mailpit sin filtrar datos del expediente en respuesta ni en correo
    const solOtp = await request(app)
      .post(`/api/v1/tramites/consulta-publica/${encodeURIComponent(cutSinCuenta)}/subsanacion/solicitar-acceso`)
      .send({ numeroDocumento: dniSinCuenta, correo: correoSinCuenta });

    await new Promise((r) => setTimeout(r, 400));
    const mailOtp = await consultarMailpitPorCorreo(correoSinCuenta);
    const matchCodigo = mailOtp.ultimoTexto.match(/\b([0-9]{6})\b/);
    const codigoOtp = matchCodigo?.[1] ?? '';
    const correoOtpLimpio =
      Boolean(codigoOtp) &&
      !mailOtp.ultimoTexto.includes(cutSinCuenta) &&
      !mailOtp.ultimoAsunto.includes(cutSinCuenta) &&
      !mailOtp.ultimoTexto.includes('domiciliaria') &&
      !mailOtp.ultimoTexto.includes('Ciudadano SinCuenta');
    const respOtpSinDatosExp =
      !('expedienteId' in (solOtp.body ?? {})) &&
      !('estadoActual' in (solOtp.body ?? {}));

    const confOtp = codigoOtp
      ? await request(app)
          .post(`/api/v1/tramites/consulta-publica/${encodeURIComponent(cutSinCuenta)}/subsanacion/confirmar-acceso`)
          .send({
            numeroDocumento: dniSinCuenta,
            correo: correoSinCuenta,
            verificacionId: solOtp.body?.verificacionId,
            codigo: codigoOtp,
          })
      : { status: 0, body: {} as any };

    const tokenOtp = confOtp.body?.tokenSubsanacion as string | undefined;
    const obsPublicaRes = tokenOtp
      ? await request(app)
          .get(`/api/v1/tramites/expedientes/${expedienteSinCuentaId}/observacion-actual`)
          .set('x-subsanacion-token', tokenOtp)
      : { status: 0, body: {} as any };

    const subSinCuentaRes = tokenOtp
      ? await request(app)
          .post(`/api/v1/tramites/expedientes/${expedienteSinCuentaId}/subsanaciones`)
          .set('x-subsanacion-token', tokenOtp)
          .send({ textoRespuesta: 'Dirección confirmada: Jr. Suiza N° 120, Pucallpa.' })
      : { status: 0, body: {} as any };

    // Verificar que NO auto-vinculó cuenta por DNI (`id_usuario_creador IS NULL`)
    const checkNoAutolink = await pool.query<{ id_usuario_creador: string | null }>(
      `SELECT id_usuario_creador::text FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
      [expedienteSinCuentaId],
    );

    afirmar(
      '4. Ciudadano SIN cuenta accede únicamente mediante CUT+DNI+OTP Mailpit (anti-enumeración + OTP sin datos sensibles + sin auto-link DNI)',
      obsSinCuenta.status === 200 &&
        antiEnumeracionOk &&
        respOtpSinDatosExp &&
        correoOtpLimpio &&
        solOtp.status === 200 &&
        confOtp.status === 200 &&
        Boolean(tokenOtp) &&
        obsPublicaRes.status === 200 &&
        subSinCuentaRes.status === 201 &&
        subSinCuentaRes.body?.estado === 'SUBSANADO' &&
        checkNoAutolink.rows[0]?.id_usuario_creador === null,
      `antiEnum=${antiEnumeracionOk} (${reqDniMalo.status}/${reqCorreoMalo.status}/${reqCutMalo.status}), respSinExp=${respOtpSinDatosExp}, otpLimpio=${correoOtpLimpio}, sol=${solOtp.status}, conf=${confOtp.status}, sub=${subSinCuentaRes.status}`,
    );

    // =========================================================================
    // CASO 8: Unidad observadora (SEC_ACAD) preserva custodia, recibe alerta Outbox/SSE/Mailpit y ve respuesta+adjuntos
    // =========================================================================
    while ((await outboxWorker.ciclo()) > 0) {
      // drenar cola outbox
    }
    // Re-ejecutar ciclo de outbox para comprobar envío único sin duplicados en Mailpit
    await outboxWorker.ciclo();

    const enviosSmtpRes = await pool.query<{ tipo_correo: string; total: string }>(
      `SELECT tipo_correo, count(*)::text AS total
         FROM sigd_tra.entrega_registro_envio
        WHERE expediente_id = ANY($1::uuid[])
        GROUP BY tipo_correo`,
      [[expedienteConPdfId, expedienteTextoId, expedienteSinCuentaId].filter(Boolean)],
    );
    const totalObsEmail = Number(enviosSmtpRes.rows.find((r) => r.tipo_correo === 'AVISO_OBSERVACION')?.total ?? 0);
    const totalSubEmail = Number(enviosSmtpRes.rows.find((r) => r.tipo_correo === 'CONFIRMACION_SUBSANACION')?.total ?? 0);

    const resumenOperador = await request(app)
      .get(`/api/v1/expedientes/${expedienteConPdfId}/resumen`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`);

    const sseSubsanado = eventosSse.find(
      (e) =>
        e.tipo === 'ExpedienteSubsanado' &&
        (e.datos?.expediente_id === expedienteConPdfId ||
          e.datos?.identidad?.expediente_id === expedienteConPdfId),
    );
    const mailCiudadano = await consultarMailpitPorCorreo('ciudadano@sigd-lab.local').catch(() => null);
    const casillaSub = await pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM sigd_auth.notificacion_casilla
        WHERE cut = $1 AND tipo_acto = 'CONSTANCIA'`,
      [exp1.cut],
    );

    afirmar(
      '8. SEC_ACAD conserva custodia (sin retroceso), recibe evento ExpedienteSubsanado (SSE/Outbox/Casilla), correos Mailpit únicos (3 obs / 3 sub) y visualiza descargo + adjuntos',
      resumenOperador.status === 200 &&
        resumenOperador.body?.estado === 'SUBSANADO' &&
        resumenOperador.body?.expediente?.areaActualId === metaProc.area_sec_acad &&
        String(resumenOperador.body?.observacionActual?.motivoSubsanacion).includes('legible') &&
        Array.isArray(resumenOperador.body?.observacionActual?.documentosSubsanacion) &&
        resumenOperador.body.observacionActual.documentosSubsanacion.length === 1 &&
        Boolean(sseSubsanado) &&
        Number(casillaSub.rows[0]?.cnt ?? 0) >= 1 &&
        totalObsEmail === 3 &&
        totalSubEmail === 3,
      `status=${resumenOperador.status}, area=${resumenOperador.body?.expediente?.areaActualId}, sse=${Boolean(sseSubsanado)}, casilla=${casillaSub.rows[0]?.cnt}, obsMail=${totalObsEmail}, subMail=${totalSubEmail}`,
    );

    // =========================================================================
    // CASO 9: SEC_ACAD ejecuta iniciar-revision -> atender -> derivar DIR -> firma -> RESUELTO (sin cierre automático)
    // =========================================================================
    const iniRev = await request(app)
      .post(`/api/v1/expedientes/${expedienteConPdfId}/iniciar-revision`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({});

    // Verificar que el requisito subsanado queda pendiente de nueva validación y ahora el operador lo valida
    if (metaProc.id_requisito_doc) {
      await request(app)
        .post(`/api/v1/tramites/expedientes/${expedienteConPdfId}/requisitos/${metaProc.id_requisito_doc}/validar`)
        .set('Authorization', `Bearer ${loginSecAcad.token}`)
        .send({ estadoValidacion: 'VALIDADO', observacion: 'Documento corregido conforme.' });
    }

    const obsRevisada = await pool.query<{ estado_observacion: string }>(
      `SELECT estado_observacion FROM sigd_rut.expediente_observacion
        WHERE expediente_id = $1::uuid ORDER BY numero_observacion DESC LIMIT 1`,
      [expedienteConPdfId],
    );

    // SEC_ACAD prepara atención técnica y eleva a firma en DIR; DIR firma y resuelve
    const atenderSec = await request(app)
      .post(`/api/v1/expedientes/${expedienteConPdfId}/atender`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({ resultado_resumen: 'Evaluación técnica favorable tras subsanación.' });

    const enviarFirmaDir = await request(app)
      .post(`/api/v1/expedientes/${expedienteConPdfId}/enviar-a-firma`)
      .set('Authorization', `Bearer ${loginSecAcad.token}`)
      .send({ resultado_resumen: 'Elevación formal a Dirección General para firma tras subsanación.' });

    const genActo = await request(app)
      .post('/api/v1/resoluciones/generar-acto')
      .set('Authorization', `Bearer ${loginDirector.token}`)
      .send({ expedienteId: expedienteConPdfId, resultadoResumen: 'Certificado procedente tras subsanación.' });

    const docIdRes = genActo.body?.documentoId as string | undefined;
    const prepFirma = docIdRes
      ? await request(app)
          .post('/api/v1/firma/dnie/preparar')
          .set('Authorization', `Bearer ${loginDirector.token}`)
          .send({ expedienteId: expedienteConPdfId, documentoId: docIdRes })
      : { status: 0, body: {} as any };

    let resStatus = 0;
    if (prepFirma.status === 200 && prepFirma.body?.hashSha256) {
      const { certPem, keyPem } = generarCertificadoX509Laboratorio({
        caCertPem: SIGD_TEST_CA_PEM,
        caKeyPem: SIGD_TEST_CA_KEY_PEM,
        dni: '90000007',
        nombreComun: 'Director General [LABORATORIO]',
        validoDesde: new Date('2026-01-01T00:00:00Z'),
        validoHasta: new Date('2028-12-31T23:59:59Z'),
        serialNumber: 929999,
      });
      const signer = crypto.createSign('SHA256');
      signer.update(Buffer.from(prepFirma.body.hashSha256, 'hex'));
      const firmaB64 = signer.sign(keyPem, 'base64');

      await request(app)
        .post('/api/v1/firma/dnie/verificar-y-registrar')
        .set('Authorization', `Bearer ${loginDirector.token}`)
        .send({
          preparacionId: prepFirma.body.preparacionId,
          expedienteId: expedienteConPdfId,
          documentoId: prepFirma.body.documentoId ?? docIdRes,
          hashSha256: prepFirma.body.hashSha256,
          firmaB64,
          certificadoPem: certPem,
          algoritmo: 'SHA256withRSA',
          proveedor: 'LAB_CRYPTO_TEST',
        });

      const resolved = await request(app)
        .post(`/api/v1/expedientes/${expedienteConPdfId}/resolver`)
        .set('Authorization', `Bearer ${loginDirector.token}`)
        .send({
          resultado_resumen: 'Resolución emitida tras revisión de subsanación.',
          documento_respuesta_id: prepFirma.body.documentoId ?? docIdRes,
        });
      resStatus = resolved.status;
    }

    afirmar(
      '9. SEC_ACAD inicia revisión (SUBSANADO->EN_REVISION), atiende, eleva a DIR y cierra formalmente (RESUELTO)',
      iniRev.status === 200 &&
        iniRev.body?.estado === 'EN_REVISION' &&
        obsRevisada.rows[0]?.estado_observacion === 'REVISADO' &&
        atenderSec.status === 200 &&
        enviarFirmaDir.status === 200 &&
        resStatus === 200,
      `iniRev=${iniRev.status}, obsEstado=${obsRevisada.rows[0]?.estado_observacion}, atender=${atenderSec.status}, firmaDir=${enviarFirmaDir.status}, gen=${genActo.status}, prep=${prepFirma.status}, res=${resStatus}, mailCit=${mailCiudadano?.total ?? 0}`,
    );

    // =========================================================================
    // CASO 10: Integridad de sigd_prueba
    // =========================================================================
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '10. sigd_prueba permanece 100% intacta después de toda la suite Bloque 2',
      snapshotAntes === snapshotDespues,
      `antes=${snapshotAntes}, despues=${snapshotDespues}`,
    );
  } finally {
    // Limpieza controlada exclusiva de registros de prueba Bloque 2 en sigd_lab (no altera datos base/TUPA)
    const expLimpiar = [expedienteConPdfId, expedienteTextoId, expedienteSinCuentaId].filter(Boolean) as string[];
    if (expLimpiar.length > 0) {
      await pool.query(`DELETE FROM sigd_rut.expediente_observacion WHERE expediente_id = ANY($1::uuid[])`, [expLimpiar]).catch(() => undefined);
    }
    if (usuarioAjenoId) {
      await pool.query(`DELETE FROM sigd_auth.sesion_usuario WHERE id_usuario = $1::uuid`, [usuarioAjenoId]).catch(() => undefined);
      await pool.query(`DELETE FROM sigd_auth.perfil_usuario WHERE id_usuario = $1::uuid`, [usuarioAjenoId]).catch(() => undefined);
      await pool.query(`DELETE FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`, [usuarioAjenoId]).catch(() => undefined);
    }
    await pool.end().catch(() => undefined);
    await cerrarRecursosApp(app);
  }

  const total = resultados.length;
  const aprobados = resultados.filter((r) => r.ok).length;
  console.log(`\nRESUMEN BLOQUE 2 SUBSANACION CIUDADANA ISOLATED: ${aprobados}/${total} PASS`);
  if (aprobados < total) {
    process.exitCode = 1;
  }
}

void ejecutar();
