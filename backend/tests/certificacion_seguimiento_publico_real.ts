import 'dotenv/config';
import crypto from 'node:crypto';
import { Pool } from 'pg';
import { RadicacionVirtualService } from '../src/domains/tramicore/radicacionVirtual.service.js';
import { TokenSeguimientoService } from '../src/domains/tramicore/tokenSeguimiento.service.js';
import { cifrarSecreto, descifrarSecreto } from '../src/shared/crypto/cifradoOutbox.js';
import { resolverEnlaceAccionRadicacion } from '../src/audit/despachador-notificaciones.js';
import { obtenerConfiguracionS3 } from '../src/config/s3.config.js';
import { generarUrlPresigned } from '../src/core/storage/s3-storage.service.js';

const DB_URL = process.env.DATABASE_URL || 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo';
const pool = new Pool({ connectionString: DB_URL });

function createMockPdf(title = 'doc'): { buffer: Buffer; sha256: string; size: number } {
  const content = `%PDF-1.4\n% ${title}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R>>endobj\nxref\n0 4\n0000000000 65535 f\n0000000009 00000 n\n0000000058 00000 n\n0000000115 00000 n\ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n188\n%%EOF\n`;
  const buffer = Buffer.from(content, 'utf8');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return { buffer, sha256, size: buffer.length };
}

async function uploadPdfToMinIO(key: string, buffer: Buffer): Promise<void> {
  const config = obtenerConfiguracionS3();
  const url = generarUrlPresigned(key, config, { metodo: 'PUT', contentType: 'application/pdf', expiraSegundos: 60 });
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: new Uint8Array(buffer),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`MinIO upload falló con HTTP ${res.status}: ${errText}`);
  }
}

interface TestCheckResult {
  num: number;
  nombre: string;
  paso: boolean;
  detalle: string;
}

const checkResults: TestCheckResult[] = [];

function registrarResultado(num: number, nombre: string, paso: boolean, detalle: string) {
  checkResults.push({ num, nombre, paso, detalle });
  const icono = paso ? '✅' : '❌';
  console.log(`[CHECK ${num}] ${icono} ${nombre}: ${detalle}`);
}

async function ejecutarCertificacion() {
  console.log('================================================================================');
  console.log('SIGD RENATO — CERTIFICACIÓN INTEGRAL DE SEGUIMIENTO PÚBLICO MULTIDISPOSITIVO');
  console.log('Base de datos oficial: sigd_jacobo_demo (127.0.0.1:5433)');
  console.log('Backend HTTP: http://127.0.0.1:3008 | Frontend: http://127.0.0.1:5178');
  console.log('================================================================================\n');

  let testExpedienteId: string | null = null;
  let testCut: string | null = null;
  let testPersonaId: string | null = null;
  let testSesionHash: string | null = null;
  let finalReadyUrl = '';

  try {
    // --------------------------------------------------------------------------
    // 1. Verificación del Entorno y Catálogo Físico en PostgreSQL
    // --------------------------------------------------------------------------
    const catCheck = await pool.query(`
      SELECT 
        to_regclass('sigd_tra.token_seguimiento_publico') IS NOT NULL AS tabla_existe,
        (SELECT count(*) FROM information_schema.columns WHERE table_schema='sigd_tra' AND table_name='token_seguimiento_publico') AS num_columnas,
        (SELECT count(*) FROM pg_indexes WHERE schemaname='sigd_tra' AND tablename='token_seguimiento_publico') AS num_indices
    `);
    const { tabla_existe, num_columnas, num_indices } = catCheck.rows[0];
    const catPaso = tabla_existe && Number(num_columnas) === 10 && Number(num_indices) >= 4;
    registrarResultado(1, 'Catálogo Físico PostgreSQL 5433', catPaso, 
      `Tabla existe: ${tabla_existe}, Columnas: ${num_columnas}/10, Índices: ${num_indices}/4`);

    // --------------------------------------------------------------------------
    // 2. Registro de Invarianza Histórica (Regla Cero Toques)
    // --------------------------------------------------------------------------
    const expsHistoricos = await pool.query(`
      SELECT count(*)::int AS count_hist, max(codigo_expediente) AS max_hist
      FROM sigd_tra.expediente
      WHERE codigo_expediente <= 'EXP-2026-000211'
    `);
    const countHistInicial = expsHistoricos.rows[0].count_hist;
    const maxHistInicial = expsHistoricos.rows[0].max_hist;
    console.log(`[INVARIANZA] Total expedientes históricos: ${countHistInicial}/208, Máximo CUT institucional: ${maxHistInicial}`);

    // --------------------------------------------------------------------------
    // 3. Prueba Unitaria Criptográfica: Outbox y Fail-Safe
    // --------------------------------------------------------------------------
    const testSecret = 'http://localhost:5178/tramites/consulta-publica/EXP-2026-000999#token=' + 'a'.repeat(64);
    const ciphertext = cifrarSecreto(testSecret);
    const plaintext = descifrarSecreto(ciphertext);
    const cryptoOk = plaintext === testSecret && ciphertext.split(':').length === 3;
    registrarResultado(2, 'Cifrado Autenticado AES-256-GCM Outbox', cryptoOk,
      `Cifrado reversible autenticado con IV, Tag y Ciphertext`);

    // Prueba Fail-Closed en despachador de notificaciones:
    let failClosedPaso = false;
    try {
      resolverEnlaceAccionRadicacion(
        { tipo_acto: 'RADICACION_PUBLICO', correoDeclarado: 'anonimo@test.com' },
        {},
        'EXP-2026-000999'
      );
    } catch (e: any) {
      if (e.message && e.message.includes('TOKEN_SEGUIMIENTO_REQUERIDO')) {
        failClosedPaso = true;
      }
    }
    registrarResultado(3, 'Fallo Seguro Notificaciones (Fail-Closed)', failClosedPaso,
      `Deniega notificación pública sin token e impide enlaces desprovistos de autenticación`);

    // --------------------------------------------------------------------------
    // 4. Radicación Virtual Pública Controlada (Ciudadano sin Cuenta)
    // --------------------------------------------------------------------------
    const feeProc = (await pool.query(`
      SELECT t.tipo_tramite_id, t.codigo, t.denominacion, f.id as tarifa_id, f.importe
      FROM sigd_tes.tarifa f
      JOIN sigd_doc.tipo_tramite_tupa t USING(tipo_tramite_id)
      WHERE f.estado = 'VALIDADA'
      ORDER BY f.importe DESC LIMIT 1
    `)).rows[0];

    const pdf = createMockPdf('solicitud-cert-seguimiento');
    const s3Key = `expedientes/2026/${crypto.randomUUID()}.pdf`;
    await uploadPdfToMinIO(s3Key, pdf.buffer);

    const testDni = '99554433';
    testSesionHash = crypto.randomBytes(32).toString('hex');
    const datosRadicacion = {
      asunto: 'Solicitud para Certificación Integral de Seguimiento Público Multidispositivo',
      idTipoTramiteTupa: feeProc.tipo_tramite_id,
      tipoDocumento: 'DNI' as const,
      numeroDocumento: testDni,
      nombres: 'CIUDADANO PRUEBA',
      apellidos: 'SEGUIMIENTO PUBLICO',
      nombreSolicitante: 'CIUDADANO PRUEBA SEGUIMIENTO PUBLICO',
      correo: 'ciudadano.test.seguimiento@iestpsuiza.edu.pe',
      telefono: '961999888',
      totalFolios: 1,
      declaracionVeracidad: true as const,
      aceptaTerminos: true as const,
      documentos: [
        {
          nombreArchivo: 'solicitud-certificacion.pdf',
          contentType: 'application/pdf' as const,
          tamanoBytes: pdf.size,
          hashSha256: pdf.sha256,
          storagePath: s3Key,
        },
      ],
    };

    await pool.query(`
      INSERT INTO sigd_tra.radicacion_publica (sesion_hash, payload_hash, datos_declarados)
      VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (sesion_hash) DO NOTHING
    `, [testSesionHash, crypto.createHash('sha256').update(JSON.stringify(datosRadicacion)).digest('hex'), JSON.stringify(datosRadicacion)]);

    const radicacionService = new RadicacionVirtualService(pool);
    const resultadoRadicacion = await radicacionService.radicarPublico(datosRadicacion, testSesionHash);

    testCut = resultadoRadicacion.cut;
    testExpedienteId = resultadoRadicacion.expedienteId;
    const personaRow = await pool.query("SELECT id_persona FROM sigd_auth.persona WHERE id_documento = $1", [testDni]);
    testPersonaId = personaRow.rows[0]?.id_persona;
    const rawToken = resultadoRadicacion.tokenSeguimiento;
    const enlaceSeguro = resultadoRadicacion.enlaceSeguro;

    const radPaso = Boolean(testCut && testExpedienteId && rawToken && rawToken.length === 64 && enlaceSeguro?.includes(rawToken));
    registrarResultado(4, 'Radicación Virtual Pública y Emisión Token', radPaso,
      `CUT: ${testCut}, Expediente: ${testExpedienteId}, Token emitido: ${rawToken?.slice(0, 8)}... (256 bits)`);

    // --------------------------------------------------------------------------
    // 5. Verificación de Persistencia en sigd_tra.token_seguimiento_publico
    // --------------------------------------------------------------------------
    const expectedHash = crypto.createHash('sha256').update(rawToken!).digest('hex');
    const tokenDb = await pool.query(`
      SELECT id_token, expediente_id, token_hash, creado_en, expira_en, revocado, contador_consultas, ultimo_acceso_en
      FROM sigd_tra.token_seguimiento_publico
      WHERE expediente_id = $1::uuid
    `, [testExpedienteId]);

    const row = tokenDb.rows[0];
    const persistPaso = Boolean(
      row &&
      row.token_hash === expectedHash &&
      row.revocado === false &&
      Number(row.contador_consultas) === 0 &&
      row.ultimo_acceso_en === null &&
      new Date(row.expira_en).getTime() > Date.now() + 170 * 86400000
    );
    registrarResultado(5, 'Persistencia en Base de Datos (sigd_tra)', persistPaso,
      `Hash coincide: ${row?.token_hash === expectedHash}, Revocado: ${row?.revocado}, Consultas iniciales: ${row?.contador_consultas}`);

    // --------------------------------------------------------------------------
    // 6. Verificación en Transactional Outbox (Cifrado AES-256-GCM)
    // --------------------------------------------------------------------------
    const outboxRow = (await pool.query(`
      SELECT id_evento, tipo_evento, payload
      FROM sigd_audit.evento_outbox
      WHERE tipo_evento = 'radicacion_exitosa' AND (payload->>'expediente_id' = $1 OR payload->>'cut' = $2)
      ORDER BY creado_en DESC LIMIT 1
    `, [testExpedienteId, testCut])).rows[0];

    const outboxPayload = outboxRow?.payload;
    const enlaceCifradoOutbox = outboxPayload?.cuerpo?.enlaceSeguroCifrado;
    const tokenCifradoOutbox = outboxPayload?.cuerpo?.tokenSeguimientoCifrado;

    let outboxCifradoOk = false;
    if (enlaceCifradoOutbox && tokenCifradoOutbox) {
      const descifradoUrl = descifrarSecreto(enlaceCifradoOutbox);
      const descifradoToken = descifrarSecreto(tokenCifradoOutbox);
      outboxCifradoOk = descifradoUrl === enlaceSeguro && descifradoToken === rawToken;
    }
    registrarResultado(6, 'Transactional Outbox con Secretos Cifrados', outboxCifradoOk,
      `Outbox ID: ${outboxRow?.id_evento}, Cifrado en reposo verificado con descifrado exacto`);

    // --------------------------------------------------------------------------
    // 7. Prueba HTTP Real en Backend (Puerto 3008): Consulta Pública Autorizada
    // --------------------------------------------------------------------------
    const resHttp200 = await fetch(`http://127.0.0.1:3008/api/v1/tramites/consulta-publica/${testCut}`, {
      headers: {
        'X-SIGD-Public-Tracking-Token': rawToken!,
      },
    });

    const body200 = (await resHttp200.json()) as any;
    const http200Ok = resHttp200.status === 200 &&
      body200.cut === testCut &&
      body200.estadoTramite === 'REGISTRADO' &&
      body200.administrado?.documentoEnmascarado?.includes('***');

    registrarResultado(7, 'Backend HTTP 200 OK con Token Válido', http200Ok,
      `HTTP Status: ${resHttp200.status}, CUT devuelto: ${body200.cut}, Administrado: ${body200.administrado?.documentoEnmascarado}`);

    // --------------------------------------------------------------------------
    // 8. Verificación de Actualización de Contador y Último Acceso
    // --------------------------------------------------------------------------
    const tokenDbPost = await pool.query(`
      SELECT contador_consultas, ultimo_acceso_en
      FROM sigd_tra.token_seguimiento_publico
      WHERE expediente_id = $1::uuid
    `, [testExpedienteId]);
    const postRow = tokenDbPost.rows[0];
    const contadorOk = Number(postRow?.contador_consultas) === 1 && postRow?.ultimo_acceso_en !== null;
    registrarResultado(8, 'Auditoría de Acceso en PostgreSQL', contadorOk,
      `Consultas registradas: ${postRow?.contador_consultas}, Último acceso: ${postRow?.ultimo_acceso_en}`);

    // Segunda consulta HTTP para verificar incremento
    await fetch(`http://127.0.0.1:3008/api/v1/tramites/consulta-publica/${testCut}`, {
      headers: { 'X-SIGD-Public-Tracking-Token': rawToken! },
    });
    const tokenDbPost2 = await pool.query(`
      SELECT contador_consultas FROM sigd_tra.token_seguimiento_publico WHERE expediente_id = $1::uuid
    `, [testExpedienteId]);
    const contador2Ok = Number(tokenDbPost2.rows[0]?.contador_consultas) === 2;
    registrarResultado(9, 'Incremento Monótono de Consultas', contador2Ok,
      `Contador tras segunda consulta: ${tokenDbPost2.rows[0]?.contador_consultas}`);

    // --------------------------------------------------------------------------
    // 9. Pruebas HTTP Fail-Closed (Token Alterado y Petición sin Credenciales)
    // --------------------------------------------------------------------------
    const badToken = '0'.repeat(64);
    const resHttpBad = await fetch(`http://127.0.0.1:3008/api/v1/tramites/consulta-publica/${testCut}`, {
      headers: { 'X-SIGD-Public-Tracking-Token': badToken },
    });
    const bodyBad = (await resHttpBad.json()) as any;
    const failClosedBadOk = resHttpBad.status === 404 && bodyBad.status === 404;
    registrarResultado(10, 'Fail-Closed con Token Alterado (HTTP 404)', failClosedBadOk,
      `HTTP Status: ${resHttpBad.status}, Error RFC 7807: ${bodyBad.title}`);

    const resHttpNoCreds = await fetch(`http://127.0.0.1:3008/api/v1/tramites/consulta-publica/${testCut}`);
    const bodyNoCreds = (await resHttpNoCreds.json()) as any;
    const failClosedNoCredsOk = resHttpNoCreds.status === 404 && bodyNoCreds.status === 404;
    registrarResultado(11, 'Fail-Closed sin Credenciales (HTTP 404)', failClosedNoCredsOk,
      `HTTP Status: ${resHttpNoCreds.status}, Error RFC 7807: ${bodyNoCreds.title}`);

    // --------------------------------------------------------------------------
    // 10. Rotación Atómica de Token y Serialización Concurrente
    // --------------------------------------------------------------------------
    const tokenService = new TokenSeguimientoService(pool);
    const tokenRotado = await tokenService.rotarToken(pool as any, testExpedienteId!);
    const newToken = tokenRotado.token;

    const tokensEnDb = await pool.query(`
      SELECT id_token, token_hash, revocado, motivo_revocacion, contador_consultas
      FROM sigd_tra.token_seguimiento_publico
      WHERE expediente_id = $1::uuid
      ORDER BY creado_en ASC
    `, [testExpedienteId]);

    const oldTokenDb = tokensEnDb.rows[0];
    const newTokenDb = tokensEnDb.rows[1];

    const rotacionDbOk = tokensEnDb.rowCount === 2 &&
      oldTokenDb.revocado === true &&
      oldTokenDb.motivo_revocacion.startsWith('ROTACION_') &&
      newTokenDb.revocado === false &&
      newTokenDb.token_hash === crypto.createHash('sha256').update(newToken).digest('hex');

    registrarResultado(12, 'Rotación Atómica en PostgreSQL', rotacionDbOk,
      `Total tokens: ${tokensEnDb.rowCount}, Token previo revocado: ${oldTokenDb?.revocado}, Nuevo activo: ${!newTokenDb?.revocado}`);

    // Validar que el token viejo es rechazado por el backend con HTTP 404:
    const resOldToken = await fetch(`http://127.0.0.1:3008/api/v1/tramites/consulta-publica/${testCut}`, {
      headers: { 'X-SIGD-Public-Tracking-Token': rawToken! },
    });
    const oldRejectedOk = resOldToken.status === 404;
    registrarResultado(13, 'Rechazo HTTP 404 de Token Previo Revocado', oldRejectedOk,
      `HTTP Status con token anterior: ${resOldToken.status}`);

    // Validar que el nuevo token es aceptado por el backend con HTTP 200:
    const resNewToken = await fetch(`http://127.0.0.1:3008/api/v1/tramites/consulta-publica/${testCut}`, {
      headers: { 'X-SIGD-Public-Tracking-Token': newToken },
    });
    const newAcceptedOk = resNewToken.status === 200;
    registrarResultado(14, 'Aceptación HTTP 200 de Nuevo Token Rotado', newAcceptedOk,
      `HTTP Status con nuevo token: ${resNewToken.status}`);

    // --------------------------------------------------------------------------
    // 11. Revocación Explícita y Cierre de Acceso
    // --------------------------------------------------------------------------
    const revocadoOk = await tokenService.revocarToken(pool as any, testExpedienteId!, 'REVOCACION_TEST_INSTITUCIONAL');
    const resPostRevocacion = await fetch(`http://127.0.0.1:3008/api/v1/tramites/consulta-publica/${testCut}`, {
      headers: { 'X-SIGD-Public-Tracking-Token': newToken },
    });
    const revocacionOk = revocadoOk && resPostRevocacion.status === 404;
    registrarResultado(15, 'Revocación Explícita y Cierre Definitivo', revocacionOk,
      `Revocación exitosa: ${revocadoOk}, HTTP Status posterior: ${resPostRevocacion.status}`);

    // --------------------------------------------------------------------------
    // 12. Habilitación de Token Activo para Pruebas Multidispositivo Frontend
    // --------------------------------------------------------------------------
    const finalTokenObj = await tokenService.emitirToken(pool as any, testExpedienteId!);
    finalReadyUrl = `http://localhost:5178/tramites/consulta-publica/${testCut}#token=${finalTokenObj.token}`;
    console.log(`\n[ENLACE MULTIDISPOSITIVO GENERADO] ${finalReadyUrl}\n`);

  } catch (error: any) {
    console.error('❌ ERROR FATAL DURANTE CERTIFICACIÓN:', error);
    registrarResultado(99, 'Excepción en Ejecución', false, error.message);
  } finally {
    // --------------------------------------------------------------------------
    // 13. Verificación de Invarianza Histórica (Regla Cero Toques)
    // --------------------------------------------------------------------------
    const checkHistoricos = await pool.query(`
      SELECT count(*)::int AS count_hist FROM sigd_tra.expediente
      WHERE codigo_expediente <= 'EXP-2026-000211'
    `);
    const countHist = checkHistoricos.rows[0].count_hist;
    const invarianzaHistOk = countHist === 208;

    registrarResultado(16, 'Invarianza Histórica (Regla Cero Toques)', invarianzaHistOk,
      `Expedientes históricos EXP-2026-000001 a EXP-2026-000211 intactos (${countHist}/208)`);

    console.log('\n================================================================================');
    console.log(`RESUMEN: ${checkResults.filter(c => c.paso).length}/${checkResults.length} COMPROBACIONES APROBADAS`);
    console.log('================================================================================\n');

    await pool.end();
  }
}

ejecutarCertificacion().catch(err => {
  console.error('Fallo no capturado:', err);
  process.exit(1);
});
