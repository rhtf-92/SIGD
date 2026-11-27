import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { VentanillaPresencialService } from '../../../../src/domains/tramicore/ventanillaPresencial.service.js';
import { TicketTermicoUtil } from '../../../../src/domains/tramicore/ticketTermico.util.js';
import { consultarCargoFisico, ventanillaPresencialSchema } from '../../../../src/domains/tramicore/tramites.controller.js';
vi.mock('../../../../src/domains/rutadoc/derivaciones.service.js', () => ({ registrarActuacion: vi.fn() }));

/**
 * Endpoint #15 — Ventanilla Presencial.
 *
 * Contrato de las migraciones oficiales 02, 04, 05 y 10.
 * El mock no sustituye la comprobación del trigger diferido sobre PostgreSQL.
 */

const TUPA_UUID = 'a1b2c3d4-0001-4000-8000-000000000001';
const ID_PERSONA = '22222222-2222-4222-8222-222222222222';
const ID_TIPO_DOCUMENTAL = '10000000-0000-4000-8000-000000000001';
const CUT = 'EXP-2026-000042';

interface Llamada {
  sql: string;
  params: unknown[];
}

type Ruta = [RegExp, { rows: unknown[] } | ((params: unknown[]) => { rows: unknown[] })];

function crearPoolGrabador(rutas: Ruta[], fallarCommit = false) {
  const llamadas: Llamada[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    llamadas.push({ sql, params });
    if (sql.trim() === 'COMMIT' && fallarCommit) {
      throw new Error('La radicacion virtual exige un adjunto confirmado');
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql.trim())) return { rows: [], rowCount: 0 };
    for (const [patron, respuesta] of rutas) {
      if (patron.test(sql)) return typeof respuesta === 'function' ? respuesta(params) : respuesta;
    }
    throw new Error(`SQL no previsto por el contrato MGD: ${sql}`);
  });
  const release = vi.fn();
  const cliente = { query, release };
  const pool = { connect: vi.fn(async () => cliente) };
  return { pool, llamadas, query };
}

function rutasFelices(): Ruta[] {
  return [
    [/FROM sigd_auth\.persona p/, { rows: [{ id_persona: ID_PERSONA }] }],
    [/FROM sigd_doc\.tipo_tramite_tupa/, { rows: [{ vigente: true }] }],
    [/fn_generar_cut/, { rows: [{ cut: CUT }] }],
    [/FROM sigd_doc\.tipo_documento/, { rows: [{ tipo_documental_id: ID_TIPO_DOCUMENTAL }] }],
    [/INSERT INTO sigd_tra\.expediente/, (params) => ({ rows: [{ expediente_id: params[0] }] })],
    [/INSERT INTO sigd_doc\.expediente/, { rows: [] }],
    [/INSERT INTO sigd_tra\.tramite/, { rows: [] }],
    [/INSERT INTO sigd_tra\.asiento_registro/, { rows: [{ id_asiento: ID_PERSONA }] }],
    [/FROM sigd_auth\.cuenta_usuario cu/, { rows: [{ nombre: 'Operador real', area_id: null }] }],
    [/INSERT INTO sigd_tra\.cargo_fisico/, { rows: [] }],
  ];
}

function datosValidos() {
  return {
    dniSolicitante: '74561238',
    datosRemitente: 'Juan Pérez López',
    asunto: 'Solicitud de certificado de estudios',
    foliosTotales: 5,
    correo: 'Juan.Perez@Correo.com',
    idTipoTramiteTupa: TUPA_UUID,
    idOperadorVentanilla: ID_PERSONA,
  };
}

function insert(llamadas: Llamada[], tabla: string): Llamada {
  const encontrado = llamadas.find((llamada) => llamada.sql.includes(`INSERT INTO ${tabla}`));
  if (!encontrado) throw new Error(`No se ejecutó ningún INSERT sobre ${tabla}.`);
  return encontrado;
}

describe('Módulo TramiCore - Ventanilla Presencial y Ticket', () => {
  it('escribe las cabeceras, el trámite y el asiento presencial con el mismo UUID', async () => {
    const { pool, llamadas } = crearPoolGrabador(rutasFelices());
    const servicio = new VentanillaPresencialService(pool as never, async () => []);

    const resultado = await servicio.registrarExpedienteVentanilla(datosValidos());

    expect(resultado.cut).toBe(CUT);
    expect(resultado.cut).toMatch(/^EXP-\d{4}-\d{6}$/);
    expect(resultado.expedienteId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const busquedaPersona = llamadas.find(({ sql }) => sql.includes('FROM sigd_auth.persona p'));
    expect(busquedaPersona?.sql).toContain('JOIN sigd_auth.persona_natural');
    expect(busquedaPersona?.sql).toContain("p.tipo = 'NATURAL'");
    expect(busquedaPersona?.sql).toContain('p.id_documento = $1');
    expect(busquedaPersona?.sql).not.toMatch(/ORDER BY|LIMIT 1|\bestado\b/);
    expect(busquedaPersona?.params).toEqual(['74561238']);
    const busquedaTupa = llamadas.find(({ sql }) => sql.includes('FROM sigd_doc.tipo_tramite_tupa'));
    expect(busquedaTupa?.sql).toContain('tipo_tramite_id = $1::uuid');
    expect(busquedaTupa?.sql).toContain('SELECT vigente');

    const expediente = insert(llamadas, 'sigd_tra.expediente');
    for (const columna of [
      'expediente_id',
      'codigo_expediente',
      'numero',
      'dni_solicitante',
      'tipo_documental_id',
      'solicitante_id',
      'tipo_tramite_id',
      'nombre_solicitante',
      'correo_notificacion',
      'total_folios',
      'fecha_envio_real',
      'fecha_radicacion',
      'fuera_de_horario',
    ]) {
      expect(expediente.sql, `falta la columna ${columna}`).toContain(columna);
    }
    expect(expediente.params).toEqual([
      resultado.expedienteId, CUT, '74561238', ID_TIPO_DOCUMENTAL,
      ID_PERSONA, TUPA_UUID, 'Juan Pérez López', 'juan.perez@correo.com', 5,
      expect.any(Date),
      expect.any(Date),
      expect.any(Boolean),
      null,
    ]);
    const documental = insert(llamadas, 'sigd_doc.expediente');
    const tramite = insert(llamadas, 'sigd_tra.tramite');
    const asiento = insert(llamadas, 'sigd_tra.asiento_registro');
    expect(documental.params).toEqual([
      resultado.expedienteId, TUPA_UUID, CUT, 'Solicitud de certificado de estudios', ID_PERSONA, null,
    ]);
    expect(tramite.params).toEqual([resultado.expedienteId, 'Solicitud de certificado de estudios']);
    expect(asiento.sql).toContain("'MESA_PRESENCIAL'");
    expect(asiento.params).toEqual([
      resultado.expedienteId, expect.any(Date), 'Solicitud de certificado de estudios', ID_PERSONA,
    ]);
  });

  it('no inventa un documento adjunto ni omite el TUPA para eludir el trigger', async () => {
    const { pool, llamadas } = crearPoolGrabador(rutasFelices());
    const servicio = new VentanillaPresencialService(pool as never, async () => []);

    await servicio.registrarExpedienteVentanilla(datosValidos());

    expect(llamadas.some(({ sql }) => /INSERT INTO .*documento_adjunto/.test(sql))).toBe(false);
    expect(insert(llamadas, 'sigd_tra.expediente').params[5]).toBe(TUPA_UUID);
    for (const { sql } of llamadas) {
      expect(sql).not.toMatch(/\b(?:cut|id_persona|id_tipo_tramite_tupa|canal_recepcion|estado_tramite|fecha_radicacion_legal)\s*,/);
      expect(sql).not.toContain('sigd_tra.documento_adjunto');
    }
  });

  it('envuelve la escritura en una transacción (BEGIN ... COMMIT)', async () => {
    const { pool, query } = crearPoolGrabador(rutasFelices());
    const servicio = new VentanillaPresencialService(pool as never, async () => []);

    await servicio.registrarExpedienteVentanilla(datosValidos());

    const sentencias = query.mock.calls.map(([sql]) => String(sql).trim());
    expect(sentencias).toContain('BEGIN');
    expect(sentencias).toContain('COMMIT');
    expect(sentencias).not.toContain('ROLLBACK');
  });

  it('hace ROLLBACK si el administrado no está en el padrón', async () => {
    const rutas: Ruta[] = rutasFelices();
    rutas[0] = [/FROM sigd_auth\.persona p/, { rows: [] }];
    const { pool, query, llamadas } = crearPoolGrabador(rutas);
    const servicio = new VentanillaPresencialService(pool as never, async () => []);

    await expect(servicio.registrarExpedienteVentanilla(datosValidos())).rejects.toThrow();

    const sentencias = query.mock.calls.map(([sql]) => String(sql).trim());
    expect(sentencias).toContain('ROLLBACK');
    expect(sentencias).not.toContain('COMMIT');
    expect(llamadas.some((llamada) => llamada.sql.includes('INSERT INTO sigd_tra.expediente'))).toBe(false);
  });

  it.each([
    ['inexistente', []],
    ['no vigente', [{ vigente: false }]],
  ])('hace ROLLBACK si el TUPA está %s', async (_estado, rows) => {
    const rutas = rutasFelices();
    rutas[1] = [/FROM sigd_doc\.tipo_tramite_tupa/, { rows }];
    const { pool, llamadas } = crearPoolGrabador(rutas);
    const servicio = new VentanillaPresencialService(pool as never, async () => []);
    await expect(servicio.registrarExpedienteVentanilla(datosValidos())).rejects.toThrow();
    expect(llamadas.some(({ sql }) => sql.trim() === 'ROLLBACK')).toBe(true);
    expect(llamadas.some(({ sql }) => sql.includes('fn_generar_cut'))).toBe(false);
  });

  it('revierte las cabeceras si el trigger documental rechaza el COMMIT', async () => {
    const { pool, llamadas } = crearPoolGrabador(rutasFelices(), true);
    const servicio = new VentanillaPresencialService(pool as never, async () => []);
    await expect(servicio.registrarExpedienteVentanilla(datosValidos()))
      .rejects.toThrow('La radicacion virtual exige un adjunto confirmado');
    expect(llamadas.some(({ sql }) => sql.trim() === 'COMMIT')).toBe(true);
    expect(llamadas.at(-1)?.sql).toBe('ROLLBACK');
  });

  it('acepta el UUID TUPA semilla y rechaza UUID nulo o malformado', () => {
    const { idOperadorVentanilla: _interno, ...datosHttp } = datosValidos();
    expect(ventanillaPresencialSchema.safeParse({
      ...datosHttp, idTipoTramiteTupa: '00000000-0000-0000-0000-000000000001',
    }).success).toBe(true);
    for (const idTipoTramiteTupa of ['00000000-0000-0000-0000-000000000000', 'invalido']) {
      expect(ventanillaPresencialSchema.safeParse({ ...datosHttp, idTipoTramiteTupa }).success).toBe(false);
    }
  });

  it('recupera el hash original solo mediante un asiento presencial vigente', async () => {
    const fechaEnvio = new Date('2026-09-23T10:30:00.000Z');
    const contenido = JSON.stringify({ cut: CUT, dni: '74561238', folios: 5, fechaRecepcion: fechaEnvio.toISOString() });
    const hashOriginal = createHash('sha256').update(contenido).digest('hex');
    const query = vi.fn(async (_sql: string, _params: unknown[] = []) => ({ rows: [{
      contenido, hash_sha256: hashOriginal, ticket_texto: `Ticket ${hashOriginal}`,
    }] }));
    const respuesta = await consultarCargoFisico({ query } as never, CUT);

    expect(respuesta.hashSha256).toBe(hashOriginal);
    expect(respuesta.ticketTermicoTexto).toContain(hashOriginal);
    const sql = query.mock.calls[0]?.[0] as string;
    expect(sql).toContain("a.canal_ingreso = 'MESA_PRESENCIAL'");
    expect(sql).toContain('a.anulado = FALSE');
    expect(sql).toContain("e.estado <> 'ANULADO'");
    expect(sql).toContain('c.hash_sha256');
  });

  it('rechaza un DNI con formato inválido sin abrir transacción', async () => {
    const { pool, query } = crearPoolGrabador(rutasFelices());
    const servicio = new VentanillaPresencialService(pool as never, async () => []);

    await expect(
      servicio.registrarExpedienteVentanilla({ ...datosValidos(), dniSolicitante: '123' }),
    ).rejects.toThrow();

    expect(query).not.toHaveBeenCalled();
  });

  it('Debe generar el ticket térmico cumpliendo el Criterio de Aceptación (Hash SHA-256)', () => {
    const datosTicket = {
      cut: CUT,
      timestamp: new Date(),
      folios: 5,
      hashSha256: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6',
      qrUrlSeguimiento: 'https://sigd.iestp-suiza.edu.pe/api/v1/tramites/consulta-publica/EXP-2026-000042',
    };

    const ticketStr = TicketTermicoUtil.generarTicketVentanilla(datosTicket);

    expect(ticketStr).toContain(CUT);
    expect(ticketStr).toContain('NRO. FOLIOS: 5');
    expect(ticketStr).toContain('a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6');
  });
});
