/**
 * Verificación Aislada E2E en `sigd_lab` — Integración Académica Fase B: Contrato Seguro de Consulta
 *
 * REGLAS:
 * - Exclusiva en `B_GERIC` y `sigd_lab`.
 * - Cero migraciones nuevas, cero datos académicos inventados y cero proveedores simulados aprobadores.
 * - Transacción aislada `BEGIN ... SAVEPOINT ... ROLLBACK` + limpieza de artefactos de prueba.
 * - Conserva `sigd_prueba` intacta y lector DNIe sin intervención.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import {
  NullAcademicRecordProvider,
  consultarAcademicoFailClosed,
  type IAcademicRecordProvider,
} from '../../../../src/domains/docucore/academicRecordProvider.js';
import { CertificadoEstudiosService } from '../../../../src/domains/docucore/certificadoEstudios.service.js';
import { evaluarSustentoAtencionExpediente } from '../../../../src/domains/docucore/informesTecnicos.service.js';
import type { ActorDocuCore } from '../../../../src/domains/docucore/docucore.auth.js';

interface Caso {
  nombre: string;
  ok: boolean;
  detalle?: string;
}

const casos: Caso[] = [];

function afirmar(nombre: string, condicion: boolean, detalle?: string): void {
  if (condicion) {
    console.log(`  [PASS] ${nombre}`);
    casos.push({ nombre, ok: true });
  } else {
    console.error(`  [FAIL] ${nombre}: ${detalle ?? 'Condición no cumplida'}`);
    casos.push({ nombre, ok: false, detalle });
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
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM public.sigd_migraciones), (SELECT count(*) FROM sigd_doc.tupa_procedimiento);',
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
): Promise<{ token: string; usuarioId: string; idPersona: string | null }> {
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
    idPersona: (res.body.usuario?.idPersona ?? null) as string | null,
  };
}

async function ejecutar(): Promise<void> {
  cargarYValidarEntornoLab();
  const realPool = crearPool(process.env.DATABASE_URL!);
  const txClient: PoolClient = await realPool.connect();
  const busSse = new BusSse();
  let certIdLimpieza: string | null = null;

  try {
    const dbRes = await txClient.query<{ db: string }>('SELECT current_database() AS db');
    if (dbRes.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`Base inesperada: ${dbRes.rows[0]?.db}`);
    }

    const snapshotAntes = leerSnapshotSigdPrueba();
    await txClient.query('BEGIN');

    let qChain: Promise<any> = Promise.resolve();
    const savepoints: string[] = [];
    let spSeq = 0;

    const runQuery = (sql: any, params?: any) => {
      const next = qChain.then(async () => {
        if (typeof sql === 'string') {
          const upper = sql.trim().toUpperCase();
          if (upper === 'BEGIN') {
            const sp = `sp_fb_${++spSeq}`;
            savepoints.push(sp);
            return txClient.query(`SAVEPOINT ${sp}`);
          }
          if (upper === 'COMMIT') {
            const sp = savepoints.pop();
            if (sp) return txClient.query(`RELEASE SAVEPOINT ${sp}`);
            return { rows: [], rowCount: 0 };
          }
          if (upper === 'ROLLBACK') {
            const sp = savepoints.pop();
            if (sp) return txClient.query(`ROLLBACK TO SAVEPOINT ${sp}`);
            return { rows: [], rowCount: 0 };
          }
        }
        return txClient.query(sql, params);
      });
      qChain = next.catch(() => undefined);
      return next;
    };

    const txPool = {
      query: (sql: any, params?: any) => runQuery(sql, params),
      connect: async () => ({
        query: (sql: any, params?: any) => runQuery(sql, params),
        release: () => undefined,
      }),
    } as unknown as Pool;

    const app = construirApp(txPool, { busSse });

    // Localizar expediente piloto p4-fila-06 en SEC_ACAD (p. ej. EXP-2026-000002) + actores de laboratorio
    const expRes = await txPool.query<{
      expediente_id: string;
      codigo_expediente: string;
      solicitante_id: string;
      dni_solicitante: string | null;
      sec_acad_area_id: string;
    }>(
      `SELECT e.expediente_id::text, e.codigo_expediente, e.solicitante_id::text,
              COALESCE(p.id_documento, e.dni_solicitante) AS dni_solicitante,
              sec.area_id::text AS sec_acad_area_id
         FROM sigd_tra.expediente e
         JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
         JOIN sigd_doc.expediente_tupa_vinculo etv ON etv.expediente_id = e.expediente_id AND etv.reemplaza_vinculo_id IS NULL
         JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
         JOIN sigd_org.area sec ON sec.codigo = 'SEC_ACAD' AND sec.area_id::text = ea.area_actual_id
        WHERE etv.codigo_ref = 'p4-fila-06'
          AND EXISTS (
            SELECT 1 FROM sigd_tra.orden_pago op
             WHERE op.expediente_id = e.expediente_id AND op.tipo_orden = 'PRINCIPAL' AND op.estado = 'CONFIRMADO'
          )
        ORDER BY e.codigo_expediente
        LIMIT 1`,
    );
    const piloto = expRes.rows[0];
    if (!piloto) {
      throw new Error('No se encontró expediente p4-fila-06 pagado y en SEC_ACAD dentro de sigd_lab.');
    }

    const loginSec = await loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.98.1.1');
    const loginAud = await loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.2');
    const loginPagr = await loginLab(app, 'coord_pagr_lab', process.env.LAB_COORD_PAGR_PASSWORD!, 'INSTITUCIONAL', '10.98.1.3');
    const loginCiud = await loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.98.1.4');

    const tokenSec = loginSec.token;
    const tokenAud = loginAud.token;
    const tokenPagr = loginPagr.token;
    const tokenCiud = loginCiud.token;

    const actorSec: ActorDocuCore = {
      idUsuario: loginSec.usuarioId,
      idPersona: loginSec.idPersona,
      numeroDocumento: '99000012',
      nombreCompleto: 'Secretario Lab',
      roles: ['SECRETARIO'],
      areasActivas: new Set([piloto.sec_acad_area_id]),
      contexto: 'INSTITUCIONAL',
      perfilesActivos: ['GESTOR_AREA_ACADEMICA'],
      permisosActivos: new Set(['DOCUMENTO_REDACTAR', 'DOCUMENTO_VER', 'EXPEDIENTE_VER']),
    };

    console.log('\n================================================================================');
    console.log('PRUEBA AISLADA EN sigd_lab — INTEGRACIÓN ACADÉMICA FASE B (CONTRATO SEGURO)');
    console.log('================================================================================');

    // 1. Proveedor no configurado por defecto -> NO_INTEGRADO en GET contexto
    const resCtx = await request(app)
      .get(`/api/v1/documentos/certificados-estudios/expediente/${piloto.expediente_id}`)
      .set('Authorization', `Bearer ${tokenSec}`);
    afirmar(
      '1. Proveedor por defecto responde estadoFuenteAcademica = NO_INTEGRADO en sigd_lab',
      resCtx.status === 200 &&
        resCtx.body?.estadoFuenteAcademica === 'NO_INTEGRADO' &&
        resCtx.body?.capacidades?.puedePrepararFirmaOficial === false &&
        resCtx.body?.capacidades?.puedeEmitirOficial === false,
      `status=${resCtx.status}, estado=${resCtx.body?.estadoFuenteAcademica}`,
    );

    // 2. Frontend/HTTP no puede forzar SISTEMA_ACADEMICO_VERIFICADO ni parámetros extra
    const resForzarHttp = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${piloto.expediente_id}/preparar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({ fuenteDatosAcademicos: 'SISTEMA_ACADEMICO_VERIFICADO' });
    const resParamExtra = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${piloto.expediente_id}/preparar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({ fuenteDatosAcademicos: 'NO_INTEGRADO', providerOficial: true });
    afirmar(
      '2. Router HTTP rechaza con 400 inyección de SISTEMA_ACADEMICO_VERIFICADO o campos extra del frontend',
      resForzarHttp.status === 400 && resParamExtra.status === 400,
      `forzar=${resForzarHttp.status}, extra=${resParamExtra.status}`,
    );

    // 3. NullAcademicRecordProvider mantiene 409 SISTEMA_ACADEMICO_NO_INTEGRADO al invocarse internamente
    const provNull = new NullAcademicRecordProvider();
    const resNullDirect = await provNull.consultarExpedienteAcademico({
      expedienteId: piloto.expediente_id,
      solicitantePersonaId: piloto.solicitante_id,
      documentoNumero: piloto.dni_solicitante,
      actorUsuarioId: actorSec.idUsuario,
    });
    const svcNull = new CertificadoEstudiosService({ academicProvider: provNull });
    let errNull: any = null;
    try {
      await svcNull.prepararBorrador(txPool, actorSec, piloto.expediente_id, {
        fuenteDatosAcademicos: 'SISTEMA_ACADEMICO_VERIFICADO' as any,
      });
    } catch (e) {
      errNull = e;
    }
    afirmar(
      '3. NullAcademicRecordProvider retorna NO_INTEGRADO y CertificadoEstudiosService conserva 409 SISTEMA_ACADEMICO_NO_INTEGRADO',
      resNullDirect.status === 'NO_INTEGRADO' &&
        errNull?.status === 409 &&
        errNull?.code === 'SISTEMA_ACADEMICO_NO_INTEGRADO',
      `direct=${resNullDirect.status}, status=${errNull?.status}, code=${errNull?.code}`,
    );

    // 4. Fuente inexistente / proveedor no oficial degradado a NO_INTEGRADO fail-closed
    const provNoOficial: IAcademicRecordProvider = {
      codigoProveedor: 'SIN_ACREDITACION',
      esFuenteOficial: false,
      consultarExpedienteAcademico: async () => ({
        status: 'VERIFICABLE',
        esFuenteOficial: true,
        fuenteCodigo: 'SIN_ACREDITACION',
        mensaje: 'Simulación no autorizada',
        datosFaltantes: [],
        snapshotHashSha256: null,
        registro: null,
      }),
    };
    const rNoOficial = await consultarAcademicoFailClosed(provNoOficial, {
      expedienteId: piloto.expediente_id,
      solicitantePersonaId: piloto.solicitante_id,
      documentoNumero: piloto.dni_solicitante,
      actorUsuarioId: actorSec.idUsuario,
    });
    afirmar(
      '4. Proveedor no acreditado (fuente inexistente/no oficial) degrada fail-closed a NO_INTEGRADO',
      rNoOficial.status === 'NO_INTEGRADO' && rNoOficial.esFuenteOficial === false,
      `status=${rNoOficial.status}`,
    );

    // 5. Datos incompletos -> HISTORIAL_INCOMPLETO / DATOS_SIN_EVIDENCIA_SUFICIENTE
    const provIncompleto: IAcademicRecordProvider = {
      codigoProveedor: 'TEST_INCOMPLETO',
      esFuenteOficial: true,
      consultarExpedienteAcademico: async () => ({
        status: 'VERIFICABLE',
        esFuenteOficial: true,
        fuenteCodigo: 'TEST_INCOMPLETO',
        mensaje: 'Incompleto',
        datosFaltantes: [],
        snapshotHashSha256: null,
        registro: {
          estudiante: {
            documentoTipo: 'DNI',
            documentoNumero: piloto.dni_solicitante ?? '90000010',
            codigoEstudiante: 'EST-01',
            codigoRegistra: 'REG-01',
            nombreCompleto: 'Nombre',
          },
          programaPlan: {
            programaCodigo: 'DSI',
            codigoModular: null,
            nombreOficial: 'DSI',
            planEstudios: null,
            nivelFormacion: 'PROFESIONAL_TECNICO',
            duracionSemestres: 6,
          },
          matriculas: [],
          unidadesDidacticas: [],
          semestresConcluidos: [],
          creditosAprobadosTotal: null,
          actasRespaldo: [],
          situacionAcademica: null,
          consultadoEn: new Date().toISOString(),
        },
      }),
    };
    const svcInc = new CertificadoEstudiosService({ academicProvider: provIncompleto });
    let errInc: any = null;
    try {
      await svcInc.prepararBorrador(txPool, actorSec, piloto.expediente_id, {
        fuenteDatosAcademicos: 'SISTEMA_ACADEMICO_VERIFICADO' as any,
      });
    } catch (e) {
      errInc = e;
    }
    afirmar(
      '5. Datos incompletos rechazan con 409 HISTORIAL_ACADEMICO_INCOMPLETO',
      errInc?.status === 409 && errInc?.code === 'HISTORIAL_ACADEMICO_INCOMPLETO',
      `status=${errInc?.status}, code=${errInc?.code}`,
    );

    // 6. Identidad incompatible -> IDENTIDAD_INCOMPATIBLE
    const provIdentidad: IAcademicRecordProvider = {
      codigoProveedor: 'TEST_IDENTIDAD',
      esFuenteOficial: true,
      consultarExpedienteAcademico: async () => ({
        status: 'VERIFICABLE',
        esFuenteOficial: true,
        fuenteCodigo: 'TEST_IDENTIDAD',
        mensaje: 'Otro DNI',
        datosFaltantes: [],
        snapshotHashSha256: null,
        registro: {
          estudiante: {
            documentoTipo: 'DNI',
            documentoNumero: '00000000',
            codigoEstudiante: 'EST-X',
            codigoRegistra: 'REG-X',
            nombreCompleto: 'Mismo Nombre Simulado',
          },
          programaPlan: {
            programaCodigo: 'DSI',
            codigoModular: '0001',
            nombreOficial: 'DSI',
            planEstudios: '2024',
            nivelFormacion: 'PROFESIONAL_TECNICO',
            duracionSemestres: 6,
          },
          matriculas: [{ periodoAcademico: '2026-I', semestre: 'I', situacionMatricula: 'ACTIVO' }],
          unidadesDidacticas: [
            {
              periodoAcademico: '2026-I',
              semestre: 'I',
              unidadDidactica: 'U1',
              creditos: 3,
              calificacion: 15,
              estadoAprobacion: 'APROBADO',
              actaReferencia: { actaId: 'a1', numeroActa: 'ACT-1', fechaActa: '2026-06-30', origenFuente: 'TEST' },
            },
          ],
          semestresConcluidos: [1],
          creditosAprobadosTotal: 3,
          actasRespaldo: [{ actaId: 'a1', numeroActa: 'ACT-1', fechaActa: '2026-06-30', origenFuente: 'TEST' }],
          situacionAcademica: 'ACTIVO',
          consultadoEn: new Date().toISOString(),
        },
      }),
    };
    const svcId = new CertificadoEstudiosService({ academicProvider: provIdentidad });
    let errId: any = null;
    try {
      await svcId.prepararBorrador(txPool, actorSec, piloto.expediente_id, {
        fuenteDatosAcademicos: 'SISTEMA_ACADEMICO_VERIFICADO' as any,
      });
    } catch (e) {
      errId = e;
    }
    afirmar(
      '6. Identidad incompatible rechaza con 409 IDENTIDAD_ACADEMICA_INCOMPATIBLE',
      errId?.status === 409 && errId?.code === 'IDENTIDAD_ACADEMICA_INCOMPATIBLE',
      `status=${errId?.status}, code=${errId?.code}`,
    );

    // 7. Error de proveedor -> ERROR_CONSULTA (jamás positivo)
    const provError: IAcademicRecordProvider = {
      codigoProveedor: 'TEST_ERR',
      esFuenteOficial: true,
      consultarExpedienteAcademico: async () => {
        throw new Error('Conexión rechazada');
      },
    };
    const svcErr = new CertificadoEstudiosService({ academicProvider: provError });
    let errProv: any = null;
    try {
      await svcErr.prepararBorrador(txPool, actorSec, piloto.expediente_id, {
        fuenteDatosAcademicos: 'SISTEMA_ACADEMICO_VERIFICADO' as any,
      });
    } catch (e) {
      errProv = e;
    }
    afirmar(
      '7. Error técnico del proveedor devuelve 409 ERROR_CONSULTA_FUENTE_ACADEMICA y no valida',
      errProv?.status === 409 && errProv?.code === 'ERROR_CONSULTA_FUENTE_ACADEMICA',
      `status=${errProv?.status}, code=${errProv?.code}`,
    );

    // 8. Actores no autorizados (auditor escritura, unidad ajena, ciudadano) y expediente de otro solicitante / autoatención
    const resAud = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${piloto.expediente_id}/preparar`)
      .set('Authorization', `Bearer ${tokenAud}`)
      .send({});
    const resPagr = await request(app)
      .get(`/api/v1/documentos/certificados-estudios/expediente/${piloto.expediente_id}`)
      .set('Authorization', `Bearer ${tokenPagr}`);
    const resCiud = await request(app)
      .get(`/api/v1/documentos/certificados-estudios/expediente/${piloto.expediente_id}`)
      .set('Authorization', `Bearer ${tokenCiud}`);
    const actorAutoAtencion: ActorDocuCore = { ...actorSec, idPersona: piloto.solicitante_id };
    let errAuto: any = null;
    try {
      await svcNull.prepararBorrador(txPool, actorAutoAtencion, piloto.expediente_id, { fuenteDatosAcademicos: 'NO_INTEGRADO' });
    } catch (e) {
      errAuto = e;
    }
    afirmar(
      '8. Bloquea auditor (403), unidad ajena (403), ciudadano (403) y autoatención (403)',
      resAud.status === 403 && resPagr.status === 403 && resCiud.status === 403 && errAuto?.status === 403,
      `aud=${resAud.status}, pagr=${resPagr.status}, ciud=${resCiud.status}, auto=${errAuto?.status}`,
    );

    // 9. Compatibilidad M70: preparar borrador NO_INTEGRADO / DEMO_SINTETICA_LAB y verificar bloqueo de firma/emisión + historial
    const resPrepNoInt = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${piloto.expediente_id}/preparar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({ fuenteDatosAcademicos: 'NO_INTEGRADO', observaciones: 'Prueba Fase B en sigd_lab' });
    const certId = resPrepNoInt.body?.certificado?.certificadoId as string;
    certIdLimpieza = certId;

    const resPrepDemo = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${piloto.expediente_id}/preparar`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({
        fuenteDatosAcademicos: 'DEMO_SINTETICA_LAB',
        periodoAcademico: '2026-I [DEMO LAB]',
        unidadesDidacticas: [{ semestre: 'I', unidadDidactica: 'Unidad Demo', creditos: 3, calificacion: 15 }],
      });

    const resBloqFirma = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/${certId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({});
    const resBloqEmit = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/${certId}/emitir-oficial`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({});
    const resBloqEnt = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/${certId}/entregar-oficial`)
      .set('Authorization', `Bearer ${tokenSec}`)
      .send({});

    afirmar(
      '9. Compatibilidad M70 intacta: borrador NO_INTEGRADO/DEMO funciona y firma/emisión/entrega oficiales permanecen bloqueadas (409)',
      resPrepNoInt.status === 200 &&
        resPrepNoInt.body?.estadoFuenteAcademica === 'NO_INTEGRADO' &&
        resPrepDemo.status === 200 &&
        resPrepDemo.body?.certificado?.esDemoSintetica === true &&
        resBloqFirma.status === 409 &&
        resBloqEmit.status === 409 &&
        resBloqEnt.status === 409,
      `noInt=${resPrepNoInt.status}, demo=${resPrepDemo.status}, firma=${resBloqFirma.status}, emit=${resBloqEmit.status}, ent=${resBloqEnt.status}`,
    );

    // 10. Conservación de atencion_tecnica_completa_oficial = false + integridad de sigd_prueba
    const sustento = await evaluarSustentoAtencionExpediente(txPool, piloto.expediente_id);
    await txClient.query('ROLLBACK');
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '10. Conserva atencion_tecnica_completa_oficial = false y sigd_prueba intacta sin migraciones',
      sustento.atencion_tecnica_completa_oficial === false && snapshotAntes === snapshotDespues,
      `atencionOficial=${sustento.atencion_tecnica_completa_oficial}, snapAntes=${snapshotAntes}, snapDespues=${snapshotDespues}`,
    );

    console.log(`\nResumen Fase B (sigd_lab): ${casos.filter((c) => c.ok).length}/${casos.length} casos PASS`);
    if (casos.some((c) => !c.ok)) {
      process.exitCode = 1;
    }
  } finally {
    if (certIdLimpieza && process.env.MEMORANDO_STORAGE_DIR?.trim()) {
      const dirTemp = path.resolve(process.env.MEMORANDO_STORAGE_DIR.trim(), 'certificados-estudios', certIdLimpieza);
      fs.rmSync(dirTemp, { recursive: true, force: true });
    }
    await txClient.query('ROLLBACK').catch(() => undefined);
    txClient.release();
    await cerrarRecursosApp().catch(() => undefined);
    await realPool.end();
  }
}

void ejecutar()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error('Error fatal en prueba aislada Fase B:', err);
    process.exit(1);
  });
