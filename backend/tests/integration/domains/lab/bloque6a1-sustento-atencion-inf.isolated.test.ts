/**
 * Suite Integral E2E — Bloque 6A-1: Sustento Documental de Atención en RutaDoc (`sigd_lab`, rama `B_GERIC`)
 *
 * Verifica de punta a punta en sigd_lab (sin DNIe, sin firma oficial ni emisión oficial):
 *  - Migración M74 aplicada y reglas intactas sin alterar sigd_prueba.
 *  - Redacción, edición versionada (v1 -> v2 -> v3) con historial WORM y PDF A4 de INF (INFORME_A4_V1).
 *  - Guardado, vinculación y revisión interna de INF NO registran movimiento ATENCION automático.
 *  - SoD estricto: el autor no puede aprobar ni observar su propio INF; AUDITOR y CIUDADANO bloqueados (403).
 *  - RutaDoc POST /expedientes/:id/atender rechaza INF en BORRADOR/PENDIENTE_REVISION, de otro expediente o de otra área.
 *  - Tras REVISION_CONFORME por revisor independiente (DIR), ATENDER acepta el INF y registra vínculo ATENDER con movimiento_id.
 *  - Prevalidación RES (ATENCION_TECNICA_RUTADOC_PENDIENTE) distingue con rigor expediente sin sustento vs atendido con INF válido.
 *  - Dependencias pendientes de integración académica y firma digital DNIe permanecen explícitas y bloqueadas.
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
): Promise<{ token: string; usuarioId: string; personaId: string | null }> {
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
    personaId: (res.body.usuario?.idPersona ?? res.body.usuario?.id_persona ?? null) as string | null,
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

    console.log('\n=============================================================================');
    console.log(' SIGD — BLOQUE 6A-1: SUSTENTO DOCUMENTAL INF Y ATENCIÓN EN RUTADOC (sigd_lab)');
    console.log('=============================================================================\n');

    const snapshotAntes = leerSnapshotSigdPrueba();
    const firmasAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento')).rows[0].c,
    );
    const legacyResAntes = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion')).rows[0].c,
    );

    const m74Check = await pool.query<{ det: string | null; hist: string | null; rev_pols: string }>(
      `SELECT to_regclass('sigd_doc.informe_tecnico_detalle')::text AS det,
              to_regclass('sigd_doc.informe_tecnico_historial')::text AS hist,
              (SELECT count(*)::text
                 FROM sigd_doc.politica_documental_unidad p
                 JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = p.tipo_documental_id
                WHERE td.codigo = 'INF' AND p.accion = 'REVISAR' AND p.vigente = true) AS rev_pols`,
    );
    afirmar(
      '1. M74 instalada en sigd_lab con tablas de informe técnico y políticas REVISAR para INF',
      Boolean(m74Check.rows[0]?.det && m74Check.rows[0]?.hist) && Number(m74Check.rows[0]?.rev_pols ?? 0) >= 3,
      JSON.stringify(m74Check.rows[0]),
    );

    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('SEC_ACAD', 'DIR', 'SDA')`,
    );
    const areaMap = new Map(areasRes.rows.map((r) => [r.codigo, r.area_id]));
    const AREA_SEC_ACAD = areaMap.get('SEC_ACAD')!;
    const AREA_DIR = areaMap.get('DIR')!;

    const [loginCiud, loginMesa, loginTes, loginSec, loginDir, loginAuditor] = await Promise.all([
      loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.99.6.1'),
      loginLab(app, 'mesa_partes_lab', process.env.LAB_MESA_PARTES_PASSWORD!, 'INSTITUCIONAL', '10.99.6.2'),
      loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.99.6.3'),
      loginLab(app, 'secretario_lab', process.env.LAB_SECRETARIO_PASSWORD!, 'INSTITUCIONAL', '10.99.6.4'),
      loginLab(app, 'director_lab', process.env.LAB_DIRECTOR_PASSWORD!, 'INSTITUCIONAL', '10.99.6.5'),
      loginLab(app, 'auditor_lab', process.env.LAB_AUDITOR_PASSWORD!, 'INSTITUCIONAL', '10.99.6.6'),
    ]);

    const secPersonaRes = await pool.query<{ id_persona: string }>(
      `SELECT id_persona::text FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
      [loginSec.usuarioId],
    );
    const SEC_PERSONA_ID = secPersonaRes.rows[0].id_persona;

    // 2. Verificar capacidades de INF por perfil/unidad
    const [capSec, capDir, capAud, capCiud] = await Promise.all([
      request(app)
        .get(`/api/v1/documentos/institucionales/informes/capacidades?area_id=${AREA_SEC_ACAD}`)
        .set('Authorization', `Bearer ${loginSec.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/informes/capacidades?area_id=${AREA_DIR}`)
        .set('Authorization', `Bearer ${loginDir.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/informes/capacidades?area_id=${AREA_DIR}`)
        .set('Authorization', `Bearer ${loginAuditor.token}`),
      request(app)
        .get(`/api/v1/documentos/institucionales/informes/capacidades?area_id=${AREA_SEC_ACAD}`)
        .set('Authorization', `Bearer ${loginCiud.token}`),
    ]);
    afirmar(
      '2. Capacidades INF: SEC_ACAD redacta, DIR revisa sin emitir oficial, AUDITOR no opera y CIUDADANO recibe 403',
      capSec.status === 200 &&
        capSec.body.puede_redactar === true &&
        capSec.body.puede_firmar_oficial === false &&
        capSec.body.puede_emitir_oficial === false &&
        capDir.status === 200 &&
        capDir.body.puede_revisar === true &&
        capAud.status === 200 &&
        capAud.body.puede_redactar === false &&
        capAud.body.puede_revisar === false &&
        capCiud.status === 403,
      `sec=${capSec.status}, dir=${capDir.status}, aud=${capAud.status}, ciud=${capCiud.status}`,
    );

    // 3. Crear expediente piloto aislado p4-fila-06 para mutaciones E2E sin dañar EXP-2026-000002
    const procRes = await pool.query<{
      registro_version_id: string;
      id_req_doc: string | null;
      otro_exp_id: string | null;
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
    const OTRO_EXP_ID = metaProc.otro_exp_id!;

    const pdfReq = await crearPdfSimpleB64('Solicitud p4-fila-06 Bloque 6A-1');
    const rad = await request(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .set('Authorization', `Bearer ${loginCiud.token}`)
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '90000010',
        nombres: 'Ciudadano Piloto',
        apellidoPaterno: '[B6A1]',
        correo: 'ciudadano.lab@sigd-lab.local',
        asunto: 'Certificado de Estudios Superiores [Piloto Bloque 6A-1]',
        registroVersionId: metaProc.registro_version_id,
        programaEstudios: 'Administración de Empresas',
        modalidadEntrega: 'CASILLA_CUENTA',
        documentos: metaProc.id_req_doc
          ? [
              {
                nombreArchivo: 'comprobante_b6a1.pdf',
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
      .send({ metodoPago: 'EFECTIVO', montoRecibido: Number(ordRes.rows[0].monto), referenciaOperacion: `B6A1-${cut}` });

    if (metaProc.id_req_doc) {
      await request(app)
        .post(`/api/v1/tramites/expedientes/${expId}/requisitos/${metaProc.id_req_doc}/validar`)
        .set('Authorization', `Bearer ${loginMesa.token}`)
        .send({ estadoValidacion: 'VALIDADO', observacion: 'Requisitos verificados en MP para Bloque 6A-1' });
    }
    await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${loginMesa.token}`)
      .send({ destinos: [{ area_destino_id: AREA_SEC_ACAD, es_copia: false }], proveido: 'Derivar a SEC_ACAD para atención técnica.' });
    await request(app)
      .post(`/api/v1/expedientes/${expId}/recepcionar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({});
    const asigRes = await request(app)
      .post(`/api/v1/expedientes/${expId}/asignar`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        idPersona: SEC_PERSONA_ID,
        idUsuario: loginSec.usuarioId,
        motivo: 'Asignación a Secretario Académico para evaluación Bloque 6A-1',
      });

    afirmar(
      '3. Expediente piloto p4-fila-06 pagado, derivado, recepcionado y asignado en SEC_ACAD',
      Boolean(expId) && asigRes.status === 200,
      `cut=${cut}, asig=${asigRes.status}`,
    );

    // 4. Contexto inicial muestra sustento_atencion pendiente antes de crear INF
    const ctxInicial = await request(app)
      .get(`/api/v1/expedientes/${expId}/contexto-documental`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    afirmar(
      '4. Contexto documental expone sustento_atencion con actuación ATENCION pendiente y dependencias pendientes',
      ctxInicial.status === 200 &&
        ctxInicial.body.sustento_atencion?.requiere_atencion_tecnica === true &&
        ctxInicial.body.sustento_atencion?.actuacion_atencion_registrada === false &&
        ctxInicial.body.sustento_atencion?.informe_sustento_valido === false &&
        Array.isArray(ctxInicial.body.sustento_atencion?.dependencias_pendientes) &&
        ctxInicial.body.sustento_atencion.dependencias_pendientes.length >= 2,
      `status=${ctxInicial.status} ${JSON.stringify(ctxInicial.body)}`,
    );

    // 5. Crear borrador estructurado INF (v1) en SEC_ACAD sin generar ATENCION
    const datosInfV1 = {
      unidad_revision_area_id: AREA_DIR,
      procedimiento_codigo_ref: 'p4-fila-06',
      antecedentes: `Expediente ${cut} recepcionado en SEC_ACAD tras validación de Mesa de Partes y Tesorería.`,
      documentos_evaluados: ['Solicitud TUPA p4-fila-06', 'Recibo de pago confirmado'],
      analisis_tecnico:
        'Se verificaron las actuaciones previas y requisitos documentales conforme al TUPA. No se registran calificaciones automáticas.',
      observaciones_tecnicas: 'Pendiente integración con registro académico oficial del IESTP Suiza.',
      conclusiones: 'Procede continuar evaluación técnica provisional sujeta a revisión independiente.',
      recomendaciones: ['Elevar a revisión técnica en DIR antes de registrar la actuación ATENDER.'],
      referencias_anexos: [{ tipo: 'EXPEDIENTE', referencia: cut, descripcion: 'Legajo TUPA p4-fila-06' }],
    };

    const crearInf = await request(app)
      .post('/api/v1/documentos/institucionales')
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        tipo_documental_codigo: 'INF',
        area_emisora_id: AREA_SEC_ACAD,
        area_destinataria_id: AREA_DIR,
        asunto: `Informe Técnico de Atención ${cut} (v1)`,
        referencia: cut,
        cuerpo: 'Sustento técnico estructurado inicial Bloque 6A-1.',
        datos_informe: datosInfV1,
      });
    const infId = (crearInf.body?.documento?.documento_interno_id ?? crearInf.body?.documento_interno_id) as string;

    const movsTrasCrear = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid AND evento = 'ATENCION'`,
      [expId],
    );
    afirmar(
      '5. Borrador INF estructurado creado (v1) y NO crea movimiento ATENCION automático',
      crearInf.status === 201 && Boolean(infId) && Number(movsTrasCrear.rows[0].c) === 0,
      `status=${crearInf.status} ${JSON.stringify(crearInf.body)}, infId=${infId}, movs=${movsTrasCrear.rows[0].c}`,
    );

    // 6. Editar INF v1 -> v2, verificar historial WORM y renderizar PDF provisional A4
    const editarInf = await request(app)
      .put(`/api/v1/documentos/institucionales/${infId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        asunto: `Informe Técnico de Atención ${cut} (v2 revisada)`,
        cuerpo: 'Sustento técnico actualizado en v2 antes de revisión.',
        version_esperada: 1,
        datos_informe: {
          ...datosInfV1,
          analisis_tecnico:
            'Versión 2 ampliada: verificación administrativa en SEC_ACAD conforme, declarando expresamente la ausencia de actas académicas integradas.',
        },
      });
    const histV2 = await request(app)
      .get(`/api/v1/documentos/institucionales/${infId}/informe/historial`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    const pdfRes = await request(app)
      .get(`/api/v1/documentos/institucionales/${infId}/pdf`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const shaPdfHeader = pdfRes.headers['x-content-sha256'] as string | undefined;
    const shaPdfCalc = crypto.createHash('sha256').update(pdfRes.body as Buffer).digest('hex');

    afirmar(
      '6. Edición incrementa versión (v1 -> v2), registra historial WORM y genera PDF A4 con SHA-256 consistente',
      editarInf.status === 200 &&
        histV2.status === 200 &&
        histV2.body.detalle?.version_documental === 2 &&
        histV2.body.historial?.length >= 2 &&
        pdfRes.status === 200 &&
        (pdfRes.body as Buffer).subarray(0, 4).toString('utf8') === '%PDF' &&
        shaPdfHeader === shaPdfCalc,
      `edit=${editarInf.status}, v=${histV2.body.detalle?.version_documental}, pdf=${pdfRes.status}`,
    );

    // 7. Rechazar vinculación sin custodia y vincular correctamente al expediente piloto
    const vincAjeno = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/vincular-expediente`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ expediente_id: expId, observacion: 'Intento sin custodia desde DIR' });
    const vincOk = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/vincular-expediente`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ expediente_id: expId, accion_rutadoc: 'ATENDER', observacion: 'Vínculo previo al dictamen' });

    afirmar(
      '7. Vinculación rechaza área sin custodia (403/409) y vincula correctamente con SEC_ACAD sin emitir ATENCION',
      [403, 409].includes(vincAjeno.status) && vincOk.status === 200,
      `ajeno=${vincAjeno.status}, ok=${vincOk.status}`,
    );

    // 8. Enviar a revisión + SoD (autor y auditor bloqueados)
    const envRev = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ version_esperada: 2, observacion: 'Envío a revisión técnica en DIR' });
    const autoAprob = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/aprobar-revision-lab`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ version_esperada: 2 });
    const audAprob = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/aprobar-revision-lab`)
      .set('Authorization', `Bearer ${loginAuditor.token}`)
      .send({ version_esperada: 2 });

    afirmar(
      '8. Envío a revisión funciona y SoD bloquea autoaprobación del autor y a AUDITOR (403)',
      envRev.status === 200 &&
        envRev.body.estado_revision === 'PENDIENTE_REVISION' &&
        autoAprob.status === 403 &&
        audAprob.status === 403,
      `env=${envRev.status}, self=${autoAprob.status}, aud=${audAprob.status}`,
    );

    // 9. ATENDER rechaza INF que todavía está PENDIENTE_REVISION (sin REVISION_CONFORME)
    const atenderSinConf = await request(app)
      .post(`/api/v1/expedientes/${expId}/atender`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        resultado_resumen: 'Intento prematuro antes de conformidad de revisión.',
        observacion_interna: 'Debe bloquearse.',
        documento_interno_id: infId,
      });
    afirmar(
      '9. RutaDoc ATENDER rechaza INF sin conformidad de revisión (409)',
      atenderSinConf.status === 409,
      `status=${atenderSinConf.status}, body=${JSON.stringify(atenderSinConf.body)}`,
    );

    // 10. Flujo observación -> subsanación (v3) -> reenvío -> aprobación independiente por DIR
    const obsRes = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/observar`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ version_esperada: 2, observacion: 'Precisar alcance documental administrativo en v3.' });
    const editV3 = await request(app)
      .put(`/api/v1/documentos/institucionales/${infId}`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        version_esperada: 2,
        datos_informe: {
          ...datosInfV1,
          analisis_tecnico:
            'Versión 3 subsanada tras observación de DIR: se acredita verificación de requisitos administrativos y pago TUPA sin suplantar registros académicos.',
        },
      });
    await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/enviar-revision`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ version_esperada: 3, observacion: 'Subsanación lista para conformidad' });
    const aprobDir = await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/informe/aprobar-revision-lab`)
      .set('Authorization', `Bearer ${loginDir.token}`)
      .send({ version_esperada: 3, observacion: 'Conformidad técnica provisional verificada por DIR.' });

    const movsTrasAprob = await pool.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid AND evento = 'ATENCION'`,
      [expId],
    );
    afirmar(
      '10. Ciclo OBSERVADA -> edición v3 -> REVISION_CONFORME por DIR, aún sin movimiento ATENCION automático',
      obsRes.status === 200 &&
        editV3.status === 200 &&
        aprobDir.status === 200 &&
        aprobDir.body.estado_revision === 'REVISION_CONFORME' &&
        Number(movsTrasAprob.rows[0].c) === 0,
      `obs=${obsRes.status}, v3=${editV3.status}, aprob=${aprobDir.status}, movs=${movsTrasAprob.rows[0].c}`,
    );

    // 11. Actualizar vínculo sha256 al v3 y rechazar uso en expediente ajeno (EXP-2026-000004)
    await request(app)
      .post(`/api/v1/documentos/institucionales/${infId}/vincular-expediente`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({ expediente_id: expId, accion_rutadoc: 'ATENDER', observacion: 'Actualiza vínculo sha256 v3' });

    const atenderOtroExp = await request(app)
      .post(`/api/v1/expedientes/${OTRO_EXP_ID}/atender`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        resultado_resumen: 'Intento de reutilizar INF de otro expediente.',
        documento_interno_id: infId,
      });
    afirmar(
      '11. ATENDER rechaza INF vinculado a otro expediente distinto (409)',
      [403, 409].includes(atenderOtroExp.status),
      `status=${atenderOtroExp.status}`,
    );

    // 12. ATENDER formal en RutaDoc con INF REVISION_CONFORME y validar vínculo ATENDER + workflow ATENCION_TECNICA
    const atenderOk = await request(app)
      .post(`/api/v1/expedientes/${expId}/atender`)
      .set('Authorization', `Bearer ${loginSec.token}`)
      .send({
        resultado_resumen:
          'Atención técnica provisional procedente con sustento INF v3 aprobado en revisión independiente.',
        observacion_interna: 'Caso piloto Bloque 6A-1 sin emisión oficial.',
        documento_interno_id: infId,
      });
    const [vincAtencionDb, wfRes] = await Promise.all([
      pool.query<{
        accion_rutadoc: string;
        sha256_documento: string | null;
      }>(
        `SELECT accion_rutadoc, sha256_documento
           FROM sigd_doc.documento_interno_actuacion_vinculo
          WHERE documento_interno_id = $1::uuid
            AND expediente_id = $2::uuid
            AND accion_rutadoc = 'ATENDER'
          ORDER BY creado_en DESC LIMIT 1`,
        [infId, expId],
      ),
      pool.query<{ historial_pasos: Array<{ evento?: string }> | null }>(
        `SELECT historial_pasos FROM sigd_rut.workflow_instancia WHERE expediente_id = $1::uuid LIMIT 1`,
        [expId],
      ),
    ]);
    const tieneAtencionWf = Boolean(
      wfRes.rows[0]?.historial_pasos?.some((p) => p?.evento === 'ATENCION_TECNICA'),
    );
    afirmar(
      '12. RutaDoc ATENDER acepta INF REVISION_CONFORME, registra vínculo ATENDER con sha256 y paso ATENCION_TECNICA en workflow',
      atenderOk.status === 200 &&
        vincAtencionDb.rowCount === 1 &&
        Boolean(vincAtencionDb.rows[0]?.sha256_documento) &&
        tieneAtencionWf,
      `atender=${atenderOk.status}, wf=${tieneAtencionWf}, vinc=${JSON.stringify(vincAtencionDb.rows[0])}`,
    );

    // 13. Verificar sustento_atencion tras ATENDER y dependencias pendientes intactas
    const ctxPostAtender = await request(app)
      .get(`/api/v1/expedientes/${expId}/contexto-documental`)
      .set('Authorization', `Bearer ${loginSec.token}`);
    afirmar(
      '13. Contexto documental refleja sustento provisional completo manteniendo bloqueo oficial/DNIe/académico',
      ctxPostAtender.status === 200 &&
        ctxPostAtender.body.sustento_atencion?.actuacion_atencion_registrada === true &&
        ctxPostAtender.body.sustento_atencion?.informe_sustento_valido === true &&
        ctxPostAtender.body.sustento_atencion?.atencion_tecnica_completa_oficial === false &&
        ctxPostAtender.body.sustento_atencion?.dependencias_pendientes?.length >= 2,
      JSON.stringify(ctxPostAtender.body.sustento_atencion),
    );

    // 14. Verificar condición ATENCION_TECNICA_RUTADOC_PENDIENTE en prevalidación de RES
    const crearResDraft = async (targetExpId: string) => {
      const r = await request(app)
        .post('/api/v1/documentos/institucionales')
        .set('Authorization', `Bearer ${loginSec.token}`)
        .send({
          tipo_documental_codigo: 'RES',
          area_emisora_id: AREA_SEC_ACAD,
          expediente_id: targetExpId,
          asunto: 'Proyecto RD prueba criterio ATENCION_TECNICA_RUTADOC_PENDIENTE',
          datos_resolucion: {
            tipo_resolucion: 'DIRECTORAL_ACADEMICA',
            unidad_revision_area_id: AREA_DIR,
            fecha_borrador: new Date().toISOString().slice(0, 10),
            vistos: 'VISTO el expediente administrativo en evaluación Bloque 6A-1.',
            considerandos: ['Que, corresponde verificar el sustento técnico INF previo en RutaDoc.'],
            articulos: [{ numero: 1, titulo: 'Objeto', texto: 'PROYECTAR evaluación provisional de laboratorio sin firma oficial.' }],
            disposiciones_finales: [],
            referencias_documentales: [],
            distribucion: ['Archivo'],
          },
        });
      const resId = (r.body?.documento?.documento_interno_id ?? r.body?.documento_interno_id) as string;
      return request(app)
        .get(`/api/v1/documentos/institucionales/${resId}/resolucion/preparacion-firma`)
        .set('Authorization', `Bearer ${loginDir.token}`);
    };

    const [prevSinAtender, prevAtendido] = await Promise.all([
      crearResDraft(OTRO_EXP_ID),
      crearResDraft(expId),
    ]);
    const bloqueadoSin = (prevSinAtender.body?.bloqueos ?? []).some(
      (b: { codigo: string }) => b.codigo === 'ATENCION_TECNICA_RUTADOC_PENDIENTE',
    );
    const bloqueadoCon = (prevAtendido.body?.bloqueos ?? []).some(
      (b: { codigo: string }) => b.codigo === 'ATENCION_TECNICA_RUTADOC_PENDIENTE',
    );
    afirmar(
      '14. ATENCION_TECNICA_RUTADOC_PENDIENTE bloquea sin sustento INF/ATENDER y se levanta tras ATENDER con INF válido (manteniendo firma bloqueada)',
      prevSinAtender.status === 200 &&
        prevAtendido.status === 200 &&
        bloqueadoSin === true &&
        bloqueadoCon === false &&
        prevAtendido.body?.firma_oficial_habilitada === false,
      `sinStatus=${prevSinAtender.status} (${bloqueadoSin}), conStatus=${prevAtendido.status} (${bloqueadoCon})`,
    );

    // 15. Verificar cero firmas oficiales, cero mutaciones legacy y sigd_prueba intacta
    const firmasDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.firma_digital_documento')).rows[0].c,
    );
    const legacyResDespues = Number(
      (await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM sigd_doc.resolucion')).rows[0].c,
    );
    const snapshotDespues = leerSnapshotSigdPrueba();

    afirmar(
      '15. Cero firmas oficiales/DNIe, sigd_doc.resolucion intacta y sigd_prueba idéntica (428|35|1|185|321|60)',
      firmasDespues === firmasAntes &&
        legacyResDespues === legacyResAntes &&
        snapshotAntes === snapshotDespues &&
        snapshotDespues === '428|35|1|185|321|60',
      `firmas=${firmasAntes}->${firmasDespues}, legacy=${legacyResAntes}->${legacyResDespues}, sigd_prueba=${snapshotDespues}`,
    );

    const fallidos = resultados.filter((r) => !r.ok);
    console.log(`\nResumen Bloque 6A-1 E2E: ${resultados.length - fallidos.length}/${resultados.length} aprobados.`);
    if (fallidos.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await cerrarRecursosApp(app, pool, busSse);
  }
}

ejecutar().catch((err) => {
  console.error('Error fatal E2E Bloque 6A-1:', err);
  process.exit(1);
});
