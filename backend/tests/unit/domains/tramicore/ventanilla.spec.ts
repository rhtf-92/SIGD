import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { VentanillaPresencialService } from '../../../../src/domains/tramicore/ventanillaPresencial.service.js';
import { TicketTermicoUtil } from '../../../../src/domains/tramicore/ticketTermico.util.js';
import { ventanillaPresencialSchema } from '../../../../src/domains/tramicore/tramites.schemas.js';

const OPERADOR_ID = '00000000-0000-0000-0003-000000000007';

interface LlamadaSql {
  sql: string;
  params: unknown[];
}

interface OpcionesMock {
  cut?: string;
  falloEn?: string;
  personaExistente?: boolean;
}

function crearMock(opciones: OpcionesMock = {}) {
  const llamadas: LlamadaSql[] = [];
  const cut = opciones.cut ?? 'EXP-2026-000123';

  const responder = async (sql: string, params: unknown[] = []) => {
    llamadas.push({ sql, params });
    if (opciones.falloEn && sql.includes(opciones.falloEn)) {
      throw new Error(`fallo simulado en ${opciones.falloEn}`);
    }
    if (sql.includes('generar_cut_expediente')) return { rows: [{ cut }] };
    if (sql.includes('FROM sigd_auth.persona p')) {
      return { rows: opciones.personaExistente ? [{ id_persona: 'persona-existente' }] : [] };
    }
    if (sql.includes('INSERT INTO sigd_auth.persona (')) return { rows: [{ id_persona: 'persona-nueva' }] };
    if (sql.includes('INSERT INTO sigd_tra.expediente')) return { rows: [{ expediente_id: 'exp-uuid-1' }] };
    if (sql.includes('FROM sigd_doc.tipo_tramite_tupa')) {
      return { rows: [{ tipo_tramite_id: '00000000-0000-0000-0001-000000000001', codigo: 'TUPA-01' }] };
    }
    if (sql.includes('FROM sigd_auth.cuenta_usuario')) return { rows: [{ nombre: 'Rosa Quispe Ramos' }] };
    return { rows: [] };
  };

  const cliente = {
    query: vi.fn(responder),
    release: vi.fn(),
  } as unknown as PoolClient;

  const pool = {
    connect: vi.fn(async () => cliente),
    query: vi.fn(responder),
  } as unknown as Pool;

  const buscar = (fragmento: string) => llamadas.find((l) => l.sql.includes(fragmento));
  return { pool, cliente, llamadas, buscar };
}

const sinFeriados = async () => [] as string[];
// Lunes 5 de octubre de 2026, 10:00 hora de Lima.
const relojEnHorario = () => new Date('2026-10-05T10:00:00-05:00');

const DATOS_BASE = {
  tipoDocumentoIdentidad: 'DNI' as const,
  numeroDocumento: '45872315',
  datosRemitente: 'Carlos Benítez Flores',
  correo: 'carlos@correo.pe',
  telefono: '987654321',
  asunto: 'Solicitud de certificado de estudios',
  tipoDocumentoPresentado: 'SOLICITUD',
  foliosTotales: 5,
};

describe('Ventanilla Presencial — servicio', () => {
  it('registra con DNI, guarda la recepción física y devuelve el operador en el cargo', async () => {
    const { pool, buscar, llamadas, cliente } = crearMock();
    const servicio = new VentanillaPresencialService(pool, sinFeriados, relojEnHorario);

    const r = await servicio.registrarExpedienteVentanilla(DATOS_BASE, {
      operador: { idUsuario: OPERADOR_ID, nombre: 'Rosa Quispe Ramos' },
    });

    expect(r.cut).toBe('EXP-2026-000123');
    expect(r.diferidoPorCorte).toBe(false);
    expect(r.mensajeLegal).toBeNull();
    expect(r.cargo.numeroDocumento).toBe('45872315');
    expect(r.cargo.operador).toEqual({ id: OPERADOR_ID, nombre: 'Rosa Quispe Ramos' });

    const expediente = buscar('INSERT INTO sigd_tra.expediente');
    expect(expediente?.params[1]).toBe('45872315'); // dni_solicitante

    const recepcion = buscar('INSERT INTO sigd_tra.recepcion_ventanilla');
    expect(recepcion).toBeDefined();
    expect(recepcion?.params).toEqual(
      expect.arrayContaining(['NATURAL', 'DNI', '45872315', 'carlos@correo.pe', '987654321', 5, OPERADOR_ID]),
    );

    const natural = buscar('INSERT INTO sigd_auth.persona_natural');
    expect(natural?.params).toEqual(['persona-nueva', 'Carlos Benítez Flores', 'carlos@correo.pe', '987654321']);

    expect(llamadas.some((l) => l.sql === 'COMMIT')).toBe(true);
    expect(cliente.release).toHaveBeenCalled();
  });

  it('registra persona jurídica con RUC 20 sin poner el RUC en dni_solicitante', async () => {
    const { pool, buscar } = crearMock();
    const servicio = new VentanillaPresencialService(pool, sinFeriados, relojEnHorario);

    const r = await servicio.registrarExpedienteVentanilla({
      ...DATOS_BASE,
      tipoDocumentoIdentidad: 'RUC',
      numeroDocumento: '20393939391',
      datosRemitente: 'Constructora Ucayali S.A.C.',
    });

    expect(r.cargo.tipoPersona).toBe('JURIDICA');
    expect(buscar('INSERT INTO sigd_auth.persona (')?.params).toEqual(['JURIDICA', '20393939391']);
    expect(buscar('INSERT INTO sigd_auth.persona_juridica')?.params).toEqual([
      'persona-nueva',
      'Constructora Ucayali S.A.C.',
    ]);
    expect(buscar('INSERT INTO sigd_auth.persona_natural')).toBeUndefined();
    expect(buscar('INSERT INTO sigd_tra.expediente')?.params[1]).toBeNull();
  });

  it('ya no reemplaza documentos no-DNI por un DNI ficticio', async () => {
    const { pool, llamadas } = crearMock();
    const servicio = new VentanillaPresencialService(pool, sinFeriados, relojEnHorario);

    await servicio.registrarExpedienteVentanilla({
      ...DATOS_BASE,
      tipoDocumentoIdentidad: 'CE',
      numeroDocumento: '001234567',
    });

    const todos = JSON.stringify(llamadas.map((l) => l.params));
    expect(todos).not.toContain('74561238');
    expect(todos).toContain('001234567');
  });

  it('si falla el vínculo TUPA, vuelve al SAVEPOINT y completa la radicación', async () => {
    const { pool, llamadas, buscar } = crearMock({ falloEn: 'INSERT INTO sigd_doc.expediente' });
    const servicio = new VentanillaPresencialService(pool, sinFeriados, relojEnHorario);

    const r = await servicio.registrarExpedienteVentanilla({ ...DATOS_BASE, codigoTupa: 'TUPA-01' });

    const sqls = llamadas.map((l) => l.sql);
    expect(sqls).toContain('SAVEPOINT sp_vinculo_tupa');
    expect(sqls).toContain('ROLLBACK TO SAVEPOINT sp_vinculo_tupa');
    expect(sqls).toContain('COMMIT');
    expect(sqls).not.toContain('ROLLBACK');
    expect(buscar('INSERT INTO sigd_tra.asiento_registro')).toBeDefined();
    expect(r.cut).toBe('EXP-2026-000123');
  });

  it('aplica el corte de 16:30 (Art. 138 LPAG): viernes 17:00 surte efectos el lunes 08:00', async () => {
    const { pool, buscar } = crearMock();
    const viernesTarde = () => new Date('2026-10-09T17:00:00-05:00');
    const servicio = new VentanillaPresencialService(pool, sinFeriados, viernesTarde);

    const r = await servicio.registrarExpedienteVentanilla(DATOS_BASE);

    expect(r.diferidoPorCorte).toBe(true);
    expect(r.fechaEfectoLegal).toBe(new Date('2026-10-12T08:00:00-05:00').toISOString());
    expect(r.mensajeLegal).toContain('2026-10-12');
    expect(r.ticketImpresion).toContain('ART. 138 LPAG');
    expect(buscar('INSERT INTO sigd_tra.recepcion_ventanilla')?.params).toContain(true);
  });

  it('respeta feriados al proyectar el día hábil siguiente', async () => {
    const { pool } = crearMock();
    const feriados = async () => ['2026-10-08'];
    const miercolesNoche = () => new Date('2026-10-07T18:00:00-05:00');
    const servicio = new VentanillaPresencialService(pool, feriados, miercolesNoche);

    const r = await servicio.registrarExpedienteVentanilla(DATOS_BASE);
    expect(r.fechaEfectoLegal).toBe(new Date('2026-10-09T08:00:00-05:00').toISOString());
  });

  it('hace ROLLBACK y libera la conexión si falla el Libro General', async () => {
    const { pool, llamadas, cliente } = crearMock({ falloEn: 'INSERT INTO sigd_tra.asiento_registro' });
    const servicio = new VentanillaPresencialService(pool, sinFeriados, relojEnHorario);

    await expect(servicio.registrarExpedienteVentanilla(DATOS_BASE)).rejects.toThrow('fallo simulado');
    expect(llamadas.map((l) => l.sql)).toContain('ROLLBACK');
    expect(llamadas.map((l) => l.sql)).not.toContain('COMMIT');
    expect(cliente.release).toHaveBeenCalled();
  });

  it('rechaza documentos con formato inválido antes de abrir la transacción', async () => {
    const { pool } = crearMock();
    const servicio = new VentanillaPresencialService(pool, sinFeriados, relojEnHorario);

    await expect(
      servicio.registrarExpedienteVentanilla({ ...DATOS_BASE, numeroDocumento: '1234' }),
    ).rejects.toMatchObject({ status: 400 });
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('Ventanilla Presencial — validación de entrada (Zod)', () => {
  const base = {
    datosRemitente: 'Carlos Benítez Flores',
    asunto: 'Solicitud de certificado',
    foliosTotales: 2,
  };

  it('mantiene compatibilidad con clientes que solo envían dniSolicitante', () => {
    const r = ventanillaPresencialSchema.safeParse({ ...base, dniSolicitante: '45872315' });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.tipoDocumentoIdentidad).toBe('DNI');
      expect(r.data.numeroDocumento).toBe('45872315');
      expect(r.data.tipoPersona).toBe('NATURAL');
    }
  });

  it('valida RUC (11 dígitos, prefijo 10/15/17/20) e infiere el tipo de persona', () => {
    const ruc20 = ventanillaPresencialSchema.safeParse({
      ...base,
      tipoDocumentoIdentidad: 'RUC',
      numeroDocumento: '20393939391',
    });
    expect(ruc20.success && ruc20.data.tipoPersona).toBe('JURIDICA');

    const ruc10 = ventanillaPresencialSchema.safeParse({
      ...base,
      tipoDocumentoIdentidad: 'RUC',
      numeroDocumento: '10458723151',
    });
    expect(ruc10.success && ruc10.data.tipoPersona).toBe('NATURAL');

    for (const malo of ['30393939391', '2039393939', '2039393939A']) {
      expect(
        ventanillaPresencialSchema.safeParse({ ...base, tipoDocumentoIdentidad: 'RUC', numeroDocumento: malo }).success,
      ).toBe(false);
    }
  });

  it('rechaza persona jurídica identificada con DNI', () => {
    const r = ventanillaPresencialSchema.safeParse({
      ...base,
      tipoPersona: 'JURIDICA',
      tipoDocumentoIdentidad: 'DNI',
      numeroDocumento: '45872315',
    });
    expect(r.success).toBe(false);
  });

  it('exige confirmar la recepción con observaciones si faltan requisitos TUPA', () => {
    const datos = {
      ...base,
      numeroDocumento: '45872315',
      requisitosVerificados: ['Solicitud FUT'],
      requisitosTotales: 3,
    };
    expect(ventanillaPresencialSchema.safeParse(datos).success).toBe(false);

    const conObs = ventanillaPresencialSchema.safeParse({ ...datos, recibirConObservaciones: true });
    expect(conObs.success).toBe(true);
    if (conObs.success) expect(conObs.data.conObservaciones).toBe(true);
  });

  it('valida correo y teléfono', () => {
    expect(
      ventanillaPresencialSchema.safeParse({ ...base, numeroDocumento: '45872315', correo: 'no-es-correo' }).success,
    ).toBe(false);
    expect(
      ventanillaPresencialSchema.safeParse({ ...base, numeroDocumento: '45872315', telefono: '12' }).success,
    ).toBe(false);
    expect(
      ventanillaPresencialSchema.safeParse({ ...base, numeroDocumento: '45872315', telefono: '987654321' }).success,
    ).toBe(true);
  });
});

describe('Ventanilla Presencial — endpoint HTTP', () => {
  const payload = {
    tipoDocumentoIdentidad: 'DNI',
    numeroDocumento: '45872315',
    datosRemitente: 'Carlos Benítez Flores',
    asunto: 'Solicitud de certificado de estudios',
    foliosTotales: 3,
  };

  it('responde 401 sin token', async () => {
    const { pool } = crearMock();
    const res = await request(construirApp(pool)).post('/api/v1/tramites/ventanilla-presencial').send(payload);
    expect(res.status).toBe(401);
  });

  it('responde 403 si el usuario no es de Mesa de Partes', async () => {
    const { pool } = crearMock();
    const token = firmarTokenAcceso({ sub: OPERADOR_ID, roles: ['DOCENTE'] });
    const res = await request(construirApp(pool))
      .post('/api/v1/tramites/ventanilla-presencial')
      .set('Authorization', `Bearer ${token}`)
      .send(payload);
    expect(res.status).toBe(403);
  });

  it('registra con el operador autenticado y su nombre real', async () => {
    const { pool, buscar } = crearMock();
    const token = firmarTokenAcceso({ sub: OPERADOR_ID, roles: ['MESA_PARTES'] });
    const res = await request(construirApp(pool))
      .post('/api/v1/tramites/ventanilla-presencial')
      .set('Authorization', `Bearer ${token}`)
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.cargo.operador).toEqual({ id: OPERADOR_ID, nombre: 'Rosa Quispe Ramos' });
    expect(buscar('INSERT INTO sigd_tra.recepcion_ventanilla')?.params).toContain(OPERADOR_ID);
  });

  it('responde 400 con RUC inválido', async () => {
    const { pool } = crearMock();
    const token = firmarTokenAcceso({ sub: OPERADOR_ID, roles: ['MESA_PARTES'] });
    const res = await request(construirApp(pool))
      .post('/api/v1/tramites/ventanilla-presencial')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...payload, tipoDocumentoIdentidad: 'RUC', numeroDocumento: '123' });
    expect(res.status).toBe(400);
  });
});

describe('Ticket térmico', () => {
  it('incluye CUT, folios, hash, remitente, documento y operador', () => {
    const ticket = TicketTermicoUtil.generarTicketVentanilla({
      cut: 'EXP-2026-009999',
      timestamp: new Date('2026-10-05T15:00:00Z'),
      folios: 5,
      hashSha256: 'a'.repeat(64),
      qrUrlSeguimiento: 'https://sigd.iestp-suiza.edu.pe/consulta/EXP-2026-009999',
      remitente: 'Juan Pérez',
      documentoIdentidad: 'DNI 45872315',
      operador: 'Rosa Quispe Ramos',
    });

    expect(ticket).toContain('EXP-2026-009999');
    expect(ticket).toContain('NRO. FOLIOS: 5');
    expect(ticket).toContain('a'.repeat(64));
    expect(ticket).toContain('REMITENTE: Juan Pérez');
    expect(ticket).toContain('DOC.: DNI 45872315');
    expect(ticket).toContain('Rosa Quispe Ramos');
    expect(ticket).not.toContain('ART. 138');
  });
});
