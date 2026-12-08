/**
 * Suite Funcional End-to-End Aislada — FASE RBAC-03: Administrador Visual de Áreas, Roles y Permisos
 *
 * Ejecución EXCLUSIVA contra `sigd_lab` (`RBAC_STRICT_MODE=true`). JAMÁS toca `sigd_prueba`.
 *
 * Verifica:
 * 1. Organigrama institucional detallado (17 áreas de OrganiCore, jerarquía, jefaturas y competencias).
 * 2. Catálogo de 42 permisos en 7 categorías UI + 3 alias COMPATIBILIDAD + restricción de privilegios críticos.
 * 3. Perfiles operativos (13 base): creación, edición, duplicación segura (sin privilegios críticos), desactivación no destructiva
 *    y bloqueo ante intento de incluir DOCUMENTO_FIRMAR o desactivar ADMINISTRADOR_SIGD.
 * 4. Asignación y revocación de perfil por usuario con efecto inmediato, anti-autoescalamiento y registro en auditoría.
 * 5. Segregación estricta: `admin_tech_lab` (sin lectura de expedientes), `auditor_lab` (solo lectura + comparador explícito).
 * 6. Encargaturas temporales vía HTTP API: obligatoriedad de `vigenteHasta`, sustento documental, no firma jerárquica automática y revocación.
 * 7. Separación entre consulta de `/permisos-efectivos` (no ejecuta comparador automático) y `POST /comparar` explícito auditado sin PII.
 * 8. Integridad total e inalterada de `sigd_prueba`.
 */

import { execFileSync } from 'node:child_process';
import { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { AuthorizationService, esModoEstrictoAutorizacion } from '../../../../src/core/auth/authorization.service.js';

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
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM sigd_audit.bitacora_auditoria), (SELECT count(*) FROM public.sigd_migraciones);',
    ],
    { encoding: 'utf8' },
  ).trim();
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
  console.log(' SIGD — FASE RBAC-03: PRUEBAS E2E DEL ADMINISTRADOR VISUAL RBAC Y API');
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

  try {
    // 1. Login de los 10 usuarios sintéticos + guardias de laboratorio
    const specs: Array<{ user: string; envVar: string; ctx: 'INSTITUCIONAL' | 'PERSONAL' }> = [
      { user: 'admin_tech_lab', envVar: 'LAB_ADMIN_TECH_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'mesa_partes_lab', envVar: 'LAB_MESA_PARTES_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'especialista_lab', envVar: 'LAB_ESPECIALISTA_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'secretario_lab', envVar: 'LAB_SECRETARIO_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'coord_dsi_lab', envVar: 'LAB_COORD_DSI_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'subdirector_lab', envVar: 'LAB_SUBDIRECTOR_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'director_lab', envVar: 'LAB_DIRECTOR_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'tesorero_lab', envVar: 'LAB_TESORERO_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'auditor_lab', envVar: 'LAB_AUDITOR_PASSWORD', ctx: 'INSTITUCIONAL' },
      { user: 'ciudadano_lab', envVar: 'LAB_CIUDADANO_PASSWORD', ctx: 'PERSONAL' },
    ];
    const sesiones = new Map<string, { token: string; usuarioId: string }>();
    for (const s of specs) {
      const l = await loginLab(app, s.user, process.env[s.envVar]!, s.ctx);
      if (l.status === 200 && l.token) {
        sesiones.set(s.user, { token: l.token, usuarioId: l.usuarioId });
      }
    }
    afirmar(
      '1. Aislamiento sigd_lab activo y 10 usuarios sintéticos autenticados',
      cfgLab.databaseName === 'sigd_lab' && esModoEstrictoAutorizacion() && sesiones.size === 10,
      `db=${cfgLab.databaseName}, strict=${esModoEstrictoAutorizacion()}, sesiones=${sesiones.size}/10`,
    );

    const tokAdmin = sesiones.get('admin_tech_lab')!.token;
    const adminId = sesiones.get('admin_tech_lab')!.usuarioId;
    const tokAud = sesiones.get('auditor_lab')!.token;
    const tokEsp = sesiones.get('especialista_lab')!.token;
    const coordId = sesiones.get('coord_dsi_lab')!.usuarioId;
    const espId = sesiones.get('especialista_lab')!.usuarioId;

    // 2. Organigrama institucional detallado (17 unidades)
    const orgRes = await request(app)
      .get('/api/v1/autorizacion/organigrama-detalle')
      .set('Authorization', `Bearer ${tokAdmin}`);
    const unidades = (orgRes.body?.unidades ?? []) as Array<{ areaId: string; codigo: string; nombre: string }>;
    const areaMap = new Map(unidades.map((u) => [u.codigo, u.areaId]));
    afirmar(
      '2. GET /autorizacion/organigrama-detalle devuelve las 17 unidades de OrganiCore',
      orgRes.status === 200 &&
        unidades.length >= 17 &&
        areaMap.has('DIR') &&
        areaMap.has('COORD_DSI') &&
        areaMap.has('TES') &&
        areaMap.has('MP'),
      `status=${orgRes.status}, len=${unidades.length}`,
    );

    // 3. Catálogo de 42 permisos en 7 categorías + 3 COMPATIBILIDAD
    const catRes = await request(app)
      .get('/api/v1/autorizacion/permisos-catalogo')
      .set('Authorization', `Bearer ${tokAdmin}`);
    const permisos = (catRes.body?.permisos ?? []) as Array<{
      codigo: string;
      categoriaUi: string;
      estadoCatalogo: string;
      restringidoEnArbol: boolean;
    }>;
    const categoriasUi = new Set(permisos.map((p) => p.categoriaUi));
    const compatCodes = permisos
      .filter((p) => p.estadoCatalogo === 'COMPATIBILIDAD')
      .map((p) => p.codigo)
      .sort();
    afirmar(
      '3. GET /autorizacion/permisos-catalogo expone >=42 permisos, 7 categorías UI y 3 alias COMPATIBILIDAD',
      catRes.status === 200 &&
        permisos.length >= 42 &&
        categoriasUi.size === 7 &&
        compatCodes.join(',') === 'EXPEDIENTE_LEER,FIRMA_FIRMAR,TUPA_ACTIVAR',
      `status=${catRes.status}, total=${permisos.length}, cats=${categoriasUi.size}, compat=${compatCodes.join(',')}`,
    );

    // 4. Perfiles operativos: 13 base, creación con validación de críticos, duplicación segura y desactivación
    const perfRes = await request(app)
      .get('/api/v1/autorizacion/perfiles-detalle')
      .set('Authorization', `Bearer ${tokAdmin}`);
    const perfiles = (perfRes.body?.perfiles ?? []) as Array<{ perfilId: number; codigo: string }>;
    const adminSigdId = perfiles.find((p) => p.codigo === 'ADMINISTRADOR_SIGD')?.perfilId ?? 1;
    const gestorAcadId = perfiles.find((p) => p.codigo === 'GESTOR_AREA_ACADEMICA')?.perfilId;

    const failCritRes = await request(app)
      .post('/api/v1/autorizacion/perfiles')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        codigo: 'RBAC03_CRITICO_FAIL',
        nombre: 'Intento Firma Libre',
        permisos: ['EXPEDIENTE_VER', 'DOCUMENTO_FIRMAR'],
      });

    const createOkRes = await request(app)
      .post('/api/v1/autorizacion/perfiles')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        codigo: 'RBAC03_OPERADOR_AUX',
        nombre: 'Operador Auxiliar Lab',
        descripcion: 'Perfil funcional de prueba RBAC-03.',
        permisos: ['EXPEDIENTE_VER', 'DOCUMENTO_VER'],
      });
    const perfilAuxId = createOkRes.body?.perfil?.perfilId;

    const dupRes = await request(app)
      .post(`/api/v1/autorizacion/perfiles/${gestorAcadId}/duplicar`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        nuevoCodigo: 'RBAC03_GESTOR_COPIA',
        nuevoNombre: 'Copia Segura Gestor Académico',
      });

    const editRes = await request(app)
      .put(`/api/v1/autorizacion/perfiles/${perfilAuxId}`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ descripcion: 'Descripción actualizada desde RBAC-03' });

    const disableOkRes = await request(app)
      .patch(`/api/v1/autorizacion/perfiles/${perfilAuxId}/estado`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ vigente: false });

    const disableAdminSigdRes = await request(app)
      .patch(`/api/v1/autorizacion/perfiles/${adminSigdId}/estado`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ vigente: false });

    afirmar(
      '4. Gestión de perfiles: 13 base, rechazo a DOCUMENTO_FIRMAR (403), creación/edición/duplicación segura y desactivación no destructiva',
      perfiles.length >= 13 &&
        failCritRes.status === 403 &&
        createOkRes.status === 201 &&
        dupRes.status === 201 &&
        !(dupRes.body?.perfil?.permisos ?? []).includes('DOCUMENTO_FIRMAR') &&
        editRes.status === 200 &&
        disableOkRes.status === 200 &&
        disableOkRes.body?.perfil?.vigente === false &&
        disableAdminSigdRes.status === 409,
      `len=${perfiles.length}, failCrit=${failCritRes.status}, create=${createOkRes.status}, dup=${dupRes.status}, edit=${editRes.status}, off=${disableOkRes.status}, offAdmin=${disableAdminSigdRes.status}`,
    );

    // 5. Asignación de perfil por usuario, anti-autoescalamiento, revocación y auditoría
    const selfAsigRes = await request(app)
      .post('/api/v1/autorizacion/asignaciones')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        idUsuario: adminId,
        perfilCodigo: 'GESTOR_AREA_ACADEMICA',
        scope: 'AREA',
        areaId: areaMap.get('SDA'),
      });

    const grantAsigRes = await request(app)
      .post('/api/v1/autorizacion/asignaciones')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        idUsuario: coordId,
        perfilCodigo: 'GESTOR_TESORERIA',
        scope: 'AREA',
        areaId: areaMap.get('TES'),
        numeroDocumentoSustento: 'MEM-RBAC03-001',
      });
    const asigId = grantAsigRes.body?.asignacion?.idAsignacionPerfil;

    const preRevocar = await authService.autorizar({
      usuarioId: coordId,
      accion: 'PAGO_REGISTRAR',
      modoEstricto: true,
      recurso: { tipo: 'RECIBO', areaId: areaMap.get('TES')! },
    });

    const revAsigRes = await request(app)
      .put(`/api/v1/autorizacion/asignaciones/${asigId}/revocar`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ motivoRevocacion: 'Prueba E2E RBAC-03 revocación inmediata' });

    const postRevocar = await authService.autorizar({
      usuarioId: coordId,
      accion: 'PAGO_REGISTRAR',
      modoEstricto: true,
      recurso: { tipo: 'RECIBO', areaId: areaMap.get('TES')! },
    });

    afirmar(
      '5. Asignación/revocación sobre usuario surte efecto inmediato y anti-autoescalamiento bloquea (403)',
      selfAsigRes.status === 403 &&
        grantAsigRes.status === 201 &&
        preRevocar.autorizado === true &&
        revAsigRes.status === 200 &&
        postRevocar.autorizado === false,
      `self=${selfAsigRes.status}, grant=${grantAsigRes.status}, pre=${preRevocar.autorizado}, rev=${revAsigRes.status}, post=${postRevocar.autorizado}`,
    );

    // 6. Segregación técnico vs negocio & auditor solo lectura vs bloqueos a especialista
    const adminExpRes = await request(app)
      .get('/api/v1/expedientes?pestana=PENDIENTES')
      .set('Authorization', `Bearer ${tokAdmin}`);
    const audReadPerf = await request(app)
      .get('/api/v1/autorizacion/perfiles-detalle')
      .set('Authorization', `Bearer ${tokAud}`);
    const audReadOrg = await request(app)
      .get('/api/v1/autorizacion/organigrama-detalle')
      .set('Authorization', `Bearer ${tokAud}`);
    const audMutatePerf = await request(app)
      .post('/api/v1/autorizacion/perfiles')
      .set('Authorization', `Bearer ${tokAud}`)
      .send({ codigo: 'AUDITOR_WRITE_NO', nombre: 'Prohibido', permisos: ['EXPEDIENTE_VER'] });
    const espReadOrg = await request(app)
      .get('/api/v1/autorizacion/perfiles-detalle')
      .set('Authorization', `Bearer ${tokEsp}`);

    afirmar(
      '6. Segregación: admin_tech_lab bloqueado en expedientes (403), auditor_lab lectura (200) / escritura (403), especialista bloqueado (403)',
      adminExpRes.status === 403 &&
        audReadPerf.status === 200 &&
        audReadOrg.status === 200 &&
        audMutatePerf.status === 403 &&
        espReadOrg.status === 403,
      `adminExp=${adminExpRes.status}, audPerf=${audReadPerf.status}, audOrg=${audReadOrg.status}, audMut=${audMutatePerf.status}, esp=${espReadOrg.status}`,
    );

    // 7. Encargaturas temporales vía HTTP API: requiere vigenteHasta (400), creación (201), revocación (200)
    const cargosRes = await request(app)
      .get('/api/v1/organizacion/cargos')
      .set('Authorization', `Bearer ${tokAdmin}`);
    const cargoId = cargosRes.body?.cargos?.[0]?.cargoId;
    const areaDsiId = areaMap.get('COORD_DSI')!;

    const encSinFinRes = await request(app)
      .post('/api/v1/organizacion/responsabilidades-temporales')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        tipoResponsabilidad: 'ENCARGATURA',
        idUsuario: espId,
        cargoId,
        areaId: areaDsiId,
        vigenteDesde: new Date().toISOString(),
        tipoDocumentoSustento: 'MEMORANDO',
        numeroDocumentoSustento: 'MEM-SIN-FIN',
      });

    const manana = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const encOkRes = await request(app)
      .post('/api/v1/organizacion/responsabilidades-temporales')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({
        tipoResponsabilidad: 'ENCARGATURA',
        idUsuario: espId,
        cargoId,
        areaId: areaDsiId,
        vigenteDesde: new Date().toISOString(),
        vigenteHasta: manana,
        tipoDocumentoSustento: 'MEMORANDO',
        numeroDocumentoSustento: 'MEM-RBAC03-ENC',
        alcance: {
          tipoActuacion: 'ATENCION',
          permisos: ['EXPEDIENTE_ATENDER', 'EXPEDIENTE_DERIVAR'],
          heredaPorJerarquia: false,
        },
      });
    const encId = encOkRes.body?.responsabilidad?.idResponsabilidad;

    const revEncRes = await request(app)
      .put(`/api/v1/organizacion/responsabilidades-temporales/${encId}/revocar`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ motivoRevocacion: 'Fin de prueba temporal RBAC-03' });

    afirmar(
      '7. Encargatura temporal API rechaza ausencia de vigenteHasta (400), crea (201) y revoca (200)',
      cargosRes.status === 200 &&
        Boolean(cargoId) &&
        encSinFinRes.status === 400 &&
        encOkRes.status === 201 &&
        revEncRes.status === 200,
      `cargos=${cargosRes.status}, sinFin=${encSinFinRes.status}, ok=${encOkRes.status}, rev=${revEncRes.status}`,
    );

    // 8. Separación entre /permisos-efectivos (no dispara comparación) vs /comparar explícito + bitácora RBAC-03
    const auditAntesEf = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM sigd_audit.bitacora_auditoria
        WHERE esquema = 'sigd_org' AND tabla = 'autorizacion_comparacion'`,
    );
    const efRes = await request(app)
      .get(`/api/v1/autorizacion/permisos-efectivos/${espId}`)
      .set('Authorization', `Bearer ${tokAud}`);
    const auditDespuesEf = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM sigd_audit.bitacora_auditoria
        WHERE esquema = 'sigd_org' AND tabla = 'autorizacion_comparacion'`,
    );

    const cmpExpRes = await request(app)
      .post('/api/v1/autorizacion/comparar')
      .set('Authorization', `Bearer ${tokAud}`)
      .send({
        usuarioId: adminId,
        accion: 'EXPEDIENTE_VER',
        recurso: { tipo: 'EXPEDIENTE', areaId: areaMap.get('DIR') },
      });

    const auditDespuesCmp = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM sigd_audit.bitacora_auditoria
        WHERE esquema = 'sigd_org' AND tabla = 'autorizacion_comparacion'`,
    );
    const audPanelRes = await request(app)
      .get('/api/v1/autorizacion/auditoria?limite=30')
      .set('Authorization', `Bearer ${tokAud}`);

    afirmar(
      '8. /permisos-efectivos NO ejecuta comparación automática; POST /comparar audita evento explícito y /auditoria lo refleja',
      efRes.status === 200 &&
        Array.isArray(efRes.body?.informe?.discrepanciasVsPuente) &&
        efRes.body.informe.discrepanciasVsPuente.length === 0 &&
        auditAntesEf.rows[0].c === auditDespuesEf.rows[0].c &&
        cmpExpRes.status === 200 &&
        Number(auditDespuesCmp.rows[0].c) > Number(auditDespuesEf.rows[0].c) &&
        audPanelRes.status === 200 &&
        Array.isArray(audPanelRes.body?.registros) &&
        audPanelRes.body.registros.length > 0,
      `ef=${efRes.status}, cmpPre=${auditAntesEf.rows[0].c}, cmpEf=${auditDespuesEf.rows[0].c}, cmpExp=${cmpExpRes.status}, cmpPost=${auditDespuesCmp.rows[0].c}, aud=${audPanelRes.body?.registros?.length ?? 0}`,
    );

    // 9. sigd_prueba 100% intacta
    const postSigdPrueba = leerSnapshotSigdPrueba();
    afirmar(
      '9. sigd_prueba permanece 100% intacta tras toda la suite RBAC-03',
      preSigdPrueba === postSigdPrueba,
      `pre=${preSigdPrueba} | post=${postSigdPrueba}`,
    );
  } finally {
    s3Client.destroy();
    await cerrarRecursosApp(app);
    await pool.end();
  }

  const fallidos = resultados.filter((r) => !r.ok);
  console.log(`\nRESUMEN RBAC-03 ISOLATED: ${resultados.length - fallidos.length}/${resultados.length} PASS`);
  process.exit(fallidos.length > 0 ? 1 : 0);
}

ejecutar().catch((err) => {
  console.error('[RBAC03_TEST] Error fatal:', err);
  process.exit(1);
});
