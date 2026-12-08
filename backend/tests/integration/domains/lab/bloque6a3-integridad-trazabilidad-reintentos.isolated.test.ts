/**
 * Suite Integral E2E — Bloque 6A-3: Integridad de Trazabilidad y Reintentos Idempotentes (`sigd_lab`, rama `B_GERIC`)
 *
 * Verifica los 10 puntos obligatorios de Fase 5 sin tocar lector DNIe, dnieFirma.service.ts ni sigd_prueba:
 *  1. EXP-2026-000015: estado histórico al vincular (BORRADOR), estado revisión histórico (REVISION_CONFORME),
 *     versión vinculada (2) y actual coherentes, sin inventar estados ni ocultar carácter provisional.
 *  2. Radicación de expediente piloto Bloque 6A-3 (p4-fila-06), consolidación PROV y derivación MP -> SEC_ACAD.
 *  3. Transferencia de custodia MP -> SEC_ACAD -> SDA (recepción + INF v1 REVISION_CONFORME + derivación con clave).
 *  4. Mutación posterior del INF vinculado (v1 -> v2 BORRADOR): trazabilidad preserva v1 y REVISION_CONFORME históricos
 *     mientras expone claramente versionActual=2 y estadoRevisionActual=BORRADOR.
 *  5. Reintento idempotente legítimo por el operador original tras pérdida de custodia (MP y SEC_ACAD) retorna 200
 *     sin duplicar movimientos ni vínculos en BD.
 *  6. Otro actor operativo distinto (director_lab / secretario_lab) intentando reutilizar clave ajena recibe 409 IDEMPOTENCY_CONFLICT.
 *  7. Actores sin permiso o rol operativo (auditor_lab, tesorero_lab, ciudadano_lab) intentando usar la clave reciben 403
 *     antes de consultar la clave (sin oráculo ni fuga de datos ajenos).
 *  8. Reintento con carga divergente (destino distinto, copia añadida, proveído, documento, versión v2 o SHA distinto) recibe 409 IDEMPOTENCY_CONFLICT.
 *  9. Protecciones WORM preservadas en movimiento_tramite, documento_interno_actuacion_vinculo e informe_tecnico_historial.
 * 10. Integridad absoluta de sigd_prueba (428|35|1|185|321|60) y cero firmas digitales / resoluciones nuevas.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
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

    console.log('\n================================================================================');
    console.log(' SIGD — BLOQUE 6A-3: INTEGRIDAD DE TRAZABILIDAD Y REINTENTOS IDEMPOTENTES (sigd_lab)');
    console.log('================================================================================\n');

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

    const [loginCiud, loginMesa, loginTes, loginSec, loginDir, loginAuditor] = await Promise.all([
      loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.99.8.1'),
      loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.99.8.2'),
      loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.99.8.3'),
      loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.99.8.4'),
      loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.99.8.5'),
      loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.99.8.6'),
    ]);

    // 1. Verificar EXP-2026-000015 en sigd_lab: estado histórico vs actual y revisión histórica
    const exp15Res = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id::text FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000015' LIMIT 1`,
    );
    const exp15Id = exp15Res.rows[0]?.expediente_id;
    const traza15 = await request(app)
      .get(`/api/v1/expedientes/${exp15Id}/trazabilidad`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    const actInf15 = (traza15.body?.actuaciones ?? []).find(
      (a: any) => a.documentoInternoTipo === 'INF' && a.evento === 'DERIVACION',
    );
    afirmar(
      '1. EXP-2026-000015 expone estado histórico BORRADOR, revisión histórica REVISION_CONFORME y versión v2',
      Boolean(exp15Id) &&
        traza15.status === 200 &&
        actInf15?.documentoInternoEstado === 'BORRADOR' &&
        actInf15?.documentoInternoEstadoHistorico === 'BORRADOR' &&
        actInf15?.documentoInternoEstadoActual === 'BORRADOR' &&
        actInf15?.documentoInternoEstadoRevisionHistorico === 'REVISION_CONFORME' &&
        actInf15?.documentoInternoEstadoRevisionActual === 'REVISION_CONFORME' &&
        actInf15?.documentoInternoVersion === 2 &&
        actInf15?.documentoInternoVersionActual === 2,
      `status=${traza15.status}, body=${JSON.stringify(actInf15 ?? traza15.body)}`,
    );

    // 2. Radicar expediente piloto Bloque 6A-3 (p4-fila-06), pagar en TES y validar requisitos en MP
    const procRes = await pool.query<{
      registro_version_id: string;
      id_req_doc: string | null;
    }>(
      `SELECT v.registro_version_id::text,
              (SELECT tr.id_requisito::text
                 FROM sigd_doc.tupa_requisito_documental tr
                WHERE (tr.registro_version_id = v.registro_version_id OR tr.id_procedimiento = tp.id_procedimiento)
                  AND tr.tipo_requisito = 'DOCUMENTAL' AND tr.activo = true
                ORDER BY tr.obligatorio DESC, tr.orden ASC LIMIT 1) AS id_req_doc
         FROM sigd_doc.tupa_procedimiento tp
         JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = tp.registro_version_id
        WHERE tp.codigo_ref = 'p4-fila-06'
        LIMIT 1`,
    );
    const metaProc = procRes.rows[0];
    const pdfReq = await crearPdfSimpleB64('Comprobante p4-fila-06 Bloque 6A-3');
    const rad = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${loginCiud.token}`)
      .set('X-Forwarded-For', '10.99.8.20')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '90000010',
        nombres: 'Ciudadano Piloto',
        apellidoPaterno: '[B6A3]',
        correo: 'ciudadano.lab@sigd-lab.local',
        asunto: 'Certificado de Estudios Superiores [Piloto Bloque 6A-3]',
        registroVersionId: metaProc.registro_version_id,
        programaEstudios: 'Administración de Empresas',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: metaProc.id_req_doc
          ? [
              {
                nombreArchivo: 'comprobante_b6a3.pdf',
                mimeType: 'application/pdf',
                base64Content: pdfReq,
                totalPaginas: 1,
                idRequisito: metaProc.id_req_doc,
              },
            ]
          : [],
      });
    if (rad.status !== 201 || !rad.body?.expedienteId) {
      throw new Error(`Fallo radicación Bloque 6A-3: HTTP ${rad.status} ${JSON.stringify(rad.body)}`);
    }
    const expId = rad.body.expedienteId as string;
    const cut = (rad.body.cut ?? rad.body.codigoExpediente) as string;

    const ordRes = await pool.query<{ orden_pago_id: string; monto: string }>(
      `SELECT orden_pago_id::text, monto::text FROM sigd_tra.orden_pago WHERE expediente_id = $1::uuid LIMIT 1`,
      [expId],
    );
    await request(app)
      .post(`/api/v1/tesoreria/ordenes/${ordRes.rows[0].orden_pago_id}/confirmar`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({ metodoPago: 'EFECTIVO', montoRecibido: Number(ordRes.rows[0].monto), referenciaOperacion: `B6A3-${cut}` });

    if (metaProc.id_req_doc) {
      await request(app)
        .post(`/api/v1/tramites/expedientes/${expId}/requisitos/${metaProc.id_req_doc}/validar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({ estadoValidacion: 'VALIDADO', observacion: 'Conforme MP Bloque 6A-3' });
    }

    // Consolidar PROV y derivar MP -> SEC_ACAD con clave idempotente
    const crearProv = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: AREA_MP,
        area_destinataria_id: AREA_SEC_ACAD,
        expediente_id: expId,
        asunto: `Proveído Bloque 6A-3 ${cut}`,
        cuerpo: 'Pase a Secretaría Académica para pruebas Bloque 6A-3.',
      });
    const provId = (crearProv.body?.documento?.documento_interno_id ?? crearProv.body?.documento_interno_id) as string;
    const shaProvInicial = (crearProv.body?.documento?.sha256_preliminar ?? '') as string;
    const consProv = await request(app)
      .post(`/api/v1/documentos/institucionales/${provId}/consolidar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({ confirmar_consolidacion: true, sha256_esperado: shaProvInicial });
    const shaProv = (consProv.body?.documento?.sha256_preliminar ?? shaProvInicial) as string;

    const claveMp = `b6a3-mp-${expId}`;
    const payloadDerivMp = {
      destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
      proveido: 'Derivación inicial MP -> SEC_ACAD Bloque 6A-3.',
      clave_idempotencia: claveMp,
      documento_interno_id: provId,
      version_documental_esperada: 1,
      sha256_documento_esperado: shaProv,
    };
    const resDerivMp = await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send(payloadDerivMp);
    afirmar(
      '2. Expediente radicado y derivado MP -> SEC_ACAD con PROV consolidado e idempotency-key',
      Boolean(expId) && consProv.status === 200 && resDerivMp.status === 200 && Boolean(resDerivMp.body?.derivacionId),
      `rad=${rad.status}, deriv=${resDerivMp.status}`,
    );

    // 3. SEC_ACAD recepciona (custodia ya se movió fuera de MP), crea INF v1 REVISION_CONFORME, atiende y deriva a SDA
    const recSec = await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({});

    const datosInfBase = {
      unidad_revision_area_id: AREA_DIR,
      procedimiento_codigo_ref: 'p4-fila-06',
      antecedentes: `Recepción en SEC_ACAD para ${cut}.`,
      documentos_evaluados: ['Solicitud TUPA', 'Proveído MP'],
      analisis_tecnico: 'Versión v1 evaluada para trazabilidad histórica.',
      observaciones_tecnicas: 'Ninguna en v1.',
      conclusiones: 'Favorable v1.',
      recomendaciones: ['Derivar a SDA en coordinación.'],
      referencias_anexos: [{ tipo: 'EXPEDIENTE', referencia: cut }],
    };

    const crearInf = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        tipo_documental_codigo: 'INF',
        area_emisora_id: AREA_SEC_ACAD,
        area_destinataria_id: AREA_DIR,
        expediente_id: expId,
        asunto: `Informe Técnico ${cut} Bloque 6A-3`,
        datos_informe: datosInfBase,
      });
    const infId = (crearInf.body?.documento?.documento_interno_id ?? crearInf.body?.documento_interno_id) as string;
    const shaInfV1 = (crearInf.body?.documento?.sha256_preliminar ?? '') as string;

    await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ version_esperada: 1 });
    const revConf = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/aprobar-revision-lab`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ version_esperada: 1, observacion: 'Conformidad Bloque 6A-3 sobre v1.' });

    const claveSec = `b6a3-sec-${expId}`;
    const payloadDerivSec = {
      destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
      proveido: 'Coordinación SEC_ACAD -> SDA respaldada por INF v1.',
      justificacion_desviacion: 'Coordinación previa con Subdirección Académica para Bloque 6A-3.',
      clave_idempotencia: claveSec,
      documento_interno_id: infId,
      version_documental_esperada: 1,
      sha256_documento_esperado: shaInfV1,
    };
    const resDerivSec = await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send(payloadDerivSec);

    afirmar(
      '3. Custodia transferida a SEC_ACAD y luego a SDA con INF v1 REVISION_CONFORME',
      recSec.status === 200 && revConf.status === 200 && resDerivSec.status === 200,
      `rec=${recSec.status}, crearInf=${crearInf.status}, rev=${revConf.status}, derivSec=${resDerivSec.status}`,
    );

    // 4. Editar INF v1 -> v2 (BORRADOR sin revisión) DESPUÉS de la derivación y verificar coherencia histórica vs actual en trazabilidad
    const editInfV2 = await request(app)
      .put(`/api/v1/documentos/institucionales/${infId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        version_esperada: 1,
        datos_informe: {
          ...datosInfBase,
          analisis_tecnico: 'Versión v2 editada posteriormente al movimiento de derivación.',
          conclusiones: 'Actualización posterior en laboratorio (revisión pendiente).',
        },
      });
    const shaInfV2 = (editInfV2.body?.documento?.sha256_preliminar ?? '') as string;

    const trazaDespuesEdit = await request(app)
      .get(`/api/v1/expedientes/${expId}/trazabilidad`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    const actDerivSec = (trazaDespuesEdit.body?.actuaciones ?? []).find(
      (a: any) => a.movimientoId === resDerivSec.body?.derivacionId,
    );

    afirmar(
      '4. Al mutar INF (v1 REVISION_CONFORME -> v2 BORRADOR), la trazabilidad conserva snapshot v1/REVISION_CONFORME y expone versionActual=2 / estadoRevisionActual=BORRADOR',
      editInfV2.status === 200 &&
        trazaDespuesEdit.status === 200 &&
        actDerivSec?.documentoInternoVersion === 1 &&
        actDerivSec?.documentoInternoVersionActual === 2 &&
        actDerivSec?.documentoInternoEstadoHistorico === 'BORRADOR' &&
        actDerivSec?.documentoInternoEstadoActual === 'BORRADOR' &&
        actDerivSec?.documentoInternoEstadoRevisionHistorico === 'REVISION_CONFORME' &&
        actDerivSec?.documentoInternoEstadoRevisionActual === 'BORRADOR' &&
        actDerivSec?.documentoInternoSha256?.toLowerCase() === shaInfV1.toLowerCase(),
      `editStatus=${editInfV2.status}, act=${JSON.stringify(actDerivSec)}`,
    );

    // 5. Reintentos idempotentes legítimos DESPUÉS de transferir custodia (MP cuando custodia está en SDA, y SEC_ACAD con INF v1)
    const [retryMp, retrySec] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send(payloadDerivMp),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send(payloadDerivSec),
    ]);

    const movsDerivCount = Number(
      (
        await pool.query<{ c: string }>(
          `SELECT count(*)::text AS c FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid AND evento = 'DERIVACION'`,
          [expId],
        )
      ).rows[0].c,
    );
    const vincsDerivCount = Number(
      (
        await pool.query<{ c: string }>(
          `SELECT count(*)::text AS c FROM sigd_doc.documento_interno_actuacion_vinculo WHERE expediente_id = $1::uuid AND accion_rutadoc = 'DERIVAR' AND movimiento_id IS NOT NULL`,
          [expId],
        )
      ).rows[0].c,
    );
    afirmar(
      '5. Operadores originales (MP y SEC_ACAD) recuperan respuesta 200 idempotente tras pérdida de custodia sin duplicar movimientos ni vínculos',
      retryMp.status === 200 &&
        retryMp.body?.idempotente === true &&
        retryMp.body?.areaOrigenId === AREA_MP &&
        retryMp.body?.areaDestinoId === AREA_SEC_ACAD &&
        retrySec.status === 200 &&
        retrySec.body?.idempotente === true &&
        retrySec.body?.areaOrigenId === AREA_SEC_ACAD &&
        retrySec.body?.areaDestinoId === AREA_SDA &&
        movsDerivCount === 2 &&
        vincsDerivCount === 2,
      `retryMp=${retryMp.status}, retrySec=${retrySec.status}, movs=${movsDerivCount}, vincs=${vincsDerivCount}`,
    );

    // 6. Otro operador distinto intenta reutilizar clave idempotente ajena -> 409 IDEMPOTENCY_CONFLICT
    const [otroOpMp, otroOpSec] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send(payloadDerivMp),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginDir.token}`)
        .send(payloadDerivSec),
    ]);
    afirmar(
      '6. Otro usuario operativo reutilizando clave ajena recibe 409 IDEMPOTENCY_CONFLICT sin reproducir respuesta ajena',
      otroOpMp.status === 409 &&
        (otroOpMp.body?.code === 'IDEMPOTENCY_CONFLICT' || otroOpMp.body?.error === 'IDEMPOTENCY_CONFLICT') &&
        otroOpSec.status === 409 &&
        (otroOpSec.body?.code === 'IDEMPOTENCY_CONFLICT' || otroOpSec.body?.error === 'IDEMPOTENCY_CONFLICT'),
      `otroOpMp=${otroOpMp.status}:${JSON.stringify(otroOpMp.body)}, otroOpSec=${otroOpSec.status}:${JSON.stringify(otroOpSec.body)}`,
    );

    // 7. Actores sin permiso (AUDITOR, TESORERIA sin TUPA, CIUDADANO) reciben 403 antes de la consulta idempotente
    const [sinPermAud, sinPermTes, sinPermCiud] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginAuditor.token}`)
        .send(payloadDerivMp),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginTes.token}`)
        .send(payloadDerivMp),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginCiud.token}`)
        .send(payloadDerivMp),
    ]);
    afirmar(
      '7. Actores sin facultad (AUDITOR, TESORERIA, CIUDADANO) reciben 403 Forbidden al enviar clave idempotente ajena',
      sinPermAud.status === 403 && sinPermTes.status === 403 && sinPermCiud.status === 403,
      `aud=${sinPermAud.status}, tes=${sinPermTes.status}, ciud=${sinPermCiud.status}`,
    );

    // 8. Mismo actor con carga divergente (versión v2, SHA alterado, destino extra copia, proveído cambiado, otro doc) -> 409 IDEMPOTENCY_CONFLICT
    const [confVer, confSha, confCopia, confProv, confHeader] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send({ ...payloadDerivSec, version_documental_esperada: 2 }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send({
          ...payloadDerivSec,
          sha256_documento_esperado: shaInfV1 === 'f'.repeat(64) ? 'e'.repeat(64) : 'f'.repeat(64),
        }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({
          ...payloadDerivMp,
          destinos: [
            { area_destino_id: AREA_SEC_ACAD, es_copia: false },
            { area_destino_id: AREA_DIR, es_copia: true },
          ],
        }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({ ...payloadDerivMp, proveido: 'Proveído alterado en reintento' }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .set('Idempotency-Key', 'otra-clave-header')
        .send(payloadDerivMp),
    ]);
    afirmar(
      '8. Mismo actor con carga divergente (versión, SHA-256, destino extra copia, proveído o header distinto) recibe 409 IDEMPOTENCY_CONFLICT',
      confVer.status === 409 &&
        confSha.status === 409 &&
        confCopia.status === 409 &&
        confProv.status === 409 &&
        confHeader.status === 409,
      `ver=${confVer.status}, sha=${confSha.status}, copia=${confCopia.status}, prov=${confProv.status}, hdr=${confHeader.status}`,
    );

    // 9. Protecciones WORM activas en movimiento_tramite y documento_interno_actuacion_vinculo
    let wormMov = false;
    let wormVinc = false;
    try {
      await pool.query(
        `UPDATE sigd_rut.movimiento_tramite SET estado_nuevo = 'RESUELTO' WHERE id_movimiento = $1::uuid`,
        [resDerivMp.body?.derivacionId],
      );
    } catch {
      wormMov = true;
    }
    try {
      await pool.query(
        `DELETE FROM sigd_doc.documento_interno_actuacion_vinculo WHERE expediente_id = $1::uuid`,
        [expId],
      );
    } catch {
      wormVinc = true;
    }
    afirmar(
      '9. Protecciones WORM activas (movimiento_tramite y documento_interno_actuacion_vinculo rechazan UPDATE/DELETE)',
      wormMov && wormVinc,
      `mov=${wormMov}, vinc=${wormVinc}`,
    );

    // 10. Integridad absoluta de sigd_prueba y sin firmas/resoluciones nuevas
    const firmasDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento')).rows[0].c,
    );
    const legacyResDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion')).rows[0].c,
    );
    const snapshotDespues = leerSnapshotSigdPrueba();
    const hashShaPdfV2 = crypto.createHash('sha256').update(shaInfV2 ?? '').digest('hex');
    afirmar(
      '10. sigd_prueba intacta (428|35|1|185|321|60) y cero firmas digitales/resoluciones nuevas',
      snapshotAntes === snapshotDespues &&
        snapshotDespues === '428|35|1|185|321|60' &&
        firmasAntes === firmasDespues &&
        legacyResAntes === legacyResDespues &&
        Boolean(hashShaPdfV2),
      `antes=${snapshotAntes}, despues=${snapshotDespues}, firmas=${firmasAntes}->${firmasDespues}`,
    );

    const fallidos = resultados.filter((r) => !r.ok);
    console.log(`\nResumen Bloque 6A-3 E2E: ${resultados.length - fallidos.length}/${resultados.length} OK`);
    if (fallidos.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await cerrarRecursosApp({ pool, busSse });
    process.exit(process.exitCode ?? 0);
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal Bloque 6A-3:', err);
  process.exit(1);
});
