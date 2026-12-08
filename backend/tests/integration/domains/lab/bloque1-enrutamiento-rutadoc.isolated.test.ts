/**
 * Suite Integral E2E — Bloque 1: Enrutamiento Institucional Versionado en RutaDoc (`sigd_lab`)
 *
 * REGLAS DE INTEGRIDAD:
 * - Ejecución EXCLUSIVA contra `sigd_lab` (`RBAC_STRICT_MODE=true`). JAMÁS modifica `sigd_prueba`.
 * - No registra ni imprime contraseñas ni secretos en logs ni reportes.
 *
 * Casos obligatorios verificados:
 *   - 0. Aislamiento sigd_lab + M65 aplicada + login 11 cuentas sintéticas (incluida `centro_idiomas_lab`).
 *   - 1. Cobertura de los 18 procedimientos con workflow (todos migrados a V2.0; V1.0 preservadas; 54 dinámicos intactos; enrutabilidad real).
 *   - 2. Caso A (`p4-fila-06`): MP -> TES -> SEC_ACAD -> DIR (sin SDA, BOLA cross-area 403, pago bloqueante -> firma DIR -> RESUELTO -> ARCHIVADO).
 *   - 3. Caso B (`p1-fila-06`): MP -> TES -> CI -> DIR (Centro de Idiomas recibe, atiende y eleva; BOLA cross-area 403; cierre DIR).
 *   - 4. Caso C (`p4-fila-02`): MP -> TES -> TES -> DIR (sin etapas académicas; BOLA 403 SEC_ACAD/SDA/CI; control negativo tesorero_lab 403 en ajenos; cierre DIR).
 *   - 5. Compatibilidad histórica V1.0 vs V2.0 (`pasos_snapshot IS NULL` conserva definición V1.0).
 *   - 6. Snapshot de `sigd_prueba` idéntico antes y después.
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { esModoEstrictoAutorizacion } from '../../../../src/core/auth/authorization.service.js';
import { EnrutabilidadService } from '../../../../src/domains/rutadoc/enrutabilidad.service.js';
import { WorkflowRepository } from '../../../../src/domains/rutadoc/workflow.repository.js';
import { resolverPasosWorkflowPorTupa } from '../../../../src/domains/rutadoc/workflow.types.js';
import { construirRecorridoInstitucional } from '../../../../src/domains/rutadoc/recorridoInstitucional.service.js';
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
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM sigd_rut.workflow_procedimiento_config), (SELECT count(*) FROM sigd_rut.workflow_version);',
    ],
    { encoding: 'utf8' },
  ).trim();
}

async function loginSinExponerSecretos(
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
  if (res.status !== 200) {
    console.error(`[LOGIN_ERR] ${identificador}: status=${res.status}`);
  }
  return {
    status: res.status,
    token: res.body?.accessToken ?? res.body?.token ?? '',
    usuarioId: res.body?.usuario?.id ?? '',
  };
}

async function confirmarPagoEnTesoreria(
  app: ReturnType<typeof construirApp>,
  pool: ReturnType<typeof crearPool>,
  expedienteId: string,
  tokTesorero: string,
): Promise<number> {
  const ordRes = await pool.query<{ orden_pago_id: string; monto: string }>(
    `SELECT orden_pago_id::text, monto::text
       FROM sigd_tra.orden_pago
      WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE'
      ORDER BY fecha_creacion DESC
      LIMIT 1`,
    [expedienteId],
  );
  if (ordRes.rowCount === 0) return 404;

  const confirmRes = await request(app)
    .post(`/api/v1/tesoreria/ordenes/${ordRes.rows[0].orden_pago_id}/confirmar`)
    .set('Authorization', `Bearer ${tokTesorero}`)
    .send({
      metodoPago: 'EFECTIVO',
      montoRecibido: Number(ordRes.rows[0].monto),
      referenciaOperacion: `LAB-${expedienteId.slice(0, 8)}`,
    });
  return confirmRes.status;
}

async function firmarYResolverComoDirector(
  app: ReturnType<typeof construirApp>,
  expedienteId: string,
  tokDirector: string,
  resumen: string,
): Promise<{ genStatus: number; prepStatus: number; regStatus: number; resStatus: number }> {
  const genRes = await request(app)
    .post('/api/v1/resoluciones/generar-acto')
    .set('Authorization', `Bearer ${tokDirector}`)
    .send({ expedienteId, resultadoResumen: resumen });

  const resolucionId = genRes.body?.resolucionId as string | undefined;
  const documentoId = genRes.body?.documentoId as string | undefined;
  if (genRes.status !== 201 || (!documentoId && !resolucionId)) {
    return { genStatus: genRes.status, prepStatus: 0, regStatus: 0, resStatus: 0 };
  }

  const prepRes = await request(app)
    .post('/api/v1/firma/dnie/preparar')
    .set('Authorization', `Bearer ${tokDirector}`)
    .send({ expedienteId, documentoId });

  const preparacionId = prepRes.body?.preparacionId as string | undefined;
  const docIdParaFirma = (prepRes.body?.documentoId ?? documentoId) as string | undefined;
  const hashSha256 = prepRes.body?.hashSha256 as string | undefined;
  if (prepRes.status !== 200 || !preparacionId || !docIdParaFirma || !hashSha256) {
    return { genStatus: genRes.status, prepStatus: prepRes.status, regStatus: 0, resStatus: 0 };
  }

  const { certPem, keyPem } = generarCertificadoX509Laboratorio({
    caCertPem: SIGD_TEST_CA_PEM,
    caKeyPem: SIGD_TEST_CA_KEY_PEM,
    dni: '90000007',
    nombreComun: 'Director General [LABORATORIO]',
    validoDesde: new Date('2026-01-01T00:00:00Z'),
    validoHasta: new Date('2028-12-31T23:59:59Z'),
    serialNumber: 920007 + Math.floor(Math.random() * 1000),
  });

  const signer = crypto.createSign('SHA256');
  signer.update(Buffer.from(hashSha256, 'hex'));
  const firmaB64 = signer.sign(keyPem, 'base64');

  const regRes = await request(app)
    .post('/api/v1/firma/dnie/verificar-y-registrar')
    .set('Authorization', `Bearer ${tokDirector}`)
    .send({
      preparacionId,
      expedienteId,
      documentoId: docIdParaFirma,
      hashSha256,
      firmaB64,
      certificadoPem: certPem,
      algoritmo: 'SHA256withRSA',
      proveedor: 'LAB_CRYPTO_TEST',
    });

  if (regRes.status !== 201) {
    return { genStatus: genRes.status, prepStatus: prepRes.status, regStatus: regRes.status, resStatus: 0 };
  }

  const resFinal = await request(app)
    .post(`/api/v1/expedientes/${expedienteId}/resolver`)
    .set('Authorization', `Bearer ${tokDirector}`)
    .send({
      resultado_resumen: resumen,
      documento_respuesta_id: docIdParaFirma,
    });

  return {
    genStatus: genRes.status,
    prepStatus: prepRes.status,
    regStatus: regRes.status,
    resStatus: resFinal.status,
  };
}

async function ejecutar(): Promise<void> {
  console.log('\n===========================================================================');
  console.log(' SIGD — BLOQUE 1: ENRUTAMIENTO INSTITUCIONAL VERSIONADO EN RUTADOC (sigd_lab)');
  console.log('===========================================================================\n');

  const cfgLab = cargarYValidarEntornoLab();
  const snapshotAntes = leerSnapshotSigdPrueba();

  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const app = construirApp(pool, busSse);
  const wfRepo = new WorkflowRepository(pool);
  const enrutSvc = new EnrutabilidadService(pool);

  try {
    // -------------------------------------------------------------------------
    // 0. Aislamiento, M65 y login de las 11 cuentas sintéticas (incluye CI)
    // -------------------------------------------------------------------------
    const dbMeta = await pool.query<{ db: string; m65: boolean; col_snap: boolean }>(
      `SELECT current_database() AS db,
              EXISTS (SELECT 1 FROM public.sigd_migraciones WHERE nombre_script = '65_sigd_lab_workflows_enrutamiento_v2.sql') AS m65,
              EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'sigd_rut' AND table_name = 'workflow_instancia' AND column_name = 'pasos_snapshot') AS col_snap`,
    );

    const cuentas = [
      { user: 'mesa_partes_lab', env: 'LAB_MESA_PARTES_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'tesorero_lab', env: 'LAB_TESORERO_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'secretario_lab', env: 'LAB_SECRETARIO_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'especialista_lab', env: 'LAB_ESPECIALISTA_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'coord_dsi_lab', env: 'LAB_COORD_DSI_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'subdirector_lab', env: 'LAB_SUBDIRECTOR_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'director_lab', env: 'LAB_DIRECTOR_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'centro_idiomas_lab', env: 'LAB_CI_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'auditor_lab', env: 'LAB_AUDITOR_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'admin_tech_lab', env: 'LAB_ADMIN_TECH_PASSWORD', ctx: 'INSTITUCIONAL' as const },
      { user: 'ciudadano_lab', env: 'LAB_CIUDADANO_PASSWORD', ctx: 'PERSONAL' as const },
    ];

    const sesiones = new Map<string, { token: string; usuarioId: string }>();
    for (let i = 0; i < cuentas.length; i += 1) {
      const c = cuentas[i];
      const login = await loginSinExponerSecretos(app, c.user, process.env[c.env]!, c.ctx, `10.99.0.${i + 1}`);
      if (login.status === 200 && login.token) {
        sesiones.set(c.user, { token: login.token, usuarioId: login.usuarioId });
      }
    }

    afirmar(
      '0. sigd_lab aislado + M65 aplicada + RBAC_STRICT_MODE + 11 cuentas sintéticas (incluida CI)',
      cfgLab.databaseName === 'sigd_lab' &&
        esModoEstrictoAutorizacion() &&
        dbMeta.rows[0]?.db === 'sigd_lab' &&
        dbMeta.rows[0]?.m65 === true &&
        dbMeta.rows[0]?.col_snap === true &&
        sesiones.size === 11,
      `db=${dbMeta.rows[0]?.db}, m65=${dbMeta.rows[0]?.m65}, snap=${dbMeta.rows[0]?.col_snap}, logins=${sesiones.size}/11`,
    );

    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE vigente = true`,
    );
    const areaIdPorCod = new Map(areasRes.rows.map((r) => [r.codigo, r.area_id]));
    const secAcadId = areaIdPorCod.get('SEC_ACAD')!;
    const ciId = areaIdPorCod.get('CI')!;
    const tesId = areaIdPorCod.get('TES')!;
    const sdaId = areaIdPorCod.get('SDA')!;
    const dirId = areaIdPorCod.get('DIR')!;

    // -------------------------------------------------------------------------
    // 1. Auditoría de los 18 procedimientos con workflow, V1.0 preservadas y 54 dinámicos intactos
    // -------------------------------------------------------------------------
    const procsRes = await pool.query<{
      id_procedimiento: string;
      registro_version_id: string;
      codigo_ref: string;
      rec_cod: string;
      fin_cod: string;
      resp_cod: string;
      resol_cod: string;
      wf_codigo: string;
      wf_version: string;
    }>(
      `SELECT tp.id_procedimiento::text,
              tp.registro_version_id::text,
              tp.codigo_ref,
              rec.codigo AS rec_cod,
              fin.codigo AS fin_cod,
              resp.codigo AS resp_cod,
              resol.codigo AS resol_cod,
              wv.codigo_completo AS wf_codigo,
              wv.version AS wf_version
         FROM sigd_rut.workflow_procedimiento_config wc
         JOIN sigd_doc.tupa_procedimiento tp ON tp.id_procedimiento = wc.id_procedimiento
         JOIN sigd_rut.workflow_version wv ON wv.id_version = wc.id_version_workflow
    LEFT JOIN sigd_org.area rec ON rec.area_id = tp.unidad_receptora_id
    LEFT JOIN sigd_org.area fin ON fin.area_id = tp.unidad_financiera_id
    LEFT JOIN sigd_org.area resp ON resp.area_id = tp.unidad_responsable_id
    LEFT JOIN sigd_org.area resol ON resol.area_id = tp.unidad_resolutiva_id
        WHERE wc.activo = true
          AND wv.activo = true
        ORDER BY tp.codigo_ref`,
    );

    const v1CountRes = await pool.query<{ c: string; total_dinamicos_activos: string }>(
      `SELECT (SELECT count(*)::text FROM sigd_rut.workflow_version WHERE version = '1.0' AND activo = true) AS c,
              (SELECT count(*)::text FROM sigd_doc.tupa_procedimiento tp
                WHERE tp.activo = true
                  AND NOT EXISTS (SELECT 1 FROM sigd_rut.workflow_procedimiento_config wc WHERE wc.id_procedimiento = tp.id_procedimiento AND wc.activo = true)) AS total_dinamicos_activos`,
    );

    let desajustes18 = 0;
    for (const p of procsRes.rows) {
      const ver = await wfRepo.obtenerVersionPorProcedimiento(p.id_procedimiento);
      const ctxU = await wfRepo.obtenerContextoUnidadesTupa(p.id_procedimiento);
      if (!ver || !ctxU) {
        desajustes18 += 1;
        continue;
      }
      const resueltos = resolverPasosWorkflowPorTupa(ver.pasos, ctxU);
      const cods = resueltos.map((r) => r.areaCodigo);
      if (
        cods[0] !== p.rec_cod ||
        cods[1] !== p.fin_cod ||
        cods[2] !== p.rec_cod ||
        cods[3] !== p.resp_cod ||
        cods[4] !== p.resol_cod ||
        cods[5] !== p.resol_cod
      ) {
        desajustes18 += 1;
      }
    }

    const mapaEnrut = await enrutSvc.evaluarEnrutabilidadAreas([
      areaIdPorCod.get('MP')!,
      tesId,
      sdaId,
      secAcadId,
      ciId,
      dirId,
    ]);
    const todasEnrutables = [...mapaEnrut.values()].every((e) => e.enrutable);

    afirmar(
      '1. 18 procedimientos documentarios migrados a V2.0 coherente con TUPA, V1.0 preservadas y áreas 100% enrutables',
      procsRes.rows.length === 18 &&
        procsRes.rows.every((p) => p.wf_version === '2.0') &&
        Number(v1CountRes.rows[0].c) === 3 &&
        Number(v1CountRes.rows[0].total_dinamicos_activos) >= 54 &&
        desajustes18 === 0 &&
        todasEnrutables,
      `procs=${procsRes.rows.length}, v1Preservadas=${v1CountRes.rows[0].c}, din=${v1CountRes.rows[0].total_dinamicos_activos}, desajustes=${desajustes18}, enrutable=${todasEnrutables}`,
    );

    const regVerPorCodigo = new Map(procsRes.rows.map((p) => [p.codigo_ref, p.registro_version_id]));
    const tokMp = sesiones.get('mesa_partes_lab')!.token;
    const tokTes = sesiones.get('tesorero_lab')!.token;
    const tokSec = sesiones.get('secretario_lab')!.token;
    const tokEsp = sesiones.get('especialista_lab')!.token;
    const tokSub = sesiones.get('subdirector_lab')!.token;
    const tokDsi = sesiones.get('coord_dsi_lab')!.token;
    const tokCi = sesiones.get('centro_idiomas_lab')!.token;
    const tokDir = sesiones.get('director_lab')!.token;

    // Helper radicación presencial sintética por procedimiento
    async function radicarTramiteLab(
      codigoRef: string,
      dniSuffix: string,
      nombres: string,
      apellidos: string,
      asunto: string,
    ) {
      const regVerId = regVerPorCodigo.get(codigoRef)!;
      const radRes = await request(app)
        .post('/api/v1/tramites/ventanilla-presencial')
        .set('Authorization', `Bearer ${tokMp}`)
        .send({
          tipoDocumento: 'DNI',
          numeroDocumento: `7900${dniSuffix}`,
          datosRemitente: `${nombres} ${apellidos}`,
          nombres,
          apellidos,
          asunto,
          foliosTotales: 2,
          registroVersionId: regVerId,
        });
      if (radRes.status !== 201) {
        throw new Error(`Radicación ${codigoRef} falló (${radRes.status}): ${JSON.stringify(radRes.body)}`);
      }
      return {
        status: radRes.status,
        expedienteId: (radRes.body?.expedienteId ?? radRes.body?.expediente_id) as string,
      };
    }

    // =========================================================================
    // 2. CASO A — p4-fila-06 (Certificado de Estudios): MP -> TES -> SEC_ACAD -> DIR
    // =========================================================================
    const radA = await radicarTramiteLab(
      'p4-fila-06',
      '1001',
      'Lucia Carolina',
      'Quispe Morales',
      '[BLOQUE1 Caso A] Certificado de Estudios 6 Semestres',
    );
    const recA1 = await request(app)
      .get(`/api/v1/expedientes/${radA.expedienteId}/resumen`)
      .set('Authorization', `Bearer ${tokMp}`);
    const codigosEtapasA = (recA1.body?.recorridoInstitucional?.etapas ?? []).map(
      (e: any) => e.unidadResponsableCodigo,
    );

    // Bloqueo por pago pendiente antes de confirmar en Tesorería
    const derBloqPagoA = await request(app)
      .post(`/api/v1/expedientes/${radA.expedienteId}/derivar`)
      .set('Authorization', `Bearer ${tokMp}`)
      .send({ destinos: [{ area_destino_id: secAcadId, es_copia: false }], proveido: 'Intento sin pago' });

    const pagoStatusA = await confirmarPagoEnTesoreria(app, pool, radA.expedienteId, tokTes);
    const derMpSecAcad = await request(app)
      .post(`/api/v1/expedientes/${radA.expedienteId}/derivar`)
      .set('Authorization', `Bearer ${tokMp}`)
      .send({
        destinos: [{ area_destino_id: secAcadId, es_copia: false }],
        proveido: 'Pase formal MP -> SEC_ACAD tras validar tasa en TES.',
      });

    // BOLA negativo: SDA, CI y TES no deben poder recepcionar ni atender en SEC_ACAD
    const [espRecA, subRecA, ciRecA, tesRecA] = await Promise.all([
      request(app).post(`/api/v1/expedientes/${radA.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokEsp}`).send({}),
      request(app).post(`/api/v1/expedientes/${radA.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokSub}`).send({}),
      request(app).post(`/api/v1/expedientes/${radA.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokCi}`).send({}),
      request(app).post(`/api/v1/expedientes/${radA.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokTes}`).send({}),
    ]);

    const secRecA = await request(app)
      .post(`/api/v1/expedientes/${radA.expedienteId}/recepcionar`)
      .set('Authorization', `Bearer ${tokSec}`)
      .send({});
    const secAtA = await request(app)
      .post(`/api/v1/expedientes/${radA.expedienteId}/atender`)
      .set('Authorization', `Bearer ${tokSec}`)
      .send({ resultado_resumen: 'Verificación de actas y notas completa en SEC_ACAD para emisión en DIR.' });
    const secFirmaA = await request(app)
      .post(`/api/v1/expedientes/${radA.expedienteId}/enviar-a-firma`)
      .set('Authorization', `Bearer ${tokSec}`)
      .send({ resultado_resumen: 'Elevación formal a Dirección General desde Secretaría Académica.' });

    const dirResolA = await firmarYResolverComoDirector(
      app,
      radA.expedienteId,
      tokDir,
      'Aprobación y suscripción de Certificado de Estudios Superiores en DIR.',
    );
    const dirArchA = await request(app)
      .post(`/api/v1/expedientes/${radA.expedienteId}/archivar`)
      .set('Authorization', `Bearer ${tokDir}`)
      .send({ estante: 'A', balda: '1', caja: 'B1', observaciones: 'Archivo Caso A' });

    afirmar(
      '2. Caso A (p4-fila-06): MP -> TES -> SEC_ACAD -> DIR sin SDA, pago bloqueante, BOLA 403 y cierre DIR',
      radA.status === 201 &&
        JSON.stringify(codigosEtapasA) === JSON.stringify(['MP', 'TES', 'MP', 'SEC_ACAD', 'DIR', 'DIR']) &&
        derBloqPagoA.status === 409 &&
        derBloqPagoA.body?.code === 'PAGO_PENDIENTE' &&
        pagoStatusA === 200 &&
        derMpSecAcad.status === 200 &&
        espRecA.status === 403 &&
        subRecA.status === 403 &&
        ciRecA.status === 403 &&
        tesRecA.status === 403 &&
        secRecA.status === 200 &&
        secAtA.status === 200 &&
        secFirmaA.status === 200 &&
        dirResolA.resStatus === 200 &&
        dirArchA.status === 200,
      `rad=${radA.status}, etapas=${JSON.stringify(codigosEtapasA)}, bloqPago=${derBloqPagoA.status}, pago=${pagoStatusA}, der=${derMpSecAcad.status}, bola=${espRecA.status}/${subRecA.status}/${ciRecA.status}/${tesRecA.status}, sec=${secRecA.status}/${secAtA.status}/${secFirmaA.status}, dir=${JSON.stringify(dirResolA)}, arch=${dirArchA.status}`,
    );

    // =========================================================================
    // 3. CASO B — p1-fila-06 (Certificado de Inglés): MP -> TES -> CI -> DIR
    // =========================================================================
    const radB = await radicarTramiteLab(
      'p1-fila-06',
      '2002',
      'Mateo Alejandro',
      'Rojas Huaman',
      '[BLOQUE1 Caso B] Certificado de Inglés',
    );
    const recB1 = await request(app)
      .get(`/api/v1/expedientes/${radB.expedienteId}/resumen`)
      .set('Authorization', `Bearer ${tokMp}`);
    const codigosEtapasB = (recB1.body?.recorridoInstitucional?.etapas ?? []).map(
      (e: any) => e.unidadResponsableCodigo,
    );

    const pagoStatusB = await confirmarPagoEnTesoreria(app, pool, radB.expedienteId, tokTes);
    const derMpCi = await request(app)
      .post(`/api/v1/expedientes/${radB.expedienteId}/derivar`)
      .set('Authorization', `Bearer ${tokMp}`)
      .send({
        destinos: [{ area_destino_id: ciId, es_copia: false }],
        proveido: 'Pase formal MP -> CI tras confirmar tasa en TES.',
      });

    const [secRecB, espRecB, dsiRecB, tesRecB] = await Promise.all([
      request(app).post(`/api/v1/expedientes/${radB.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokSec}`).send({}),
      request(app).post(`/api/v1/expedientes/${radB.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokEsp}`).send({}),
      request(app).post(`/api/v1/expedientes/${radB.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokDsi}`).send({}),
      request(app).post(`/api/v1/expedientes/${radB.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokTes}`).send({}),
    ]);

    const ciRecB = await request(app)
      .post(`/api/v1/expedientes/${radB.expedienteId}/recepcionar`)
      .set('Authorization', `Bearer ${tokCi}`)
      .send({});
    const ciAtB = await request(app)
      .post(`/api/v1/expedientes/${radB.expedienteId}/atender`)
      .set('Authorization', `Bearer ${tokCi}`)
      .send({ resultado_resumen: 'Evaluación académica de inglés conforme en Centro de Idiomas (CI).' });
    const ciFirmaB = await request(app)
      .post(`/api/v1/expedientes/${radB.expedienteId}/enviar-a-firma`)
      .set('Authorization', `Bearer ${tokCi}`)
      .send({ resultado_resumen: 'Elevación formal a Dirección General desde Centro de Idiomas.' });

    const dirResolB = await firmarYResolverComoDirector(
      app,
      radB.expedienteId,
      tokDir,
      'Aprobación y suscripción de Certificado de Inglés en DIR.',
    );

    afirmar(
      '3. Caso B (p1-fila-06): MP -> TES -> CI -> DIR con perfil Centro de Idiomas, BOLA 403 y cierre DIR',
      radB.status === 201 &&
        JSON.stringify(codigosEtapasB) === JSON.stringify(['MP', 'TES', 'MP', 'CI', 'DIR', 'DIR']) &&
        pagoStatusB === 200 &&
        derMpCi.status === 200 &&
        secRecB.status === 403 &&
        espRecB.status === 403 &&
        dsiRecB.status === 403 &&
        tesRecB.status === 403 &&
        ciRecB.status === 200 &&
        ciAtB.status === 200 &&
        ciFirmaB.status === 200 &&
        dirResolB.resStatus === 200,
      `rad=${radB.status}, etapas=${JSON.stringify(codigosEtapasB)}, pago=${pagoStatusB}, der=${derMpCi.status}, bola=${secRecB.status}/${espRecB.status}/${dsiRecB.status}/${tesRecB.status}, ci=${ciRecB.status}/${ciAtB.status}/${ciFirmaB.status}, dir=${JSON.stringify(dirResolB)}`,
    );

    // =========================================================================
    // 4. CASO C — p4-fila-02 (Constancia de No Adeudar): MP -> TES -> TES -> DIR
    // =========================================================================
    const radC = await radicarTramiteLab(
      'p4-fila-02',
      '3003',
      'Valeria Sofia',
      'Diaz Mendoza',
      '[BLOQUE1 Caso C] Constancia de No Adeudar',
    );
    const recC1 = await request(app)
      .get(`/api/v1/expedientes/${radC.expedienteId}/resumen`)
      .set('Authorization', `Bearer ${tokMp}`);
    const codigosEtapasC = (recC1.body?.recorridoInstitucional?.etapas ?? []).map(
      (e: any) => e.unidadResponsableCodigo,
    );

    const pagoStatusC = await confirmarPagoEnTesoreria(app, pool, radC.expedienteId, tokTes);
    const derMpTes = await request(app)
      .post(`/api/v1/expedientes/${radC.expedienteId}/derivar`)
      .set('Authorization', `Bearer ${tokMp}`)
      .send({
        destinos: [{ area_destino_id: tesId, es_copia: false }],
        proveido: 'Pase formal MP -> TES para verificación contable de no adeudar.',
      });

    const [secRecC, espRecC, ciRecC] = await Promise.all([
      request(app).post(`/api/v1/expedientes/${radC.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokSec}`).send({}),
      request(app).post(`/api/v1/expedientes/${radC.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokEsp}`).send({}),
      request(app).post(`/api/v1/expedientes/${radC.expedienteId}/recepcionar`).set('Authorization', `Bearer ${tokCi}`).send({}),
    ]);

    const tesRecC = await request(app)
      .post(`/api/v1/expedientes/${radC.expedienteId}/recepcionar`)
      .set('Authorization', `Bearer ${tokTes}`)
      .send({});
    const tesAtC = await request(app)
      .post(`/api/v1/expedientes/${radC.expedienteId}/atender`)
      .set('Authorization', `Bearer ${tokTes}`)
      .send({ resultado_resumen: 'Verificación contable sin adeudos económicos registrada en Tesorería.' });
    const tesFirmaC = await request(app)
      .post(`/api/v1/expedientes/${radC.expedienteId}/enviar-a-firma`)
      .set('Authorization', `Bearer ${tokTes}`)
      .send({ resultado_resumen: 'Pase a Dirección General para emisión de Constancia de No Adeudar.' });

    const dirResolC = await firmarYResolverComoDirector(
      app,
      radC.expedienteId,
      tokDir,
      'Aprobación y suscripción de Constancia de No Adeudar en DIR.',
    );

    // Control negativo: tesorero_lab sigue bloqueado (403) en trámites no financieros (p4-fila-06) y en firma DocuCore
    const tesAjenoAtenderA = await request(app)
      .post(`/api/v1/expedientes/${radA.expedienteId}/atender`)
      .set('Authorization', `Bearer ${tokTes}`)
      .send({ resultado_resumen: 'Intento indebido fuera de competencia financiera' });
    const tesAjenoFirmaA = await request(app)
      .post(`/api/v1/expedientes/${radA.expedienteId}/enviar-a-firma`)
      .set('Authorization', `Bearer ${tokTes}`)
      .send({ resultado_resumen: 'Intento indebido fuera de TES' });

    afirmar(
      '4. Caso C (p4-fila-02): MP -> TES -> TES -> DIR sin pasos académicos, BOLA 403 y cierre DIR',
      radC.status === 201 &&
        JSON.stringify(codigosEtapasC) === JSON.stringify(['MP', 'TES', 'MP', 'TES', 'DIR', 'DIR']) &&
        pagoStatusC === 200 &&
        derMpTes.status === 200 &&
        secRecC.status === 403 &&
        espRecC.status === 403 &&
        ciRecC.status === 403 &&
        tesRecC.status === 200 &&
        tesAtC.status === 200 &&
        tesFirmaC.status === 200 &&
        dirResolC.resStatus === 200 &&
        tesAjenoAtenderA.status === 403 &&
        tesAjenoFirmaA.status === 403,
      `rad=${radC.status}, etapas=${JSON.stringify(codigosEtapasC)}, pago=${pagoStatusC}, der=${derMpTes.status}, bola=${secRecC.status}/${espRecC.status}/${ciRecC.status}, tes=${tesRecC.status}/${tesAtC.status}/${tesFirmaC.status}, dir=${JSON.stringify(dirResolC)}, neg=${tesAjenoAtenderA.status}/${tesAjenoFirmaA.status}`,
    );

    // =========================================================================
    // 5. Compatibilidad histórica V1.0 (instancia con V1.0 + pasos_snapshot NULL)
    // =========================================================================
    const expHistId = crypto.randomUUID();
    const personaRow = await pool.query<{ id_persona: string }>(
      `SELECT id_persona::text FROM sigd_auth.cuenta_usuario WHERE usuario = 'ciudadano_lab' LIMIT 1`,
    );
    const tipoDocRow = await pool.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE vigente = true LIMIT 1`,
    );
    const v1Row = await pool.query<{ id_version: string }>(
      `SELECT id_version::text FROM sigd_rut.workflow_version WHERE codigo_completo = 'WF_TUPA_DOC_SDA_DIR:V1.0' LIMIT 1`,
    );

    const txClient = await pool.connect();
    let modoV1 = '';
    let etapa1V1 = '';
    let etapa4V1 = '';
    try {
      await txClient.query('BEGIN');
      await txClient.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, tipo_documental_id, solicitante_id, area_destino_id, estado, fecha_radicacion
         ) VALUES ($1::uuid, $2, $2, $3::uuid, $4::uuid, $5::uuid, 'REGISTRADO', now())`,
        [expHistId, 'EXP-2026-990001', tipoDocRow.rows[0].tipo_documental_id, personaRow.rows[0].id_persona, dirId],
      );
      await txClient.query(
        `INSERT INTO sigd_doc.expediente_tupa_vinculo (expediente_id, registro_version_id, codigo_ref, tupa_codigo)
         VALUES ($1::uuid, $2::uuid, 'p4-fila-06', 'TUPA-2026')`,
        [expHistId, regVerPorCodigo.get('p4-fila-06')!],
      );
      await txClient.query(
        `INSERT INTO sigd_rut.workflow_instancia (
           expediente_id, id_version_workflow, paso_actual, total_pasos, estado_instancia, pasos_snapshot
         ) VALUES ($1::uuid, $2::uuid, 1, 6, 'EN_CURSO', NULL)`,
        [expHistId, v1Row.rows[0].id_version],
      );
      const recHist = await construirRecorridoInstitucional(txClient, expHistId);
      modoV1 = recHist.modo;
      etapa1V1 = recHist.etapas[0]?.unidadResponsableCodigo ?? '';
      etapa4V1 = recHist.etapas[3]?.unidadResponsableCodigo ?? '';
      await txClient.query('ROLLBACK');
    } finally {
      txClient.release();
    }

    afirmar(
      '5. Compatibilidad histórica V1.0: instancia V1 sin pasos_snapshot conserva ruta V1.0 sin mutar históricamente',
      modoV1 === 'WORKFLOW_INSTANCIA_ACTIVA' && etapa1V1 === 'DIR' && etapa4V1 === 'SDA',
      `modo=${modoV1}, etapa1=${etapa1V1}, etapa4=${etapa4V1}`,
    );

    // =========================================================================
    // 6. Integridad absoluta de sigd_prueba
    // =========================================================================
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '6. sigd_prueba permanece 100% intacta después de toda la suite Bloque 1',
      snapshotAntes === snapshotDespues && snapshotAntes.length > 0,
      `antes=${snapshotAntes}, despues=${snapshotDespues}`,
    );

    const fallidos = resultados.filter((r) => !r.ok);
    console.log(`\nRESUMEN BLOQUE 1 RUTADOC ISOLATED: ${resultados.length - fallidos.length}/${resultados.length} PASS`);
    process.exitCode = fallidos.length > 0 ? 1 : 0;
  } finally {
    await cerrarRecursosApp(app).catch(() => undefined);
    await pool.end().catch(() => undefined);
  }
  process.exit(process.exitCode ?? 0);
}

ejecutar().catch((err) => {
  console.error('[BLOQUE1_ISOLATED_FATAL]', err);
  process.exit(1);
});
