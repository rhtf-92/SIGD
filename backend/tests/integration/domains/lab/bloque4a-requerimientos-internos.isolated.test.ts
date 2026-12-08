/**
 * Suite Integral E2E — Bloque 4A: Requerimientos Internos de Bienes y Servicios (`sigd_lab`)
 * Piloto: `COORD_DSI` solicita 2 bidones de agua usando DocuCore `REQ_INT`, RBAC por unidad,
 * Casillero Interno (Outbox), SoD y bloqueos explícitos `PENDIENTE_CONFIGURACION_INSTITUCIONAL`.
 *
 * REGLAS:
 * - Exclusiva en `sigd_lab`. JAMÁS modifica `sigd_prueba`.
 * - Cierra todos los recursos (`pool.end()`, `cerrarRecursosApp(app)`) sin `process.exit(0)`.
 */

import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { OutboxWorker } from '../../../../src/audit/outbox-worker.js';
import { crearDespachadorPorDefecto } from '../../../../src/audit/despachador-notificaciones.js';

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
    throw new Error(`Fallo login ${identificador} (${contexto}): HTTP ${res.status} ${JSON.stringify(res.body)}`);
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
  const outboxWorker = new OutboxWorker(pool, crearDespachadorPorDefecto(busSse, pool), {
    intervaloPollMs: 60_000,
    backoffBaseMs: 500,
  });

  const snapshotAntes = leerSnapshotSigdPrueba();
  const reqsLimpiar: Array<{ reqId: string; docId: string }> = [];

  try {
    console.log('\n===========================================================================');
    console.log(' SIGD — BLOQUE 4A: REQUERIMIENTOS INTERNOS DE BIENES Y SERVICIOS (sigd_lab)');
    console.log('===========================================================================\n');

    const expAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_tra.expediente')).rows[0].c,
    );
    const m68Res = await pool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM public.sigd_migraciones WHERE nombre_script = '68_sigd_lab_requerimientos_internos.sql'`,
    );
    const areaCountRes = await pool.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM sigd_org.area`);
    const tupaCountRes = await pool.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM sigd_doc.tupa_procedimiento`);

    const loginDsi = await loginLab(app, 'coord_dsi_lab', process.env.LAB_COORD_DSI_PASSWORD!, 'INSTITUCIONAL', '10.98.1.1');
    const loginSubdir = await loginLab(app, 'subdirector_lab', process.env.LAB_SUBDIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.2');
    const loginDir = await loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.3');
    const loginPagr = await loginLab(app, 'coord_pagr_lab', process.env.LAB_COORD_PAGR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.4');
    const loginAuditor = await loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.5');
    const loginCiud = await loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.98.1.6');

    afirmar(
      '0. sigd_lab aislado + M68 aplicada + organigrama (17) y TUPA (72) sin mutar',
      Number(m68Res.rows[0].cnt) === 1 &&
        Number(areaCountRes.rows[0].cnt) === 17 &&
        Number(tupaCountRes.rows[0].cnt) === 72,
      `m68=${m68Res.rows[0].cnt}, areas=${areaCountRes.rows[0].cnt}, tupa=${tupaCountRes.rows[0].cnt}`,
    );

    // 1 y 2. Crear borrador desde COORD_DSI con 2 bidones de agua (sin correlativo)
    const crearResp = await request(app)
      .post('/api/v1/documentos/requerimientos-internos')
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .set('Idempotency-Key', `b4a-crear-${Date.now()}`)
      .send({
        asunto: 'Requerimiento de 2 bidones de agua para COORD_DSI',
        justificacion: 'Abastecimiento de agua para jornadas técnicas de desarrollo en laboratorio.',
        prioridad: 'ALTA',
        items: [
          {
            tipoItem: 'BIEN',
            nombreBienServicio: 'Bidón de agua de mesa',
            descripcion: 'Bidón de 20 litros con precinto de seguridad',
            cantidad: 2,
            unidadMedida: 'Bidón',
          },
        ],
      });
    const req1 = crearResp.body;
    if (req1?.requerimientoId && req1?.documentoInternoId) {
      reqsLimpiar.push({ reqId: req1.requerimientoId, docId: req1.documentoInternoId });
    }

    // 3. Editar borrador antes de emisión + concurrencia optimista
    const editResp = await request(app)
      .patch(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({
        justificacion: 'Abastecimiento actualizado para soporte técnico y atención académica de COORD_DSI.',
        observaciones: 'Entrega en oficina de COORD_DSI.',
        items: [
          {
            tipoItem: 'BIEN',
            nombreBienServicio: 'Bidón de agua de mesa',
            descripcion: 'Bidón retornable x 20L agua tratada',
            cantidad: 2,
            unidadMedida: 'Bidón',
          },
        ],
        versionEsperada: req1.versionConcurrencia,
      });

    const editStale = await request(app)
      .patch(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({
        asunto: 'Intento concurrencia obsoleta',
        versionEsperada: req1.versionConcurrencia,
      });

    // Adjuntar PDF de sustento válido y rechazar no-PDF
    const pdfSustentoB64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF', 'utf8').toString('base64');
    const sustOk = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/sustentos`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({ nombreArchivo: 'sustento-dsi.pdf', pdfBase64: pdfSustentoB64 });

    const sustBad = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/sustentos`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({ nombreArchivo: 'malo.txt', pdfBase64: Buffer.from('NO ES PDF', 'utf8').toString('base64') });

    afirmar(
      '1. Borrador COORD_DSI creado (2 bidones), editado sin correlativo y sustento PDF validado',
      crearResp.status === 201 &&
        req1.estado === 'BORRADOR' &&
        req1.numeroDocumento === null &&
        req1.numeroCorrelativo === null &&
        req1.items?.length === 1 &&
        Number(req1.items[0].cantidad) === 2 &&
        editResp.status === 200 &&
        editResp.body?.numeroCorrelativo === null &&
        editStale.status === 409 &&
        sustOk.status === 201 &&
        sustBad.status === 400,
      `crear=${crearResp.status}, edit=${editResp.status}, stale=${editStale.status}, sustOk=${sustOk.status}, sustBad=${sustBad.status}`,
    );

    // 4 y 5. Vista previa PDF en borrador + emitir asignando correlativo + inmutabilidad tras emisión
    const pdfBorrador = await request(app)
      .get(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/pdf`)
      .set('Authorization', `Bearer ${loginDsi.token}`);

    const emitirResp = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/emitir`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .set('Idempotency-Key', `b4a-emit-${req1.requerimientoId}`)
      .send({ versionEsperada: sustOk.body.versionConcurrencia });

    const emitirDup = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/emitir`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .set('Idempotency-Key', `b4a-emit-${req1.requerimientoId}`)
      .send({ versionEsperada: sustOk.body.versionConcurrencia });

    const pdfEmitido = await request(app)
      .get(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/pdf`)
      .set('Authorization', `Bearer ${loginDsi.token}`);

    const editarPostEmision = await request(app)
      .patch(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({ asunto: 'Intento alterar tras emisión', versionEsperada: emitirResp.body.versionConcurrencia });

    afirmar(
      '2. PDF A4 generado, correlativo asignado únicamente al emitir e inmutabilidad post-emisión (409)',
      pdfBorrador.status === 200 &&
        Buffer.isBuffer(pdfBorrador.body) &&
        pdfBorrador.body.subarray(0, 5).toString('ascii') === '%PDF-' &&
        emitirResp.status === 200 &&
        emitirResp.body?.estado === 'PENDIENTE_REVISION' &&
        typeof emitirResp.body?.numeroDocumento === 'string' &&
        emitirResp.body?.numeroDocumento.includes('REQ-INT') &&
        Number(emitirResp.body?.numeroCorrelativo) >= 1 &&
        emitirResp.body?.plantillaAprobadaOficial === false &&
        emitirResp.body?.siglaAprobadaOficial === false &&
        emitirDup.status === 200 &&
        emitirDup.body?.numeroCorrelativo === emitirResp.body?.numeroCorrelativo &&
        pdfEmitido.status === 200 &&
        editarPostEmision.status === 409,
      `pdfB=${pdfBorrador.status}, emit=${emitirResp.status}/${emitirResp.body?.numeroDocumento}, postEdit=${editarPostEmision.status}`,
    );

    // 6 y 7. Consulta COORD_DSI vs rechazo cross-área COORD_PAGR, auditor solo lectura y ciudadano 403
    const bandejaDsi = await request(app)
      .get('/api/v1/documentos/requerimientos-internos/bandeja?modo=ENVIADOS')
      .set('Authorization', `Bearer ${loginDsi.token}`);
    const bandejaPagr = await request(app)
      .get('/api/v1/documentos/requerimientos-internos/bandeja')
      .set('Authorization', `Bearer ${loginPagr.token}`);
    const pagrDetalle = await request(app)
      .get(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}`)
      .set('Authorization', `Bearer ${loginPagr.token}`);
    const pagrPdf = await request(app)
      .get(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/pdf`)
      .set('Authorization', `Bearer ${loginPagr.token}`);
    const audCrear = await request(app)
      .post('/api/v1/documentos/requerimientos-internos')
      .set('Authorization', `Bearer ${loginAuditor.token}`)
      .send({
        asunto: 'Auditor no debe crear',
        justificacion: 'Solo lectura institucional.',
        items: [{ tipoItem: 'BIEN', nombreBienServicio: 'X', descripcion: 'Y', cantidad: 1, unidadMedida: 'U' }],
      });
    const ciudAcceso = await request(app)
      .get(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}`)
      .set('Authorization', `Bearer ${loginCiud.token}`);

    afirmar(
      '3. Consulta unitaria COORD_DSI, rechazo cross-área COORD_PAGR (403), auditor bloqueado (403) y ciudadano bloqueado (403)',
      bandejaDsi.status === 200 &&
        bandejaDsi.body?.requerimientos?.some((r: any) => r.requerimientoId === req1.requerimientoId) &&
        bandejaPagr.status === 200 &&
        !bandejaPagr.body?.requerimientos?.some((r: any) => r.requerimientoId === req1.requerimientoId) &&
        pagrDetalle.status === 403 &&
        pagrPdf.status === 403 &&
        audCrear.status === 403 &&
        ciudAcceso.status === 403,
      `dsi=${bandejaDsi.status}, pagrDet=${pagrDetalle.status}, pagrPdf=${pagrPdf.status}, aud=${audCrear.status}, ciud=${ciudAcceso.status}`,
    );

    // 8 y 11. SoD auto-observación (403), observación SDA -> Casillero Interno -> respuesta COORD_DSI -> Outbox
    const autoObs = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/observar`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({ motivoObservacion: 'Intento auto-observación prohibido' });

    const obsSubdir = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/observar`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        motivoObservacion: 'Precisar si los 2 bidones incluyen dispensador o solo recarga.',
        versionEsperada: emitirResp.body.versionConcurrencia,
      });

    while ((await outboxWorker.ciclo()) > 0) {
      // drain
    }

    const notifsDsi = await request(app)
      .get('/api/v1/documentos/requerimientos-internos/notificaciones')
      .set('Authorization', `Bearer ${loginDsi.token}`);
    const notifsCiudCasilla = await request(app)
      .get('/api/v1/casilla/notificaciones')
      .set('Authorization', `Bearer ${loginCiud.token}`);

    const respObsDsi = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/responder-observacion`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({
        respuestaTexto: 'Se precisa que son 2 recargas en bidón retornable existente de 20L en COORD_DSI.',
        versionEsperada: obsSubdir.body.versionConcurrencia,
      });

    while ((await outboxWorker.ciclo()) > 0) {
      // drain
    }

    afirmar(
      '4. SoD auto-observación (403), observación y respuesta preservada con notificaciones en Casillero Interno (cero fuga a ciudadanos)',
      autoObs.status === 403 &&
        obsSubdir.status === 200 &&
        obsSubdir.body?.estado === 'OBSERVADO' &&
        notifsDsi.status === 200 &&
        notifsDsi.body?.notificaciones?.some((n: any) => String(n.tipoActo).startsWith('REQUERIMIENTO_INTERNO')) &&
        notifsCiudCasilla.status === 200 &&
        !notifsCiudCasilla.body?.notificaciones?.some((n: any) => String(n.tipoActo).includes('REQUERIMIENTO_INTERNO')) &&
        respObsDsi.status === 200 &&
        respObsDsi.body?.estado === 'PENDIENTE_REVISION' &&
        respObsDsi.body?.historial?.length >= 5,
      `autoObs=${autoObs.status}, obs=${obsSubdir.status}, notifsDsi=${notifsDsi.body?.notificaciones?.length}, resp=${respObsDsi.status}`,
    );

    // 9 y 10. Bloqueo de aprobación sin autoridad configurada (409) / SoD (403) + bloqueo entrega no autorizada (409)
    const aprDsi = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({});
    const aprSubdir = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({});
    const aprDir = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});
    const abastBloq = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/abastecimiento`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});
    const entregaBloq = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/entregar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});

    afirmar(
      '5. Bloqueos explícitos: auto-aprobación (403), autoridad no configurada (409) y entrega/abastecimiento no autorizado (409)',
      aprDsi.status === 403 &&
        aprSubdir.status === 409 &&
        aprDir.status === 409 &&
        abastBloq.status === 409 &&
        entregaBloq.status === 409,
      `aprDsi=${aprDsi.status}, aprSubdir=${aprSubdir.status}, aprDir=${aprDir.status}, abast=${abastBloq.status}, ent=${entregaBloq.status}`,
    );

    // 12. Cero CUTs artificiales, cero solicitudes comerciales y sigd_prueba intacta
    const expDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_tra.expediente')).rows[0].c,
    );
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '6. Cero expedientes CUT creados e integridad 100% de sigd_prueba',
      expAntes === expDespues && snapshotAntes === snapshotDespues,
      `expAntes=${expAntes}, expDespues=${expDespues}, sigd_prueba=${snapshotAntes === snapshotDespues}`,
    );
  } finally {
    for (const item of reqsLimpiar) {
      await pool.query('DELETE FROM sigd_doc.requerimiento_interno WHERE requerimiento_id = $1::uuid', [item.reqId]).catch(() => undefined);
      await pool.query('DELETE FROM sigd_doc.documento_interno WHERE documento_interno_id = $1::uuid', [item.docId]).catch(() => undefined);
    }
    await pool.query("DELETE FROM sigd_auth.notificacion_casilla WHERE tipo_acto LIKE 'REQUERIMIENTO_INTERNO%'").catch(() => undefined);
    await pool.query("DELETE FROM sigd_audit.evento_outbox WHERE tipo_evento = 'RequerimientoInternoActualizado'").catch(() => undefined);
    await pool.query("DELETE FROM sigd_doc.secuencia_documental_unidad WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b539162'::uuid").catch(() => undefined);
    await pool.end().catch(() => undefined);
    await cerrarRecursosApp(app);
  }

  const aprobados = resultados.filter((r) => r.ok).length;
  console.log(`\nRESUMEN BLOQUE 4A REQUERIMIENTOS ISOLATED: ${aprobados}/${resultados.length} PASS`);
  if (aprobados < resultados.length) {
    process.exitCode = 1;
  }
}

void ejecutar();
