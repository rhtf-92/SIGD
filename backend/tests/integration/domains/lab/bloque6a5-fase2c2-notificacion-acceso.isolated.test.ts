/**
 * Verificación Aislada E2E en `sigd_lab` — Bloque 6A-5 Fase 2C-2:
 * Contrato de Notificación (`PUESTA_A_DISPOSICION / REGISTRADO`) y Accesibilidad al Destinatario
 *
 * REGLAS:
 * - Solo rama `B_GERIC` y BD `sigd_lab`.
 * - CERO notificaciones persistentes nuevas ni archivamientos reales.
 * - Pruebas mutables exclusivamente dentro de `BEGIN ... ROLLBACK`.
 * - Conserva `EXP-2026-000018` bloqueado por ausencia de cuenta/vinculación/canal externo.
 */

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { prevalidacionArchivo } from '../../../../src/domains/rutadoc/prevalidacionArchivo.service.js';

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
): Promise<{ token: string; usuarioId: string; idPersona: string | null }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ identificador, password, contexto });
  if (res.status !== 200 || !res.body?.accessToken) {
    throw new Error(`Fallo login ${identificador}: HTTP ${res.status}`);
  }
  return {
    token: res.body.accessToken as string,
    usuarioId: res.body.usuario?.id as string,
    idPersona: (res.body.usuario?.idPersona ?? null) as string | null,
  };
}

async function ejecutar(): Promise<void> {
  cargarYValidarEntornoLab();
  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const app = construirApp(pool, busSse);

  const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';

  try {
    const dbRes = await pool.query<{ db: string }>('SELECT current_database() AS db');
    if (dbRes.rows[0]?.db !== 'sigd_lab') {
      throw new Error(`Se esperaba sigd_lab y conectó a ${dbRes.rows[0]?.db}`);
    }

    console.log('\n================================================================================');
    console.log('PRUEBA AISLADA EN sigd_lab — BLOQUE 6A-5 FASE 2C-2 (CONTRATO NOTIFICACION)');
    console.log('================================================================================');

    const snapshotAntes = leerSnapshotSigdPrueba();
    const notifsAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_auth.notificacion_casilla')).rows[0].c,
    );
    const trazasAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_auth.notificacion_trazabilidad_evento')).rows[0].c,
    );
    const movAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_rut.movimiento_tramite')).rows[0].c,
    );
    const archivadosAntes = Number(
      (await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_tra.expediente WHERE estado = 'ARCHIVADO'`)).rows[0].c,
    );

    const passLabDir = process.env.LAB_PASSWORD_DIRECTOR || 'LabDirector#2026!';
    const loginDir = await loginLab(app, 'director_lab', passLabDir, 'INSTITUCIONAL', '127.0.22.1');
    const actorDir = {
      id: loginDir.usuarioId,
      idPersona: loginDir.idPersona,
      roles: ['DIRECTOR'],
      unidadOrganicaId: AREA_DIR,
      contextoOperacion: 'INSTITUCIONAL' as const,
    };

    const exp18Row = await pool.query<{ expediente_id: string }>(
      `SELECT expediente_id::text FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000018' LIMIT 1`,
    );
    const exp18Id = exp18Row.rows[0].expediente_id;

    // 1. EXP-2026-000018 debe seguir bloqueado por usuario_id = NULL / falta de accesibilidad y canal alterno
    const resPrev18 = await request(app)
      .get(`/api/v1/expedientes/${exp18Id}/prevalidacion-archivo`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .set('X-Forwarded-For', '127.0.22.2');
    const condNotif18 = (resPrev18.body?.condiciones ?? []).find(
      (c: any) => c.codigo === 'EVIDENCIA_NOTIFICACION_CANAL',
    );
    const resPost18 = await request(app)
      .post(`/api/v1/expedientes/${exp18Id}/archivar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .set('X-Forwarded-For', '127.0.22.3')
      .send({ estante: 'E-1', balda: 'B-1', caja: 'C-1' });

    afirmar(
      '1. EXP-2026-000018 mantiene bloqueo NOTIFICACION_NO_VERIFICABLE con mensaje preciso sobre accesibilidad',
      resPrev18.status === 200 &&
        resPrev18.body?.elegible === false &&
        resPrev18.body?.condiciones?.length === 13 &&
        condNotif18?.codigoBloqueo === 'NOTIFICACION_NO_VERIFICABLE' &&
        String(condNotif18?.motivoBloqueo ?? '').includes('sin cuenta ciudadana vinculada ni acceso aprobado') &&
        resPost18.status === 409 &&
        resPost18.body?.code === 'NOTIFICACION_NO_VERIFICABLE',
      `elegible=${resPrev18.body?.elegible}, motivo=${condNotif18?.motivoBloqueo}, post=${resPost18.status}/${resPost18.body?.code}`,
    );

    // 2..6 Pruebas reales contra PostgreSQL sigd_lab dentro de BEGIN ... ROLLBACK
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const ciudRes = await cliente.query<{ id_usuario: string; id_persona: string }>(
        `SELECT id_usuario::text, id_persona::text
           FROM sigd_auth.cuenta_usuario
          WHERE usuario = 'ciudadano_lab' AND condicion_actor = 'EXTERNO' AND activo = true
          LIMIT 1`,
      );
      const ciud = ciudRes.rows[0];
      const expSintId = randomUUID();
      const cutSint = 'EXP-2026-999922';

      await cliente.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante, tipo_documental_id, solicitante_id, id_usuario_creador, area_destino_id, estado
         )
         SELECT $1::uuid, $2, $2, '90000022', tipo_documental_id, $3::uuid, $4::uuid, $5::uuid, 'RESUELTO'
           FROM sigd_tra.expediente WHERE expediente_id = $6::uuid`,
        [expSintId, cutSint, ciud.id_persona, ciud.id_usuario, AREA_DIR, exp18Id],
      );
      await cliente.query(
        `INSERT INTO sigd_doc.resolucion (
           resolucion_id, expediente_tra_id, numero_borrador, numero_resolucion, tipo_resolucion, asunto, estado, fecha_proyeccion, firmado_en
         )
         SELECT $1::uuid, $2::uuid, 'BORR-999022', 'RD-2026-999022', tipo_resolucion, 'Resolución prueba 2C-2', 'NOTIFICADA', current_date, now()
           FROM sigd_doc.resolucion WHERE expediente_tra_id = $3::uuid LIMIT 1`,
        [randomUUID(), expSintId, exp18Id],
      );

      // 2a. PUESTA_A_DISPOSICION / REGISTRADO + cuenta EXTERNO activa creadora -> CUMPLIDA
      const notifOkId = randomUUID();
      await cliente.query(
        `INSERT INTO sigd_auth.notificacion_casilla (
           id, usuario_id, persona_id, cut, asunto, tipo_acto, estado, fecha_deposito, idempotency_key
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, 'Resultado disponible', 'RESOLUCION', 'PUESTA_A_DISPOSICION', now(), $5)`,
        [notifOkId, ciud.id_usuario, ciud.id_persona, cutSint, `notif:test:${notifOkId}`],
      );
      await cliente.query(
        `INSERT INTO sigd_auth.notificacion_trazabilidad_evento (
           notificacion_id, tipo_evento, canal, estado, detalles, registrado_en
         ) VALUES ($1::uuid, 'PUESTA_A_DISPOSICION', 'CASILLA', 'REGISTRADO', '{}'::jsonb, now())`,
        [notifOkId],
      );

      const prevCasillaOk = await prevalidacionArchivo(cliente, {
        expedienteId: expSintId,
        actor: actorDir,
        contextoOperacion: 'INSTITUCIONAL',
      });
      afirmar(
        '2. PUESTA_A_DISPOSICION / REGISTRADO con cuenta ciudadana EXTERNO accesible en sigd_lab marca EVIDENCIA_NOTIFICACION_CANAL = CUMPLIDA',
        prevCasillaOk.elegible === true &&
          prevCasillaOk.condiciones.find((c) => c.codigo === 'EVIDENCIA_NOTIFICACION_CANAL')?.estado === 'CUMPLIDA',
        `elegible=${prevCasillaOk.elegible}, bloqueo=${prevCasillaOk.codigoBloqueoPrincipal}:${prevCasillaOk.motivoBloqueoPrincipal}`,
      );

      // 3. Cuenta institucional director_lab (INTERNO) apuntando a notificación/expediente no acredita Casilla ciudadana
      await cliente.query('SAVEPOINT sp_interno');
      await cliente.query(
        `UPDATE sigd_tra.expediente SET solicitante_id = $2::uuid, id_usuario_creador = $3::uuid WHERE expediente_id = $1::uuid`,
        [expSintId, loginDir.idPersona, loginDir.usuarioId],
      );
      await cliente.query(
        `UPDATE sigd_auth.notificacion_casilla SET usuario_id = $2::uuid, persona_id = $3::uuid WHERE id = $1::uuid`,
        [notifOkId, loginDir.usuarioId, loginDir.idPersona],
      );
      const prevInterno = await prevalidacionArchivo(cliente, {
        expedienteId: expSintId,
        actor: actorDir,
        contextoOperacion: 'INSTITUCIONAL',
      });
      const motivoInt = prevInterno.condiciones.find((c) => c.codigo === 'EVIDENCIA_NOTIFICACION_CANAL')?.motivoBloqueo ?? '';
      afirmar(
        '3. Cuenta institucional (condicion_actor = INTERNO) no se confunde con cuenta ciudadana habilitada y bloquea',
        prevInterno.elegible === false && motivoInt.includes('cuenta institucional'),
        `elegible=${prevInterno.elegible}, motivo=${motivoInt}`,
      );
      await cliente.query('ROLLBACK TO SAVEPOINT sp_interno');

      // 4. Notificación con usuario_id = NULL + solicitud vinculación PENDIENTE bloquea; APROBADA habilita
      await cliente.query('SAVEPOINT sp_vinculacion');
      await cliente.query(`UPDATE sigd_tra.expediente SET id_usuario_creador = NULL WHERE expediente_id = $1::uuid`, [expSintId]);
      await cliente.query(`UPDATE sigd_auth.notificacion_casilla SET usuario_id = NULL WHERE id = $1::uuid`, [notifOkId]);
      const solId = randomUUID();
      await cliente.query(
        `INSERT INTO sigd_tra.solicitud_vinculacion_expediente (
           id_solicitud, expediente_id, persona_id, id_usuario, estado
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'PENDIENTE')`,
        [solId, expSintId, ciud.id_persona, ciud.id_usuario],
      );
      const prevVincPend = await prevalidacionArchivo(cliente, {
        expedienteId: expSintId,
        actor: actorDir,
        contextoOperacion: 'INSTITUCIONAL',
      });
      await cliente.query(
        `UPDATE sigd_tra.solicitud_vinculacion_expediente SET estado = 'APROBADA', resuelto_en = now() WHERE id_solicitud = $1::uuid`,
        [solId],
      );
      const prevVincOk = await prevalidacionArchivo(cliente, {
        expedienteId: expSintId,
        actor: actorDir,
        contextoOperacion: 'INSTITUCIONAL',
      });
      afirmar(
        '4. Vinculación PENDIENTE bloquea acceso a Casilla sin usuario_id; vinculación APROBADA habilita lectura real',
        prevVincPend.elegible === false && prevVincOk.elegible === true,
        `pend=${prevVincPend.elegible}, ok=${prevVincOk.elegible}`,
      );
      await cliente.query('ROLLBACK TO SAVEPOINT sp_vinculacion');

      // 5. Trámite sin cuenta con DIGITAL_EMAIL (AVISO_OBSERVACION no basta; RESULTADO_DISPONIBLE ACEPTADO_SMTP sí acredita)
      await cliente.query('SAVEPOINT sp_email');
      const expEmailId = randomUUID();
      const cutEmail = 'EXP-2026-999923';
      await cliente.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante, tipo_documental_id, solicitante_id, id_usuario_creador, area_destino_id, estado
         )
         SELECT $1::uuid, $2, $2, '90000023', tipo_documental_id, solicitante_id, NULL, $3::uuid, 'RESUELTO'
           FROM sigd_tra.expediente WHERE expediente_id = $4::uuid`,
        [expEmailId, cutEmail, AREA_DIR, exp18Id],
      );
      await cliente.query(
        `INSERT INTO sigd_doc.resolucion (
           resolucion_id, expediente_tra_id, numero_borrador, numero_resolucion, tipo_resolucion, asunto, estado, fecha_proyeccion, firmado_en
         )
         SELECT $1::uuid, $2::uuid, 'BORR-999023', 'RD-2026-999023', tipo_resolucion, 'Resolución email', 'NOTIFICADA', current_date, now()
           FROM sigd_doc.resolucion WHERE expediente_tra_id = $3::uuid LIMIT 1`,
        [randomUUID(), expEmailId, exp18Id],
      );
      await cliente.query(
        `INSERT INTO sigd_tra.expediente_entrega_configuracion (expediente_id, modalidad, correo_destino, correo_verificado)
         VALUES ($1::uuid, 'DIGITAL_EMAIL', 'ciudadano.sin.cuenta@test.pe', true)`,
        [expEmailId],
      );
      await cliente.query(
        `INSERT INTO sigd_tra.entrega_registro_envio (
           idempotency_key, expediente_id, tipo_correo, correo_destino, estado_envio, smtp_message_id
         ) VALUES ($1, $2::uuid, 'AVISO_OBSERVACION', 'ciudadano.sin.cuenta@test.pe', 'ACEPTADO_SMTP', '<obs@test>')`,
        [`obs:${expEmailId}`, expEmailId],
      );
      const prevSoloAviso = await prevalidacionArchivo(cliente, {
        expedienteId: expEmailId,
        actor: actorDir,
        contextoOperacion: 'INSTITUCIONAL',
      });
      await cliente.query(
        `INSERT INTO sigd_tra.entrega_registro_envio (
           idempotency_key, expediente_id, tipo_correo, correo_destino, estado_envio, smtp_message_id
         ) VALUES ($1, $2::uuid, 'RESULTADO_DISPONIBLE', 'ciudadano.sin.cuenta@test.pe', 'ACEPTADO_SMTP', '<res@test>')`,
        [`res:${expEmailId}`, expEmailId],
      );
      const prevEmailOk = await prevalidacionArchivo(cliente, {
        expedienteId: expEmailId,
        actor: actorDir,
        contextoOperacion: 'INSTITUCIONAL',
      });
      afirmar(
        '5. Sin cuenta ciudadana: AVISO_OBSERVACION no basta; RESULTADO_DISPONIBLE ACEPTADO_SMTP bajo DIGITAL_EMAIL sí cumple',
        prevSoloAviso.elegible === false && prevEmailOk.elegible === true,
        `soloAviso=${prevSoloAviso.elegible}, resEmailOk=${prevEmailOk.elegible}`,
      );
      await cliente.query('ROLLBACK TO SAVEPOINT sp_email');

      await cliente.query('ROLLBACK');
    } catch (errTx) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw errTx;
    } finally {
      cliente.release();
    }

    // 6. Cero notificaciones sintéticas, cero archivamientos nuevos, WORM e integridad sigd_prueba
    const snapshotDespues = leerSnapshotSigdPrueba();
    const notifsDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_auth.notificacion_casilla')).rows[0].c,
    );
    const trazasDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_auth.notificacion_trazabilidad_evento')).rows[0].c,
    );
    const movDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_rut.movimiento_tramite')).rows[0].c,
    );
    const archivadosDespues = Number(
      (await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM sigd_tra.expediente WHERE estado = 'ARCHIVADO'`)).rows[0].c,
    );

    afirmar(
      '6. Cero notificaciones/trazas persistentes, cero archivamientos e integridad exacta de sigd_prueba (428|35|1|185|321|60)',
      notifsAntes === notifsDespues &&
        trazasAntes === trazasDespues &&
        movAntes === movDespues &&
        archivadosAntes === archivadosDespues &&
        snapshotAntes === snapshotDespues &&
        snapshotDespues === '428|35|1|185|321|60',
      `notifs=${notifsAntes}->${notifsDespues}, trazas=${trazasAntes}->${trazasDespues}, mov=${movAntes}->${movDespues}, arch=${archivadosAntes}->${archivadosDespues}, prueba=${snapshotDespues}`,
    );

    const fallidos = casos.filter((c) => !c.ok);
    console.log(`\nResumen Bloque 6A-5 Fase 2C-2 E2E: ${casos.length - fallidos.length}/${casos.length} OK`);
    if (fallidos.length > 0) process.exitCode = 1;
  } catch (err) {
    console.error('Error fatal Bloque 6A-5 Fase 2C-2 E2E:', err);
    process.exitCode = 1;
  } finally {
    await cerrarRecursosApp({ pool, busSse });
    process.exit(process.exitCode ?? 0);
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal Bloque 6A-5 Fase 2C-2 E2E:', err);
  process.exit(1);
});
