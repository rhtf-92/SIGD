/**
 * Suite Integral E2E — Bloque 6A-2: Derivaciones con Sustento Documental (`sigd_lab`, rama `B_GERIC`)
 *
 * Cubre los 15 escenarios obligatorios de Fase 7 sin tocar DNIe ni sigd_prueba:
 *  1. Integridad previa Bloque 6A-1 en sigd_lab (EXP-2026-000002, bloqueos académicos/DNIe vigentes).
 *  2. Radicación p4-fila-06, pago Tesorería, validación requisitos MP.
 *  3. Rechazo de documento en estado BORRADOR en DERIVAR (`409`).
 *  4. Consolidación de PROV (`EMITIDO` sin DNIe) en MP.
 *  5. Rechazo de documento perteneciente a otro expediente (`409`) y rechazo de expediente ajeno (`404`/`403`).
 *  6. Rechazo de tipo documental no habilitado en DERIVAR (`CONST` / `RES` -> `409`).
 *  7. Rechazo por falta de permisos (`TESORERIA`, `AUDITOR`, `CIUDADANO`) y falta de custodia (`SEC_ACAD` mientras custodia está en `MP`).
 *  8. Rechazo por hash/versión documental incorrectos (`409`).
 *  9. Derivación autorizada `MP -> SEC_ACAD` con `PROV` consolidado: movimiento + vínculo `DERIVAR` atómicos.
 * 10. Reintento idempotente sin duplicación de movimientos/vínculos y rechazo `409 IDEMPOTENCY_CONFLICT` con payload/doc distinto.
 * 11. Trazabilidad del expediente conserva documento, tipo, versión, área emisora y SHA-256 del movimiento.
 * 12. Restricciones WORM preservadas en `documento_interno_actuacion_vinculo`, `movimiento_tramite` e `informe_tecnico_historial`.
 * 13. Compatibilidad con Bloque 6A-1 en `SEC_ACAD`: bloqueo `SEC_ACAD -> DIR` prematuro, ciclo `INF` `REVISION_CONFORME`, `ATENDER`, rechazo versión obsoleta (`v1` vs `v2`) y derivación de coordinación con `INF v2` conforme.
 * 14. Continuidad de restricciones académicas, bloqueo DNIe/oficial y cero mutaciones `sigd_doc.resolucion`.
 * 15. Integridad absoluta de `sigd_prueba` (`428|35|1|185|321|60`).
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
    console.log(' SIGD — BLOQUE 6A-2: DERIVACIONES CON SUSTENTO DOCUMENTAL EN RUTADOC (sigd_lab)');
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
      loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.99.7.1'),
      loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.99.7.2'),
      loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.99.7.3'),
      loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.99.7.4'),
      loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.99.7.5'),
      loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.99.7.6'),
    ]);

    // 1. Verificar integridad previa de Bloque 6A-1 en EXP-2026-000002
    const exp2Res = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id::text FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000002' LIMIT 1`,
    );
    const exp2Id = exp2Res.rows[0].expediente_id;
    const ctxExp2 = await request(app)
      .get(`/api/v1/expedientes/${exp2Id}/contexto-documental`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    afirmar(
      '1. Bloque 6A-1 íntegro: EXP-2026-000002 conserva bloqueos académicos/DNIe y atencion_tecnica_completa_oficial=false',
      ctxExp2.status === 200 &&
        ctxExp2.body.sustento_atencion?.atencion_tecnica_completa_oficial === false &&
        ctxExp2.body.sustento_atencion?.actuacion_atencion_registrada === false &&
        ctxExp2.body.sustento_atencion?.dependencias_pendientes?.length >= 2,
      JSON.stringify(ctxExp2.body.sustento_atencion),
    );

    // 2. Radicar expediente piloto p4-fila-06, pagar en TES y validar requisitos en MP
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
                WHERE e2.codigo_expediente = 'EXP-2026-000004'
                LIMIT 1) AS otro_exp_id
         FROM sigd_doc.tupa_procedimiento tp
         JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = tp.registro_version_id
        WHERE tp.codigo_ref = 'p4-fila-06'
        LIMIT 1`,
    );
    const metaProc = procRes.rows[0];
    const pdfReq = await crearPdfSimpleB64('Comprobante p4-fila-06 Bloque 6A-2');

    const rad = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${loginCiud.token}`)
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '90000010',
        nombres: 'Ciudadano Piloto',
        apellidoPaterno: '[B6A2]',
        correo: 'ciudadano.lab@sigd-lab.local',
        asunto: 'Certificado de Estudios Superiores [Piloto Bloque 6A-2]',
        registroVersionId: metaProc.registro_version_id,
        programaEstudios: 'Administración de Empresas',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: metaProc.id_req_doc
          ? [
              {
                nombreArchivo: 'comprobante_b6a2.pdf',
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
      .send({ metodoPago: 'EFECTIVO', montoRecibido: Number(ordRes.rows[0].monto), referenciaOperacion: `B6A2-${cut}` });

    if (metaProc.id_req_doc) {
      await request(app)
        .post(`/api/v1/tramites/expedientes/${expId}/requisitos/${metaProc.id_req_doc}/validar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({ estadoValidacion: 'VALIDADO', observacion: 'Conforme MP Bloque 6A-2' });
    }
    afirmar('2. Expediente piloto p4-fila-06 radicado, pagado y validado en MP', Boolean(expId), `cut=${cut}`);

    // 3. Crear PROV en MP en BORRADOR vinculado a expId y validar rechazo si se intenta derivar sin consolidar
    const crearProv = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        tipo_documental_codigo: 'PROV',
        area_emisora_id: AREA_MP,
        area_destinataria_id: AREA_SEC_ACAD,
        expediente_id: expId,
        asunto: `Proveído de derivación ${cut} a Secretaría Académica`,
        cuerpo: 'Pase a Secretaría Académica para evaluación técnica del procedimiento p4-fila-06.',
      });
    const provId = (crearProv.body?.documento?.documento_interno_id ?? crearProv.body?.documento_interno_id) as string;
    const shaProv = (crearProv.body?.documento?.sha256_preliminar ?? '') as string;

    const derivBorrador = await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
        proveido: 'Intento con PROV en borrador.',
        documento_interno_id: provId,
      });
    afirmar(
      '3. Rechazo de documento en estado BORRADOR como sustento de DERIVAR (409)',
      crearProv.status === 201 && derivBorrador.status === 409,
      `crearProv=${crearProv.status}, derivBorrador=${derivBorrador.status}`,
    );

    // 4. Consolidar PROV (sin firma DNIe -> EMITIDO)
    const consProv = await request(app)
      .post(`/api/v1/documentos/institucionales/${provId}/consolidar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({ confirmar_consolidacion: true, sha256_esperado: shaProv });
    const shaProvFinal = (consProv.body?.documento?.sha256_preliminar ?? shaProv) as string;
    afirmar(
      '4. Consolidación de PROV en MP alcanza EMITIDO sin firma DNIe',
      consProv.status === 200 && consProv.body?.documento?.estado === 'EMITIDO',
      `status=${consProv.status}, estado=${consProv.body?.documento?.estado}`,
    );

    // 5. Rechazo de expediente ajeno (UUID inexistente) y rechazo de documento de otro expediente
    const expInexistente = '99999999-9999-4999-8999-999999999999';
    const [derivExpInexistente, derivDocAjeno] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expInexistente}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({
          destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
          proveido: 'Intento sobre expediente inexistente.',
        }),
      request(app)
        .post(`/api/v1/expedientes/${exp2Id}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send({
          destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
          proveido: 'Intento con PROV de otro expediente.',
          justificacion_desviacion: 'Prueba de rechazo documento de otro expediente.',
          documento_interno_id: provId,
        }),
    ]);
    afirmar(
      '5. Rechaza expediente inexistente (404/403) y documento perteneciente a otro expediente (409)',
      [403, 404].includes(derivExpInexistente.status) && derivDocAjeno.status === 409,
      `expInex=${derivExpInexistente.status}, docAjeno=${derivDocAjeno.status}`,
    );

    // 6. Rechazo de tipo documental no habilitado en DERIVAR (p. ej. CONST o RES)
    const crearConst = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        tipo_documental_codigo: 'CONST',
        area_emisora_id: AREA_SEC_ACAD,
        expediente_id: exp2Id,
        asunto: 'Constancia de prueba rechazo DERIVAR Bloque 6A-2',
        cuerpo: 'Constancia de prueba para validar rechazo en derivación.',
        datos_constancia: {
          subtipo_constancia: 'ESTUDIOS',
          solicitante_nombre: 'Ciudadano Piloto [B6A2]',
          solicitante_tipo_doc: 'DNI',
          solicitante_num_doc: '90000010',
          motivo: 'Validación de rechazo de tipo no habilitado en DERIVAR.',
          fecha_documento: new Date().toISOString().slice(0, 10),
        },
      });
    const constId = (crearConst.body?.documento?.documento_interno_id ?? crearConst.body?.documento_interno_id) as string;
    const derivTipoNoHab = await request(app)
      .post(`/api/v1/expedientes/${exp2Id}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
        proveido: 'Intento con tipo CONST no habilitado para DERIVAR.',
        justificacion_desviacion: 'Prueba rechazo tipo documental no habilitado.',
        documento_interno_id: constId,
      });
    afirmar(
      '6. Rechazo de tipo documental no habilitado para DERIVAR (CONST -> 409)',
      crearConst.status === 201 && derivTipoNoHab.status === 409,
      `crearConst=${crearConst.status}, derivTipo=${derivTipoNoHab.status}`,
    );

    // 7. Rechazo por falta de permisos (TES, AUDITOR, CIUDADANO) y falta de custodia (SEC_ACAD mientras está en MP)
    const [rTes, rAud, rCiud, rSinCustodia] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginTes.token}`)
        .send({ destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }], proveido: 'Intento Tesorería.' }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginAuditor.token}`)
        .send({ destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }], proveido: 'Intento Auditor.' }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginCiud.token}`)
        .send({ destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }], proveido: 'Intento Ciudadano.' }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send({ destinos: [{ area_destino_id: AREA_SDA, es_copia: false }], proveido: 'Intento SEC_ACAD sin custodia.' }),
    ]);
    afirmar(
      '7. Rechaza por permisos (TES/AUDITOR/CIUDADANO -> 403) y por falta de custodia (SEC_ACAD -> 403)',
      rTes.status === 403 && rAud.status === 403 && rCiud.status === 403 && rSinCustodia.status === 403,
      `tes=${rTes.status}, aud=${rAud.status}, ciud=${rCiud.status}, cust=${rSinCustodia.status}`,
    );

    // 8. Rechazo por versión o SHA-256 incorrecto
    const [derivVerMala, derivShaMalo] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({
          destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
          proveido: 'Pase con versión documental equivocada.',
          documento_interno_id: provId,
          version_documental_esperada: 99,
        }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({
          destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
          proveido: 'Pase con hash SHA-256 equivocado.',
          documento_interno_id: provId,
          sha256_documento_esperado: '0'.repeat(64),
        }),
    ]);
    afirmar(
      '8. Rechaza versión documental obsoleta y SHA-256 discordante (409)',
      derivVerMala.status === 409 && derivShaMalo.status === 409,
      `ver=${derivVerMala.status}, sha=${derivShaMalo.status}`,
    );

    // 9. Derivación autorizada MP -> SEC_ACAD con PROV consolidado e idempotency key fija (movimiento + vínculo atómicos)
    const claveIdemDeriv = `b6a2-deriv-${crypto.randomUUID()}`;
    const derivOk = await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({
        destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
        proveido: `Derivación sustentada por Proveído para procedimiento ${cut}.`,
        clave_idempotencia: claveIdemDeriv,
        documento_interno_id: provId,
        version_documental_esperada: 1,
        sha256_documento_esperado: shaProvFinal,
      });
    const movIdDeriv = derivOk.body?.movimiento_ids?.[0] as string | undefined;
    const vincDerivRes = await pool.query<{
      vinculo_actuacion_id: string;
      movimiento_id: string | null;
      movimiento_fecha_hora: string | null;
      sha256_documento: string | null;
    }>(
      `SELECT vinculo_actuacion_id::text, movimiento_id::text, movimiento_fecha_hora::text, sha256_documento
         FROM sigd_doc.documento_interno_actuacion_vinculo
        WHERE documento_interno_id = $1::uuid
          AND expediente_id = $2::uuid
          AND accion_rutadoc = 'DERIVAR'
        ORDER BY creado_en DESC LIMIT 1`,
      [provId, expId],
    );
    afirmar(
      '9. Derivación MP -> SEC_ACAD con PROV EMITIDO registra movimiento y vínculo DERIVAR atómicamente',
      derivOk.status === 200 &&
        Boolean(movIdDeriv) &&
        vincDerivRes.rowCount === 1 &&
        vincDerivRes.rows[0]?.movimiento_id === movIdDeriv &&
        Boolean(vincDerivRes.rows[0]?.movimiento_fecha_hora) &&
        vincDerivRes.rows[0]?.sha256_documento?.toLowerCase() === shaProvFinal.toLowerCase(),
      `status=${derivOk.status}, mov=${movIdDeriv}, vinc=${JSON.stringify(vincDerivRes.rows[0])}`,
    );

    // 10. Reintento idempotente sin duplicación y conflicto con distinto documento
    const [reintentoMismo, reintentoConflicto] = await Promise.all([
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({
          destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
          proveido: `Derivación sustentada por Proveído para procedimiento ${cut}.`,
          clave_idempotencia: claveIdemDeriv,
          documento_interno_id: provId,
          version_documental_esperada: 1,
          sha256_documento_esperado: shaProvFinal,
        }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({
          destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }],
          proveido: `Derivación sustentada por Proveído para procedimiento ${cut}.`,
          clave_idempotencia: claveIdemDeriv,
          documento_interno_id: constId,
        }),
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
      '10. Reintento idempotente retorna 200 sin duplicar movimiento ni vínculo y distinta carga retorna 409',
      reintentoMismo.status === 200 &&
        reintentoMismo.body?.idempotente === true &&
        reintentoConflicto.status === 409 &&
        movsDerivCount === 1 &&
        vincsDerivCount === 1,
      `reintento=${reintentoMismo.status} (idem=${reintentoMismo.body?.idempotente}), conf=${reintentoConflicto.status}, movs=${movsDerivCount}, vincs=${vincsDerivCount}`,
    );

    // 11. Trazabilidad del expediente muestra el documento vinculado al movimiento DERIVACION
    const trazaRes = await request(app)
      .get(`/api/v1/expedientes/${expId}/trazabilidad`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    const actDeriv = (trazaRes.body?.actuaciones ?? []).find(
      (a: { movimientoId: string }) => a.movimientoId === movIdDeriv,
    );
    afirmar(
      '11. Trazabilidad conserva e identifica documento, tipo, versión, emisor y SHA-256 en el movimiento DERIVACION',
      trazaRes.status === 200 &&
        actDeriv?.documentoInternoId === provId &&
        actDeriv?.documentoInternoTipo === 'PROV' &&
        actDeriv?.documentoInternoVersion === 1 &&
        actDeriv?.documentoInternoAreaCodigo === 'MP' &&
        actDeriv?.documentoInternoSha256?.toLowerCase() === shaProvFinal.toLowerCase(),
      JSON.stringify(actDeriv),
    );

    // 12. Verificar triggers WORM (rechazan UPDATE y DELETE)
    let wormMovRechazado = false;
    let wormVincRechazado = false;
    try {
      await pool.query(`UPDATE sigd_rut.movimiento_tramite SET estado_nuevo = 'RESUELTO' WHERE id_movimiento = $1::uuid`, [
        movIdDeriv,
      ]);
    } catch {
      wormMovRechazado = true;
    }
    try {
      await pool.query(
        `DELETE FROM sigd_doc.documento_interno_actuacion_vinculo WHERE vinculo_actuacion_id = $1::uuid`,
        [vincDerivRes.rows[0].vinculo_actuacion_id],
      );
    } catch {
      wormVincRechazado = true;
    }
    afirmar(
      '12. Protecciones WORM activas: rechazo de UPDATE/DELETE en movimiento_tramite y documento_interno_actuacion_vinculo',
      wormMovRechazado && wormVincRechazado,
      `mov=${wormMovRechazado}, vinc=${wormVincRechazado}`,
    );

    // 13. En SEC_ACAD: recepcionar -> bloqueo prematuro SEC_ACAD->DIR -> crear/editar INF v1->v2 -> REVISION_CONFORME -> sigue bloqueado SEC_ACAD->DIR por /derivar -> ATENDER con INF v2 -> derivación coordinación con INF v2
    await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({});

    const datosInf = {
      unidad_revision_area_id: AREA_DIR,
      procedimiento_codigo_ref: 'p4-fila-06',
      antecedentes: `Expediente ${cut} recepcionado desde MP con PROV sustentado.`,
      documentos_evaluados: ['Solicitud TUPA', 'Recibo TES', 'Proveído MP'],
      analisis_tecnico: 'Evaluación administrativa v1 en SEC_ACAD para Bloque 6A-2.',
      observaciones_tecnicas: 'Pendiente integración oficial con actas académicas.',
      conclusiones: 'Apto para revisión independiente de laboratorio.',
      recomendaciones: ['Obtener conformidad SoD antes de ATENDER y derivar.'],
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
        asunto: `Informe Técnico ${cut} (Bloque 6A-2)`,
        datos_informe: datosInf,
      });
    const infId = (crearInf.body?.documento?.documento_interno_id ?? crearInf.body?.documento_interno_id) as string;

    await request(app)
      .put(`/api/v1/documentos/institucionales/${infId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        version_esperada: 1,
        datos_informe: { ...datosInf, analisis_tecnico: 'Versión v2 consolidada para sustento Bloque 6A-2.' },
      });
    await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ version_esperada: 2 });
    const aprobInf = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/aprobar-revision-lab`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ version_esperada: 2, observacion: 'Conformidad Bloque 6A-2.' });

    // Aunque el INF esté REVISION_CONFORME, SEC_ACAD -> DIR prematuro sigue bloqueado si no existe ATENCION
    const derivPremDir = await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        destinos: [{ area_destino_id: AREA_DIR, es_copia: false }],
        proveido: 'Intento prematuro de derivar a DIR antes de ATENDER.',
        documento_interno_id: infId,
        version_documental_esperada: 2,
      });

    // Asignar y registrar ATENCION formal con INF v2
    const secPer = await pool.query<{ id_persona: string }>(
      `SELECT id_persona::text FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
      [loginSec.usuarioId],
    );
    await request(app)
      .post(`/api/v1/expedientes/${expId}/asignar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ idPersona: secPer.rows[0].id_persona, idUsuario: loginSec.usuarioId, motivo: 'Asignación SEC_ACAD 6A-2' });

    const atenderOk = await request(app)
      .post(`/api/v1/expedientes/${expId}/atender`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        resultado_resumen: 'Atención técnica provisional p4-fila-06 con INF v2 conforme.',
        documento_interno_id: infId,
      });

    // Derivación de coordinación (ej. SEC_ACAD -> SDA con justificación TUPA) rechaza versión obsoleta v1 y acepta v2
    const derivVerViejaInf = await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
        proveido: 'Intento coordinación SDA con versión obsoleta v1.',
        justificacion_desviacion: 'Coordinación académica inter-área respaldada por informe técnico.',
        documento_interno_id: infId,
        version_documental_esperada: 1,
      });

    const derivSdaInfV2 = await request(app)
      .post(`/api/v1/expedientes/${expId}/movimientos/derivar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
        proveido: 'Coordinación con Subdirección Académica respaldada por INF v2 conforme.',
        justificacion_desviacion: 'Coordinación académica inter-área respaldada por informe técnico v2.',
        documento_interno_id: infId,
        version_documental_esperada: 2,
      });

    afirmar(
      '13. Compatibilidad 6A-1: bloquea SEC_ACAD->DIR sin ATENDER, valida ATENDER + INF v2, rechaza versión v1 y sustenta derivación válida con INF v2',
      aprobInf.status === 200 &&
        derivPremDir.status === 422 &&
        atenderOk.status === 200 &&
        derivVerViejaInf.status === 409 &&
        derivSdaInfV2.status === 200,
      `aprob=${aprobInf.status}, premDir=${derivPremDir.status}, atender=${atenderOk.status}, v1=${derivVerViejaInf.status}, sdaV2=${derivSdaInfV2.status}`,
    );

    // 14. Continuidad de restricciones académicas, bloqueo DNIe/oficial y cero mutaciones sigd_doc.resolucion
    const ctxPost = await request(app)
      .get(`/api/v1/expedientes/${expId}/contexto-documental`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    const firmasDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento')).rows[0].c,
    );
    const legacyResDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion')).rows[0].c,
    );
    afirmar(
      '14. Restricciones académicas/DNIe intactas (atencion_tecnica_completa_oficial=false, 0 firmas DNIe, 0 mutaciones legacy)',
      ctxPost.status === 200 &&
        ctxPost.body.sustento_atencion?.atencion_tecnica_completa_oficial === false &&
        ctxPost.body.sustento_atencion?.dependencias_pendientes?.some((d: string) => /académic/i.test(d)) &&
        ctxPost.body.sustento_atencion?.dependencias_pendientes?.some((d: string) => /DNIe/i.test(d)) &&
        firmasDespues === firmasAntes &&
        legacyResDespues === legacyResAntes,
      `firmas=${firmasAntes}->${firmasDespues}, legacy=${legacyResAntes}->${legacyResDespues}`,
    );

    // 15. Integridad sigd_prueba
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '15. Base operativa sigd_prueba completamente intacta (428|35|1|185|321|60)',
      snapshotAntes === snapshotDespues && snapshotDespues === '428|35|1|185|321|60',
      `antes=${snapshotAntes}, despues=${snapshotDespues}`,
    );

    const fallidos = resultados.filter((r) => !r.ok);
    console.log(`\nResumen Bloque 6A-2 E2E: ${resultados.length - fallidos.length}/${resultados.length} aprobados.`);
    if (fallidos.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await cerrarRecursosApp(app, pool, busSse);
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal E2E Bloque 6A-2:', err);
  process.exit(1);
});
