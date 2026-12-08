import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import supertest from 'supertest';
import { PDFDocument, rgb } from 'pdf-lib';
import { construirApp } from '../../../../src/app.js';
import { TupaDestinoService } from '../../../../src/domains/rutadoc/tupaDestino.service.js';
import { TesoreriaService } from '../../../../src/domains/tesoreria/tesoreria.service.js';
import { DocumentoStorageService } from '../../../../src/core/storage/documento-storage.service.js';

const MIGRACION_54_PATH = path.resolve(process.cwd(), 'backend/migraciones/54_sigd_normalizacion_controlada_areas.sql');
const MIGRACION_55_PATH = path.resolve(process.cwd(), 'backend/migraciones/55_sigd_catalogo_programas_estudio.sql');
const MIGRACION_56_PATH = path.resolve(process.cwd(), 'backend/migraciones/56_sigd_enrutamiento_institucional_tupa.sql');
const MIGRACION_57_PATH = path.resolve(process.cwd(), 'backend/migraciones/57_sigd_vinculacion_programa_expediente.sql');

const ROLLBACK_54_PATH = path.resolve(process.cwd(), 'backend/migraciones/rollbacks/54_sigd_normalizacion_controlada_areas_rollback.sql');
const ROLLBACK_55_PATH = path.resolve(process.cwd(), 'backend/migraciones/rollbacks/55_sigd_catalogo_programas_estudio_rollback.sql');
const ROLLBACK_56_PATH = path.resolve(process.cwd(), 'backend/migraciones/rollbacks/56_sigd_enrutamiento_institucional_tupa_rollback.sql');
const ROLLBACK_57_PATH = path.resolve(process.cwd(), 'backend/migraciones/rollbacks/57_sigd_vinculacion_programa_expediente_rollback.sql');

function stripTransaction(sql: string): string {
  return sql
    .replace(/^\s*BEGIN\s*;/im, '-- BEGIN;')
    .replace(/^\s*COMMIT\s*;/im, '-- COMMIT;');
}

function crearTxPoolWrapper(cliente: PoolClient): Pool {
  let savepointIdx = 0;
  let qChain: Promise<unknown> = Promise.resolve();

  const runSerialized = (sql: unknown, params?: unknown) => {
    const next = qChain.then(async () => {
      const txt = typeof sql === 'string' ? sql.trim().toUpperCase() : '';
      if (txt === 'BEGIN' || txt.startsWith('BEGIN TRANSACTION') || txt.startsWith('BEGIN ISOLATION')) {
        savepointIdx += 1;
        return cliente.query(`SAVEPOINT sp_verif_${savepointIdx}`);
      }
      if (txt.startsWith('SET TRANSACTION')) {
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'COMMIT') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`RELEASE SAVEPOINT sp_verif_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      if (txt === 'ROLLBACK') {
        if (savepointIdx > 0) {
          const id = savepointIdx;
          savepointIdx -= 1;
          return cliente.query(`ROLLBACK TO SAVEPOINT sp_verif_${id}`);
        }
        return { rows: [], rowCount: 0 };
      }
      return cliente.query(sql as string, params as unknown[]);
    });
    qChain = next.catch(() => undefined);
    return next;
  };

  return {
    query: (sql: unknown, params?: unknown) => runSerialized(sql, params),
    connect: async () => ({
      query: (sql: unknown, params?: unknown) => runSerialized(sql, params),
      release: () => undefined,
    }),
    end: async () => undefined,
    on: () => undefined,
  } as unknown as Pool;
}

describe('SIGD — Verificación Final de Integración de Migraciones 54–57 y HTTP Real', () => {
  let basePool: Pool;
  let txClient: PoolClient;
  let poolWrapper: Pool;
  let app: any;
  let tupaDestinoService: TupaDestinoService;
  let tesoreriaService: TesoreriaService;
  let storageService: DocumentoStorageService;

  let regVersionCertModular: string;
  let regVersionCertIngles: string;
  let programaDsiId: string;
  let coordDsiId: string;
  let pdfTestBase64: string;
  const s3KeysToCleanup: string[] = [];

  const AREA_SDA_ID = 'a0000000-0000-0000-0000-000000000001';
  const AREA_DIR_ID = 'a0000000-0000-0000-0000-000000000002';

  beforeAll(async () => {
    const databaseUrl =
      process.env.DATABASE_URL || 'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_prueba';
    basePool = new Pool({ connectionString: databaseUrl });
    txClient = await basePool.connect();

    // Iniciar transacción estrictamente aislada para no alterar la BD viva
    await txClient.query('BEGIN');

    poolWrapper = crearTxPoolWrapper(txClient);
    app = construirApp(poolWrapper);
    tupaDestinoService = new TupaDestinoService(poolWrapper);
    tesoreriaService = new TesoreriaService(poolWrapper);
    storageService = new DocumentoStorageService();

    // Generar un PDF sintético válido de 2 páginas
    const pdfDoc = await PDFDocument.create();
    const p1 = pdfDoc.addPage([595.28, 841.89]);
    p1.drawText('SOLICITUD ACADEMICA DE PRUEBA INTEGRAL', { x: 50, y: 800, size: 14, color: rgb(0, 0, 0) });
    const p2 = pdfDoc.addPage([595.28, 841.89]);
    p2.drawText('ANEXO PETITORIO ACADEMICO', { x: 50, y: 800, size: 12, color: rgb(0, 0, 0) });
    const pdfBytes = await pdfDoc.save();
    pdfTestBase64 = Buffer.from(pdfBytes).toString('base64');
  });

  afterAll(async () => {
    for (const key of s3KeysToCleanup) {
      await storageService.eliminarObjetoS3(key).catch(() => null);
    }
    if (txClient) {
      await txClient.query('ROLLBACK').catch(() => null);
      txClient.release();
    }
    await basePool.end();
  });

  // =========================================================================
  // BLOQUE 1: COMPROBACIONES Y ORDEN DE MIGRACIONES
  // =========================================================================

  it('1. Precondiciones: La base operativa viva no tiene aplicadas las migraciones 54-57', async () => {
    const checkLive = await basePool.query(`
      SELECT 
        to_regclass('sigd_org.programa_estudio') AS tabla_programa,
        EXISTS (
          SELECT 1 FROM information_schema.columns 
          WHERE table_schema='sigd_tra' AND table_name='expediente' AND column_name='programa_estudios_id'
        ) AS columna_expediente,
        (SELECT count(*) FROM sigd_org.area) AS total_areas
    `);
    expect(checkLive.rows[0].tabla_programa).toBeNull();
    expect(checkLive.rows[0].columna_expediente).toBe(false);
    expect(Number(checkLive.rows[0].total_areas)).toBe(2);
  });

  it('2. Ejecución Secuencial Controlada: 54 → 55 → 56 → 57', async () => {
    // 54: Normalización de áreas
    const sql54 = fs.readFileSync(MIGRACION_54_PATH, 'utf8');
    await txClient.query(stripTransaction(sql54));

    const check54 = await txClient.query(`
      SELECT count(*) AS total FROM sigd_org.area WHERE codigo IN ('MP', 'TES', 'SEC_ACAD', 'CI', 'COORD_DSI')
    `);
    expect(Number(check54.rows[0].total)).toBe(5);

    // Conteo total de áreas institucionales normalizadas: 2 existentes + 15 nuevas = 17 en total
    const check54Total = await txClient.query(`SELECT count(*) AS total FROM sigd_org.area`);
    expect(Number(check54Total.rows[0].total)).toBe(17);

    // 55: Catálogo de programas
    const sql55 = fs.readFileSync(MIGRACION_55_PATH, 'utf8');
    await txClient.query(stripTransaction(sql55));

    const check55 = await txClient.query(`
      SELECT count(*) AS total FROM sigd_org.programa_estudio WHERE estado = 'VIGENTE'
    `);
    expect(Number(check55.rows[0].total)).toBe(11);

    // 56: Enrutamiento TUPA
    const sql56 = fs.readFileSync(MIGRACION_56_PATH, 'utf8');
    await txClient.query(stripTransaction(sql56));

    const check56 = await txClient.query(`
      SELECT count(*) AS total_actualizados 
        FROM sigd_doc.tupa_procedimiento 
       WHERE codigo_ref NOT IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03')
         AND unidad_receptora_id IS NOT NULL
    `);
    expect(Number(check56.rows[0].total_actualizados)).toBe(67);

    // 57: Vinculación con expediente
    const sql57 = fs.readFileSync(MIGRACION_57_PATH, 'utf8');
    await txClient.query(stripTransaction(sql57));

    const check57 = await txClient.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema='sigd_tra' AND table_name='expediente' AND column_name='programa_estudios_id'
      ) AS columna_ok
    `);
    expect(check57.rows[0].columna_ok).toBe(true);

    // Cargar UUIDs para pruebas funcionales posteriores
    const tupaProc = await txClient.query<{ codigo_ref: string; registro_version_id: string }>(`
      SELECT codigo_ref, registro_version_id::text
        FROM sigd_doc.tupa_procedimiento
       WHERE codigo_ref IN ('p1-fila-05', 'p1-fila-06')
    `);
    for (const row of tupaProc.rows) {
      if (row.codigo_ref === 'p1-fila-05') regVersionCertModular = row.registro_version_id;
      if (row.codigo_ref === 'p1-fila-06') regVersionCertIngles = row.registro_version_id;
    }

    const progRes = await txClient.query<{ programa_id: string; area_coordinacion_id: string }>(`
      SELECT programa_id::text, area_coordinacion_id::text 
        FROM sigd_org.programa_estudio 
       WHERE codigo = 'DSI'
    `);
    programaDsiId = progRes.rows[0].programa_id;
    coordDsiId = progRes.rows[0].area_coordinacion_id;
  });

  // =========================================================================
  // BLOQUE 2: VERIFICACIÓN FUNCIONAL POR HTTP REAL (PUNTOS 1 AL 9)
  // =========================================================================

  let cutAcademicoCreado: string;
  let expedienteIdAcademico: string;
  const dniSolicitanteAcademico = '76543210';

  it('3. [Puntos 1, 2 y 3] Ciudadano sin cuenta inicia trámite académico por HTTP real eligiendo programa válido', async () => {
    // 1. Ciudadano sin cuenta (sin Authorization header)
    // 2. Trámite académico oficial: Certificado Modular (p1-fila-05)
    // 3. Elige carrera válida 'DSI'
    const payload = {
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: dniSolicitanteAcademico,
      nombres: 'PEDRO LUIS',
      apellidoPaterno: 'ALVARADO',
      apellidoMaterno: 'RIOS',
      correo: 'pedro.alvarado@example.com',
      celular: '961998877',
      asunto: 'Solicitud de Certificado Modular I de Desarrollo de Sistemas',
      registroVersionId: regVersionCertModular,
      programaEstudios: 'DSI',
      documentos: [
        {
          nombreArchivo: 'Solicitud_Modular_DSI.pdf',
          mimeType: 'application/pdf',
          base64Content: pdfTestBase64,
          totalPaginas: 2,
        },
      ],
    };

    const res = await supertest(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.cut).toMatch(/^EXP-2026-\d{6}$/);
    expect(res.body.expedienteId).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body.programaEstudiosId).toBe(programaDsiId);
    expect(res.body.codigoPrograma).toBe('DSI');
    expect(res.body.nombrePrograma).toContain('Desarrollo de Sistemas');
    expect(res.body.ordenPago).toBeDefined();
    expect(res.body.cargoDigital).toBeDefined();

    cutAcademicoCreado = res.body.cut;
    expedienteIdAcademico = res.body.expedienteId;
  });

  it('4. [Punto 4] Se conserva la referencia canónica del programa en PostgreSQL', async () => {
    const expRow = await txClient.query<{
      programa_estudios_id: string;
      codigo: string;
      nombre_oficial: string;
    }>(
      `SELECT e.programa_estudios_id::text, pe.codigo, pe.nombre_oficial
         FROM sigd_tra.expediente e
         JOIN sigd_org.programa_estudio pe ON pe.programa_id = e.programa_estudios_id
        WHERE e.expediente_id = $1::uuid`,
      [expedienteIdAcademico],
    );

    expect(expRow.rows.length).toBe(1);
    expect(expRow.rows[0].programa_estudios_id).toBe(programaDsiId);
    expect(expRow.rows[0].codigo).toBe('DSI');

    // Comprobar snapshot inmutable en expediente_tupa_vinculo.fuente_datos
    const vinculoRow = await txClient.query<{ fuente_datos: any }>(
      `SELECT fuente_datos FROM sigd_doc.expediente_tupa_vinculo WHERE expediente_id = $1::uuid`,
      [expedienteIdAcademico],
    );
    expect(vinculoRow.rows.length).toBe(1);
    expect(vinculoRow.rows[0].fuente_datos.codigoPrograma).toBe('DSI');
  });

  it('5. [Punto 5] RutaDoc identifica la coordinación académica adecuada (COORD_DSI)', async () => {
    const destino = await tupaDestinoService.resolverDestinoTupa(expedienteIdAcademico, txClient);

    expect(destino.coordinacionAcademicaId).toBe(coordDsiId);
    expect(destino.coordinacionAcademicaCodigo).toBe('COORD_DSI');
    expect(destino.coordinacionAcademicaNombre).toContain('Desarrollo de Sistemas');
  });

  it('6. [Punto 6] Un expediente no se deriva a un área sin responsable habilitado (custodia en SDA)', async () => {
    // Las coordinaciones académicas normalizadas en 54 no tienen aún funcionarios habilitados en sigd_org.usuario_rol
    const destino = await tupaDestinoService.resolverDestinoTupa(expedienteIdAcademico, txClient);

    // Verificación defensiva contra derivaciones huérfanas
    expect(destino.coordinacionEnrutable).toBe(false);
    expect(destino.motivoCoordinacionNoEnrutable).toBe('AREA_NO_ENRUTABLE');
    // El expediente mantiene su custodia asignada en la Subdirección Académica (SDA)
    expect(destino.unidadResponsableId).toBe(AREA_SDA_ID);
    expect(destino.unidadResponsableCodigo).toBe('SDA');
  });

  let cutSinCarrera: string;
  const dniSinCarrera = '71223344';

  it('7. [Punto 7] Los procedimientos que no necesitan carrera siguen funcionando normalmente sin programa', async () => {
    // Certificado de Inglés (p1-fila-06) es de Centro de Idiomas (CENTRO_DE_IDIOMAS, no de carreras)
    const payloadNoCarrera = {
      tipoPersona: 'NATURAL',
      tipoDocumento: 'DNI',
      numeroDocumento: dniSinCarrera,
      nombres: 'CARLOS ALBERTO',
      apellidoPaterno: 'PINEDO',
      correo: 'carlos.pinedo@example.com',
      asunto: 'Certificado de Inglés sin carrera',
      registroVersionId: regVersionCertIngles,
      documentos: [
        {
          nombreArchivo: 'Solicitud_Ingles.pdf',
          mimeType: 'application/pdf',
          base64Content: pdfTestBase64,
          totalPaginas: 2,
        },
      ],
    };

    const res = await supertest(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send(payloadNoCarrera);

    expect(res.status).toBe(201);
    expect(res.body.cut).toMatch(/^EXP-2026-\d{6}$/);
    cutSinCarrera = res.body.cut;

    const checkNull = await txClient.query<{ programa_estudios_id: string | null }>(
      `SELECT programa_estudios_id FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
      [res.body.expedienteId],
    );
    expect(checkNull.rows[0].programa_estudios_id).toBeNull();
  });

  it('8. [Punto 8] Los expedientes sin programa / históricos continúan siendo accesibles por consulta pública', async () => {
    // 1. Consultar el trámite con programa_estudios_id = NULL por HTTP real GET
    const resSinCarrera = await supertest(app)
      .get(`/api/v1/tramites/consulta-publica/${cutSinCarrera}?documento=${dniSinCarrera}`);

    expect(resSinCarrera.status).toBe(200);
    expect(resSinCarrera.body.cut).toBe(cutSinCarrera);
    expect(resSinCarrera.body.asunto).toBe('Certificado de Inglés sin carrera');

    // 2. Consultar el trámite académico con carrera asociada
    const resAcademico = await supertest(app)
      .get(`/api/v1/tramites/consulta-publica/${cutAcademicoCreado}?documento=${dniSolicitanteAcademico}`);

    expect(resAcademico.status).toBe(200);
    expect(resAcademico.body.cut).toBe(cutAcademicoCreado);
    expect(resAcademico.body.asunto).toContain('Certificado Modular I');
  });

  it('9. [Punto 9] No se rompe la recepción de requisitos y anexos TUPA', async () => {
    // Comprobar que los documentos del trámite académico radicado por HTTP fueron persistidos y foliados
    const docs = await txClient.query<{
      nombre_archivo: string;
      s3_key: string;
      sha256: string;
      tamano_bytes: number;
    }>(
      `SELECT nombre_archivo, s3_key, sha256, tamano_bytes
         FROM sigd_doc.documento_adjunto
        WHERE expediente_tra_id = $1::uuid
        ORDER BY creado_en ASC`,
      [expedienteIdAcademico],
    );

    expect(docs.rows.length).toBeGreaterThanOrEqual(1);
    const docPrincipal = docs.rows.find((d) => d.nombre_archivo === 'Solicitud_Modular_DSI.pdf');
    expect(docPrincipal).toBeDefined();
    expect(docPrincipal?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(docPrincipal?.s3_key).toBeDefined();
    expect(Number(docPrincipal?.tamano_bytes)).toBeGreaterThan(0);
  });

  // =========================================================================
  // BLOQUE 3: ESTADO DE TESORERÍA Y SEGREGACIÓN DE FUNCIONES
  // =========================================================================

  it('10. Conflicto de Interés en Tesorería: Operador de tesorería no puede confirmar su propio trámite', async () => {
    const idPersonaTesorero = 'a2000000-0000-0000-0000-000000000001';
    const idUsuarioTesorero = 'a2000000-0000-0000-0000-000000000002';
    const dniTesorero = '45887766';

    await txClient.query(`
      INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento)
      VALUES ($1::uuid, 'NATURAL', $2)
    `, [idPersonaTesorero, dniTesorero]);

    await txClient.query(`
      INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
      VALUES ($1::uuid, 'Tesorero', 'Oficial', 'Tesorero Oficial', 'tesorero.oficial@suiza.edu.pe', '961555444')
    `, [idPersonaTesorero]);

    await txClient.query(`
      INSERT INTO sigd_auth.cuenta_usuario (id_usuario, id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta)
      VALUES ($1::uuid, $2::uuid, 'tesorero_verif', 'tesorero.oficial@suiza.edu.pe', '$argon2id$v=19$m=65536,p=4,t=3$SgAUTxpXPfUvw77ySIiHvw$8cGcFllGaWEqiFKj2Y4nWSm/g+qYJnGVvFhT4hW2KJw', true, 'INTERNO', 'ACTIVA')
    `, [idUsuarioTesorero, idPersonaTesorero]);

    // Radicar trámite a nombre del tesorero por HTTP
    const resRad = await supertest(app)
      .post('/api/v1/tramites/mesa-partes-digital')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: dniTesorero,
        nombres: 'Tesorero',
        apellidoPaterno: 'Oficial',
        correo: 'tesorero.oficial@suiza.edu.pe',
        asunto: 'Trámite personal del tesorero',
        registroVersionId: regVersionCertModular,
        programaEstudios: 'DSI',
        documentos: [{ nombreArchivo: 'Doc_Teso.pdf', mimeType: 'application/pdf', base64Content: pdfTestBase64, totalPaginas: 2 }],
      });

    expect(resRad.status).toBe(201);
    const ordenPagoId = resRad.body.ordenPago.ordenPagoId;

    // Intentar auto-confirmar pago como el mismo operador -> 403 ForbiddenError
    await expect(
      tesoreriaService.confirmarPago(
        ordenPagoId,
        { metodoPago: 'EFECTIVO', montoRecibido: 100.00 },
        idUsuarioTesorero,
        idPersonaTesorero,
        txClient,
      ),
    ).rejects.toThrow();
  });

  it('11. Confirmación de Pago Atómica por Operador Tercero: Desbloquea expediente y genera recibo oficial', async () => {
    const idPersonaOperador = 'a3000000-0000-0000-0000-000000000001';
    const idUsuarioOperador = 'a3000000-0000-0000-0000-000000000002';
    const dniOperador = '45112233';

    await txClient.query(`
      INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento)
      VALUES ($1::uuid, 'NATURAL', $2)
    `, [idPersonaOperador, dniOperador]);

    await txClient.query(`
      INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
      VALUES ($1::uuid, 'Cajero', 'Tercero', 'Cajero Tercero', 'cajero.tercero@suiza.edu.pe')
    `, [idPersonaOperador]);

    await txClient.query(`
      INSERT INTO sigd_auth.cuenta_usuario (id_usuario, id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta)
      VALUES ($1::uuid, $2::uuid, 'cajero_tercero', 'cajero.tercero@suiza.edu.pe', '$argon2id$v=19$m=65536,p=4,t=3$SgAUTxpXPfUvw77ySIiHvw$8cGcFllGaWEqiFKj2Y4nWSm/g+qYJnGVvFhT4hW2KJw', true, 'INTERNO', 'ACTIVA')
    `, [idUsuarioOperador, idPersonaOperador]);

    // Obtener la orden de pago del trámite académico creado en Test 3
    const ordenRow = await txClient.query<{ orden_pago_id: string }>(
      `SELECT orden_pago_id::text FROM sigd_tra.orden_pago WHERE expediente_id = $1::uuid`,
      [expedienteIdAcademico],
    );
    expect(ordenRow.rows.length).toBe(1);
    const ordenId = ordenRow.rows[0].orden_pago_id;

    // Confirmar pago con monto suficiente (S/ 120.00 recibidos para un costo de S/ 100.00 -> vuelto S/ 20.00)
    const ordenConfirmada = await tesoreriaService.confirmarPago(
      ordenId,
      { metodoPago: 'EFECTIVO', montoRecibido: 120.00 },
      idUsuarioOperador,
      idPersonaOperador,
      txClient,
    );

    expect(ordenConfirmada.estado).toBe('CONFIRMADO');
    expect(ordenConfirmada.vuelto).toBe(20.00);
    expect(ordenConfirmada.codigoRecibo).toMatch(/^REC-2026-\d{6}$/);

    // Verificar desbloqueo atómico del expediente: pasa de PENDIENTE_PAGO a REGISTRADO
    const expDesbloqueado = await txClient.query<{ estado: string }>(
      `SELECT estado FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
      [expedienteIdAcademico],
    );
    expect(expDesbloqueado.rows[0].estado).toBe('REGISTRADO');
  });

  // =========================================================================
  // BLOQUE 4: REVERSIBILIDAD Y ORDEN LIFO (57 → 56 → 55 → 54)
  // =========================================================================

  it('12. Reversibilidad LIFO y Seguridad Fail-Closed: Rollback 57 bloquea con datos y procede en orden 57 → 56 → 55 → 54 sin datos', async () => {
    // 1. Demostrar protección Fail-Closed de Rollback 57 ante expedientes académicos vinculados:
    const sqlRollback57 = fs.readFileSync(ROLLBACK_57_PATH, 'utf8');
    await txClient.query('SAVEPOINT sv_rb57_failclosed');
    try {
      await txClient.query(stripTransaction(sqlRollback57));
      expect(true).toBe(false); // No debe permitir eliminar con datos
    } catch (err: any) {
      expect(err.message).toContain('ROLLBACK_57_BLOQUEADO');
      await txClient.query('ROLLBACK TO SAVEPOINT sv_rb57_failclosed');
    }

    // 2. Simular reversión segura en ventana de mantenimiento previa a operación (sin expedientes con programa):
    await txClient.query('UPDATE sigd_tra.expediente SET programa_estudios_id = NULL WHERE programa_estudios_id IS NOT NULL');
    await txClient.query(stripTransaction(sqlRollback57));

    const checkCol57 = await txClient.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema='sigd_tra' AND table_name='expediente' AND column_name='programa_estudios_id'
      ) AS columna_existe
    `);
    expect(checkCol57.rows[0].columna_existe).toBe(false);

    // 2. Rollback 56 (restaura procedimietos TUPA a DIR)
    const sqlRollback56 = fs.readFileSync(ROLLBACK_56_PATH, 'utf8');
    await txClient.query(stripTransaction(sqlRollback56));

    const checkProc56 = await txClient.query(`
      SELECT count(*) AS total_no_dir 
        FROM sigd_doc.tupa_procedimiento 
       WHERE unidad_receptora_id != 'a0000000-0000-0000-0000-000000000002'::uuid
    `);
    expect(Number(checkProc56.rows[0].total_no_dir)).toBe(0);

    // 3. Rollback 55 (elimina sigd_org.programa_estudio con RESTRICT)
    const sqlRollback55 = fs.readFileSync(ROLLBACK_55_PATH, 'utf8');
    await txClient.query(stripTransaction(sqlRollback55));

    const checkTabla55 = await txClient.query(`
      SELECT to_regclass('sigd_org.programa_estudio') AS tabla_prog
    `);
    expect(checkTabla55.rows[0].tabla_prog).toBeNull();

    // 4. Demostrar protección WORM y RESTRICT de Rollback 54 ante expedientes creados:
    // El trigger tr_tupa_vinculo_inmutable y las FKs RESTRICT impiden destruir áreas que posean expedientes o vínculos WORM.
    const sqlRollback54 = fs.readFileSync(ROLLBACK_54_PATH, 'utf8');
    await txClient.query('SAVEPOINT sv_fk_test');
    try {
      await txClient.query(stripTransaction(sqlRollback54));
      // No debe permitir eliminar áreas referenciadas por expedientes creados
      expect(true).toBe(false);
    } catch (err: any) {
      // Correcto: La base de datos protege incondicionalmente la integridad referencial y WORM
      expect(err.message).toMatch(/(violates RESTRICT setting|El vínculo TUPA es inmutable)/);
      await txClient.query('ROLLBACK TO SAVEPOINT sv_fk_test');
    }
  });
});
