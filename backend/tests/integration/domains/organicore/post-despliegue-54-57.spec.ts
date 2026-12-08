import dotenv from 'dotenv';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import { TupaDestinoService } from '../../../../src/domains/rutadoc/tupaDestino.service.js';
import { MesaPartesDigitalService } from '../../../../src/domains/tramicore/mesaPartesDigital.service.js';
import { ConsultaPublicaService } from '../../../../src/domains/tramicore/consultaPublica.service.js';

dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });

const SDA_UUID = 'a0000000-0000-0000-0000-000000000001';
const DIR_UUID = 'a0000000-0000-0000-0000-000000000002';

function crearTxPoolWrapper(cliente: PoolClient): Pool {
  let savepointIdx = 0;
  let qChain: Promise<unknown> = Promise.resolve();

  const runSerialized = (sql: unknown, params?: unknown) => {
    const next = qChain.then(async () => {
      const txt = typeof sql === 'string' ? sql.trim().toUpperCase() : '';
      if (txt === 'BEGIN' || txt.startsWith('BEGIN TRANSACTION') || txt.startsWith('BEGIN ISOLATION')) {
        savepointIdx += 1;
        return cliente.query(`SAVEPOINT sp_post_${savepointIdx}`);
      }
      if (txt === 'COMMIT') {
        const cur = savepointIdx;
        if (cur > 0) {
          savepointIdx -= 1;
          return cliente.query(`RELEASE SAVEPOINT sp_post_${cur}`);
        }
        return { rows: [] };
      }
      if (txt === 'ROLLBACK' || txt.startsWith('ROLLBACK TRANSACTION')) {
        const cur = savepointIdx;
        if (cur > 0) {
          savepointIdx -= 1;
          return cliente.query(`ROLLBACK TO SAVEPOINT sp_post_${cur}`);
        }
        return { rows: [] };
      }
      return cliente.query(sql as any, params as any);
    });
    qChain = next.catch(() => undefined);
    return next;
  };

  return {
    query: runSerialized,
    connect: async () => ({
      query: runSerialized,
      release: () => undefined,
    }),
    end: async () => undefined,
    on: () => undefined,
  } as unknown as Pool;
}

describe('SIGD — Verificación Funcional Post-Despliegue Migraciones 54 a 57 en sigd_prueba', () => {
  let basePool: Pool;
  let txClient: PoolClient;
  let poolWrapper: Pool;
  let tupaDestinoService: TupaDestinoService;
  let mesaPartesService: MesaPartesDigitalService;
  let consultaPublicaService: ConsultaPublicaService;

  beforeAll(async () => {
    const databaseUrl =
      process.env.DATABASE_URL || 'postgres://postgres:postgres_password@localhost:5432/sigd_prueba';
    basePool = new Pool({ connectionString: databaseUrl });
    txClient = await basePool.connect();

    // Iniciar transacción de prueba aislada para no dejar registros ficticios permanentes
    await txClient.query('BEGIN');

    poolWrapper = crearTxPoolWrapper(txClient);
    tupaDestinoService = new TupaDestinoService(poolWrapper);
    mesaPartesService = new MesaPartesDigitalService(poolWrapper);
    consultaPublicaService = new ConsultaPublicaService(poolWrapper);
  });

  afterAll(async () => {
    try {
      if (txClient) {
        // Garantía absoluta de reversibilidad: ROLLBACK total de cualquier prueba
        await txClient.query('ROLLBACK').catch(() => undefined);
        txClient.release();
      }
    } finally {
      await basePool?.end().catch(() => undefined);
    }
  });

  it('1. Resolución de programa académico: Los 11 programas resuelven su UUID canónico y datos vigentes', async () => {
    const { rows } = await txClient.query(`
      SELECT programa_id, codigo, nombre_oficial, nivel_formacion, estado
      FROM sigd_org.programa_estudio
      ORDER BY codigo
    `);

    expect(rows.length).toBe(11);
    expect(rows.every((p) => p.estado === 'VIGENTE')).toBe(true);
    expect(rows.every((p) => p.nivel_formacion === 'PROFESIONAL_TECNICO')).toBe(true);

    const dsi = rows.find((p) => p.codigo === 'DSI');
    expect(dsi).toBeDefined();
    expect(dsi!.nombre_oficial).toBe('Desarrollo de Sistemas de Información');
  });

  it('2. Asociación de coordinación: Cada programa apunta a su coordinación COORD_* bajo SDA (Nivel 3)', async () => {
    const { rows } = await txClient.query(`
      SELECT pe.codigo AS programa_codigo, a.codigo AS area_codigo, a.nivel, a.area_padre_id
      FROM sigd_org.programa_estudio pe
      JOIN sigd_org.area a ON a.area_id = pe.area_coordinacion_id
      ORDER BY pe.codigo
    `);

    expect(rows.length).toBe(11);
    for (const r of rows) {
      expect(r.area_codigo).toBe(`COORD_${r.programa_codigo}`);
      expect(r.nivel).toBe(3);
      expect(r.area_padre_id).toBe(SDA_UUID);
    }
  });

  it('3. Retención en SDA cuando no hay responsable habilitado en la coordinación', async () => {
    // Tomar el procedimiento p1-fila-05 (Certificado Modular)
    const procModular = await txClient.query<{ registro_version_id: string }>(`
      SELECT registro_version_id::text
      FROM sigd_doc.tupa_procedimiento
      WHERE codigo_ref = 'p1-fila-05'
    `);
    expect(procModular.rows.length).toBe(1);

    const progDsi = await txClient.query<{ programa_id: string }>(`
      SELECT programa_id::text FROM sigd_org.programa_estudio WHERE codigo = 'DSI'
    `);
    expect(progDsi.rows.length).toBe(1);

    // Crear expediente temporal dentro de la transacción aislada
    const resRadicacion = await mesaPartesService.radicarDigital(
      {
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '77665544',
        nombres: 'Estudiante',
        apellidoPaterno: 'Prueba',
        apellidoMaterno: 'PostDespliegue',
        correo: 'estudiante.post@test.suiza.edu.pe',
        celular: '961999888',
        asunto: 'Solicitud Certificado Modular post despliegue para verificacion de enrutamiento',
        registroVersionId: procModular.rows[0].registro_version_id,
        programaEstudioId: progDsi.rows[0].programa_id,
        documentos: [{ nombreArchivo: 'Solicitud_Test.pdf', mimeType: 'application/pdf' }],
      },
      new Date(),
      txClient,
    );

    expect(resRadicacion.expedienteId).toBeDefined();

    // Resolver destino: como COORD_DSI no tiene asignación de personal habilitado, custodia institucional queda en SDA
    const destino = await tupaDestinoService.resolverDestinoTupa(resRadicacion.expedienteId, txClient);
    expect(destino.coordinacionAcademicaCodigo).toBe('COORD_DSI');
    expect(destino.coordinacionEnrutable).toBe(false);
    expect(destino.unidadResponsableId).toBe(SDA_UUID);
    expect(destino.unidadResponsableCodigo).toBe('SDA');
  });

  it('4. Compatibilidad de procedimientos sin carrera: Procedimiento no académico opera con programa NULL', async () => {
    const procIngles = await txClient.query<{ registro_version_id: string }>(`
      SELECT registro_version_id::text
      FROM sigd_doc.tupa_procedimiento
      WHERE codigo_ref = 'p1-fila-06'
    `);
    expect(procIngles.rows.length).toBe(1);

    const resIngles = await mesaPartesService.radicarDigital(
      {
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '44556677',
        nombres: 'Solicitante',
        apellidoPaterno: 'Externo',
        apellidoMaterno: 'Ingles',
        correo: 'externo.ingles@test.suiza.edu.pe',
        celular: '961111222',
        asunto: 'Solicitud Certificado de Ingles general sin requerimiento de carrera',
        registroVersionId: procIngles.rows[0].registro_version_id,
        documentos: [{ nombreArchivo: 'Recibo_Ingles.pdf', mimeType: 'application/pdf' }],
      },
      new Date(),
      txClient,
    );

    expect(resIngles.expedienteId).toBeDefined();

    const expRow = await txClient.query<{ programa_estudios_id: string | null }>(`
      SELECT programa_estudios_id FROM sigd_tra.expediente WHERE expediente_id = $1::uuid
    `, [resIngles.expedienteId]);

    expect(expRow.rows[0].programa_estudios_id).toBeNull();
  });

  it('5. Consulta de expedientes históricos: Acceso y lectura completa de los expedientes preexistentes', async () => {
    const { rows } = await txClient.query<{
      expediente_id: string;
      codigo_expediente: string;
      documento_solicitante: string;
      programa_estudios_id: string | null;
    }>(`
      SELECT e.expediente_id, e.codigo_expediente, p.id_documento AS documento_solicitante, e.programa_estudios_id
      FROM sigd_tra.expediente e
      JOIN sigd_tra.tramite tr ON tr.expediente_id = e.expediente_id
      JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
      WHERE e.programa_estudios_id IS NULL AND p.id_documento IS NOT NULL
      ORDER BY e.fecha_radicacion ASC
      LIMIT 1
    `);

    expect(rows.length).toBe(1);
    const expHist = rows[0];
    expect(expHist.programa_estudios_id).toBeNull();

    // Consulta por consulta pública
    const resConsulta = await consultaPublicaService.consultarPorCut({
      cut: expHist.codigo_expediente,
      documento: expHist.documento_solicitante.trim(),
    });
    expect(resConsulta).toBeDefined();
    expect(resConsulta.cut).toBe(expHist.codigo_expediente);
    expect(resConsulta.estadoTramite).toBeDefined();
  });
});
