import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { AppError } from '../../shared/domain/errors/index.js';
import { Argon2Service } from './argon2.service.js';
import type { PasswordResetSmsSender } from './password-reset.sms.js';

const CODIGO_TTL_MS = 10 * 60 * 1000;
const SOLICITUD_INTERVALO_SEGUNDOS = 60;
const MAX_INTENTOS_CODIGO = 5;

interface CuentaRecuperable {
  id_usuario: string;
  telefono: string | null;
}

interface CuentaBloqueada {
  activo: boolean;
  telefono: string | null;
}

interface CodigoRecuperacion {
  token_hash: string;
  intentos_fallidos: number;
}

interface UsuarioRecuperable {
  id_usuario: string;
}

function hashCodigo(secret: string, idUsuario: string, codigo: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${idUsuario}:${codigo}`)
    .digest('hex');
}

function codigoAleatorio(): string {
  return crypto.randomInt(100_000, 1_000_000).toString();
}

export function normalizarTelefonoPeru(telefono: string): string | null {
  const digitos = telefono.replace(/\D/g, '');
  if (/^9\d{8}$/.test(digitos)) return `+51${digitos}`;
  if (/^519\d{8}$/.test(digitos)) return `+${digitos}`;
  if (/^00519\d{8}$/.test(digitos)) return `+${digitos.slice(2)}`;
  return null;
}

export class PasswordResetService {
  constructor(
    private readonly pool: Pool,
    private readonly smsSender: PasswordResetSmsSender | null,
    private readonly codeSecret: string | null,
  ) {}

  async solicitarRestablecimiento(identificador: string): Promise<void> {
    const { smsSender, codeSecret } = this.exigirConfiguracion();

    const resultado = await this.pool.query<CuentaRecuperable>(
      `SELECT c.id_usuario,
              COALESCE(NULLIF(btrim(pn.telefono), ''), NULLIF(btrim(perfil.telefono), '')) AS telefono
         FROM sigd_auth.cuenta_usuario c
         JOIN sigd_auth.persona p ON p.id_persona = c.id_persona
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
         LEFT JOIN sigd_auth.perfil_usuario perfil ON perfil.id_usuario = c.id_usuario
        WHERE c.activo = TRUE
          AND (
            lower(c.usuario) = lower($1)
            OR lower(c.correo) = lower($1)
            OR (p.tipo = 'NATURAL' AND p.id_documento = $1)
          )
        LIMIT 1`,
      [identificador.trim()],
    );
    const cuenta = resultado.rows[0];
    if (!cuenta || !cuenta.telefono || !normalizarTelefonoPeru(cuenta.telefono)) return;

    const cliente = await this.pool.connect();
    let transaccionAbierta = false;
    let telefono = cuenta.telefono;
    let codigo = '';
    let codigoHash = '';

    try {
      await cliente.query('BEGIN');
      transaccionAbierta = true;

      const cuentaBloqueada = await cliente.query<CuentaBloqueada>(
        `SELECT c.activo,
                COALESCE(NULLIF(btrim(pn.telefono), ''), NULLIF(btrim(perfil.telefono), '')) AS telefono
           FROM sigd_auth.cuenta_usuario c
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
           LEFT JOIN sigd_auth.perfil_usuario perfil ON perfil.id_usuario = c.id_usuario
          WHERE c.id_usuario = $1
          FOR UPDATE OF c`,
        [cuenta.id_usuario],
      );
      const usuarioBloqueado = cuentaBloqueada.rows[0];
      if (!usuarioBloqueado?.activo || !usuarioBloqueado.telefono) {
        await cliente.query('COMMIT');
        transaccionAbierta = false;
        return;
      }

      const telefonoNormalizado = normalizarTelefonoPeru(usuarioBloqueado.telefono);
      if (!telefonoNormalizado) {
        await cliente.query('COMMIT');
        transaccionAbierta = false;
        return;
      }
      telefono = telefonoNormalizado;

      const reciente = await cliente.query(
        `SELECT 1
           FROM sigd_auth.recuperacion_password
          WHERE id_usuario = $1
            AND creado_en > now() - ($2 * interval '1 second')
          LIMIT 1`,
        [cuenta.id_usuario, SOLICITUD_INTERVALO_SEGUNDOS],
      );
      if (reciente.rowCount) {
        await cliente.query('COMMIT');
        transaccionAbierta = false;
        return;
      }

      codigo = codigoAleatorio();
      codigoHash = hashCodigo(codeSecret, cuenta.id_usuario, codigo);
      await cliente.query(
        `UPDATE sigd_auth.recuperacion_password
            SET usado_en = now()
          WHERE id_usuario = $1 AND usado_en IS NULL`,
        [cuenta.id_usuario],
      );
      await cliente.query(
        `INSERT INTO sigd_auth.recuperacion_password
           (token_hash, id_usuario, expira_en, intentos_fallidos)
         VALUES ($1, $2, now() + ($3 * interval '1 millisecond'), 0)`,
        [codigoHash, cuenta.id_usuario, CODIGO_TTL_MS],
      );
      await cliente.query(
        `DELETE FROM sigd_auth.recuperacion_password
          WHERE expira_en < now() - interval '1 day'`,
      );

      await cliente.query('COMMIT');
      transaccionAbierta = false;
    } catch (error) {
      if (transaccionAbierta) await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }

    try {
      await smsSender.send(
        telefono,
        `Tu código para restablecer la contraseña del SIGD es ${codigo}. Vence en 10 minutos. No lo compartas.`,
      );
    } catch (error) {
      try {
        await this.pool.query(
          `UPDATE sigd_auth.recuperacion_password
              SET usado_en = now()
            WHERE token_hash = $1 AND usado_en IS NULL`,
          [codigoHash],
        );
      } catch (invalidacionError) {
        console.error('[AUTH] No se pudo invalidar un código SMS no enviado.', invalidacionError);
      }
      console.error('[AUTH] No se pudo enviar el SMS de recuperación.', {
        reason: error instanceof Error ? error.message : 'UNKNOWN',
      });
    }
  }

  async confirmarRestablecimiento(
    identificador: string,
    codigo: string,
    passwordNueva: string,
  ): Promise<void> {
    const { codeSecret } = this.exigirConfiguracion();
    if (!/^\d{6}$/.test(codigo)) throw this.codigoInvalido();

    const resultado = await this.pool.query<UsuarioRecuperable>(
      `SELECT c.id_usuario
         FROM sigd_auth.cuenta_usuario c
         JOIN sigd_auth.persona p ON p.id_persona = c.id_persona
        WHERE c.activo = TRUE
          AND (
            lower(c.usuario) = lower($1)
            OR lower(c.correo) = lower($1)
            OR (p.tipo = 'NATURAL' AND p.id_documento = $1)
          )
        LIMIT 1`,
      [identificador.trim()],
    );
    const idUsuario = resultado.rows[0]?.id_usuario;
    if (!idUsuario) throw this.codigoInvalido();

    const cliente = await this.pool.connect();
    let transaccionAbierta = false;
    let codigoIncorrecto = false;

    try {
      await cliente.query('BEGIN');
      transaccionAbierta = true;

      const cuenta = await cliente.query(
        `SELECT id_usuario
           FROM sigd_auth.cuenta_usuario
          WHERE id_usuario = $1 AND activo = TRUE
          FOR UPDATE`,
        [idUsuario],
      );
      if (!cuenta.rowCount) throw this.codigoInvalido();

      const codigoActivo = await cliente.query<CodigoRecuperacion>(
        `SELECT token_hash, intentos_fallidos
           FROM sigd_auth.recuperacion_password
          WHERE id_usuario = $1
            AND usado_en IS NULL
            AND expira_en > now()
            AND intentos_fallidos < $2
          ORDER BY creado_en DESC
          LIMIT 1
          FOR UPDATE`,
        [idUsuario, MAX_INTENTOS_CODIGO],
      );
      const registroCodigo = codigoActivo.rows[0];
      if (!registroCodigo) throw this.codigoInvalido();

      const esperado = hashCodigo(codeSecret, idUsuario, codigo);
      const almacenado = Buffer.from(registroCodigo.token_hash.trim(), 'hex');
      const recibido = Buffer.from(esperado, 'hex');
      const valido =
        almacenado.length === recibido.length && crypto.timingSafeEqual(almacenado, recibido);

      if (!valido) {
        const intentos = registroCodigo.intentos_fallidos + 1;
        await cliente.query(
          `UPDATE sigd_auth.recuperacion_password
              SET intentos_fallidos = $2,
                  usado_en = CASE WHEN $2 >= $3 THEN now() ELSE usado_en END
            WHERE token_hash = $1 AND id_usuario = $4`,
          [registroCodigo.token_hash, intentos, MAX_INTENTOS_CODIGO, idUsuario],
        );
        await cliente.query('COMMIT');
        transaccionAbierta = false;
        codigoIncorrecto = true;
      } else {
        const passwordHash = await Argon2Service.hash(passwordNueva);
        await cliente.query(
          `UPDATE sigd_auth.cuenta_usuario
              SET password_hash = $2, debe_cambiar_password = FALSE
            WHERE id_usuario = $1`,
          [idUsuario, passwordHash],
        );
        await cliente.query(
          `UPDATE sigd_auth.recuperacion_password
              SET usado_en = now()
            WHERE id_usuario = $1 AND usado_en IS NULL`,
          [idUsuario],
        );
        await cliente.query(
          `UPDATE sigd_auth.sesion_usuario
              SET revocado_en = now()
            WHERE id_usuario = $1 AND revocado_en IS NULL`,
          [idUsuario],
        );
        await cliente.query('COMMIT');
        transaccionAbierta = false;
      }
    } catch (error) {
      if (transaccionAbierta) await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }

    if (codigoIncorrecto) throw this.codigoInvalido();
  }

  private exigirConfiguracion(): {
    smsSender: PasswordResetSmsSender;
    codeSecret: string;
  } {
    const smsSender = this.smsSender;
    const codeSecret = this.codeSecret;
    if (!smsSender || !codeSecret || codeSecret.length < 32) {
      throw new AppError({
        status: 503,
        code: 'PASSWORD_RESET_UNAVAILABLE',
        message: 'La recuperación por SMS no está configurada.',
      });
    }
    return { smsSender, codeSecret };
  }

  private codigoInvalido(): AppError {
    return new AppError({
      status: 400,
      code: 'INVALID_OR_EXPIRED_PASSWORD_RESET_CODE',
      message: 'El código no es válido o ya venció. Solicita uno nuevo.',
    });
  }
}
