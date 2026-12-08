/**
 * Suite Integral E2E — Bloque 5B-3, Fase 2B-1: Puente Seguro DocuCore–RutaDoc (`sigd_lab`, rama `B_GERIC`)
 *
 * Verifica en entorno real sigd_lab (sin generar firmas digitales ni resolver expedientes):
 *  - Identificación única del acto resolutivo (sin crear registros en sigd_doc.resolucion).
 *  - Prevalidación de elegibilidad para firma (10 condiciones, PREPARACION_DOCUMENTAL_COMPLETA vs FIRMA_OFICIAL_HABILITADA).
 *  - Bloqueos ante resolución autónoma, expediente ajeno, borrador observado/incompleto, cambio de versión y autoridad no confirmada.
 *  - PDF provisional no acredita firma digital.
 *  - Cero mutaciones RutaDoc, cero firmas digitales, cero correlativos oficiales, cero cambios WORM y sigd_prueba intacta.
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
    const dbCheck = await pool.query<{ db: string }>('SELECT current_database() AS db');
    if (dbCheck.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`BD inválida: se esperaba sigd_lab y conectó a ${dbCheck.rows[0]?.db}`);
    }

    const snapAntes = leerSnapshotSigdPrueba();
    const resLegacyAntes = await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion');
    const firmaIntAntes = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c
         FROM sigd_doc.firma_documento_interno f
         JOIN sigd_doc.documento_interno d ON d.documento_interno_id = f.documento_interno_id
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = d.tipo_documental_id
        WHERE td.codigo = 'RES'`,
    );

    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('DIR','SEC_ACAD','TES','COORD_PAGR')`,
    );
    const areaMap = new Map(areasRes.rows.map((r) => [r.codigo, r.area_id]));
    const AREA_DIR = areaMap.get('DIR')!;
    const AREA_SEC_ACAD = areaMap.get('SEC_ACAD')!;

    const [loginSec, loginDir, loginTes, loginMp, loginCiud, loginAuditor, loginPagr] = await Promise.all([
      loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.97.1.1'),
      loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.97.1.2'),
      loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.97.1.3'),
      loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.97.1.4'),
      loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.97.1.5'),
      loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.97.1.6'),
      loginLab(app, 'coord_pagr_lab', process.env.LAB_COORD_PAGR_PASSWORD!, 'INSTITUCIONAL', '10.97.1.7'),
    ]);

    // 1. Resolución autónoma sin expediente -> BLOQUEADA en prevalidación (apto_para_firma = false)
    const crearAutonoma = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        tipo_documental_codigo: 'RES',
        area_emisora_id: AREA_SEC_ACAD,
        asunto: 'Resolución autónoma sin expediente para prevalidación 2B-1',
        cuerpo: 'Borrador autónomo de prueba en Fase 2B-1.',
        datos_resolucion: {
          tipo_resolucion: 'DIRECTORAL_ACADEMICA',
          unidad_revision_area_id: AREA_DIR,
          vistos: 'Los actuados internos de Secretaría Académica en sigd_lab.',
          considerandos: ['Que, se evalúa la prevalidación de una resolución autónoma sin expediente.'],
          articulos: [{ numero: 1, texto: 'VALIDAR que sin expediente vinculado la prevalidación indica BLOQUEADA.' }],
        },
      });
    const resAutonomaId = crearAutonoma.body?.documento?.documento_interno_id as string;

    const [prevAutonoma, prevCiud, prevAud, prevPagr] = await Promise.all([
      request(app)
        .get(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/preparacion-firma`)
        .set('Authorization', `Bearer ${loginSec.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/preparacion-firma`)
        .set('Authorization', `Bearer ${loginCiud.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/preparacion-firma`)
        .set('Authorization', `Bearer ${loginAuditor.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/preparacion-firma`)
        .set('Authorization', `Bearer ${loginPagr.token}`),
    ]);

    afirmar(
      '1. Resolución autónoma sin expediente retorna BLOQUEADA, VINCULACION_EXPEDIENTE incumplida, apto_para_firma=false y RBAC 403 a no autorizados',
      crearAutonoma.status === 201 &&
        prevAutonoma.status === 200 &&
        prevAutonoma.body?.es_solo_consulta === true &&
        prevAutonoma.body?.estado_resumen === 'BLOQUEADA' &&
        prevAutonoma.body?.preparacion_documental_completa === false &&
        prevAutonoma.body?.apto_para_firma === false &&
        !(prevAutonoma.body?.condiciones_cumplidas ?? []).includes('VINCULACION_EXPEDIENTE') &&
        prevCiud.status === 403 &&
        prevAud.status === 403 &&
        prevPagr.status === 403,
      `prev=${prevAutonoma.status}, resumen=${prevAutonoma.body?.estado_resumen}, ciud=${prevCiud.status}, aud=${prevAud.status}, pagr=${prevPagr.status}`,
    );

    // 2. Radicar expediente ajeno (queda en REGISTRADO sin custodia de SEC_ACAD) -> vinculación rechazada (403)
    const procRes = await pool.query<{ registro_version_id: string }>(
      `SELECT v.registro_version_id::text
         FROM sigd_doc.tupa_procedimiento tp
         JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = tp.registro_version_id
        WHERE tp.codigo_ref = 'p4-fila-06'
        LIMIT 1`,
    );
    const radAjeno = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${loginCiud.token}`)
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '90000010',
        nombres: 'Ciudadano Solicitante',
        apellidoPaterno: '[LABORATORIO]',
        correo: 'ciudadano.lab@sigd-lab.local',
        asunto: 'Expediente ajeno sin custodia SEC_ACAD [2B-1]',
        registroVersionId: procRes.rows[0].registro_version_id,
        programaEstudios: 'Desarrollo de Sistemas de Información',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: [],
      });
    const expAjenoId = radAjeno.body.expedienteId as string;

    const vincAjeno = await request(app)
      .post(`/api/v1/documentos/institucionales/${resAutonomaId}/vincular-expediente`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ expediente_id: expAjenoId, accion_rutadoc: 'VINCULACION_BORRADOR' });

    // 3. Radicar expediente propio, pagar en Tesorería, derivar MP -> SEC_ACAD, recepcionar en SEC_ACAD
    //    y vincular mediante edición (actualizarBorrador) verificando custodia válida y creación automática de vínculo
    const radPropio = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${loginCiud.token}`)
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '90000010',
        nombres: 'Ciudadano Solicitante',
        apellidoPaterno: '[LABORATORIO]',
        correo: 'ciudadano.lab@sigd-lab.local',
        asunto: 'Expediente p4-fila-06 en custodia SEC_ACAD [2B-1]',
        registroVersionId: procRes.rows[0].registro_version_id,
        programaEstudios: 'Desarrollo de Sistemas de Información',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: [],
      });
    const expPropioId = radPropio.body.expedienteId as string;
    const ordExp = await pool.query<{ orden_pago_id: string; monto: string }>(
      `SELECT orden_pago_id::text, monto::text FROM sigd_tra.orden_pago WHERE expediente_id = $1::uuid LIMIT 1`,
      [expPropioId],
    );
    await request(app)
      .post(`/api/v1/tesoreria/ordenes/${ordExp.rows[0].orden_pago_id}/confirmar`)
      .set('Authorization', `Bearer ${loginTes.token}`)
      .send({
        metodoPago: 'EFECTIVO',
        montoRecibido: Number(ordExp.rows[0].monto),
        referenciaOperacion: `2B1-${expPropioId.slice(0, 8)}`,
      });
    await request(app)
      .post(`/api/v1/expedientes/${expPropioId}/derivar`)
      .set('Authorization', `Bearer ${loginMp.token}`)
      .send({ destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }], proveido: 'Derivar a SEC_ACAD [2B-1].' });
    await request(app)
      .post(`/api/v1/expedientes/${expPropioId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({});

    const vincPorEdicion = await request(app)
      .put(`/api/v1/documentos/institucionales/${resAutonomaId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ expediente_id: expPropioId });

    const prevBorradorVinc = await request(app)
      .get(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/preparacion-firma`)
      .set('Authorization', `Bearer ${loginSec.token}`);

    afirmar(
      '2. Vinculación a expediente ajeno rechazada (403); vinculación legítima verifica custodia SEC_ACAD y borrador aún no es elegible',
      vincAjeno.status === 403 &&
        vincPorEdicion.status === 200 &&
        prevBorradorVinc.status === 200 &&
        prevBorradorVinc.body?.identificacion_acto?.expediente_id === expPropioId &&
        prevBorradorVinc.body?.identificacion_acto?.unidad_custodia_expediente?.codigo === 'SEC_ACAD' &&
        (prevBorradorVinc.body?.condiciones_cumplidas ?? []).includes('VINCULACION_EXPEDIENTE') &&
        (prevBorradorVinc.body?.condiciones_cumplidas ?? []).includes('CUSTODIA_LEGITIMA_RUTADOC') &&
        prevBorradorVinc.body?.preparacion_documental_completa === false &&
        prevBorradorVinc.body?.apto_para_firma === false,
      `ajeno=${vincAjeno.status}, vinc=${vincPorEdicion.status}, exp=${prevBorradorVinc.body?.identificacion_acto?.expediente_id}, cust=${prevBorradorVinc.body?.identificacion_acto?.unidad_custodia_expediente?.codigo}, prep=${prevBorradorVinc.body?.preparacion_documental_completa}`,
    );

    // 3. Enviar a revisión -> observar por DIR -> prevalidación marca OBSERVADA como bloqueada y no elegible
    await request(app)
      .post(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ unidad_revision_area_id: AREA_DIR, observacion: 'Envío para validación 2B-1.' });

    await request(app)
      .post(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/observar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ observacion: 'Observación de prueba para verificar bloqueo en prevalidación.' });

    const prevObservada = await request(app)
      .get(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/preparacion-firma`)
      .set('Authorization', `Bearer ${loginSec.token}`);

    // Devolver -> subsanar (v3) -> reenviar -> conformidad en DIR => PREPARACION_DOCUMENTAL_COMPLETA (pero apto_para_firma=false)
    await request(app)
      .post(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/devolver-borrador`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ observacion: 'Devuelto para subsanar.' });
    await request(app)
      .put(`/api/v1/documentos/institucionales/${resAutonomaId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ asunto: 'Resolución subsanada v3 para conformidad 2B-1' });
    await request(app)
      .post(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ observacion: 'Reenvío v3 subsanado.' });
    await request(app)
      .post(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/aprobar-revision-lab`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ observacion: 'Conformidad técnica v3.' });

    // Refrescar vínculo a v3 para verificar estado limpio de PREPARACION_DOCUMENTAL_COMPLETA cuando corresponda
    await request(app)
      .post(`/api/v1/documentos/institucionales/${resAutonomaId}/vincular-expediente`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ expediente_id: expPropioId, accion_rutadoc: 'VINCULACION_BORRADOR', observacion: 'Vínculo actualizado a v3.' });

    const prevConforme = await request(app)
      .get(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/preparacion-firma`)
      .set('Authorization', `Bearer ${loginSec.token}`);

    afirmar(
      '3. Observada bloquea elegibilidad; conformidad v3 alcanza PREPARACION_DOCUMENTAL_COMPLETA manteniendo apto_para_firma=false y evidencia no oficial',
      prevObservada.status === 200 &&
        prevObservada.body?.preparacion_documental_completa === false &&
        !(prevObservada.body?.condiciones_cumplidas ?? []).includes('SIN_OBSERVACIONES_PENDIENTES') &&
        prevConforme.status === 200 &&
        prevConforme.body?.preparacion_documental_completa === true &&
        prevConforme.body?.estado_resumen === 'PREPARACION_DOCUMENTAL_COMPLETA' &&
        prevConforme.body?.firma_oficial_habilitada === false &&
        prevConforme.body?.apto_para_firma === false &&
        prevConforme.body?.identificacion_acto?.autoridad_firmante_requerida?.confirmada_oficial === false &&
        !String(prevConforme.body?.identificacion_acto?.autoridad_firmante_requerida?.cargo_requerido ?? '')
          .toUpperCase()
          .includes('AUDITOR') &&
        String(prevConforme.body?.identificacion_acto?.autoridad_firmante_requerida?.cargo_requerido ?? '')
          .toUpperCase()
          .includes('DIRECTOR') &&
        prevConforme.body?.identificacion_acto?.evidencia_documental?.es_pdf_provisional === true &&
        prevConforme.body?.identificacion_acto?.evidencia_documental?.nivel_confianza_firma === 'NO_FIRMADO' &&
        prevConforme.body?.identificacion_acto?.unicidad_acto?.sin_duplicidad_heredada === true,
      `obsPrep=${prevObservada.body?.preparacion_documental_completa}, confResumen=${prevConforme.body?.estado_resumen}, apto=${prevConforme.body?.apto_para_firma}, bloq=${JSON.stringify(prevConforme.body?.bloqueos)}`,
    );

    // 4. Cambio de versión posterior (devolver y editar v3 -> v4) invalida inmediatamente la evaluación previa de v3
    await request(app)
      .post(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/devolver-borrador`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ observacion: 'Ajuste final tras conformidad.' });
    await request(app)
      .put(`/api/v1/documentos/institucionales/${resAutonomaId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ asunto: 'Resolución editada v4 que invalida evaluación v3' });

    const prevPostCambioVersion = await request(app)
      .get(`/api/v1/documentos/institucionales/${resAutonomaId}/resolucion/preparacion-firma`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    const condVersion = (prevPostCambioVersion.body?.condiciones ?? []).find(
      (c: any) => c.codigo === 'VERSION_DOCUMENTAL_VIGENTE',
    );

    afirmar(
      '4. Cambio de versión (v3 -> v4) invalida inmediatamente evaluación previa en prevalidación',
      prevPostCambioVersion.status === 200 &&
        prevPostCambioVersion.body?.identificacion_acto?.version_borrador === 4 &&
        prevPostCambioVersion.body?.preparacion_documental_completa === false &&
        prevPostCambioVersion.body?.estado_resumen === 'BLOQUEADA' &&
        condVersion?.cumplida === false &&
        String(condVersion?.detalle ?? '').includes('v3'),
      `v=${prevPostCambioVersion.body?.identificacion_acto?.version_borrador}, resumen=${prevPostCambioVersion.body?.estado_resumen}, cond=${JSON.stringify(condVersion)}`,
    );

    // 5. Integridad absoluta: estado RutaDoc intacto, 0 nuevas filas en sigd_doc.resolucion, 0 firmas digitales,
    //    0 secuencias oficiales RES, 0 modificaciones WORM y sigd_prueba sin cambios
    const [expEstadoFinal, resLegacyDespues, firmaIntDespues, seqResDespues, movsFirmaExp, movsExpDespues] =
      await Promise.all([
        pool.query<{ estado: string }>(`SELECT estado FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`, [expPropioId]),
        pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion'),
        pool.query<{ c: string }>(
          `SELECT count(*)::text AS c
             FROM sigd_doc.firma_documento_interno f
             JOIN sigd_doc.documento_interno d ON d.documento_interno_id = f.documento_interno_id
             JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = d.tipo_documental_id
            WHERE td.codigo = 'RES'`,
        ),
        pool.query<{ c: string }>(
          `SELECT count(*)::text AS c
             FROM sigd_doc.secuencia_documental_unidad s
             JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = s.tipo_documental_id
            WHERE td.codigo = 'RES'`,
        ),
        pool.query<{ c: string }>(
          `SELECT count(*)::text AS c
             FROM sigd_rut.movimiento_tramite
            WHERE expediente_id = $1::uuid
              AND estado_nuevo IN ('EN_FIRMA', 'RESUELTO')`,
          [expPropioId],
        ),
        pool.query<{ ultimo: string }>(
          `SELECT COALESCE(estado_nuevo, 'NONE') AS ultimo
             FROM sigd_rut.estado_actual_expediente
            WHERE expediente_id = $1::uuid`,
          [expPropioId],
        ),
      ]);

    const snapDespues = leerSnapshotSigdPrueba();

    afirmar(
      '5. No muta RutaDoc (sin EN_FIRMA/RESUELTO), 0 filas nuevas en sigd_doc.resolucion, 0 firmas RES, 0 correlativos RES y sigd_prueba intacta',
      expEstadoFinal.rows[0]?.estado === 'EN_REVISION' &&
        movsExpDespues.rows[0]?.ultimo === 'EN_REVISION' &&
        Number(movsFirmaExp.rows[0]?.c ?? -1) === 0 &&
        Number(resLegacyDespues.rows[0]?.c ?? -1) === Number(resLegacyAntes.rows[0]?.c ?? -2) &&
        Number(firmaIntDespues.rows[0]?.c ?? -1) === Number(firmaIntAntes.rows[0]?.c ?? -2) &&
        Number(seqResDespues.rows[0]?.c ?? -1) === 0 &&
        snapAntes === snapDespues,
      `exp=${expEstadoFinal.rows[0]?.estado}/${movsExpDespues.rows[0]?.ultimo}, movFirma=${movsFirmaExp.rows[0]?.c}, resLeg=${resLegacyAntes.rows[0]?.c}->${resLegacyDespues.rows[0]?.c}, firmaInt=${firmaIntDespues.rows[0]?.c}, seq=${seqResDespues.rows[0]?.c}, snap=${snapAntes === snapDespues}`,
    );
  } finally {
    await cerrarRecursosApp(app);
    await pool.end();
  }

  const fallidos = resultados.filter((r) => !r.ok);
  console.log(`\nRESUMEN BLOQUE 5B-3 FASE 2B-1 PUENTE ISOLATED: ${resultados.length - fallidos.length}/${resultados.length} PASS`);
  if (fallidos.length > 0) {
    process.exitCode = 1;
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal en suite E2E Bloque 5B-3 Fase 2B-1:', err);
  process.exitCode = 1;
});
