/**
 * Suite Funcional End-to-End Aislada — FASE RBAC-02: Nuevo Modelo de Roles y Permisos
 *
 * Ejecución EXCLUSIVA contra `sigd_lab` (`RBAC_STRICT_MODE=true`). JAMÁS toca `sigd_prueba`.
 *
 * Verifica:
 * 1. Migraciones M62 y M63 instaladas en sigd_lab (42 permisos, 13 perfiles, 10 usuarios sintéticos asignados).
 * 2. Motor central `/api/v1/autorizacion/permisos-efectivos` para los 10 usuarios sintéticos.
 * 3. Segregación Administrador Técnico (`ADMINISTRADOR_SIGD`): gestiona seguridad/cuentas, NO accede a expedientes ni firma.
 * 4. Auditor Institucional (`AUDITOR_INSTITUCIONAL`): lee bitácora y expedientes/documentos, NO redacta, deriva ni firma.
 * 5. Jerarquía `SUBARBOL` (`subdirector_lab` en `SDA`): NO hereda firma ni resolución sobre unidad subordinada `COORD_DSI`.
 * 6. Custodia de expedientes y confinamiento por área (`especialista_lab` en `SDA` vs `MP`/`COORD_DSI`; `director_lab` en `DIR`).
 * 7. Tesorería (`tesorero_lab`, `GESTOR_TESORERIA`): accede a Tesorería y redacción propia de `TES`, bloqueado fuera de `TES` y firma.
 * 8. Encargatura temporal vigente vs vencida (`responsabilidad_temporal`): habilita mientras está vigente y revoca al expirar.
 * 9. Comparador antiguo-vs-nuevo (`POST /api/v1/autorizacion/comparar`) sin PII y con registro de discrepancias.
 * 10. Anti-autoescalamiento (`403`) y revocación/reemplazo inmediato de perfil con registro en `sigd_audit.bitacora_auditoria`.
 * 11. Integridad total e inalterada de `sigd_prueba`.
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import {
  AuthorizationService,
  esModoEstrictoAutorizacion,
} from '../../../../src/core/auth/authorization.service.js';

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

function leerSnapshotSigdPrueba(): {
  expedientes: number;
  resoluciones: number;
  docsInternos: number;
  firmas: number;
  movsWorm: number;
  auditWorm: number;
  migraciones: number;
} {
  const salida = execFileSync(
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
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM sigd_audit.bitacora_auditoria), (SELECT count(*) FROM public.sigd_migraciones);',
    ],
    { encoding: 'utf8' },
  ).trim();
  const [e, r, d, f, m, a, mig] = salida.split('|').map(Number);
  return {
    expedientes: e,
    resoluciones: r,
    docsInternos: d,
    firmas: f,
    movsWorm: m,
    auditWorm: a,
    migraciones: mig,
  };
}

async function loginLab(
  app: ReturnType<typeof construirApp>,
  identificador: string,
  password: string,
  contexto?: 'INSTITUCIONAL' | 'PERSONAL',
): Promise<{ status: number; token: string; usuarioId: string }> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ identificador, password, ...(contexto ? { contexto } : {}) });
  return {
    status: res.status,
    token: res.body?.token ?? res.body?.accessToken ?? '',
    usuarioId: res.body?.usuario?.id ?? res.body?.user?.id ?? '',
  };
}

async function ejecutar(): Promise<void> {
  console.log('\n===========================================================================');
  console.log(' SIGD — FASE RBAC-02: PRUEBAS E2E DEL NUEVO MODELO DE ROLES Y PERMISOS');
  console.log('===========================================================================\n');

  const cfgLab = cargarYValidarEntornoLab({ exigirPuertosLab: true });
  const preSigdPrueba = leerSnapshotSigdPrueba();

  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const s3Cfg = obtenerConfiguracionS3();
  const s3Client = new S3Client({
    endpoint: s3Cfg.endpoint,
    region: s3Cfg.region,
    credentials: { accessKeyId: s3Cfg.accessKey, secretAccessKey: s3Cfg.secretKey },
    forcePathStyle: s3Cfg.forcePathStyle,
  });
  const app = construirApp(pool, busSse, { s3Client });
  const authService = new AuthorizationService(pool);
  const siglasPrevias = new Map<string, boolean | null>();

  try {
    // 1. Verificar modo estricto activo en sigd_lab y catálogo M62 + M63
    const dbCheck = await pool.query<{
      m62: boolean;
      m63: boolean;
      permisos_total: string;
      perfiles_total: string;
      asignaciones_lab: string;
    }>(
      `SELECT
         EXISTS(SELECT 1 FROM public.sigd_migraciones WHERE nombre_script = '62_sigd_rbac02_catalogo_permisos.sql') AS m62,
         EXISTS(SELECT 1 FROM public.sigd_migraciones WHERE nombre_script = '63_sigd_rbac02_perfiles_operativos.sql') AS m63,
         (SELECT count(*)::text FROM sigd_org.permiso_sistema) AS permisos_total,
         (SELECT count(*)::text FROM sigd_org.perfil_operativo WHERE vigente = true) AS perfiles_total,
         (SELECT count(DISTINCT apo.id_usuario)::text
            FROM sigd_org.asignacion_perfil_operativo apo
            JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = apo.id_usuario
           WHERE cu.correo LIKE '%@sigd-lab.local' AND apo.estado = 'ACTIVO') AS asignaciones_lab`,
    );
    const meta = dbCheck.rows[0];
    afirmar(
      '1. M62 y M63 aplicadas en sigd_lab + RBAC_STRICT_MODE=true + 10 usuarios con perfiles',
      cfgLab.databaseName === 'sigd_lab' &&
        esModoEstrictoAutorizacion() &&
        meta.m62 &&
        meta.m63 &&
        Number(meta.permisos_total) >= 42 &&
        Number(meta.perfiles_total) >= 13 &&
        Number(meta.asignaciones_lab) >= 10,
      JSON.stringify(meta),
    );

    // 2. Autenticación de los 10 usuarios sintéticos + consulta /api/v1/autorizacion/permisos-efectivos
    const usuariosSpecs: Array<{ user: string; envVar: string; ctx: 'INSTITUCIONAL' | 'PERSONAL'; perfilEsperado: string }> = [
      { user: 'admin_tech_lab', envVar: 'LAB_ADMIN_TECH_PASSWORD', ctx: 'INSTITUCIONAL', perfilEsperado: 'ADMINISTRADOR_SIGD' },
      { user: 'mesa_partes_lab', envVar: 'LAB_MESA_PARTES_PASSWORD', ctx: 'INSTITUCIONAL', perfilEsperado: 'GESTOR_RECEPCION_DOCUMENTAL' },
      { user: 'especialista_lab', envVar: 'LAB_ESPECIALISTA_PASSWORD', ctx: 'INSTITUCIONAL', perfilEsperado: 'GESTOR_AREA_ACADEMICA' },
      { user: 'secretario_lab', envVar: 'LAB_SECRETARIO_PASSWORD', ctx: 'INSTITUCIONAL', perfilEsperado: 'GESTOR_ADMINISTRATIVO' },
      { user: 'coord_dsi_lab', envVar: 'LAB_COORD_DSI_PASSWORD', ctx: 'INSTITUCIONAL', perfilEsperado: 'COORDINADOR_UNIDAD' },
      { user: 'subdirector_lab', envVar: 'LAB_SUBDIRECTOR_PASSWORD', ctx: 'INSTITUCIONAL', perfilEsperado: 'SUBDIRECTOR_ACADEMICO' },
      { user: 'director_lab', envVar: 'LAB_DIRECTOR_PASSWORD', ctx: 'INSTITUCIONAL', perfilEsperado: 'APROBADOR_DIRECCION' },
      { user: 'tesorero_lab', envVar: 'LAB_TESORERO_PASSWORD', ctx: 'INSTITUCIONAL', perfilEsperado: 'GESTOR_TESORERIA' },
      { user: 'auditor_lab', envVar: 'LAB_AUDITOR_PASSWORD', ctx: 'INSTITUCIONAL', perfilEsperado: 'AUDITOR_INSTITUCIONAL' },
      { user: 'ciudadano_lab', envVar: 'LAB_CIUDADANO_PASSWORD', ctx: 'PERSONAL', perfilEsperado: 'CIUDADANO_PORTAL' },
    ];

    const sesiones = new Map<string, { token: string; usuarioId: string }>();
    const fallosEfectivos: string[] = [];

    for (const u of usuariosSpecs) {
      const l = await loginLab(app, u.user, process.env[u.envVar]!, u.ctx);
      if (l.status !== 200 || !l.token) {
        fallosEfectivos.push(`login(${u.user})=${l.status}`);
        continue;
      }
      sesiones.set(u.user, { token: l.token, usuarioId: l.usuarioId });
      const resEf = await request(app)
        .get('/api/v1/autorizacion/permisos-efectivos')
        .set('Authorization', `Bearer ${l.token}`);
      const perfilesEnInforme = (resEf.body?.informe?.permisosEfectivos ?? []).map((p: { origenCodigo: string }) => p.origenCodigo);
      if (resEf.status !== 200 || !perfilesEnInforme.includes(u.perfilEsperado)) {
        fallosEfectivos.push(`efectivos(${u.user})=${resEf.status}/perfiles=[${[...new Set(perfilesEnInforme)].join(',')}]`);
      }
    }

    afirmar(
      '2. Motor central responde permisos efectivos y procedencia para los 10 perfiles sintéticos',
      sesiones.size === 10 && fallosEfectivos.length === 0,
      fallosEfectivos.join('; '),
    );

    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('DIR', 'SDA', 'MP', 'TES', 'COORD_DSI')`,
    );
    const areaMap = new Map(areasRes.rows.map((a) => [a.codigo, a.area_id]));
    const dirId = areaMap.get('DIR')!;
    const sdaId = areaMap.get('SDA')!;
    const mpId = areaMap.get('MP')!;
    const tesId = areaMap.get('TES')!;
    const dsiId = areaMap.get('COORD_DSI')!;

    // Capturar estado previo de siglas en sigd_lab para restaurarlo en finally sin contaminar otras suites
    const siglasPreviasRes = await pool.query<{ area_id: string; aprobado_oficial: boolean }>(
      `SELECT area_id::text, aprobado_oficial
         FROM sigd_doc.sigla_documental_area
        WHERE area_id = ANY($1::uuid[])`,
      [[dirId, sdaId, dsiId]],
    );
    for (const idArea of [dirId, sdaId, dsiId]) {
      const fila = siglasPreviasRes.rows.find((r) => r.area_id === idArea);
      siglasPrevias.set(idArea, fila ? Boolean(fila.aprobado_oficial) : null);
    }

    // Habilitar siglas solo dentro de sigd_lab para pruebas de preparación de firma
    await pool.query(
      `INSERT INTO sigd_doc.sigla_documental_area (area_id, sigla_documental, aprobado_oficial, observaciones)
       VALUES ($1::uuid, 'COORD_DSI', true, '[LABORATORIO]')
       ON CONFLICT (area_id) DO UPDATE SET aprobado_oficial = true`,
      [dsiId],
    );
    await pool.query(`UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = true WHERE area_id = ANY($1::uuid[])`, [
      [dirId, sdaId, dsiId],
    ]);

    // Cargar usuarios y un expediente existente (en sigd_lab el expediente seed está en MP o recibido)
    const expRes = await pool.query<{ expediente_id: string; area_id: string }>(
      `SELECT e.expediente_id::text,
              COALESCE(u.area_actual_id, e.area_destino_id::text) AS area_id
         FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
        LIMIT 1`,
    );
    const expId = expRes.rows[0].expediente_id;

    // 3. Admin técnico vs Expedientes y Documentos
    const tokAdmin = sesiones.get('admin_tech_lab')!.token;
    const [adminRoles, adminExpList, adminExpGet, adminDocCrear] = await Promise.all([
      request(app).get('/api/v1/admin/roles-permisos').set('Authorization', `Bearer ${tokAdmin}`),
      request(app).get('/api/v1/expedientes?pestana=PENDIENTES').set('Authorization', `Bearer ${tokAdmin}`),
      request(app).get(`/api/v1/expedientes/${expId}`).set('Authorization', `Bearer ${tokAdmin}`),
      request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${tokAdmin}`)
        .send({
          tipo_documental_codigo: 'MEM',
          area_emisora_id: dirId,
          area_destinataria_id: sdaId,
          asunto: '[LAB RBAC02] Intento admin técnico bloqueado',
          cuerpo: 'Prueba negativa',
        }),
    ]);
    afirmar(
      '3. Admin técnico (ADMINISTRADOR_SIGD): accede a roles-permisos, bloqueado de leer expedientes y crear/firmar docs (403)',
      adminRoles.status === 200 &&
        adminExpList.status === 403 &&
        adminExpGet.status === 403 &&
        adminDocCrear.status === 403,
      `roles=${adminRoles.status}, expList=${adminExpList.status}, expGet=${adminExpGet.status}, docPost=${adminDocCrear.status}`,
    );

    // 4. Auditor Institucional: solo lectura total
    const tokAud = sesiones.get('auditor_lab')!.token;
    const [audBitacora, audExpGet, audDocCrear, audDerivar] = await Promise.all([
      request(app).get('/api/v1/admin/auditoria/bitacora').set('Authorization', `Bearer ${tokAud}`),
      request(app).get(`/api/v1/expedientes/${expId}`).set('Authorization', `Bearer ${tokAud}`),
      request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${tokAud}`)
        .send({
          tipo_documental_codigo: 'MEM',
          area_emisora_id: dirId,
          area_destinataria_id: sdaId,
          asunto: '[LAB RBAC02] Intento auditor mutar',
          cuerpo: 'Solo lectura',
        }),
      request(app)
        .post(`/api/v1/expedientes/${expId}/derivar`)
        .set('Authorization', `Bearer ${tokAud}`)
        .set('Idempotency-Key', `rbac02-aud-${crypto.randomUUID()}`)
        .send({ destinos: [{ area_destino_id: sdaId, es_copia: false }], proveido: 'Intento auditor' }),
    ]);
    afirmar(
      '4. Auditor (AUDITOR_INSTITUCIONAL): lee bitácora y expedientes, rechazado al redactar o derivar (403)',
      audBitacora.status === 200 &&
        audExpGet.status === 200 &&
        audDocCrear.status === 403 &&
        audDerivar.status === 403,
      `bitacora=${audBitacora.status}, expGet=${audExpGet.status}, docCrear=${audDocCrear.status}, derivar=${audDerivar.status}`,
    );

    // 5. Jerarquía SUBARBOL NO hereda firma/resolución sobre unidades subordinadas
    const tokCoord = sesiones.get('coord_dsi_lab')!.token;
    const tokSubdir = sesiones.get('subdirector_lab')!.token;
    const tokDir = sesiones.get('director_lab')!.token;

    const rDraftDsi = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${tokCoord}`)
      .send({
        tipo_documental_codigo: 'MEM',
        area_emisora_id: dsiId,
        area_destinataria_id: sdaId,
        asunto: '[LAB RBAC02] Memorando emitido por COORD_DSI para validar no-herencia de firma',
        cuerpo: 'Contenido técnico de laboratorio en COORD_DSI.',
      });
    const docDsiId = rDraftDsi.body?.documento?.documento_interno_id;

    // Subdirector NO debe poder preparar firma del memorando de COORD_DSI (su subordinado sin delegación expresa)
    const rSubdirFirmaDsi = await request(app)
      .post(`/api/v1/documentos/institucionales/${docDsiId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokSubdir}`)
      .set('Idempotency-Key', `rbac02-sub-dsi-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });

    // Director (APROBADOR_DIRECCION en DIR) tampoco puede firmar doc de COORD_DSI ni de SDA
    const rDirFirmaDsi = await request(app)
      .post(`/api/v1/documentos/institucionales/${docDsiId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokDir}`)
      .set('Idempotency-Key', `rbac02-dir-dsi-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });

    // Coordinador DSI SÍ puede preparar firma de su propia unidad COORD_DSI
    const rCoordFirmaDsi = await request(app)
      .post(`/api/v1/documentos/institucionales/${docDsiId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokCoord}`)
      .set('Idempotency-Key', `rbac02-coord-dsi-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });

    afirmar(
      '5. SUBARBOL/DIRECCIÓN no heredan firma de áreas subordinadas (coord_dsi_lab firma DSI; subdirector y director rechazados)',
      rDraftDsi.status === 201 &&
        Boolean(docDsiId) &&
        rSubdirFirmaDsi.status === 403 &&
        rDirFirmaDsi.status === 403 &&
        rCoordFirmaDsi.status === 200,
      `draft=${rDraftDsi.status}, subdir=${rSubdirFirmaDsi.status}, dir=${rDirFirmaDsi.status}, coord=${rCoordFirmaDsi.status}`,
    );

    // 6. Especialista confinado a SDA (bloqueado en MP y expediente ajeno) + Tesorero confinado a TES
    const tokEsp = sesiones.get('especialista_lab')!.token;
    const tokTes = sesiones.get('tesorero_lab')!.token;

    const [espReadMpExp, espDraftMp, tesOrders, tesDraftTes, tesDraftSda] = await Promise.all([
      request(app).get(`/api/v1/expedientes/${expId}`).set('Authorization', `Bearer ${tokEsp}`),
      request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${tokEsp}`)
        .send({
          tipo_documental_codigo: 'MEM',
          area_emisora_id: mpId,
          area_destinataria_id: sdaId,
          asunto: '[LAB RBAC02] Especialista SDA intentando redactar en MP',
          cuerpo: 'Debe ser bloqueado.',
        }),
      request(app).get('/api/v1/tesoreria/ordenes').set('Authorization', `Bearer ${tokTes}`),
      request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${tokTes}`)
        .send({
          tipo_documental_codigo: 'MEM',
          area_emisora_id: tesId,
          area_destinataria_id: dirId,
          asunto: '[LAB RBAC02] Memorando interno desde Tesorería dentro de TES',
          cuerpo: 'Redacción permitida solo dentro de TES.',
        }),
      request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${tokTes}`)
        .send({
          tipo_documental_codigo: 'MEM',
          area_emisora_id: sdaId,
          area_destinataria_id: dirId,
          asunto: '[LAB RBAC02] Tesorería intentando redactar fuera de su unidad TES',
          cuerpo: 'Debe ser bloqueado.',
        }),
    ]);
    const tesDraftId = tesDraftTes.body?.documento?.documento_interno_id ?? docDsiId;
    const tesPrepFirma = await request(app)
      .post(`/api/v1/documentos/institucionales/${tesDraftId}/preparar-firma`)
      .set('Authorization', `Bearer ${tokTes}`)
      .set('Idempotency-Key', `rbac02-tes-${crypto.randomUUID()}`)
      .send({ confirmar_numeracion: true });

    afirmar(
      '6. Confinamiento territorial: especialista_lab (SDA) bloqueado en MP (403); tesorero_lab opera TES y bloqueado en SDA/firma',
      espReadMpExp.status === 403 &&
        espDraftMp.status === 403 &&
        tesOrders.status === 200 &&
        tesDraftTes.status === 201 &&
        tesDraftSda.status === 403 &&
        tesPrepFirma.status === 403,
      `espExp=${espReadMpExp.status}, espDraftMp=${espDraftMp.status}, tesOrd=${tesOrders.status}, tesOwn=${tesDraftTes.status}, tesSda=${tesDraftSda.status}, tesFirma=${tesPrepFirma.status}`,
    );

    // 7. Encargatura temporal vigente vs vencida en sigd_org.responsabilidad_temporal
    const espId = sesiones.get('especialista_lab')!.usuarioId;
    const cargoCoordRes = await pool.query<{ cargo_id: string; id_persona: string | null }>(
      `SELECT (SELECT cargo_id::text FROM sigd_org.cargo LIMIT 1) AS cargo_id,
              (SELECT id_persona::text FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid) AS id_persona`,
      [espId],
    );
    const { cargo_id: cargoId, id_persona: idPersonaEsp } = cargoCoordRes.rows[0];

    const insResp = await pool.query<{ id_responsabilidad: string }>(
      `INSERT INTO sigd_org.responsabilidad_temporal (
         id_persona, id_usuario, cargo_id, area_id, tipo_responsabilidad,
         estado, vigente_desde, vigente_hasta, tipo_documento_sustento, numero_documento_sustento, alcance
       ) VALUES (
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ENCARGATURA',
         'ACTIVO', now() - interval '1 hour', now() + interval '4 hours',
         'MEMORANDO', 'LAB-ENC-2026-001',
         '{"facultaFirma": true, "facultaPrepararFirma": true, "permisos": ["DOCUMENTO_FIRMAR", "EXPEDIENTE_RESOLVER"]}'::jsonb
       ) RETURNING id_responsabilidad::text`,
      [idPersonaEsp, espId, cargoId, dsiId],
    );
    const idEncargatura = insResp.rows[0].id_responsabilidad;

    const evalVigente = await authService.autorizar({
      usuarioId: espId,
      accion: 'DOCUMENTO_FIRMAR',
      modoEstricto: true,
      recurso: { tipo: 'MEMORANDO', areaId: dsiId },
    });

    await pool.query(
      `UPDATE sigd_org.responsabilidad_temporal
          SET vigente_hasta = now() - interval '5 minutes'
        WHERE id_responsabilidad = $1::uuid`,
      [idEncargatura],
    );

    const evalVencida = await authService.autorizar({
      usuarioId: espId,
      accion: 'DOCUMENTO_FIRMAR',
      modoEstricto: true,
      recurso: { tipo: 'MEMORANDO', areaId: dsiId },
    });

    afirmar(
      '7. Encargatura temporal: otorga DOCUMENTO_FIRMAR en área encargada mientras está vigente y expira de inmediato tras vigente_hasta',
      evalVigente.autorizado === true &&
        evalVigente.fuenteAutoridad === `RESPONSABILIDAD_TEMPORAL:${idEncargatura}` &&
        evalVencida.autorizado === false,
      `vigente=${evalVigente.autorizado}(${evalVigente.fuenteAutoridad}), vencida=${evalVencida.autorizado}(${evalVencida.codigoDenegacion})`,
    );

    // 8. Comparación modelo antiguo vs modelo nuevo y trazabilidad sin PII
    const cmpRes = await request(app)
      .post('/api/v1/autorizacion/comparar')
      .set('Authorization', `Bearer ${tokAud}`)
      .send({
        usuarioId: sesiones.get('admin_tech_lab')!.usuarioId,
        accion: 'EXPEDIENTE_VER',
        recurso: { tipo: 'EXPEDIENTE', areaId: dirId },
      });
    const cmp = cmpRes.body?.comparacion;
    afirmar(
      '8. POST /api/v1/autorizacion/comparar detecta discrepancia puente vs modelo estricto sin PII',
      cmpRes.status === 200 &&
        cmp?.decisionAntigua?.autorizado === true &&
        cmp?.decisionNueva?.autorizado === false &&
        cmp?.hayDiscrepancia === true &&
        typeof cmp?.resumenDiscrepanciaSinPii === 'string' &&
        !cmp.resumenDiscrepanciaSinPii.includes('@'),
      JSON.stringify(cmp),
    );

    // 9. Anti-autoescalamiento + revocación inmediata con auditoría en sigd_audit.bitacora_auditoria
    const adminId = sesiones.get('admin_tech_lab')!.usuarioId;
    const autoEscRes = await request(app)
      .post('/api/v1/autorizacion/asignaciones')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        idUsuario: adminId,
        perfilCodigo: 'GESTOR_AREA_ACADEMICA',
        scope: 'AREA',
        areaId: sdaId,
      });

    // Asignar temporalmente GESTOR_AREA_ACADEMICA sobre TES a coord_dsi_lab y revocarlo
    const coordId = sesiones.get('coord_dsi_lab')!.usuarioId;
    const grantRes = await request(app)
      .post('/api/v1/autorizacion/asignaciones')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        idUsuario: coordId,
        perfilCodigo: 'GESTOR_AREA_ACADEMICA',
        scope: 'AREA',
        areaId: tesId,
        numeroDocumentoSustento: 'LAB-ASIG-2026',
      });
    const asigCreadaId = grantRes.body?.asignacion?.idAsignacionPerfil;

    const antesRevocar = await authService.autorizar({
      usuarioId: coordId,
      accion: 'DOCUMENTO_REDACTAR',
      modoEstricto: true,
      recurso: { tipo: 'MEMORANDO', areaId: tesId },
    });

    const revRes = await request(app)
      .put(`/api/v1/autorizacion/asignaciones/${asigCreadaId}/revocar`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ motivoRevocacion: '[LAB RBAC02] Cambio de unidad orgánica' });

    const despuesRevocar = await authService.autorizar({
      usuarioId: coordId,
      accion: 'DOCUMENTO_REDACTAR',
      modoEstricto: true,
      recurso: { tipo: 'MEMORANDO', areaId: tesId },
    });

    const auditCount = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c
         FROM sigd_audit.bitacora_auditoria
        WHERE esquema = 'sigd_org'
          AND tabla = 'asignacion_perfil_operativo'
          AND fecha_hora > now() - interval '2 minutes'`,
    );

    afirmar(
      '9. Anti-autoescalamiento (403) y revocación/reemplazo de asignación tiene efecto inmediato y queda auditada',
      autoEscRes.status === 403 &&
        grantRes.status === 201 &&
        antesRevocar.autorizado === true &&
        revRes.status === 200 &&
        despuesRevocar.autorizado === false &&
        Number(auditCount.rows[0].c) >= 2,
      `auto=${autoEscRes.status}, grant=${grantRes.status}, pre=${antesRevocar.autorizado}, rev=${revRes.status}, post=${despuesRevocar.autorizado}, audit=${auditCount.rows[0].c}`,
    );

    // 10. sigd_prueba 100% intacta
    const postSigdPrueba = leerSnapshotSigdPrueba();
    afirmar(
      '10. sigd_prueba permanece 100% intacta después de toda la suite RBAC-02',
      JSON.stringify(preSigdPrueba) === JSON.stringify(postSigdPrueba),
      `pre=${JSON.stringify(preSigdPrueba)}, post=${JSON.stringify(postSigdPrueba)}`,
    );
  } finally {
    for (const [idArea, estadoPrevio] of siglasPrevias.entries()) {
      if (estadoPrevio === null) {
        await pool
          .query(`DELETE FROM sigd_doc.sigla_documental_area WHERE area_id = $1::uuid`, [idArea])
          .catch(() => undefined);
      } else {
        await pool
          .query(
            `UPDATE sigd_doc.sigla_documental_area SET aprobado_oficial = $2 WHERE area_id = $1::uuid`,
            [idArea, estadoPrevio],
          )
          .catch(() => undefined);
      }
    }
    s3Client.destroy();
    await cerrarRecursosApp(app);
    await pool.end();
  }

  const fallidos = resultados.filter((r) => !r.ok);
  console.log(`\nRESUMEN RBAC-02 ISOLATED: ${resultados.length - fallidos.length}/${resultados.length} PASS`);
  process.exit(fallidos.length > 0 ? 1 : 0);
}

ejecutar().catch((err) => {
  console.error('[RBAC02_TEST] Error fatal:', err);
  process.exit(1);
});
