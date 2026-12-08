import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import { MesaPartesDigitalService } from '../../../../src/domains/tramicore/mesaPartesDigital.service.js';
import { TupaDestinoService } from '../../../../src/domains/rutadoc/tupaDestino.service.js';
import { TesoreriaService } from '../../../../src/domains/tesoreria/tesoreria.service.js';
import { ValidationError } from '../../../../src/shared/domain/errors/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIGRACION_54_PATH = path.resolve(__dirname, '../../../../migraciones/54_sigd_normalizacion_controlada_areas.sql');
const MIGRACION_55_PATH = path.resolve(__dirname, '../../../../migraciones/55_sigd_catalogo_programas_estudio.sql');
const MIGRACION_56_PATH = path.resolve(__dirname, '../../../../migraciones/56_sigd_enrutamiento_institucional_tupa.sql');
const MIGRACION_57_PATH = path.resolve(__dirname, '../../../../migraciones/57_sigd_vinculacion_programa_expediente.sql');
const ROLLBACK_57_PATH = path.resolve(__dirname, '../../../../migraciones/rollbacks/57_sigd_vinculacion_programa_expediente_rollback.sql');

function stripTransaction(sql: string): string {
  return sql
    .replace(/^\s*BEGIN\s*;/im, '-- BEGIN;')
    .replace(/^\s*COMMIT\s*;/im, '-- COMMIT;');
}

function loadEnvIfMissing() {
  if (process.env.DATABASE_URL) return;
  const envPath = path.resolve(process.cwd(), '.env');
  const backendEnvPath = path.resolve(process.cwd(), 'backend/.env');
  const targetPath = fs.existsSync(backendEnvPath) ? backendEnvPath : envPath;
  if (fs.existsSync(targetPath)) {
    const content = fs.readFileSync(targetPath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].trim();
      }
    }
  }
}

describe('Migración 57 — Vinculación Canónica de Programas de Estudio con Expedientes (Fase 4)', () => {
  let basePool: Pool;
  let client: PoolClient;
  let mesaPartesService: MesaPartesDigitalService;
  let tupaDestinoService: TupaDestinoService;
  let tesoreriaService: TesoreriaService;

  let regVersionCertModular: string;
  let regVersionCertIngles: string;
  let programaDsiId: string;
  let programaAdeId: string;
  let coordDsiId: string;
  let coordAdeId: string;
  let tipoDocumentalSolicitudId: string;

  async function withSavepoint<T>(fn: () => Promise<T>): Promise<T> {
    await client.query('SAVEPOINT sv_test');
    try {
      const res = await fn();
      await client.query('RELEASE SAVEPOINT sv_test');
      return res;
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT sv_test');
      throw err;
    }
  }

  beforeAll(async () => {
    loadEnvIfMissing();
    const databaseUrl =
      process.env.DATABASE_URL || 'postgres://postgres:postgres_password@172.20.157.19:5432/sigd_prueba';
    basePool = new Pool({ connectionString: databaseUrl });
    client = await basePool.connect();

    mesaPartesService = new MesaPartesDigitalService(basePool);
    tupaDestinoService = new TupaDestinoService(basePool);
    tesoreriaService = new TesoreriaService(basePool);

    // Transacción aislada estricta para garantizar cero mutación en la base de datos viva
    await client.query('BEGIN');

    // 1. Aplicación secuencial de dependencias: 54, 55, 56
    const sql54 = fs.readFileSync(MIGRACION_54_PATH, 'utf8');
    await client.query(stripTransaction(sql54));

    const sql55 = fs.readFileSync(MIGRACION_55_PATH, 'utf8');
    await client.query(stripTransaction(sql55));

    const sql56 = fs.readFileSync(MIGRACION_56_PATH, 'utf8');
    await client.query(stripTransaction(sql56));

    // Obtener identificadores de referencia de TUPA
    const tupaProcRes = await client.query<{ codigo_ref: string; registro_version_id: string }>(`
      SELECT codigo_ref, registro_version_id::text
        FROM sigd_doc.tupa_procedimiento
       WHERE codigo_ref IN ('p1-fila-05', 'p1-fila-06')
    `);

    for (const r of tupaProcRes.rows) {
      if (r.codigo_ref === 'p1-fila-05') regVersionCertModular = r.registro_version_id;
      if (r.codigo_ref === 'p1-fila-06') regVersionCertIngles = r.registro_version_id;
    }

    // Obtener identificadores de programas y coordinaciones
    const progRes = await client.query<{ programa_id: string; codigo: string; area_coordinacion_id: string }>(`
      SELECT programa_id::text, codigo, area_coordinacion_id::text
        FROM sigd_org.programa_estudio
       WHERE codigo IN ('DSI', 'ADE')
    `);

    for (const p of progRes.rows) {
      if (p.codigo === 'DSI') {
        programaDsiId = p.programa_id;
        coordDsiId = p.area_coordinacion_id;
      }
      if (p.codigo === 'ADE') {
        programaAdeId = p.programa_id;
        coordAdeId = p.area_coordinacion_id;
      }
    }

    // Obtener tipo documental activo institucional
    const tipoDocRes = await client.query<{ tipo_documental_id: string }>(`
      SELECT tipo_documental_id::text
        FROM sigd_doc.tipo_documento
       WHERE vigente = true
       LIMIT 1
    `);
    tipoDocumentalSolicitudId = tipoDocRes.rows[0]?.tipo_documental_id || 'a373f0c7-8d3e-4328-aec1-78409b539131';
  });

  afterAll(async () => {
    try {
      if (client) {
        await client.query('ROLLBACK');
        client.release();
      }
    } finally {
      if (basePool) {
        await basePool.end();
      }
    }
  });

  it('1. Compatibilidad: Aplica Migración 57 sobre el esquema con 54, 55 y 56', async () => {
    expect(fs.existsSync(MIGRACION_57_PATH)).toBe(true);
    const sql57 = fs.readFileSync(MIGRACION_57_PATH, 'utf8');
    await expect(client.query(stripTransaction(sql57))).resolves.not.toThrow();

    // Validar que la columna fue incorporada a sigd_tra.expediente
    const colRes = await client.query(`
      SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
       WHERE table_schema = 'sigd_tra'
         AND table_name = 'expediente'
         AND column_name = 'programa_estudios_id'
    `);

    expect(colRes.rows.length).toBe(1);
    expect(colRes.rows[0].data_type).toBe('uuid');
    expect(colRes.rows[0].is_nullable).toBe('YES');
  });

  it('2. Integridad de Índice: idx_tra_expediente_programa_estudios_id existe y está optimizado', async () => {
    const idxRes = await client.query(`
      SELECT indexname, indexdef
        FROM pg_indexes
       WHERE schemaname = 'sigd_tra'
         AND tablename = 'expediente'
         AND indexname = 'idx_tra_expediente_programa_estudios_id'
    `);

    expect(idxRes.rows.length).toBe(1);
    expect(idxRes.rows[0].indexdef).toContain('programa_estudios_id');
  });

  it('3. Radicación con Programa Válido: Asocia el expediente académico a DSI correctamente', async () => {
    const res = await withSavepoint(() =>
      mesaPartesService.radicarDigital(
        {
          tipoPersona: 'NATURAL',
          tipoDocumento: 'DNI',
          numeroDocumento: '40112233',
          nombres: 'Estudiante',
          apellidoPaterno: 'Valido',
          apellidoMaterno: 'Sistemas',
          correo: 'estudiante.dsi@suiza.edu.pe',
          celular: '961123456',
          asunto: 'Solicitud formal de Certificado Modular I - DSI',
          registroVersionId: regVersionCertModular,
          programaEstudioId: programaDsiId,
          documentos: [
            {
              nombreArchivo: 'Solicitud_Certificado_Modular.pdf',
              mimeType: 'application/pdf',
            },
          ],
        },
        new Date(),
        client,
      ),
    );

    expect(res.cut).toMatch(/^EXP-2026-\d{6}$/);
    expect(res.programaEstudiosId).toBe(programaDsiId);
    expect(res.codigoPrograma).toBe('DSI');
    expect(res.nombrePrograma).toBe('Desarrollo de Sistemas de Información');

    // Comprobar persistencia física en sigd_tra.expediente
    const expDb = await client.query<{ programa_estudios_id: string }>(`
      SELECT programa_estudios_id::text
        FROM sigd_tra.expediente
       WHERE expediente_id = $1::uuid
    `, [res.expedienteId]);

    expect(expDb.rows[0].programa_estudios_id).toBe(programaDsiId);
  });

  it('4. Radicación con Código de Programa Mnemotécnico: Acepta "ADE" y resuelve UUID canónico', async () => {
    const res = await withSavepoint(() =>
      mesaPartesService.radicarDigital(
        {
          tipoPersona: 'NATURAL',
          tipoDocumento: 'DNI',
          numeroDocumento: '40223344',
          nombres: 'Administrado',
          apellidoPaterno: 'Empresas',
          apellidoMaterno: 'Suiza',
          correo: 'estudiante.ade@suiza.edu.pe',
          celular: '961234567',
          asunto: 'Solicitud formal de Certificado Modular I - ADE',
          registroVersionId: regVersionCertModular,
          programaEstudios: 'ADE',
          documentos: [
            {
              nombreArchivo: 'Solicitud_Certificado_ADE.pdf',
              mimeType: 'application/pdf',
            },
          ],
        },
        new Date(),
        client,
      ),
    );

    expect(res.programaEstudiosId).toBe(programaAdeId);
    expect(res.codigoPrograma).toBe('ADE');
  });

  it('5. Rechazo Fail-Closed: Programa inexistente o inventado lanza ValidationError', async () => {
    await expect(
      withSavepoint(() =>
        mesaPartesService.radicarDigital(
          {
            tipoPersona: 'NATURAL',
            tipoDocumento: 'DNI',
            numeroDocumento: '40334455',
            nombres: 'Prueba',
            apellidoPaterno: 'Inexistente',
            apellidoMaterno: 'Error',
            correo: 'error.prog@suiza.edu.pe',
            celular: '961345678',
            asunto: 'Solicitud con programa inventado',
            registroVersionId: regVersionCertModular,
            programaEstudios: 'CARRERA_FANTASMA_NO_EXISTE',
            documentos: [
              {
                nombreArchivo: 'Solicitud_Invalida.pdf',
                mimeType: 'application/pdf',
              },
            ],
          },
          new Date(),
          client,
        ),
      ),
    ).rejects.toThrow(ValidationError);
  });

  it('6. Rechazo Fail-Closed: Programa inactivo o no vigente es rechazado determinísticamente', async () => {
    await withSavepoint(async () => {
      // Registrar un programa temporal inactivo/cerrado para prueba
      const progInactivoId = 'b0000000-0000-0000-0000-000000000099';
      await client.query(`
        INSERT INTO sigd_org.programa_estudio (
          programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
          area_coordinacion_id, nivel_formacion, duracion_periodos, estado
        ) VALUES (
          $1::uuid, 'PROG_INACTIVO', 'Programa Inactivo Test', 'Inactivo', '[]'::jsonb,
          $2::uuid, 'PROFESIONAL_TECNICO', 6, 'CERRADO'
        )
      `, [progInactivoId, coordDsiId]);

      await expect(
        withSavepoint(() =>
          mesaPartesService.radicarDigital(
            {
              tipoPersona: 'NATURAL',
              tipoDocumento: 'DNI',
              numeroDocumento: '40445566',
              nombres: 'Prueba',
              apellidoPaterno: 'Cerrado',
              apellidoMaterno: 'Error',
              correo: 'cerrado.prog@suiza.edu.pe',
              celular: '961456789',
              asunto: 'Solicitud con programa inactivo',
              registroVersionId: regVersionCertModular,
              programaEstudioId: progInactivoId,
              documentos: [
                {
                  nombreArchivo: 'Solicitud_Programa_Cerrado.pdf',
                  mimeType: 'application/pdf',
                },
              ],
            },
            new Date(),
            client,
          ),
        ),
      ).rejects.toThrow(ValidationError);
    });
  });

  it('7. Procedimiento No Académico de Carreras: Certificado de Inglés no exige carrera y guarda programa_estudios_id = NULL', async () => {
    const res = await withSavepoint(() =>
      mesaPartesService.radicarDigital(
        {
          tipoPersona: 'NATURAL',
          tipoDocumento: 'DNI',
          numeroDocumento: '40556677',
          nombres: 'Ciudadano',
          apellidoPaterno: 'Idiomas',
          apellidoMaterno: 'Ingles',
          correo: 'idiomas@gmail.com',
          celular: '961567890',
          asunto: 'Solicitud de Certificado de Inglés emitido por el Centro de Idiomas',
          registroVersionId: regVersionCertIngles,
          documentos: [
            {
              nombreArchivo: 'Solicitud_Certificado_Ingles.pdf',
              mimeType: 'application/pdf',
            },
          ],
        },
        new Date(),
        client,
      ),
    );

    expect(res.cut).toBeDefined();
    expect(res.programaEstudiosId).toBeNull();

    const expDb = await client.query<{ programa_estudios_id: string | null }>(`
      SELECT programa_estudios_id
        FROM sigd_tra.expediente
       WHERE expediente_id = $1::uuid
    `, [res.expedienteId]);

    expect(expDb.rows[0].programa_estudios_id).toBeNull();
  });

  it('8. Solicitante Externo sin Cuenta: Radica trámite académico con programa sin requerir usuario institucional', async () => {
    const res = await withSavepoint(() =>
      mesaPartesService.radicarDigital(
        {
          tipoPersona: 'NATURAL',
          tipoDocumento: 'DNI',
          numeroDocumento: '40667788',
          nombres: 'Postulante',
          apellidoPaterno: 'Externo',
          apellidoMaterno: 'SinCuenta',
          correo: 'externo@hotmail.com',
          celular: '961678901',
          asunto: 'Solicitud de certificado modular por administrado externo sin cuenta',
          registroVersionId: regVersionCertModular,
          programaEstudios: 'DSI',
          documentos: [
            {
              nombreArchivo: 'Solicitud_Externo.pdf',
              mimeType: 'application/pdf',
            },
          ],
        },
        new Date(),
        client,
        undefined, // idUsuarioCreador = undefined (sin sesión)
      ),
    );

    expect(res.cut).toBeDefined();
    expect(res.programaEstudiosId).toBe(programaDsiId);

    const expDb = await client.query<{ id_usuario_creador: string | null }>(`
      SELECT id_usuario_creador
        FROM sigd_tra.expediente
       WHERE expediente_id = $1::uuid
    `, [res.expedienteId]);

    expect(expDb.rows[0].id_usuario_creador).toBeNull();
  });

  it('9. Expedientes Históricos: Conservan programa_estudios_id = NULL y operan normalmente', async () => {
    await withSavepoint(async () => {
      // 1. Obtener persona válida para solicitante_id
      const { rows: personas } = await client.query<{ id_persona: string }>(`
        SELECT id_persona::text FROM sigd_auth.persona LIMIT 1
      `);
      const personaValidaId = personas[0].id_persona;

      // 2. Insertar expediente simulado previo a la Migración 57
      const expHistId = 'e0000000-0000-0000-0000-000000000099';
      await client.query(`
        INSERT INTO sigd_tra.expediente (
          expediente_id, codigo_expediente, numero, dni_solicitante, tipo_documental_id,
          solicitante_id, area_destino_id, estado, fecha_radicacion, programa_estudios_id
        ) VALUES (
          $1::uuid, 'EXP-2025-000099', 'EXP-2025-000099', '40998877',
          $2::uuid,
          $3::uuid,
          'a0000000-0000-0000-0000-000000000001'::uuid,
          'RESUELTO', '2025-06-01 10:00:00-05', NULL
        )
      `, [expHistId, tipoDocumentalSolicitudId, personaValidaId]);

      const resDb = await client.query<{ expediente_id: string; programa_estudios_id: string | null }>(`
        SELECT expediente_id::text, programa_estudios_id
          FROM sigd_tra.expediente
         WHERE expediente_id = $1::uuid
      `, [expHistId]);

      expect(resDb.rows.length).toBe(1);
      expect(resDb.rows[0].programa_estudios_id).toBeNull();
    });
  });

  it('10. Separación de Coordinaciones en RutaDoc: Identifica COORD_DSI y COORD_ADE sin colisión', async () => {
    // 1. Radicar expediente DSI
    const resDsi = await withSavepoint(() =>
      mesaPartesService.radicarDigital(
        {
          tipoPersona: 'NATURAL',
          tipoDocumento: 'DNI',
          numeroDocumento: '40778899',
          nombres: 'Estudiante',
          apellidoPaterno: 'DSI',
          apellidoMaterno: 'RutaDoc',
          correo: 'dsi.rutadoc@suiza.edu.pe',
          celular: '961789012',
          asunto: 'Trámite DSI para enrutamiento',
          registroVersionId: regVersionCertModular,
          programaEstudioId: programaDsiId,
          documentos: [{ nombreArchivo: 'Doc_DSI.pdf', mimeType: 'application/pdf' }],
        },
        new Date(),
        client,
      ),
    );

    // 2. Radicar expediente ADE
    const resAde = await withSavepoint(() =>
      mesaPartesService.radicarDigital(
        {
          tipoPersona: 'NATURAL',
          tipoDocumento: 'DNI',
          numeroDocumento: '40889900',
          nombres: 'Estudiante',
          apellidoPaterno: 'ADE',
          apellidoMaterno: 'RutaDoc',
          correo: 'ade.rutadoc@suiza.edu.pe',
          celular: '961890123',
          asunto: 'Trámite ADE para enrutamiento',
          registroVersionId: regVersionCertModular,
          programaEstudioId: programaAdeId,
          documentos: [{ nombreArchivo: 'Doc_ADE.pdf', mimeType: 'application/pdf' }],
        },
        new Date(),
        client,
      ),
    );

    // 3. Resolver destino para DSI
    const destinoDsi = await tupaDestinoService.resolverDestinoTupa(resDsi.expedienteId, client);
    expect(destinoDsi.programaEstudiosId).toBe(programaDsiId);
    expect(destinoDsi.coordinacionAcademicaId).toBe(coordDsiId);
    expect(destinoDsi.coordinacionAcademicaCodigo).toBe('COORD_DSI');

    // 4. Resolver destino para ADE
    const destinoAde = await tupaDestinoService.resolverDestinoTupa(resAde.expedienteId, client);
    expect(destinoAde.programaEstudiosId).toBe(programaAdeId);
    expect(destinoAde.coordinacionAcademicaId).toBe(coordAdeId);
    expect(destinoAde.coordinacionAcademicaCodigo).toBe('COORD_ADE');

    // Verificar que pertenecen a áreas orgánicas distintas en OrganiCore
    expect(destinoDsi.coordinacionAcademicaId).not.toBe(destinoAde.coordinacionAcademicaId);
  });

  it('11. Ausencia de Derivaciones Huérfanas: Conserva custodia en SDA si la coordinación no tiene responsable habilitado', async () => {
    // Radicar expediente para DSI
    const res = await withSavepoint(() =>
      mesaPartesService.radicarDigital(
        {
          tipoPersona: 'NATURAL',
          tipoDocumento: 'DNI',
          numeroDocumento: '40990011',
          nombres: 'Alumno',
          apellidoPaterno: 'SinCoordinador',
          apellidoMaterno: 'Custodia',
          correo: 'sincoordinador@suiza.edu.pe',
          celular: '961901234',
          asunto: 'Trámite para verificar custodia segura sin derivación huérfana',
          registroVersionId: regVersionCertModular,
          programaEstudioId: programaDsiId,
          documentos: [{ nombreArchivo: 'Doc_Custodia.pdf', mimeType: 'application/pdf' }],
        },
        new Date(),
        client,
      ),
    );

    const destino = await tupaDestinoService.resolverDestinoTupa(res.expedienteId, client);

    // La coordinación no tiene operador habilitado
    expect(destino.coordinacionEnrutable).toBe(false);
    expect(destino.motivoCoordinacionNoEnrutable).toBe('AREA_NO_ENRUTABLE');

    // CUSTODIA PRESERVADA: La unidad responsable principal permanece en SDA (Subdirección Académica)
    expect(destino.unidadResponsableCodigo).toBe('SDA');
    expect(destino.unidadResponsableId).toBe('a0000000-0000-0000-0000-000000000001');
  });

  it('12. Conflicto de Interés en Tesorería: Operador no puede auto-confirmar pago de trámite académico propio', async () => {
    await withSavepoint(async () => {
      // 1. Crear persona y cuenta de usuario con rol TESORERIA
      const idPersonaTesorero = 'a1000000-0000-0000-0000-000000000001';
      const idUsuarioTesorero = 'a1000000-0000-0000-0000-000000000002';
      const dniTesorero = '45998877';

      await client.query(`
        INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento)
        VALUES ($1::uuid, 'NATURAL', $2)
        ON CONFLICT (id_persona) DO NOTHING
      `, [idPersonaTesorero, dniTesorero]);

      await client.query(`
        INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
        VALUES ($1::uuid, 'Tesorero', 'Personal', 'Tesorero Personal', 'tesorero.personal@suiza.edu.pe', '961000111')
        ON CONFLICT (id_persona) DO NOTHING
      `, [idPersonaTesorero]);

      await client.query(`
        INSERT INTO sigd_auth.cuenta_usuario (id_usuario, id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta)
        VALUES ($1::uuid, $2::uuid, 'tesorero_auto', 'tesorero.personal@suiza.edu.pe', '$argon2id$v=19$m=65536,p=4,t=3$SgAUTxpXPfUvw77ySIiHvw$8cGcFllGaWEqiFKj2Y4nWSm/g+qYJnGVvFhT4hW2KJw', true, 'INTERNO', 'ACTIVA')
        ON CONFLICT (id_usuario) DO NOTHING
      `, [idUsuarioTesorero, idPersonaTesorero]);

      // 2. Radicar trámite de Certificado Modular a nombre del tesorero
      const res = await mesaPartesService.radicarDigital(
        {
          tipoPersona: 'NATURAL',
          tipoDocumento: 'DNI',
          numeroDocumento: dniTesorero,
          nombres: 'Tesorero',
          apellidoPaterno: 'Personal',
          correo: 'tesorero.personal@suiza.edu.pe',
          celular: '961000111',
          asunto: 'Trámite personal de Certificado Modular del operador de tesorería',
          registroVersionId: regVersionCertModular,
          programaEstudioId: programaDsiId,
          documentos: [{ nombreArchivo: 'Doc_Tesorero.pdf', mimeType: 'application/pdf' }],
        },
        new Date(),
        client,
        idUsuarioTesorero,
      );

      expect(res.ordenPago).toBeDefined();

      // 3. Intentar confirmar el pago como el mismo operador de tesorería -> Debe lanzar 403 / Conflicto de interés
      await expect(
        withSavepoint(() =>
          tesoreriaService.confirmarPago(
            res.ordenPago!.ordenPagoId,
            {
              metodoPago: 'EFECTIVO',
              montoRecibido: 100.00,
            },
            idUsuarioTesorero,
            idPersonaTesorero,
            client,
          ),
        ),
      ).rejects.toThrow();
    });
  });

  it('13. Integridad Referencial: ON DELETE RESTRICT bloquea la eliminación de programa con expediente', async () => {
    // Intentar borrar el programa DSI que tiene expedientes asociados
    await expect(
      withSavepoint(() =>
        client.query(`
          DELETE FROM sigd_org.programa_estudio WHERE programa_id = $1::uuid
        `, [programaDsiId]),
      ),
    ).rejects.toThrow();
  });

  it('14.1. Rollback Fail-Closed: Bloquea reversión si existen expedientes con programa vinculado', async () => {
    expect(fs.existsSync(ROLLBACK_57_PATH)).toBe(true);
    const sqlRollback = fs.readFileSync(ROLLBACK_57_PATH, 'utf8');

    // Comprobar que efectivamente existen expedientes vinculados a programas
    const expVinculados = await client.query<{ total: string }>(`
      SELECT count(*) AS total FROM sigd_tra.expediente WHERE programa_estudios_id IS NOT NULL
    `);
    expect(Number(expVinculados.rows[0].total)).toBeGreaterThan(0);

    // Intentar ejecutar el rollback con expedientes asociados dentro de un savepoint
    await client.query('SAVEPOINT sv_rb57_failclosed');
    try {
      await client.query(stripTransaction(sqlRollback));
      expect(true).toBe(false); // No debe llegar aquí
    } catch (err: any) {
      expect(err.message).toContain('ROLLBACK_57_BLOQUEADO');
      expect(err.message).toContain('expedientes con vinculación académica activa');
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT sv_rb57_failclosed');
    }
  });

  it('14.2. Preservación de Datos: Tras el bloqueo, columna, índices y relaciones permanecen intactos', async () => {
    // 1. Verificar que la columna programa_estudios_id permanece intacta
    const colRes = await client.query(`
      SELECT column_name
        FROM information_schema.columns
       WHERE table_schema = 'sigd_tra'
         AND table_name = 'expediente'
         AND column_name = 'programa_estudios_id'
    `);
    expect(colRes.rows.length).toBe(1);

    // 2. Verificar que el índice B-tree sigue activo
    const idxRes = await client.query(`
      SELECT indexname
        FROM pg_indexes
       WHERE schemaname = 'sigd_tra'
         AND tablename = 'expediente'
         AND indexname = 'idx_tra_expediente_programa_estudios_id'
    `);
    expect(idxRes.rows.length).toBe(1);

    // 3. Verificar que los expedientes vinculados a carreras conservan su programa_id
    const expCount = await client.query<{ total: string }>(`
      SELECT count(*) AS total FROM sigd_tra.expediente WHERE programa_estudios_id IS NOT NULL
    `);
    expect(Number(expCount.rows[0].total)).toBeGreaterThan(0);
  });

  it('14.3. Reversión Permitida: Si no existen datos dependientes, revierte limpiamente con RESTRICT', async () => {
    const sqlRollback = fs.readFileSync(ROLLBACK_57_PATH, 'utf8');

    await client.query('SAVEPOINT sv_rb57_allowed');
    try {
      // Simular estado previo a la apertura operativa (sin expedientes vinculados a carreras)
      await client.query(`
        UPDATE sigd_tra.expediente
           SET programa_estudios_id = NULL
         WHERE programa_estudios_id IS NOT NULL
      `);

      // Ahora el rollback debe proceder sin errores
      await expect(client.query(stripTransaction(sqlRollback))).resolves.not.toThrow();

      // Verificar que la columna fue eliminada
      const colRes = await client.query(`
        SELECT column_name
          FROM information_schema.columns
         WHERE table_schema = 'sigd_tra'
           AND table_name = 'expediente'
           AND column_name = 'programa_estudios_id'
      `);
      expect(colRes.rows.length).toBe(0);

      // Verificar que el índice fue eliminado
      const idxRes = await client.query(`
        SELECT indexname
          FROM pg_indexes
         WHERE schemaname = 'sigd_tra'
           AND tablename = 'expediente'
           AND indexname = 'idx_tra_expediente_programa_estudios_id'
      `);
      expect(idxRes.rows.length).toBe(0);

      // Verificar que ningún expediente fue eliminado (solo la columna)
      const totalExp = await client.query<{ total: string }>(`
        SELECT count(*) AS total FROM sigd_tra.expediente
      `);
      expect(Number(totalExp.rows[0].total)).toBeGreaterThan(0);
    } finally {
      // Restauramos el savepoint para preservar los datos del test suite
      await client.query('ROLLBACK TO SAVEPOINT sv_rb57_allowed');
    }
  });
});
