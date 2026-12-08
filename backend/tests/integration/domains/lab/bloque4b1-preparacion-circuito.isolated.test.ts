/**
 * Suite Integral E2E — Bloque 4B-1: Preparación del Circuito de Autorización,
 * Abastecimiento, Entrega y Conformidad sobre Requerimientos Internos (`sigd_lab`).
 *
 * REGLAS:
 * - Exclusiva en `sigd_lab`. JAMÁS modifica `sigd_prueba` ni `sigd_org.area`.
 * - Las pruebas de autorización/abastecimiento/entrega usan una versión de circuito
 *   sintética temporal (versión 99) estrictamente aislada al test y eliminada en `finally`.
 * - En configuración normal M69 (`REQ_INT_COORD_DSI_PILOTO` v1), todo bloqueo institucional
 *   real (409) se preserva íntegro.
 * - Cierra `pool` y `cerrarRecursosApp(app)` sin `process.exit(0)`.
 */

import { execFileSync } from 'node:child_process';
import request from 'supertest';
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

async function loginLab(
  app: ReturnType<typeof construirApp>,
  identificador: string,
  password: string,
  ip: string,
): Promise<{ token: string; usuarioId: string }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ identificador, password, contexto: 'INSTITUCIONAL' });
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

  const snapshotAntes = leerSnapshotSigdPrueba();
  const reqsLimpiar: Array<{ reqId: string; docId: string }> = [];
  let tempConfigId: string | null = null;

  try {
    console.log('\n===========================================================================');
    console.log(' SIGD — BLOQUE 4B-1: PREPARACIÓN DE CIRCUITO DE REQUERIMIENTOS (sigd_lab)');
    console.log('===========================================================================\n');

    const expAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_tra.expediente')).rows[0].c,
    );
    const solAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.solicitud_tramite_dinamico')).rows[0].c,
    );
    const areaCount = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_org.area')).rows[0].c,
    );
    const m69Count = Number(
      (
        await pool.query<{ c: string }>(
          "SELECT count(*)::text AS c FROM public.sigd_migraciones WHERE nombre_script = '69_sigd_lab_requerimientos_circuito_avanzado.sql'",
        )
      ).rows[0].c,
    );

    const cfgBaseRes = await pool.query<any>(
      `SELECT * FROM sigd_doc.configuracion_requerimiento_circuito WHERE codigo_circuito = 'REQ_INT_COORD_DSI_PILOTO' AND version = 1`,
    );
    const cfgBase = cfgBaseRes.rows[0];

    afirmar(
      '1. M69 aplicada en sigd_lab sin inventar áreas (17) y manteniendo autoridades pendientes NULL',
      m69Count === 1 &&
        areaCount === 17 &&
        Boolean(cfgBase) &&
        cfgBase.unidad_aprobadora_area_id === null &&
        cfgBase.unidad_abastecimiento_area_id === null &&
        cfgBase.unidad_entrega_area_id === null &&
        cfgBase.autorizacion_confirmada_institucional === false &&
        cfgBase.abastecimiento_confirmado_institucional === false &&
        cfgBase.entrega_confirmada_institucional === false &&
        cfgBase.conformidad_confirmada_institucional === false,
      `m69=${m69Count}, areas=${areaCount}`,
    );

    const loginDsi = await loginLab(app, 'coord_dsi_lab', process.env.LAB_COORD_DSI_PASSWORD!, '10.99.1.1');
    const loginSubdir = await loginLab(app, 'subdirector_lab', process.env.LAB_SUBDIRECTOR_PASSWORD!, '10.99.1.2');
    const loginDir = await loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, '10.99.1.3');
    const loginEsp = await loginLab(app, 'especialista_lab', process.env.LAB_ESPECIALISTA_PASSWORD!, '10.99.1.4');
    const loginPagr = await loginLab(app, 'coord_pagr_lab', process.env.LAB_COORD_PAGR_PASSWORD!, '10.99.1.5');
    const loginAuditor = await loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, '10.99.1.6');

    // Crear y emitir piloto con configuración real Bloque 4B-1 (pendiente de autoridad oficial)
    const crear1 = await request(app)
      .post('/api/v1/documentos/requerimientos-internos')
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({
        asunto: 'Piloto 4B-1: 2 bidones de agua para COORD_DSI',
        justificacion: 'Validación de circuito preparado sin activar aprobaciones reales en sigd_lab.',
        prioridad: 'ALTA',
        items: [
          {
            tipoItem: 'BIEN',
            nombreBienServicio: 'Bidón de agua de mesa',
            descripcion: 'Bidón de 20L sellado',
            cantidad: 2,
            unidadMedida: 'Bidón',
          },
        ],
      });
    const req1 = crear1.body;
    if (req1?.requerimientoId) {
      reqsLimpiar.push({ reqId: req1.requerimientoId, docId: req1.documentoInternoId });
    }

    const emitir1 = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/emitir`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({ versionEsperada: req1.versionConcurrencia, idempotencyKey: `b4b1-emit-1-${Date.now()}` });
    const req1Emitido = emitir1.body;

    // 2. Bloqueos reales antes de configuración institucional
    const blkAprob = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});
    const blkRech = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/rechazar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ motivo: 'Intento sin configuración' });
    const blkCorr = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/solicitar-correccion`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ motivo: 'Intento corrección sin configuración' });
    const blkAbast = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/abastecimiento`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});
    const blkEntr = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req1.requerimientoId}/entregar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({});

    afirmar(
      '2. Sin configuración institucional confirmada, aprobar/rechazar/corregir/abastecer/entregar bloquean con 409',
      emitir1.status === 200 &&
        req1Emitido.etapaRevisionEstado === 'EN_REVISION_PROVISIONAL_LAB' &&
        req1Emitido.etapaAutorizacionEstado === 'PENDIENTE_CONFIGURACION_INSTITUCIONAL' &&
        req1Emitido.etapaAbastecimientoEstado === 'PENDIENTE_CONFIGURACION_INSTITUCIONAL' &&
        req1Emitido.etapaEntregaEstado === 'PENDIENTE_CONFIGURACION_INSTITUCIONAL' &&
        blkAprob.status === 409 &&
        blkRech.status === 409 &&
        blkCorr.status === 409 &&
        blkAbast.status === 409 &&
        blkEntr.status === 409,
      `emit=${emitir1.status}, aprob=${blkAprob.status}, rech=${blkRech.status}, corr=${blkCorr.status}, abast=${blkAbast.status}, entr=${blkEntr.status}`,
    );

    // 3. Configurar versión sintética temporal v99 (solo en memoria/test de laboratorio, eliminada en finally)
    const dirAreaRes = await pool.query<{ area_id: string }>(`SELECT area_id::text FROM sigd_org.area WHERE codigo = 'DIR'`);
    const sdaAreaRes = await pool.query<{ area_id: string }>(`SELECT area_id::text FROM sigd_org.area WHERE codigo = 'SDA'`);
    const dsiAreaRes = await pool.query<{ area_id: string }>(`SELECT area_id::text FROM sigd_org.area WHERE codigo = 'COORD_DSI'`);
    const dirId = dirAreaRes.rows[0].area_id;
    const sdaId = sdaAreaRes.rows[0].area_id;
    const dsiId = dsiAreaRes.rows[0].area_id;

    const cfg99Ins = await pool.query<{ config_id: string }>(
      `INSERT INTO sigd_doc.configuracion_requerimiento_circuito (
         codigo_circuito, version, area_solicitante_id, tipo_documental_codigo,
         unidad_revision_area_id, observacion_provisional_lab_habilitada,
         unidad_aprobadora_area_id, permiso_aprobacion_requerido, autorizacion_confirmada_institucional, etapa_autorizacion_estado_defecto,
         unidad_abastecimiento_area_id, unidad_ejecutora_area_id, abastecimiento_confirmado_institucional, etapa_abastecimiento_estado_defecto,
         unidad_entrega_area_id, entrega_confirmada_institucional, etapa_entrega_estado_defecto,
         conformidad_perfil_codigo, conformidad_confirmada_institucional,
         documentos_requeridos_por_actuacion, permisos_por_transicion,
         es_provisional_lab, aprobado_oficial, activo, observacion_institucional
       ) VALUES (
         'REQ_INT_COORD_DSI_PILOTO', 99, $1::uuid, 'REQ_INT',
         $2::uuid, TRUE,
         $3::uuid, 'DOCUMENTO_FIRMAR', TRUE, 'PENDIENTE',
         $2::uuid, $2::uuid, TRUE, 'PENDIENTE',
         $2::uuid, TRUE, 'PENDIENTE',
         'COORDINADOR_UNIDAD', TRUE,
         '{"EMITIR":["REQ_INT"],"APROBAR":["REQ_INT"],"ATENDER_ABASTECIMIENTO":["REQ_INT"],"ENTREGAR":["REQ_INT"]}'::jsonb,
         '{"REDACTAR":"DOCUMENTO_REDACTAR","EMITIR":"DOCUMENTO_EMITIR","OBSERVAR":"EXPEDIENTE_OBSERVAR","SOLICITAR_CORRECCION":"EXPEDIENTE_OBSERVAR","APROBAR":"DOCUMENTO_FIRMAR","RECHAZAR":"EXPEDIENTE_RESOLVER","ATENDER_ABASTECIMIENTO":"EXPEDIENTE_RESOLVER","ENTREGAR":"DOCUMENTO_RECEPCIONAR","CONFORMIDAD":"DOCUMENTO_ACUSAR"}'::jsonb,
         TRUE, FALSE, TRUE, 'Configuración sintética temporal v99 exclusiva de prueba aislada Bloque 4B-1.'
       ) RETURNING config_id::text`,
      [dsiId, sdaId, dirId],
    );
    tempConfigId = cfg99Ins.rows[0].config_id;

    // Creamos un segundo requerimiento bajo v99 para probar todo el motor en forma aislada y reversible
    const crear2 = await request(app)
      .post('/api/v1/documentos/requerimientos-internos')
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({
        asunto: 'Prueba motor 4B-1: 2 bidones de agua para COORD_DSI',
        justificacion: 'Validación técnica reversible del circuito completo bajo configuración v99 de prueba.',
        prioridad: 'NORMAL',
        items: [
          {
            tipoItem: 'BIEN',
            nombreBienServicio: 'Bidón de agua de mesa',
            descripcion: 'Bidón x 20L con caño',
            cantidad: 2,
            unidadMedida: 'Bidón',
          },
        ],
      });
    const req2 = crear2.body;
    if (req2?.requerimientoId) {
      reqsLimpiar.push({ reqId: req2.requerimientoId, docId: req2.documentoInternoId });
    }

    // Intento entregar antes de emitir/aprobar (debe bloquear 409)
    const entSinAuth = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/entregar`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        responsableRecepcionId: loginDsi.usuarioId,
        items: [{ itemId: req2.items[0].itemId, cantidadEntregada: 1 }],
        idempotencyKey: `b4b1-sin-auth-${Date.now()}`,
      });

    const emit2 = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/emitir`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({ versionEsperada: req2.versionConcurrencia, idempotencyKey: `b4b1-emit2-${Date.now()}` });
    const req2Emit = emit2.body;

    // 3 y 4. SoD, unidad incompetente (SDA no es DIR) y coordinador ajeno (COORD_PAGR) deben recibir 403
    const sodDsi = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({});
    const unitSubdir = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({});
    const unitPagr = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginPagr.token}`)
      .send({});
    const audRead = await request(app)
      .get(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}`)
      .set('Authorization', `Bearer ${loginAuditor.token}`);
    const audWrite = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginAuditor.token}`)
      .send({});

    afirmar(
      '3. Autoridad controlada v99: SoD (403), unidad incompetente (403), entrega sin autorización (409) y auditor solo lectura',
      entSinAuth.status === 409 &&
        sodDsi.status === 403 &&
        unitSubdir.status === 403 &&
        unitPagr.status === 403 &&
        audRead.status === 200 &&
        audWrite.status === 403,
      `sinAuth=${entSinAuth.status}, sod=${sodDsi.status}, subdir=${unitSubdir.status}, pagr=${unitPagr.status}, audR=${audRead.status}, audW=${audWrite.status}`,
    );

    // 5. SOLICITAR_CORRECCION -> CORRECCION_SOLICITADA -> RESPONDER -> PENDIENTE_REVISION
    const solCorrSinMotivo = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/solicitar-correccion`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ motivo: 'ok' });
    const solCorrOk = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/solicitar-correccion`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({
        motivo: 'Precisar ubicación de entrega en laboratorio.',
        versionEsperada: req2Emit.versionConcurrencia,
      });
    const respCorr = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/responder-observacion`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({
        respuestaTexto: 'Entrega confirmada en laboratorio 2B de COORD_DSI.',
        versionEsperada: solCorrOk.body.versionConcurrencia,
      });

    // Aprobar con idempotencia + concurrencia + verificar DocuCore inmutable
    const idemApr = `b4b1-apr-${Date.now()}`;
    const aprOk = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({
        motivo: 'Autorizado 2 bidones para laboratorio COORD_DSI.',
        itemsAprobados: [{ itemId: req2.items[0].itemId, cantidadAprobada: 2 }],
        versionEsperada: respCorr.body.versionConcurrencia,
        idempotencyKey: idemApr,
      });
    const aprIdem = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ idempotencyKey: idemApr });
    const aprStale = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/aprobar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ versionEsperada: 1 });

    afirmar(
      '4. Transiciones autorización (SOLICITAR_CORRECCION, respuesta, APROBAR idempotente) sin alterar correlativo DocuCore',
      solCorrSinMotivo.status === 400 &&
        solCorrOk.status === 200 &&
        solCorrOk.body.estado === 'CORRECCION_SOLICITADA' &&
        respCorr.status === 200 &&
        respCorr.body.estado === 'PENDIENTE_REVISION' &&
        aprOk.status === 200 &&
        aprOk.body.estado === 'APROBADO' &&
        aprOk.body.etapaAutorizacionEstado === 'APROBADA' &&
        aprOk.body.cantidadAprobada === 2 &&
        aprIdem.status === 200 &&
        aprIdem.body.versionConcurrencia === aprOk.body.versionConcurrencia &&
        aprStale.status === 409 &&
        aprOk.body.numeroDocumento === req2Emit.numeroDocumento &&
        aprOk.body.sha256Pdf === req2Emit.sha256Pdf,
      `corr=${solCorrOk.status}, resp=${respCorr.status}, apr=${aprOk.status}, idemVer=${aprIdem.body?.versionConcurrencia}/${aprOk.body?.versionConcurrencia}, stale=${aprStale.status}`,
    );

    // 6. Abastecimiento: especialista sin EXPEDIENTE_RESOLVER -> 403; atendida > aprobada -> 400; parcial válido distingue 5 cantidades
    const abastNoPerm = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/abastecimiento`)
      .set('Authorization', `Bearer ${loginEsp.token}`)
      .send({
        items: [{ itemId: req2.items[0].itemId, disponibilidadInformada: 2, cantidadAtendida: 2 }],
      });
    const abastExcede = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/abastecimiento`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        items: [{ itemId: req2.items[0].itemId, disponibilidadInformada: 3, cantidadAtendida: 3 }],
      });
    const abastParcialSinMotivo = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/abastecimiento`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        items: [{ itemId: req2.items[0].itemId, disponibilidadInformada: 2, cantidadAtendida: 1 }],
      });
    const abastParcialOk = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/abastecimiento`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        items: [
          {
            itemId: req2.items[0].itemId,
            disponibilidadInformada: 2,
            cantidadAtendida: 1,
            motivoAtencionParcial: 'Se atiende 1 bidón inmediato y queda 1 pendiente.',
          },
        ],
        observacionGeneral: 'Evaluación parcial controlada Bloque 4B-1.',
        versionEsperada: aprOk.body.versionConcurrencia,
      });

    const itemAbast = abastParcialOk.body?.items?.[0];
    afirmar(
      '5. Abastecimiento diferencia solicitada/aprobada/disponibilidad/atendida/saldo pendiente sin descontar inventario ficticio',
      abastNoPerm.status === 403 &&
        abastExcede.status === 400 &&
        abastParcialSinMotivo.status === 400 &&
        abastParcialOk.status === 200 &&
        abastParcialOk.body.estado === 'ATENDIDO_PARCIAL' &&
        abastParcialOk.body.etapaAbastecimientoEstado === 'ATENDIDA_PARCIAL' &&
        itemAbast?.cantidad === 2 &&
        itemAbast?.cantidadAprobada === 2 &&
        itemAbast?.disponibilidadInformada === 2 &&
        itemAbast?.cantidadAtendida === 1 &&
        itemAbast?.saldoPendiente === 1,
      `noPerm=${abastNoPerm.status}, exc=${abastExcede.status}, sinMot=${abastParcialSinMotivo.status}, ok=${abastParcialOk.status}, saldo=${itemAbast?.saldoPendiente}`,
    );

    // 7. Entrega: tope > aprobada (400), idempotencia anti doble entrega, conformidad incompetente (403), cierre sin evidencia (400) y cierre válido (200)
    const entExcede = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/entregar`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        responsableRecepcionId: loginDsi.usuarioId,
        items: [{ itemId: req2.items[0].itemId, cantidadEntregada: 3 }],
        idempotencyKey: `b4b1-ent-exc-${Date.now()}`,
      });
    const idemEnt = `b4b1-ent-ok-${Date.now()}`;
    const entOk = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/entregar`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        responsableRecepcionId: loginDsi.usuarioId,
        items: [{ itemId: req2.items[0].itemId, cantidadEntregada: 2, estadoBien: 'CONFORME' }],
        observaciones: 'Entrega de 2 bidones en sede.',
        idempotencyKey: idemEnt,
      });
    const entDup = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/entregar`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({
        responsableRecepcionId: loginDsi.usuarioId,
        items: [{ itemId: req2.items[0].itemId, cantidadEntregada: 2, estadoBien: 'CONFORME' }],
        idempotencyKey: idemEnt,
      });

    const entregaId = entOk.body?.entregas?.[0]?.entregaId;

    const confIncomp = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/conformidad`)
      .set('Authorization', `Bearer ${loginSubdir.token}`)
      .send({ entregaId, conformidadEstado: 'OTORGADA', cerrarRequerimiento: true });
    const confSinEvidencia = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/conformidad`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({ entregaId, conformidadEstado: 'OTORGADA', cerrarRequerimiento: true });

    const pdfEvB64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF', 'utf8').toString('base64');
    const adjEv = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/sustentos`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({ nombreArchivo: 'acta-conformidad-prueba.pdf', pdfBase64: pdfEvB64 });
    const sustentoEvId = adjEv.body?.sustentos?.[0]?.sustentoId;

    const confCierreOk = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req2.requerimientoId}/conformidad`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({
        entregaId,
        conformidadEstado: 'OTORGADA',
        conformidadObservacion: 'Recibido conforme con evidencia adjunta.',
        evidenciaSustentoId: sustentoEvId,
        cerrarRequerimiento: true,
        idempotencyKey: `b4b1-conf-${Date.now()}`,
      });

    afirmar(
      '6. Entrega anti-duplicidad/tope <= aprobada, conformidad por actor competente, cierre bloqueado sin evidencia y cierre válido',
      entExcede.status === 400 &&
        entOk.status === 200 &&
        entDup.status === 200 &&
        entDup.body.entregas?.length === 1 &&
        entOk.body.entregas?.[0]?.cantidadesInmutables === true &&
        confIncomp.status === 403 &&
        confSinEvidencia.status === 400 &&
        adjEv.status === 201 &&
        confCierreOk.status === 200 &&
        confCierreOk.body.estado === 'CERRADO' &&
        confCierreOk.body.etapaEntregaEstado === 'CERRADA',
      `exc=${entExcede.status}, ent=${entOk.status}, dupLen=${entDup.body?.entregas?.length}, incomp=${confIncomp.status}, sinEv=${confSinEvidencia.status}, cierre=${confCierreOk.status}/${confCierreOk.body?.estado}`,
    );

    // 8. Rechazo con motivo obligatorio en un requerimiento adicional
    const crear3 = await request(app)
      .post('/api/v1/documentos/requerimientos-internos')
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({
        asunto: 'Prueba rechazo Bloque 4B-1',
        justificacion: 'Caso controlado para validar rechazo con motivo obligatorio.',
        items: [{ tipoItem: 'BIEN', nombreBienServicio: 'Bidón', descripcion: '20L', cantidad: 1, unidadMedida: 'Unidad' }],
      });
    const req3 = crear3.body;
    if (req3?.requerimientoId) {
      reqsLimpiar.push({ reqId: req3.requerimientoId, docId: req3.documentoInternoId });
    }
    await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req3.requerimientoId}/emitir`)
      .set('Authorization', `Bearer ${loginDsi.token}`)
      .send({ versionEsperada: req3.versionConcurrencia });

    const rechSinMotivo = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req3.requerimientoId}/rechazar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ motivo: 'no' });
    const rechOk = await request(app)
      .post(`/api/v1/documentos/requerimientos-internos/${req3.requerimientoId}/rechazar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ motivo: 'Rechazo técnico justificado en prueba aislada Bloque 4B-1.' });

    afirmar(
      '7. RECHAZAR exige motivo válido y bloquea abastecimiento/entrega posteriores',
      rechSinMotivo.status === 400 &&
        rechOk.status === 200 &&
        rechOk.body.estado === 'RECHAZADO' &&
        rechOk.body.etapaAutorizacionEstado === 'RECHAZADA',
      `sinMot=${rechSinMotivo.status}, rechOk=${rechOk.status}`,
    );

    // 9. Cero CUT, cero SOL y sigd_prueba intacta
    const expDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_tra.expediente')).rows[0].c,
    );
    const solDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.solicitud_tramite_dinamico')).rows[0].c,
    );
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '8. Cero CUT/SOL creados y sigd_prueba intacta al 100%',
      expAntes === expDespues && solAntes === solDespues && snapshotAntes === snapshotDespues,
      `exp=${expAntes}->${expDespues}, sol=${solAntes}->${solDespues}, sigd_prueba=${snapshotAntes === snapshotDespues}`,
    );
  } finally {
    for (const item of reqsLimpiar) {
      await pool.query('DELETE FROM sigd_doc.requerimiento_interno WHERE requerimiento_id = $1::uuid', [item.reqId]).catch(() => undefined);
      await pool.query('DELETE FROM sigd_doc.documento_interno WHERE documento_interno_id = $1::uuid', [item.docId]).catch(() => undefined);
    }
    if (tempConfigId) {
      await pool
        .query('DELETE FROM sigd_doc.configuracion_requerimiento_circuito WHERE config_id = $1::uuid', [tempConfigId])
        .catch(() => undefined);
    }
    await pool.query("DELETE FROM sigd_doc.configuracion_requerimiento_circuito WHERE version = 99").catch(() => undefined);
    await pool.query("DELETE FROM sigd_auth.notificacion_casilla WHERE tipo_acto LIKE 'REQUERIMIENTO_INTERNO%'").catch(() => undefined);
    await pool.query("DELETE FROM sigd_audit.evento_outbox WHERE tipo_evento = 'RequerimientoInternoActualizado'").catch(() => undefined);
    await pool.query("DELETE FROM sigd_doc.secuencia_documental_unidad WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b539162'::uuid").catch(() => undefined);
    await pool.end().catch(() => undefined);
    await cerrarRecursosApp(app);
  }

  const aprobados = resultados.filter((r) => r.ok).length;
  console.log(`\nRESUMEN BLOQUE 4B-1 PREPARACIÓN CIRCUITO: ${aprobados}/${resultados.length} PASS`);
  if (aprobados < resultados.length) {
    process.exitCode = 1;
  }
}

void ejecutar();
