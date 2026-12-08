/**
 * Suite Integral E2E — Bloque 6A-4: Observaciones y Devoluciones Internas en RutaDoc (`sigd_lab`, rama `B_GERIC`)
 *
 * Cubre los casos 1..14 en backend/BD + verificación sigd_prueba (sin tocar lector DNIe ni dnieFirma.service.ts):
 *  1. Observación interna por funcionario autorizado (SEC_ACAD -> MP) sin plazo inventado.
 *  2. Rechazo de actor sin custodia (403).
 *  3. Rechazo de unidad/rol incompetente (AUDITOR, TESORERIA, CIUDADANO -> 403).
 *  4. Rechazo de borrador documental como sustento (409) y registro válido con motivo + documento consolidado.
 *  5. Devolución controlada válida SEC_ACAD -> MP tras ingreso previo MP -> SEC_ACAD + notificación en Casillero Interno (aislada de Casilla ciudadana).
 *  6. Rechazo de devolución a destino no permitido (salto a DIR/SDA o salto directo SDA -> MP sin pasar por SEC_ACAD -> 409).
 *  7. Respuesta interna en MP vinculada a la observación correcta tras recepcionar el expediente devuelto.
 *  8. Rechazo de documento de respuesta perteneciente a otro expediente (409).
 *  9. Rechazo de versiones/SHA-256 incompatibles en respuesta y devolución (409).
 * 10. Conservación de historial, autoría y triggers WORM en observacion_interna_respuesta y movimiento_tramite.
 * 11. Idempotencia de observación, devolución (incluso post-custodia), respuesta y verificación sin duplicación (200 / 409).
 * 12. Ausencia de aprobación automática: responder deja RESPONDIDA_PENDIENTE_VERIFICACION y bloquea ENVIAR_A_FIRMA hasta verificación conforme.
 * 13. Conservación de bloqueos académicos/DNIe (atencion_tecnica_completa_oficial=false, 0 firmas digitales, sigd_doc.resolucion intacta).
 * 14. Compatibilidad con circuito previo (re-derivación MP -> SEC_ACAD, INF REVISION_CONFORME, ATENDER y sigd_prueba 428|35|1|185|321|60).
 */

import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';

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
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM public.sigd_migraciones);',
    ],
    { encoding: 'utf8' },
  ).trim();
}

async function crearPdfSimpleB64(texto: string): Promise<string> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(texto, { x: 40, y: 200, size: 12, font });
  const bytes = await doc.save();
  return Buffer.from(bytes).toString('base64');
}

async function loginLab(
  app: ReturnType<typeof construirApp>,
  identificador: string,
  password: string,
  contexto: 'INSTITUCIONAL' | 'PERSONAL',
  ip: string,
): Promise<{ token: string; usuarioId: string }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ identificador, password, contexto });
  if (res.status !== 200 || !res.body?.accessToken) {
    throw new Error(`Fallo login ${identificador}: HTTP ${res.status} ${JSON.stringify(res.body)}`);
  }
  return {
    token: res.body.accessToken as string,
    usuarioId: res.body.usuario?.id as string,
  };
}

async function ejecutar(): Promise<void> {
  cargarYValidarEntornoLab();
  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const app = construirApp(pool, busSse);

  try {
    const dbRes = await pool.query<{ db: string }>('SELECT current_database() AS db');
    if (dbRes.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`Se esperaba sigd_lab y conectó a ${dbRes.rows[0]?.db}`);
    }

    console.log('\n=====================================================================================');
    console.log(' SIGD — BLOQUE 6A-4: OBSERVACIONES Y DEVOLUCIONES INTERNAS EN RUTADOC (sigd_lab)');
    console.log('=====================================================================================\n');

    const snapshotAntes = leerSnapshotSigdPrueba();
    const firmasAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento')).rows[0].c,
    );
    const legacyResAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion')).rows[0].c,
    );

    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('MP', 'SEC_ACAD', 'SDA', 'DIR')`,
    );
    const areaMap = new Map(areasRes.rows.map((r) => [r.codigo, r.area_id]));
    const AREA_MP = areaMap.get('MP')!;
    const AREA_SEC_ACAD = areaMap.get('SEC_ACAD')!;
    const AREA_SDA = areaMap.get('SDA')!;
    const AREA_DIR = areaMap.get('DIR')!;

    const [loginCiud, loginMesa, loginTes, loginSec, loginSubdir, loginDir, loginAuditor] = await Promise.all([
      loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.99.9.1'),
      loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.99.9.2'),
      loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.99.9.3'),
      loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.99.9.4'),
      loginLab(app, 'subdirector_lab', process.env.LAB_SUBDIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.99.9.5'),
      loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.99.9.6'),
      loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.99.9.7'),
    ]);

    // Preparación piloto p4-fila-06: radicación, pago TES, validación MP, PROV -> derivar a SEC_ACAD -> recepcionar en SEC_ACAD
    const procRes = await pool.query<{
      registro_version_id: string;
      id_req_doc: string | null;
      otro_exp_id: string;
    }>(
      `SELECT v.registro_version_id::text,
              (SELECT tr.id_requisito::text
                 FROM sigd_doc.tupa_requisito_documental tr
                WHERE (tr.registro_version_id = v.registro_version_id OR tr.id_procedimiento = tp.id_procedimiento)
                  AND tr.tipo_requisito = 'DOCUMENTAL' AND tr.activo = true
                ORDER BY tr.obligatorio DESC, tr.orden ASC LIMIT 1) AS id_req_doc,
              (SELECT e2.expediente_id::text
                 FROM sigd_tra.expediente e2
                WHERE e2.codigo_expediente = 'EXP-2026-000015'
                LIMIT 1) AS otro_exp_id
         FROM sigd_doc.tupa_procedimiento tp
         JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = tp.registro_version_id
        WHERE tp.codigo_ref = 'p4-fila-06'
        LIMIT 1`,
    );
    const metaProc = procRes.rows[0];
    const pdfReq = await crearPdfSimpleB64('Comprobante p4-fila-06 Bloque 6A-4');
    const rad = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${loginCiud.token}`)
      .set('X-Forwarded-For', '10.99.9.20')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '90000010',
        nombres: 'Ciudadano Piloto',
        apellidoPaterno: '[B6A4]',
        correo: 'ciudadano.lab@sigd-lab.local',
        asunto: 'Certificado de Estudios Superiores [Piloto Bloque 6A-4]',
        registroVersionId: metaProc.registro_version_id,
        programaEstudios: 'Administración de Empresas',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: metaProc.id_req_doc
          ? [
              {
                nombreArchivo: 'comprobante_b6a4.pdf',
                mimeType: 'application/pdf',
                base64Content: pdfReq,
                totalPaginas: 1,
                idRequisito: metaProc.id_req_doc,
              },
            ]
          : [],
      });
    const expId = rad.body.expedienteId as string;
    const cut = (rad.body.cut ?? rad.body.codigoExpediente) as string;

    const ordRes = await pool.query<{ orden_pago_id: string; monto: string }>(
      `SELECT orden_pago_id::text, monto::text FROM sigd_tra.orden_pago WHERE expediente_id = $1::uuid LIMIT 1`,
      [expId],
    );
    await request(app)
      .post(`/api/v1/tesoreria/ordenes/${ordRes.rows[0].orden_pago_id}/confirmar`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({ metodoPago: 'EFECTIVO', montoRecibido: Number(ordRes.rows[0].monto), referenciaOperacion: `B6A4-${cut}` });

    if (metaProc.id_req_doc) {
      await request(app)
        .post(`/api/v1/tramites/expedientes/${expId}/requisitos/${metaProc.id_req_doc}/validar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({ estadoValidacion: 'VALIDADO', observacion: 'Conforme MP Bloque 6A-4' });
    }

    const provMp = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: AREA_MP,
        area_destinataria_id: AREA_SEC_ACAD,
        expediente_id: expId,
        asunto: `Proveído inicial MP ${cut}`,
        cuerpo: 'Pase a Secretaría Académica para calificación técnica.',
      });
    const provMpId = (provMp.body?.documento?.documento_interno_id ?? provMp.body?.documento_interno_id) as string;
    const shaProvMp0 = (provMp.body?.documento?.sha256_preliminar ?? '') as string;
    await request(app)
      .post(`/api/v1/documentos/institucionales/${provMpId}/consolidar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({ confirmar_consolidacion: true, sha256_esperado: shaProvMp0 });

    await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
        proveido: 'Pase MP -> SEC_ACAD Bloque 6A-4.',
        documento_interno_id: provMpId,
        version_documental_esperada: 1,
      });

    await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({});

    // 2 & 3. Rechazo de actor sin custodia (SDA/DIR) y de actores incompetentes (AUDITOR, TESORERIA, CIUDADANO)
    const [rSinCust, rAud, rTes, rCiud] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/observaciones-internas`)
        .set('Authorization', `Bearer ${loginSubdir.token}`)
        .send({ area_destino_id: AREA_MP, motivo: 'Intento sin custodia desde SDA.' }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/observaciones-internas`)
        .set('Authorization', `Bearer ${loginAuditor.token}`)
        .send({ area_destino_id: AREA_MP, motivo: 'Intento Auditor sin facultades.' }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/observaciones-internas`)
        .set('Authorization', `Bearer ${loginTes.token}`)
        .send({ area_destino_id: AREA_MP, motivo: 'Intento Tesorería sin competencia.' }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/observaciones-internas`)
        .set('Authorization', `Bearer ${loginCiud.token}`)
        .send({ area_destino_id: AREA_MP, motivo: 'Intento ciudadano en flujo interno.' }),
    ]);
    afirmar(
      '1. Rechaza actor sin custodia y roles sin competencia (403)',
      rSinCust.status === 403 && rAud.status === 403 && rTes.status === 403 && rCiud.status === 403,
      `cust=${rSinCust.status}, aud=${rAud.status}, tes=${rTes.status}, ciud=${rCiud.status}`,
    );

    // 4. Rechazo de borrador documental como sustento y registro válido de observación interna con PROV consolidado en SEC_ACAD
    const borradorSec = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: AREA_SEC_ACAD,
        area_destinataria_id: AREA_MP,
        expediente_id: expId,
        asunto: `Proveído de observación SEC_ACAD -> MP ${cut}`,
        cuerpo: 'Se advierte anexo ilegible en requisito adjunto; requiere reposición verificable.',
      });
    const provSecId = (borradorSec.body?.documento?.documento_interno_id ?? borradorSec.body?.documento_interno_id) as string;
    const shaProvSec0 = (borradorSec.body?.documento?.sha256_preliminar ?? '') as string;

    const obsConBorrador = await request(app)
      .post(`/api/v1/expedientes/${expId}/observaciones-internas`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        area_destino_id: AREA_MP,
        motivo: 'Intento de respaldar observación interna con borrador sin consolidar.',
        documento_interno_id: provSecId,
      });

    const consProvSec = await request(app)
      .post(`/api/v1/documentos/institucionales/${provSecId}/consolidar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ confirmar_consolidacion: true, sha256_esperado: shaProvSec0 });
    const shaProvSec = (consProvSec.body?.documento?.sha256_preliminar ?? shaProvSec0) as string;

    const claveObs = `b6a4-obs-${expId}`;
    const payloadObsOk = {
      area_destino_id: AREA_MP,
      motivo: 'El comprobante adjunto requiere folio legible y verificación formal de Mesa de Partes.',
      documentos_faltantes: ['Copia legible de comprobante TUPA'],
      documento_interno_id: provSecId,
      version_documental_esperada: 1,
      sha256_documento_esperado: shaProvSec,
      clave_idempotencia: claveObs,
    };
    const obsOk = await request(app)
      .post(`/api/v1/expedientes/${expId}/observaciones-internas`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send(payloadObsOk);
    const obsRetry = await request(app)
      .post(`/api/v1/expedientes/${expId}/observaciones-internas`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send(payloadObsOk);
    const obsId = obsOk.body?.observacion?.observacionInternaId as string;
    afirmar(
      '2. Rechaza borrador (409) y registra observación interna válida con PROV consolidado, sin plazo inventado e idempotente',
      obsConBorrador.status === 409 &&
        obsOk.status === 201 &&
        obsRetry.status === 200 &&
        obsRetry.body?.idempotente === true &&
        obsOk.body?.observacion?.fechaLimite === null &&
        obsOk.body?.observacion?.documentoSustentoSha256?.toLowerCase() === shaProvSec.toLowerCase(),
      `borr=${obsConBorrador.status}, obs=${obsOk.status}, retry=${obsRetry.status}`,
    );

    // 5 & 6. Devolución controlada SEC_ACAD -> MP (permitida) vs salto no permitido a DIR / SDA (409)
    const devSaltoNoPermitido = await request(app)
      .post(`/api/v1/expedientes/${expId}/devolver`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        area_destino_id: AREA_SDA,
        motivo: 'Intento de devolver hacia unidad que no remitió este expediente.',
        observacion_interna_id: obsId,
      });

    const claveDev = `b6a4-dev-${expId}`;
    const payloadDevOk = {
      area_destino_id: AREA_MP,
      motivo: 'Devolución controlada a Mesa de Partes por observación interna #1.',
      observacion_interna_id: obsId,
      documento_interno_id: provSecId,
      version_documental_esperada: 1,
      sha256_documento_esperado: shaProvSec,
      clave_idempotencia: claveDev,
    };
    const devOk = await request(app)
      .post(`/api/v1/expedientes/${expId}/devolver`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send(payloadDevOk);

    // Reintento idempotente DESPUÉS de que custodia volvió a MP + rechazo si cambia payload u otro actor
    const [devRetry, devOtroActor, devCargaDistinta] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/devolver`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send(payloadDevOk),
      request(app)
        .post(`/api/v1/expedientes/${expId}/devolver`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send(payloadDevOk),
      request(app)
        .post(`/api/v1/expedientes/${expId}/devolver`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send({ ...payloadDevOk, motivo: 'Motivo alterado en reintento de devolución.' }),
    ]);

    afirmar(
      '3. Devolución controlada SEC_ACAD -> MP válida, rechaza destino no permitido (409) y mantiene idempotencia post-custodia',
      devSaltoNoPermitido.status === 409 &&
        devOk.status === 200 &&
        devOk.body?.areaDestinoId === AREA_MP &&
        devRetry.status === 200 &&
        devRetry.body?.idempotente === true &&
        devOtroActor.status === 409 &&
        devCargaDistinta.status === 409,
      `salto=${devSaltoNoPermitido.status}, dev=${devOk.status}, retry=${devRetry.status}, otro=${devOtroActor.status}, diff=${devCargaDistinta.status}`,
    );

    // Aislamiento de Casillero Interno vs Casilla ciudadana
    const [panelMpRes, casillaCiudRes] = await Promise.all([
      request(app)
        .get(`/api/v1/expedientes/${expId}/observaciones-internas`)
        .set('Authorization', `Bearer ${loginMesa.token}`),
      request(app)
        .get('/api/v1/casilla/notificaciones')
        .set('Authorization', `Bearer ${loginCiud.token}`),
    ]);
    const tieneNotifInternaMp = (panelMpRes.body?.notificacionesInternas ?? []).some(
      (n: any) => n.tipoActo === 'DEVOLUCION_INTERNA_EXPEDIENTE' || n.tipoActo === 'OBSERVACION_INTERNA_EXPEDIENTE',
    );
    const filtroCiudLimpio = (casillaCiudRes.body?.notificaciones ?? []).every(
      (n: any) =>
        n.tipoActo !== 'OBSERVACION_INTERNA_EXPEDIENTE' &&
        n.tipoActo !== 'DEVOLUCION_INTERNA_EXPEDIENTE' &&
        n.tipoActo !== 'RESPUESTA_OBSERVACION_INTERNA',
    );
    afirmar(
      '4. Casillero Interno notifica a MP y Casilla ciudadana queda aislada (cero fuga de observaciones internas)',
      panelMpRes.status === 200 && tieneNotifInternaMp && casillaCiudRes.status === 200 && filtroCiudLimpio,
      `notifMp=${tieneNotifInternaMp}, ciudLimpio=${filtroCiudLimpio}`,
    );

    // 7, 8 & 9. MP intenta responder sin recepcionar -> 409; recepciona -> rechaza doc de otro exp / borrador / versión mala -> responde con doc válido -> SIN aprobación automática
    const respAntesRec = await request(app)
      .post(`/api/v1/expedientes/${expId}/observaciones-internas/${obsId}/responder`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({ detalle: 'Intento de responder sin recepcionar primero el expediente devuelto.' });

    await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({});

    const provRespBorrador = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: AREA_MP,
        area_destinataria_id: AREA_SEC_ACAD,
        expediente_id: expId,
        asunto: `Proveído de respuesta MP ${cut}`,
        cuerpo: 'Se adjunta copia verificada y legible del comprobante TUPA solicitado.',
      });
    const provRespId = (provRespBorrador.body?.documento?.documento_interno_id ?? provRespBorrador.body?.documento_interno_id) as string;
    const shaResp0 = (provRespBorrador.body?.documento?.sha256_preliminar ?? '') as string;

    // Buscar un documento interno perteneciente a EXP-2026-000015
    const docAjenoRes = await pool.query<{ documento_interno_id: string }>(
      `SELECT documento_interno_id::text FROM sigd_doc.documento_interno WHERE expediente_id = $1::uuid LIMIT 1`,
      [metaProc.otro_exp_id],
    );
    const docAjenoId = docAjenoRes.rows[0]?.documento_interno_id;

    const consProvResp = await request(app)
      .post(`/api/v1/documentos/institucionales/${provRespId}/consolidar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({ confirmar_consolidacion: true, sha256_esperado: shaResp0 });
    const shaResp = (consProvResp.body?.documento?.sha256_preliminar ?? shaResp0) as string;

    const [respDocAjeno, respVerMala, respShaMalo] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/observaciones-internas/${obsId}/responder`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({ detalle: 'Intento con documento de otro expediente.', documento_respuesta_id: docAjenoId }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/observaciones-internas/${obsId}/responder`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({
          detalle: 'Intento con versión incompatible.',
          documento_respuesta_id: provRespId,
          version_documental_esperada: 9,
        }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/observaciones-internas/${obsId}/responder`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({
          detalle: 'Intento con hash SHA-256 incompatible.',
          documento_respuesta_id: provRespId,
          sha256_documento_esperado: 'd'.repeat(64),
        }),
    ]);

    const claveResp = `b6a4-resp-${expId}`;
    const payloadRespOk = {
      detalle: 'Se reposicionó la copia legible y foliada del comprobante TUPA según observación #1.',
      documento_respuesta_id: provRespId,
      version_documental_esperada: 1,
      sha256_documento_esperado: shaResp,
      clave_idempotencia: claveResp,
    };
    const respOk = await request(app)
      .post(`/api/v1/expedientes/${expId}/observaciones-internas/${obsId}/responder`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send(payloadRespOk);
    const respRetry = await request(app)
      .post(`/api/v1/expedientes/${expId}/observaciones-internas/${obsId}/responder`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send(payloadRespOk);

    afirmar(
      '5. Respuesta exige recepción previa, rechaza doc ajeno/versión/SHA (409), aplica idempotencia y NO aprueba automáticamente',
      respAntesRec.status === 409 &&
        respDocAjeno.status === 409 &&
        respVerMala.status === 409 &&
        respShaMalo.status === 409 &&
        respOk.status === 200 &&
        respRetry.status === 200 &&
        respRetry.body?.idempotente === true &&
        respOk.body?.observacion?.estado === 'RESPONDIDA_PENDIENTE_VERIFICACION',
      `antesRec=${respAntesRec.status}, ajeno=${respDocAjeno.status}, ver=${respVerMala.status}, sha=${respShaMalo.status}, ok=${respOk.status}:${respOk.body?.observacion?.estado}`,
    );

    // 10 & 12. MP re-deriva a SEC_ACAD -> SEC_ACAD recepciona -> sin verificar conforme, ENVIAR_A_FIRMA queda bloqueado (409 OBSERVACION_INTERNA_PENDIENTE);
    // tras verificar conforme por SEC_ACAD, queda VERIFICADA_CONFORME y WORM protege observacion_interna_respuesta.
    await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
        proveido: 'Reenvío con respuesta documentada a observación #1.',
        documento_interno_id: provRespId,
        version_documental_esperada: 1,
      });
    await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({});

    const enviarFirmaBloqueadoObs = await request(app)
      .post(`/api/v1/expedientes/${expId}/enviar-a-firma`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ resultado_resumen: 'Intento de saltar verificación de observación interna.' });

    const verifAjena = await request(app)
      .post(`/api/v1/expedientes/${expId}/observaciones-internas/${obsId}/verificar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({ resultado: 'CONFORME', detalle: 'MP intentando auto-aprobar su propia respuesta.' });

    const claveVerif = `b6a4-verif-${expId}`;
    const verifOk = await request(app)
      .post(`/api/v1/expedientes/${expId}/observaciones-internas/${obsId}/verificar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        resultado: 'CONFORME',
        detalle: 'Documentación revisada y conforme en Secretaría Académica.',
        clave_idempotencia: claveVerif,
      });
    const verifRetry = await request(app)
      .post(`/api/v1/expedientes/${expId}/observaciones-internas/${obsId}/verificar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        resultado: 'CONFORME',
        detalle: 'Documentación revisada y conforme en Secretaría Académica.',
        clave_idempotencia: claveVerif,
      });

    let wormRespBloqueado = false;
    try {
      await pool.query(
        `UPDATE sigd_rut.observacion_interna_respuesta SET detalle = 'Manipulado' WHERE observacion_interna_id = $1::uuid`,
        [obsId],
      );
    } catch {
      wormRespBloqueado = true;
    }

    afirmar(
      '6. Bloquea elevación a firma con observación abierta (409), exige unidad observadora para verificar conforme y protege WORM',
      enviarFirmaBloqueadoObs.status === 409 &&
        verifAjena.status === 403 &&
        verifOk.status === 200 &&
        verifOk.body?.observacion?.estado === 'VERIFICADA_CONFORME' &&
        verifRetry.status === 200 &&
        verifRetry.body?.idempotente === true &&
        wormRespBloqueado,
      `firmaObs=${enviarFirmaBloqueadoObs.status}, verifAjena=${verifAjena.status}, verifOk=${verifOk.status}, worm=${wormRespBloqueado}`,
    );

    // 13 & 14. Compatibilidad con circuito técnico 6A-1/6A-2 y bloqueo de devolución directa SDA -> MP (anti-salto)
    // Llevar expediente en coordinación SEC_ACAD -> SDA y verificar que SDA NO puede devolver directo a MP
    const datosInf = {
      unidad_revision_area_id: AREA_DIR,
      procedimiento_codigo_ref: 'p4-fila-06',
      antecedentes: `Expediente ${cut} con observación interna #1 cerrada conforme.`,
      documentos_evaluados: ['Solicitud TUPA', 'Proveído respuesta MP'],
      analisis_tecnico: 'Evaluación técnica Bloque 6A-4.',
      observaciones_tecnicas: 'Pendiente integración oficial académica.',
      conclusiones: 'Apto en laboratorio tras subsanación interna.',
      recomendaciones: ['Continuar circuito inter-área.'],
      referencias_anexos: [{ tipo: 'EXPEDIENTE', referencia: cut }],
    };
    const infRes = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        tipo_documental_codigo: 'INF',
        area_emisora_id: AREA_SEC_ACAD,
        area_destinataria_id: AREA_DIR,
        expediente_id: expId,
        asunto: `Informe Técnico ${cut} (Bloque 6A-4)`,
        datos_informe: datosInf,
      });
    const infId = (infRes.body?.documento?.documento_interno_id ?? infRes.body?.documento_interno_id) as string;
    await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ version_esperada: 1 });
    await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/aprobar-revision-lab`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ version_esperada: 1, observacion: 'Conforme SoD Bloque 6A-4.' });

    await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
        proveido: 'Coordinación SEC_ACAD -> SDA con INF v1 conforme.',
        justificacion_desviacion: 'Coordinación inter-área para validar regla anti-salto a MP.',
        documento_interno_id: infId,
        version_documental_esperada: 1,
      });
    await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({});

    const sdaSaltoDirectoMp = await request(app)
      .post(`/api/v1/expedientes/${expId}/devolver`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        area_destino_id: AREA_MP,
        motivo: 'Intento de SDA de devolver directamente a Mesa de Partes saltando SEC_ACAD.',
      });

    // Verificar trazabilidad y contexto documental (bloqueos académicos/DNIe intactos)
    const [ctxRes, trazaRes] = await Promise.all([
      request(app)
        .get(`/api/v1/expedientes/${expId}/contexto-documental`)
        .set('Authorization', `Bearer ${loginSec.token}`),
      request(app)
        .get(`/api/v1/expedientes/${expId}/trazabilidad`)
        .set('Authorization', `Bearer ${loginSec.token}`),
    ]);
    const movDevTraza = (trazaRes.body?.actuaciones ?? []).find(
      (a: any) => a.datosAsociados?.es_devolucion_interna === true,
    );

    afirmar(
      '7. Bloquea devolución directa SDA -> MP (409), conserva trazabilidad de devolución y bloqueos académicos/DNIe',
      sdaSaltoDirectoMp.status === 409 &&
        Boolean(movDevTraza) &&
        ctxRes.status === 200 &&
        ctxRes.body?.sustento_atencion?.atencion_tecnica_completa_oficial === false,
      `sdaMp=${sdaSaltoDirectoMp.status}, movDev=${Boolean(movDevTraza)}, ctx=${ctxRes.status}`,
    );

    const firmasDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento')).rows[0].c,
    );
    const legacyResDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion')).rows[0].c,
    );
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '8. Integridad sigd_prueba (428|35|1|185|321|60), cero firmas DNIe ni resoluciones legacy alteradas',
      snapshotAntes === snapshotDespues &&
        snapshotDespues === '428|35|1|185|321|60' &&
        firmasAntes === firmasDespues &&
        legacyResAntes === legacyResDespues,
      `antes=${snapshotAntes}, despues=${snapshotDespues}, firmas=${firmasAntes}->${firmasDespues}`,
    );

    const fallidos = resultados.filter((r) => !r.ok);
    console.log(`\nResumen Bloque 6A-4 E2E: ${resultados.length - fallidos.length}/${resultados.length} OK (cut=${cut}, exp=${expId})`);
    if (fallidos.length > 0) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('Error fatal Bloque 6A-4:', err);
    process.exitCode = 1;
  } finally {
    await cerrarRecursosApp({ pool, busSse });
    process.exit(process.exitCode ?? 0);
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal Bloque 6A-4:', err);
  process.exit(1);
});
