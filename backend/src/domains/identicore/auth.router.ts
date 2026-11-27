/**
 * Endpoints #1, #2, #3, #4 del catálogo REST — Autenticación Centralizada y Perfil
 * Responsables: B_SEGUNDO (Segundo), B_TAPULLIMA (Tania), B_JAIR (Jair)
 * Subdominio: IdentiCore / Auth (sigd_auth)
 *
 *   #1  POST /api/v1/auth/login    — Autenticación con verificación de hash y emisión de JWT dual
 *   #2  POST /api/v1/auth/logout   — Cierre de sesión y revocación de refresh token
 *   #3  POST /api/v1/auth/refresh  — Rotación de tokens con validación de vigencia
 *   #4  GET  /api/v1/auth/me       — Perfil y facultades institucionales del usuario autenticado
 *       GET  /api/v1/auth/perfil   — Alias de compatibilidad frontend
 *
 * Protección contra fuerza bruta: limitador por IP+usuario y por IP (429 + Retry-After).
 *
 * ALINEACIÓN DDL POSTGRESQL 18:
 * - sigd_auth.cuenta_usuario: usuario, correo (sin bloqueado_hasta).
 * - sigd_auth.persona_natural: nombre_completo.
 * - sigd_org.usuario_rol: rol_id, (vigente_hasta IS NULL OR vigente_hasta > now()).
 * - sigd_org.rol_sistema: rol_id.
 */

import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { firmarTokenAcceso, extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import { AppError, UnauthorizedError } from '../../shared/domain/errors/index.js';
import { normalizarRol } from '../../shared/domain/roles.js';
import { LimitadorIntentos } from '../../middleware/limitador-intentos.js';
import { Argon2Service } from './argon2.service.js';

const loginSchema = z.object({
  identificador: z.string().min(3).max(100),
  password: z.string().min(3).max(128),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(20),
});

const VENTANA_MS = 15 * 60 * 1000;
const BLOQUEO_MS = 15 * 60 * 1000;

async function verificarHashPassword(passwordPlana: string, hashAlmacenado: string): Promise<boolean> {
  return Argon2Service.verify(hashAlmacenado, passwordPlana);
}

const credencialesInvalidas = () =>
  new UnauthorizedError({
    detail: 'Credenciales inválidas. Verifique su usuario o contraseña institucional.',
  });

export function crearRouterAuth(pool: Pool): Router {
  const router = Router();

  // Un limitador por router (en tests cada app construida parte de cero)
  const limitePorUsuario = new LimitadorIntentos(5, VENTANA_MS, BLOQUEO_MS); // IP + usuario
  const limitePorIp = new LimitadorIntentos(20, VENTANA_MS, BLOQUEO_MS); // IP
  const limiteRefresh = new LimitadorIntentos(30, VENTANA_MS, BLOQUEO_MS); // IP

  /** Responde 429 con Retry-After si alguna clave está bloqueada. */
  function exigirNoBloqueado(
    res: Response,
    consultas: Array<[LimitadorIntentos, string]>,
  ): void {
    const espera = Math.max(0, ...consultas.map(([l, k]) => l.segundosRestantes(k)));
    if (espera > 0) {
      res.setHeader('Retry-After', String(espera));
      throw new AppError({
        status: 429,
        code: 'TOO_MANY_REQUESTS',
        message: 'Demasiados intentos.',
        detail: `Demasiados intentos fallidos. Espere ${Math.ceil(espera / 60)} minuto(s) e inténtelo de nuevo.`,
      });
    }
  }

  // #1 — POST /auth/login
  router.post('/auth/login', async (req: Request, res: Response) => {
    const datos = loginSchema.parse(req.body);
    const ip = req.ip ?? 'desconocida';
    const claveUsuario = `u:${ip}:${datos.identificador.trim().toLowerCase()}`;
    const claveIp = `ip:${ip}`;

    exigirNoBloqueado(res, [
      [limitePorUsuario, claveUsuario],
      [limitePorIp, claveIp],
    ]);

    const fallar = (): never => {
      limitePorUsuario.registrarFallo(claveUsuario);
      limitePorIp.registrarFallo(claveIp);
      console.warn(`[AUTH] Intento de login fallido ip=${ip} usuario=${datos.identificador.trim()}`);
      throw credencialesInvalidas();
    };

    const query = `
      SELECT c.id_usuario, c.id_persona, c.usuario, c.correo,
             c.password_hash, c.activo,
             COALESCE(pn.nombre_completo, pj.razon_social, c.usuario) AS nombre_completo,
             COALESCE(r.codigo, 'CIUDADANO') AS rol_codigo,
             p.area_id
        FROM sigd_auth.cuenta_usuario c
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
        LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = c.id_persona
        LEFT JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
        LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        LEFT JOIN sigd_auth.perfil_usuario p ON p.id_usuario = c.id_usuario
       WHERE (c.usuario = $1 OR c.correo = $1)
       LIMIT 1;
    `;

    const resultado = await pool.query(query, [datos.identificador.trim()]);
    const usuario = resultado.rows[0];

    if (!usuario) return fallar();

    // Primero la contraseña: no se revela el estado de una cuenta a quien no la conoce
    const passwordValida = await verificarHashPassword(datos.password, usuario.password_hash);
    if (!passwordValida) return fallar();

    if (!usuario.activo) {
      throw new AppError({
        status: 403,
        code: 'ACCOUNT_DISABLED',
        message: 'Cuenta deshabilitada.',
        detail: 'Su cuenta institucional se encuentra suspendida o deshabilitada.',
      });
    }

    limitePorUsuario.reiniciar(claveUsuario);

    const rol = normalizarRol(usuario.rol_codigo) ?? 'CIUDADANO';
    const accessToken = firmarTokenAcceso({
      sub: usuario.id_usuario,
      roles: [rol],
      expiraSegundos: 900, // 15 minutos
    });

    const refreshToken = crypto.randomBytes(32).toString('hex');
    const expiraEn = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 días

    try {
      await pool.query(
        `INSERT INTO sigd_auth.sesion_usuario (id_usuario, refresh_token, ip_origen, user_agent, expira_en)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (refresh_token) DO NOTHING;`,
        [usuario.id_usuario, refreshToken, req.ip ?? null, req.get('user-agent') ?? null, expiraEn],
      );
    } catch (error) {
      console.error('[AUTH] Error al persistir sesión de usuario en sigd_auth.sesion_usuario:', error);
      throw error;
    }

    res.status(200).json({
      accessToken,
      refreshToken,
      usuario: {
        id: usuario.id_usuario,
        nombreCompleto: usuario.nombre_completo,
        correo: usuario.correo ?? `${usuario.usuario}@iestp-suiza.edu.pe`,
        rol: rol,
        areaId: usuario.area_id ?? undefined,
      },
    });
  });

  // #2 — POST /auth/logout
  router.post('/auth/logout', async (req: Request, res: Response) => {
    const { refreshToken } = refreshSchema.parse(req.body);

    try {
      await pool.query(
        `UPDATE sigd_auth.sesion_usuario
            SET revocado_en = now()
          WHERE refresh_token = $1 AND revocado_en IS NULL;`,
        [refreshToken],
      );
    } catch (error) {
      console.error('[AUTH] Error al revocar sesión en sigd_auth.sesion_usuario:', error);
      throw error;
    }

    res.status(200).json({ ok: true, mensaje: 'Sesión cerrada correctamente' });
  });

  // #3 — POST /auth/refresh
  router.post('/auth/refresh', async (req: Request, res: Response) => {
    const { refreshToken } = refreshSchema.parse(req.body);
    const claveIp = `refresh:${req.ip ?? 'desconocida'}`;

    exigirNoBloqueado(res, [[limiteRefresh, claveIp]]);

    // Consumo atómico: solo una petición puede usar este refresh token
    const consumido = await pool.query(
      `UPDATE sigd_auth.sesion_usuario
          SET revocado_en = now()
        WHERE refresh_token = $1
          AND revocado_en IS NULL
          AND expira_en > now()
        RETURNING id_usuario;`,
      [refreshToken],
    );
    const sesion = consumido.rows[0];

    if (!sesion) {
      limiteRefresh.registrarFallo(claveIp);
      throw new UnauthorizedError({
        detail: 'El token de refresco es inválido o ha expirado. Inicie sesión nuevamente.',
      });
    }

    const rolFila = await pool.query(
      `SELECT COALESCE(r.codigo, 'CIUDADANO') AS rol_codigo
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE ur.id_usuario = $1
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
        LIMIT 1;`,
      [sesion.id_usuario],
    );
    const rol = normalizarRol(rolFila.rows[0]?.rol_codigo ?? 'CIUDADANO') ?? 'CIUDADANO';

    const nuevoAccessToken = firmarTokenAcceso({
      sub: sesion.id_usuario,
      roles: [rol],
      expiraSegundos: 900,
    });

    const nuevoRefreshToken = crypto.randomBytes(32).toString('hex');
    const nuevaExpira = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await pool.query(
      `INSERT INTO sigd_auth.sesion_usuario (id_usuario, refresh_token, ip_origen, user_agent, expira_en)
       VALUES ($1, $2, $3, $4, $5);`,
      [sesion.id_usuario, nuevoRefreshToken, req.ip ?? null, req.get('user-agent') ?? null, nuevaExpira],
    );

    res.status(200).json({
      accessToken: nuevoAccessToken,
      refreshToken: nuevoRefreshToken,
    });
  });

  // #4 — GET /auth/me & alias /auth/perfil
  const handlerPerfil = async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Token de acceso no proporcionado.' });
    }

    const claims = verificarTokenAcceso(token);

    const query = `
      SELECT c.id_usuario, c.id_persona, c.usuario, c.correo,
             COALESCE(pn.nombre_completo, pj.razon_social, c.usuario) AS nombre_completo,
             COALESCE(r.codigo, 'CIUDADANO') AS rol_codigo,
             p.area_id, p.cargo_id, p.telefono
        FROM sigd_auth.cuenta_usuario c
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
        LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = c.id_persona
        LEFT JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
        LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        LEFT JOIN sigd_auth.perfil_usuario p ON p.id_usuario = c.id_usuario
       WHERE c.id_usuario = $1
       LIMIT 1;
    `;

    const resultado = await pool.query(query, [claims.sub]);
    const usuario = resultado.rows[0];

    if (!usuario) {
      throw new UnauthorizedError({ detail: 'Usuario no encontrado o sesión caducada.' });
    }

    res.status(200).json({
      id: usuario.id_usuario,
      usuario: usuario.usuario,
      username: usuario.usuario,
      nombreCompleto: usuario.nombre_completo,
      correo: usuario.correo,
      rol: usuario.rol_codigo,
      areaId: usuario.area_id,
      cargoId: usuario.cargo_id,
      telefono: usuario.telefono,
    });
  };

  router.get('/auth/me', handlerPerfil);
  router.get('/auth/perfil', handlerPerfil);

  return router;
}

export default crearRouterAuth;