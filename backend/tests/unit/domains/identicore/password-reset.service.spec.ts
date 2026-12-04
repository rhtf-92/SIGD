import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PasswordResetService, normalizarTelefonoPeru } from '../../../../src/domains/identicore/password-reset.service.js';
import type { PasswordResetSmsSender } from '../../../../src/domains/identicore/password-reset.sms.js';

vi.mock('../../../../src/domains/identicore/argon2.service.js', () => ({
  Argon2Service: {
    hash: vi.fn().mockResolvedValue('$argon2id$test-hash'),
  },
}));

import { Argon2Service } from '../../../../src/domains/identicore/argon2.service.js';

const CUENTA_ID = '11111111-1111-1111-1111-111111111111';
const IDENTIFICADOR = 'persona@example.com';
const SECRETO = 's'.repeat(32);
const CODIGO = '123456';

function hashCodigo(codigo: string): string {
  return crypto
    .createHmac('sha256', SECRETO)
    .update(`${CUENTA_ID}:${codigo}`)
    .digest('hex');
}

function servicioConfigurado(pool: Pool): PasswordResetService {
  return new PasswordResetService(
    pool,
    { send: vi.fn().mockResolvedValue(undefined) },
    SECRETO,
  );
}

describe('PasswordResetService por SMS', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('guarda el HMAC del código y lo envía al celular peruano normalizado', async () => {
    let parametrosInsercion: unknown[] = [];
    const clientQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT c.activo')) {
        return { rows: [{ activo: true, telefono: '987 654 321' }], rowCount: 1 };
      }
      if (sql.includes('SELECT 1')) return { rows: [], rowCount: 0 };
      if (sql.includes('INSERT INTO sigd_auth.recuperacion_password')) {
        parametrosInsercion = params;
      }
      return { rows: [], rowCount: 1 };
    });
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [{ id_usuario: CUENTA_ID, telefono: '987 654 321' }],
        rowCount: 1,
      }),
      connect: vi.fn().mockResolvedValue(client),
    } as unknown as Pool;
    const smsSender: PasswordResetSmsSender = { send: vi.fn().mockResolvedValue(undefined) };
    const service = new PasswordResetService(pool, smsSender, SECRETO);

    await service.solicitarRestablecimiento(IDENTIFICADOR);

    const [recipient, message] = vi.mocked(smsSender.send).mock.calls[0]!;
    const codigoEnviado = message.match(/\b\d{6}\b/)?.[0];
    expect(recipient).toBe('+51987654321');
    expect(message).toContain('Vence en 10 minutos');
    expect(codigoEnviado).toBeTruthy();
    expect(parametrosInsercion[0]).toBe(hashCodigo(codigoEnviado!));
    expect(parametrosInsercion[0]).not.toBe(codigoEnviado);
    expect(parametrosInsercion[1]).toBe(CUENTA_ID);
  });

  it('no envía SMS ni revela si el identificador no tiene una cuenta o celular válido', async () => {
    const pool = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      connect: vi.fn(),
    } as unknown as Pool;
    const smsSender: PasswordResetSmsSender = { send: vi.fn() };
    const service = new PasswordResetService(pool, smsSender, SECRETO);

    await expect(service.solicitarRestablecimiento('no-existe')).resolves.toBeUndefined();
    expect(smsSender.send).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();

    vi.mocked(pool.query).mockResolvedValueOnce({
      rows: [{ id_usuario: CUENTA_ID, telefono: '5551234' }],
      rowCount: 1,
    } as never);
    await expect(service.solicitarRestablecimiento(IDENTIFICADOR)).resolves.toBeUndefined();
    expect(smsSender.send).not.toHaveBeenCalled();
  });

  it('aplica enfriamiento antes de enviar otro código', async () => {
    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT c.activo')) {
        return { rows: [{ activo: true, telefono: '987654321' }], rowCount: 1 };
      }
      if (sql.includes('SELECT 1')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [{ id_usuario: CUENTA_ID, telefono: '987654321' }],
        rowCount: 1,
      }),
      connect: vi.fn().mockResolvedValue(client),
    } as unknown as Pool;
    const smsSender: PasswordResetSmsSender = { send: vi.fn() };
    const service = new PasswordResetService(pool, smsSender, SECRETO);

    await service.solicitarRestablecimiento(IDENTIFICADOR);

    expect(smsSender.send).not.toHaveBeenCalled();
    expect(clientQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO sigd_auth.recuperacion_password'),
      expect.anything(),
    );
  });

  it('consume el código una vez, actualiza la contraseña y revoca sesiones', async () => {
    let codigoConsumido = false;
    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return { rows: [{ id_usuario: CUENTA_ID }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.recuperacion_password')) {
        return codigoConsumido
          ? { rows: [], rowCount: 0 }
          : { rows: [{ token_hash: hashCodigo(CODIGO), intentos_fallidos: 0 }], rowCount: 1 };
      }
      if (sql.includes('UPDATE sigd_auth.recuperacion_password')) codigoConsumido = true;
      return { rows: [], rowCount: 1 };
    });
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [{ id_usuario: CUENTA_ID }],
        rowCount: 1,
      }),
      connect: vi.fn().mockResolvedValue(client),
    } as unknown as Pool;
    const service = servicioConfigurado(pool);

    await service.confirmarRestablecimiento(IDENTIFICADOR, CODIGO, 'NuevaClave123');
    await expect(service.confirmarRestablecimiento(IDENTIFICADOR, CODIGO, 'OtraClave123'))
      .rejects.toMatchObject({ status: 400, code: 'INVALID_OR_EXPIRED_PASSWORD_RESET_CODE' });

    expect(Argon2Service.hash).toHaveBeenCalledWith('NuevaClave123');
    expect(Argon2Service.hash).toHaveBeenCalledTimes(1);
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('SET password_hash = $2, debe_cambiar_password = FALSE'),
      [CUENTA_ID, '$argon2id$test-hash'],
    );
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE sigd_auth.sesion_usuario'),
      [CUENTA_ID],
    );
    expect(clientQuery).toHaveBeenCalledWith('COMMIT');
  });

  it('cuenta los intentos incorrectos y bloquea el código después de cinco', async () => {
    let intentosFallidos = 0;
    let codigoBloqueado = false;
    const clientQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return { rows: [{ id_usuario: CUENTA_ID }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.recuperacion_password')) {
        return codigoBloqueado
          ? { rows: [], rowCount: 0 }
          : {
              rows: [{ token_hash: hashCodigo(CODIGO), intentos_fallidos: intentosFallidos }],
              rowCount: 1,
            };
      }
      if (sql.includes('SET intentos_fallidos = $2')) {
        intentosFallidos = Number(params[1]);
        codigoBloqueado = intentosFallidos >= 5;
      }
      return { rows: [], rowCount: 1 };
    });
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [{ id_usuario: CUENTA_ID }],
        rowCount: 1,
      }),
      connect: vi.fn().mockResolvedValue(client),
    } as unknown as Pool;
    const service = servicioConfigurado(pool);

    for (let intento = 0; intento < 5; intento += 1) {
      await expect(service.confirmarRestablecimiento(IDENTIFICADOR, '000000', 'NuevaClave123'))
        .rejects.toMatchObject({ status: 400, code: 'INVALID_OR_EXPIRED_PASSWORD_RESET_CODE' });
    }

    await expect(service.confirmarRestablecimiento(IDENTIFICADOR, CODIGO, 'NuevaClave123'))
      .rejects.toMatchObject({ status: 400, code: 'INVALID_OR_EXPIRED_PASSWORD_RESET_CODE' });
    expect(intentosFallidos).toBe(5);
    expect(Argon2Service.hash).not.toHaveBeenCalled();
  });

  it('rechaza códigos vencidos antes de calcular o cambiar la contraseña', async () => {
    const recoveryQuery = vi.fn(async (sql: string) => {
      expect(sql).toContain('expira_en > now()');
      expect(sql).toContain('intentos_fallidos < $2');
      return { rows: [], rowCount: 0 };
    });
    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return { rows: [{ id_usuario: CUENTA_ID }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.recuperacion_password')) return recoveryQuery(sql);
      return { rows: [], rowCount: 1 };
    });
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [{ id_usuario: CUENTA_ID }],
        rowCount: 1,
      }),
      connect: vi.fn().mockResolvedValue(client),
    } as unknown as Pool;
    const service = servicioConfigurado(pool);

    await expect(service.confirmarRestablecimiento(IDENTIFICADOR, CODIGO, 'NuevaClave123'))
      .rejects.toMatchObject({ status: 400, code: 'INVALID_OR_EXPIRED_PASSWORD_RESET_CODE' });
    expect(Argon2Service.hash).not.toHaveBeenCalled();
  });

  it('rechaza códigos mal formados antes de consultar la base', async () => {
    const pool = {
      query: vi.fn(),
      connect: vi.fn(),
    } as unknown as Pool;
    const service = servicioConfigurado(pool);

    await expect(service.confirmarRestablecimiento(IDENTIFICADOR, '123', 'NuevaClave123'))
      .rejects.toMatchObject({ status: 400, code: 'INVALID_OR_EXPIRED_PASSWORD_RESET_CODE' });
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe('normalizarTelefonoPeru', () => {
  it.each([
    ['987654321', '+51987654321'],
    ['+51 987 654 321', '+51987654321'],
    ['0051987654321', '+51987654321'],
    ['5551234', null],
  ])('normaliza %s a %s', (entrada, esperado) => {
    expect(normalizarTelefonoPeru(entrada)).toBe(esperado);
  });
});
