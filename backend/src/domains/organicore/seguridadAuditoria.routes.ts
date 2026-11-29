import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { exigirRoles } from '../../core/auth/exigirRol.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { AppError, NotFoundError } from '../../shared/domain/errors/index.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const actualizarPoliticasSchema = z
  .object({
    maxIntentosFallidos: z.number().int().min(1).max(50),
    minutosBloqueo: z.number().int().min(1).max(1440),
    minutosSesion: z.number().int().min(5).max(1440),
  })
  .strict();

const desbloquearSchema = z
  .object({
    justificacion: z
      .string()
      .trim()
      .min(5, 'La justificación forense debe tener al menos 5 caracteres.')
      .max(500, 'La justificación no puede superar 500 caracteres.'),
  })
  .strict();

const crearTipoDocumentoSchema = z
  .object({
    codigo: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => /^[A-Z0-9_]{2,30}$/.test(v), {
        message: 'El código debe tener entre 2 y 30 caracteres alfanuméricos o "_".',
      }),
    nombre: z.string().trim().min(2, 'El nombre es obligatorio.').max(160),
    exigeFirma: z.boolean().optional().default(false),
    tamanoMaximoMb: z.number().int().min(1).max(100).optional().default(25),
  })
  .strict();

const crearAreaSchema = z
  .object({
    codigo: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => /^[A-Z0-9_]{2,30}$/.test(v), {
        message: 'El código de área debe tener entre 2 y 30 caracteres alfanuméricos o "_".',
      }),
    nombre: z.string().trim().min(2, 'El nombre de área es obligatorio.').max(160),
    areaPadreId: z.string().uuid().nullable().optional(),
  })
  .strict();

const actualizarAreaSchema = z
  .object({
    codigo: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => /^[A-Z0-9_]{2,30}$/.test(v), {
        message: 'El código de área debe tener entre 2 y 30 caracteres alfanuméricos o "_".',
      })
      .optional(),
    nombre: z.string().trim().min(2, 'El nombre de área debe tener al menos 2 caracteres.').max(160).optional(),
    areaPadreId: z.string().uuid('areaPadreId debe ser un UUID válido.').nullable().optional(),
  })
  .strict()
  .refine((obj) => Object.values(obj).some((v) => v !== undefined), {
    message: 'Debe enviar al menos un campo para actualizar el área.',
  });

function normalizarIp(ip?: string | null): string | null {
  if (!ip) return null;
  const limpia = ip.trim();
  if (!limpia) return null;
  return isIP(limpia) > 0 ? limpia : null;
}

export async function registrarAuditoriaSistema(
  db: Pool | PoolClient,
  params: {
    esquema: string;
    tabla: string;
    operacion: 'INSERT' | 'UPDATE' | 'DELETE';
    usuarioId?: string | null;
    datosAntes?: Record<string, unknown> | null;
    datosDespues: Record<string, unknown>;
    ipOrigen?: string | null;
    userAgent?: string | null;
  },
): Promise<void> {
  const ctx = getRequestContext();
  const correlationId =
    ctx?.correlation_id && UUID_RE.test(ctx.correlation_id) ? ctx.correlation_id : randomUUID();
  const usuarioId =
    params.usuarioId && UUID_RE.test(params.usuarioId)
      ? params.usuarioId
      : ctx?.usuario_id && UUID_RE.test(ctx.usuario_id)
        ? ctx.usuario_id
        : null;
  const ip = normalizarIp(params.ipOrigen ?? ctx?.ip_origen);
  const ua = (params.userAgent ?? ctx?.user_agent ?? null)?.slice(0, 512) ?? null;

  await db.query(
    `INSERT INTO sigd_audit.bitacora_auditoria
       (correlation_id, usuario_id, ip_origen, user_agent, esquema, tabla, operacion, datos_antes, datos_despues)
     VALUES ($1::uuid, $2::uuid, $3::inet, $4, $5, $6, $7, $8::jsonb, $9::jsonb)`,
    [
      correlationId,
      usuarioId,
      ip,
      ua,
      params.esquema,
      params.tabla,
      params.operacion,
      params.datosAntes ? JSON.stringify(params.datosAntes) : null,
      JSON.stringify(params.datosDespues),
    ],
  );
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

function manejar(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };
}

export function crearRouterSeguridadAuditoria(pool: Pool): Router {
  const router = Router();

  // --------------------------------------------------------- AUDITORIA WORM
  router.get(
    '/auditoria/bitacora',
    exigirRoles('ADMINISTRADOR', 'DIRECTOR'),
    manejar(async (req, res) => {
      const limite = Math.min(Math.max(1, Number(req.query['limite'] ?? 100) || 100), 200);
      const offset = Math.max(0, Number(req.query['offset'] ?? 0) || 0);

      const conteo = await pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM sigd_audit.bitacora_auditoria`,
      );
      const total = conteo.rows[0]?.total ?? 0;

      const { rows } = await pool.query(
        `SELECT b.id_auditoria,
                b.correlation_id,
                b.usuario_id,
                COALESCE(pn.nombre_completo, cu.usuario, 'Sistema') AS nombre_usuario,
                cu.usuario AS usuario,
                COALESCE(rs.nombre, 'Sistema') AS rol,
                COALESCE(a.nombre, 'Administración') AS area,
                host(b.ip_origen) AS ip_origen,
                b.user_agent,
                b.esquema,
                b.tabla,
                b.operacion,
                b.datos_antes,
                b.datos_despues,
                b.fecha_hora AS creado_en
           FROM sigd_audit.bitacora_auditoria b
           LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = b.usuario_id
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
           LEFT JOIN LATERAL (
             SELECT r.nombre
               FROM sigd_org.usuario_rol ur
               JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
              WHERE ur.id_usuario = b.usuario_id
                AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
              ORDER BY ur.vigente_desde DESC
              LIMIT 1
           ) rs ON TRUE
           LEFT JOIN sigd_auth.perfil_usuario pu ON pu.id_usuario = b.usuario_id
           LEFT JOIN sigd_org.area a ON a.area_id = pu.area_id
          ORDER BY b.fecha_hora DESC
          LIMIT $1 OFFSET $2`,
        [limite, offset],
      );

      res.status(200).json({ total, registros: rows });
    }),
  );

  // --------------------------------------------------------------- SEGURIDAD
  router.get(
    '/seguridad',
    exigirRoles('ADMINISTRADOR', 'DIRECTOR'),
    manejar(async (_req, res) => {
      let politicas = {
        maxIntentosFallidos: 5,
        minutosBloqueo: 30,
        minutosSesion: 60,
        actualizadoEn: null as string | null,
      };
      let cuentasBloqueadas: Array<{
        id: string;
        idUsuario: string;
        usuario: string;
        correo: string;
        motivo: string;
        fecha: string;
        bloqueadoHasta: string;
      }> = [];
      let intentosRecientes: Array<{
        id: number;
        fecha: string;
        usuario: string;
        ip: string;
        resultado: 'Correcto' | 'Fallido';
        motivo: string | null;
      }> = [];

      try {
        const polRes = await pool.query<{
          max_intentos_fallidos: number;
          minutos_bloqueo: number;
          minutos_sesion: number;
          actualizado_en: Date | string;
        }>(
          `SELECT max_intentos_fallidos, minutos_bloqueo, minutos_sesion, actualizado_en
             FROM sigd_auth.politica_seguridad
            WHERE clave = 'GLOBAL'
            LIMIT 1`,
        );
        if (polRes.rows[0]) {
          politicas = {
            maxIntentosFallidos: Number(polRes.rows[0].max_intentos_fallidos),
            minutosBloqueo: Number(polRes.rows[0].minutos_bloqueo),
            minutosSesion: Number(polRes.rows[0].minutos_sesion),
            actualizadoEn: new Date(polRes.rows[0].actualizado_en).toISOString(),
          };
        }

        const bloqRes = await pool.query<{
          bloqueo_id: string;
          id_usuario: string;
          usuario: string;
          nombre_completo: string | null;
          correo: string;
          motivo: string;
          bloqueado_en: Date | string;
          bloqueado_hasta: Date | string;
        }>(
          `SELECT b.bloqueo_id, b.id_usuario, cu.usuario, pn.nombre_completo, cu.correo,
                  b.motivo, b.bloqueado_en, b.bloqueado_hasta
             FROM sigd_auth.bloqueo_cuenta b
             JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = b.id_usuario
             LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
            WHERE b.desbloqueado_en IS NULL
              AND b.bloqueado_hasta > now()
            ORDER BY b.bloqueado_en DESC`,
        );
        cuentasBloqueadas = bloqRes.rows.map((r) => ({
          id: r.bloqueo_id,
          idUsuario: r.id_usuario,
          usuario: r.nombre_completo ?? r.usuario,
          correo: r.correo,
          motivo: r.motivo,
          fecha: new Date(r.bloqueado_en).toISOString(),
          bloqueadoHasta: new Date(r.bloqueado_hasta).toISOString(),
        }));

        const intRes = await pool.query<{
          intento_id: string | number;
          fecha_hora: Date | string;
          identificador: string;
          ip_origen: string | null;
          exitoso: boolean;
          motivo: string | null;
        }>(
          `SELECT intento_id, fecha_hora, identificador, host(ip_origen) AS ip_origen, exitoso, motivo
             FROM sigd_auth.intento_acceso
            ORDER BY fecha_hora DESC
            LIMIT 50`,
        );
        intentosRecientes = intRes.rows.map((r) => ({
          id: Number(r.intento_id),
          fecha: new Date(r.fecha_hora).toISOString(),
          usuario: r.identificador,
          ip: r.ip_origen ?? '—',
          resultado: r.exitoso ? 'Correcto' : 'Fallido',
          motivo: r.motivo,
        }));
      } catch (error) {
        if ((error as { code?: string } | null)?.code !== '42P01') {
          throw error;
        }
      }

      res.status(200).json({
        politicas,
        cuentasBloqueadas,
        intentosRecientes,
      });
    }),
  );

  router.put(
    '/seguridad/politicas',
    exigirRoles('ADMINISTRADOR'),
    manejar(async (req, res) => {
      const datos = actualizarPoliticasSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const previoRes = await cliente.query<{
          max_intentos_fallidos: number;
          minutos_bloqueo: number;
          minutos_sesion: number;
        }>(
          `SELECT max_intentos_fallidos, minutos_bloqueo, minutos_sesion
             FROM sigd_auth.politica_seguridad
            WHERE clave = 'GLOBAL'
              FOR UPDATE`,
        );
        const previo = previoRes.rows[0] ?? null;

        const guardadoRes = await cliente.query<{
          max_intentos_fallidos: number;
          minutos_bloqueo: number;
          minutos_sesion: number;
          actualizado_en: Date | string;
        }>(
          `INSERT INTO sigd_auth.politica_seguridad
             (clave, max_intentos_fallidos, minutos_bloqueo, minutos_sesion, actualizado_por)
           VALUES ('GLOBAL', $1, $2, $3, $4::uuid)
           ON CONFLICT (clave) DO UPDATE
              SET max_intentos_fallidos = EXCLUDED.max_intentos_fallidos,
                  minutos_bloqueo = EXCLUDED.minutos_bloqueo,
                  minutos_sesion = EXCLUDED.minutos_sesion,
                  actualizado_por = EXCLUDED.actualizado_por,
                  actualizado_en = now()
           RETURNING max_intentos_fallidos, minutos_bloqueo, minutos_sesion, actualizado_en`,
          [datos.maxIntentosFallidos, datos.minutosBloqueo, datos.minutosSesion, actorId || null],
        );
        const guardado = guardadoRes.rows[0]!;

        await registrarAuditoriaSistema(cliente, {
          esquema: 'sigd_auth',
          tabla: 'politica_seguridad',
          operacion: previo ? 'UPDATE' : 'INSERT',
          usuarioId: actorId || null,
          datosAntes: previo
            ? {
                maxIntentosFallidos: previo.max_intentos_fallidos,
                minutosBloqueo: previo.minutos_bloqueo,
                minutosSesion: previo.minutos_sesion,
              }
            : null,
          datosDespues: {
            maxIntentosFallidos: guardado.max_intentos_fallidos,
            minutosBloqueo: guardado.minutos_bloqueo,
            minutosSesion: guardado.minutos_sesion,
          },
          ipOrigen: req.ip,
          userAgent: req.get('user-agent'),
        });

        await cliente.query('COMMIT');
        res.status(200).json({
          maxIntentosFallidos: Number(guardado.max_intentos_fallidos),
          minutosBloqueo: Number(guardado.minutos_bloqueo),
          minutosSesion: Number(guardado.minutos_sesion),
          actualizadoEn: new Date(guardado.actualizado_en).toISOString(),
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    }),
  );

  router.post(
    '/seguridad/desbloquear/:bloqueoId',
    exigirRoles('ADMINISTRADOR'),
    manejar(async (req, res) => {
      const bloqueoId = String(req.params['bloqueoId'] ?? '');
      if (!UUID_RE.test(bloqueoId)) {
        throw new AppError({
          status: 400,
          code: 'ID_NO_VALIDO',
          message: 'El identificador de bloqueo debe ser un UUID válido.',
        });
      }
      const { justificacion } = desbloquearSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const upd = await cliente.query<{
          bloqueo_id: string;
          id_usuario: string;
          motivo: string;
        }>(
          `UPDATE sigd_auth.bloqueo_cuenta
              SET desbloqueado_en = now(),
                  desbloqueado_por = $2::uuid,
                  justificacion_desbloqueo = $3
            WHERE bloqueo_id = $1::uuid
              AND desbloqueado_en IS NULL
            RETURNING bloqueo_id, id_usuario, motivo`,
          [bloqueoId, actorId || null, justificacion],
        );
        const fila = upd.rows[0];
        if (!fila) {
          throw new NotFoundError({ detail: 'El bloqueo indicado no existe o ya fue levantado.' });
        }

        await registrarAuditoriaSistema(cliente, {
          esquema: 'sigd_auth',
          tabla: 'bloqueo_cuenta',
          operacion: 'UPDATE',
          usuarioId: actorId || null,
          datosAntes: { bloqueoId: fila.bloqueo_id, idUsuario: fila.id_usuario, activo: true },
          datosDespues: {
            bloqueoId: fila.bloqueo_id,
            idUsuario: fila.id_usuario,
            activo: false,
            justificacion,
          },
          ipOrigen: req.ip,
          userAgent: req.get('user-agent'),
        });

        await cliente.query('COMMIT');
        res.status(200).json({ ok: true, bloqueoId: fila.bloqueo_id });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    }),
  );

  // --------------------------------------------------------- TABLAS MAESTRAS
  router.get(
    '/maestras/tipo-documento',
    exigirRoles('ADMINISTRADOR', 'DIRECTOR'),
    manejar(async (_req, res) => {
      const { rows } = await pool.query(
        `SELECT tipo_documental_id AS id, codigo, nombre, extension, mime_type,
                tamano_maximo_mb, exige_firma, vigente
           FROM sigd_doc.tipo_documento
          ORDER BY vigente DESC, nombre ASC`,
      );
      res.status(200).json(rows);
    }),
  );

  router.post(
    '/maestras/tipo-documento',
    exigirRoles('ADMINISTRADOR'),
    manejar(async (req, res) => {
      const datos = crearTipoDocumentoSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const ins = await cliente.query<{
          id: string;
          codigo: string;
          nombre: string;
          extension: string;
          mime_type: string;
          tamano_maximo_mb: number;
          exige_firma: boolean;
          vigente: boolean;
        }>(
          `INSERT INTO sigd_doc.tipo_documento
             (codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente)
           VALUES ($1, $2, 'pdf', 'application/pdf', $3, $4, TRUE)
           RETURNING tipo_documental_id AS id, codigo, nombre, extension, mime_type,
                     tamano_maximo_mb, exige_firma, vigente`,
          [datos.codigo, datos.nombre, datos.tamanoMaximoMb, datos.exigeFirma],
        );
        const creado = ins.rows[0]!;

        await registrarAuditoriaSistema(cliente, {
          esquema: 'sigd_doc',
          tabla: 'tipo_documento',
          operacion: 'INSERT',
          usuarioId: actorId || null,
          datosAntes: null,
          datosDespues: {
            id: creado.id,
            codigo: creado.codigo,
            nombre: creado.nombre,
            exigeFirma: creado.exige_firma,
            tamanoMaximoMb: creado.tamano_maximo_mb,
          },
          ipOrigen: req.ip,
          userAgent: req.get('user-agent'),
        });

        await cliente.query('COMMIT');
        res.status(201).json(creado);
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        if ((error as { code?: string } | null)?.code === '23505') {
          throw new AppError({
            status: 409,
            code: 'CODIGO_DUPLICADO',
            message: `Ya existe un tipo documental con el código ${datos.codigo}.`,
          });
        }
        throw error;
      } finally {
        cliente.release();
      }
    }),
  );

  router.patch(
    '/maestras/tipo-documento/:id/estado',
    exigirRoles('ADMINISTRADOR'),
    manejar(async (req, res) => {
      const id = String(req.params['id'] ?? '');
      if (!UUID_RE.test(id)) {
        throw new AppError({ status: 400, code: 'ID_NO_VALIDO', message: 'UUID inválido.' });
      }
      const actorId = String(res.locals['idOperador'] ?? '');

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const upd = await cliente.query<{
          id: string;
          codigo: string;
          nombre: string;
          tamano_maximo_mb: number;
          exige_firma: boolean;
          vigente: boolean;
        }>(
          `UPDATE sigd_doc.tipo_documento
              SET vigente = NOT vigente
            WHERE tipo_documental_id = $1::uuid
            RETURNING tipo_documental_id AS id, codigo, nombre, tamano_maximo_mb, exige_firma, vigente`,
          [id],
        );
        const fila = upd.rows[0];
        if (!fila) {
          throw new NotFoundError({ detail: 'El tipo documental no existe.' });
        }

        await registrarAuditoriaSistema(cliente, {
          esquema: 'sigd_doc',
          tabla: 'tipo_documento',
          operacion: 'UPDATE',
          usuarioId: actorId || null,
          datosAntes: { id: fila.id, codigo: fila.codigo, vigente: !fila.vigente },
          datosDespues: { id: fila.id, codigo: fila.codigo, vigente: fila.vigente },
          ipOrigen: req.ip,
          userAgent: req.get('user-agent'),
        });

        await cliente.query('COMMIT');
        res.status(200).json(fila);
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    }),
  );

  router.get(
    '/maestras/areas',
    exigirRoles('ADMINISTRADOR', 'DIRECTOR'),
    manejar(async (_req, res) => {
      const { rows } = await pool.query(
        `SELECT area_id AS id, codigo, nombre, area_padre_id AS padre_id,
                nivel, path::text AS path, vigente
           FROM sigd_org.area
          ORDER BY vigente DESC, path ASC, nombre ASC`,
      );
      res.status(200).json(rows);
    }),
  );

  router.post(
    '/maestras/area',
    exigirRoles('ADMINISTRADOR'),
    manejar(async (req, res) => {
      const datos = crearAreaSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        let padreId = datos.areaPadreId ?? null;
        if (!padreId) {
          const raiz = await cliente.query<{ area_id: string }>(
            `SELECT area_id FROM sigd_org.area WHERE area_padre_id IS NULL ORDER BY nivel ASC LIMIT 1`,
          );
          padreId = raiz.rows[0]?.area_id ?? null;
        }
        const ins = await cliente.query<{
          id: string;
          codigo: string;
          nombre: string;
          padre_id: string | null;
          nivel: number;
          path: string;
          vigente: boolean;
        }>(
          `INSERT INTO sigd_org.area (codigo, nombre, area_padre_id)
           VALUES ($1, $2, $3::uuid)
           RETURNING area_id AS id, codigo, nombre, area_padre_id AS padre_id,
                     nivel, path::text AS path, vigente`,
          [datos.codigo, datos.nombre, padreId],
        );
        const creada = ins.rows[0]!;

        await registrarAuditoriaSistema(cliente, {
          esquema: 'sigd_org',
          tabla: 'area',
          operacion: 'INSERT',
          usuarioId: actorId || null,
          datosAntes: null,
          datosDespues: { id: creada.id, codigo: creada.codigo, nombre: creada.nombre, path: creada.path },
          ipOrigen: req.ip,
          userAgent: req.get('user-agent'),
        });

        await cliente.query('COMMIT');
        res.status(201).json(creada);
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        if ((error as { code?: string } | null)?.code === '23505') {
          throw new AppError({
            status: 409,
            code: 'CODIGO_DUPLICADO',
            message: `Ya existe un área orgánica con el código ${datos.codigo}.`,
          });
        }
        throw error;
      } finally {
        cliente.release();
      }
    }),
  );

  router.patch(
    '/maestras/area/:id',
    exigirRoles('ADMINISTRADOR', 'DIRECTOR'),
    manejar(async (req, res) => {
      const id = String(req.params['id'] ?? '');
      if (!UUID_RE.test(id)) {
        throw new AppError({ status: 400, code: 'ID_NO_VALIDO', message: 'UUID inválido.' });
      }
      const datos = actualizarAreaSchema.parse(req.body);
      const actorId = String(res.locals['idOperador'] ?? '');

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const previoRes = await cliente.query<{
          area_id: string;
          codigo: string;
          nombre: string;
          area_padre_id: string | null;
          path: string;
          nivel: number;
          vigente: boolean;
        }>(
          `SELECT area_id, codigo, nombre, area_padre_id, path::text AS path, nivel, vigente
             FROM sigd_org.area
            WHERE area_id = $1::uuid
            FOR UPDATE`,
          [id],
        );
        const previo = previoRes.rows[0];
        if (!previo) {
          throw new NotFoundError({ detail: 'El área orgánica no existe.' });
        }

        const cambiaPadre = Object.hasOwn(datos, 'areaPadreId');
        const nuevoPadreId = cambiaPadre ? (datos.areaPadreId ?? null) : previo.area_padre_id;
        if (cambiaPadre && nuevoPadreId) {
          if (nuevoPadreId.toLowerCase() === id.toLowerCase()) {
            throw new AppError({
              status: 400,
              code: 'JERARQUIA_INVALIDA',
              message: 'Un área no puede depender de sí misma.',
            });
          }
          const padreRes = await cliente.query<{ path: string }>(
            `SELECT path::text AS path FROM sigd_org.area WHERE area_id = $1::uuid`,
            [nuevoPadreId],
          );
          if (padreRes.rowCount !== 1) {
            throw new NotFoundError({ detail: 'El área superior seleccionada no existe.' });
          }
          const esDescendiente = await cliente.query(
            `SELECT 1 FROM sigd_org.area WHERE area_id = $1::uuid AND path <@ $2::ltree`,
            [nuevoPadreId, previo.path],
          );
          if (esDescendiente.rowCount && esDescendiente.rowCount > 0) {
            throw new AppError({
              status: 400,
              code: 'JERARQUIA_CICLICA',
              message: 'No puede mover un área debajo de una de sus propias subáreas.',
            });
          }
        }

        const upd = await cliente.query<{
          id: string;
          codigo: string;
          nombre: string;
          padre_id: string | null;
          nivel: number;
          path: string;
          vigente: boolean;
        }>(
          `UPDATE sigd_org.area
              SET codigo = COALESCE($2, codigo),
                  nombre = COALESCE($3, nombre),
                  area_padre_id = CASE WHEN $4::boolean THEN $5::uuid ELSE area_padre_id END
            WHERE area_id = $1::uuid
            RETURNING area_id AS id, codigo, nombre, area_padre_id AS padre_id,
                      nivel, path::text AS path, vigente`,
          [
            id,
            datos.codigo ?? null,
            datos.nombre ?? null,
            cambiaPadre,
            nuevoPadreId,
          ],
        );
        const actualizada = upd.rows[0]!;

        if (actualizada.path !== previo.path) {
          await cliente.query(
            `UPDATE sigd_org.area
                SET path = $3::ltree || subpath(path, nlevel($2::ltree)),
                    nivel = nlevel($3::ltree || subpath(path, nlevel($2::ltree)))
              WHERE area_id <> $1::uuid
                AND path <@ $2::ltree`,
            [id, previo.path, actualizada.path],
          );
        }

        await registrarAuditoriaSistema(cliente, {
          esquema: 'sigd_org',
          tabla: 'area',
          operacion: 'UPDATE',
          usuarioId: actorId || null,
          datosAntes: {
            id: previo.area_id,
            codigo: previo.codigo,
            nombre: previo.nombre,
            areaPadreId: previo.area_padre_id,
            path: previo.path,
          },
          datosDespues: {
            id: actualizada.id,
            codigo: actualizada.codigo,
            nombre: actualizada.nombre,
            areaPadreId: actualizada.padre_id,
            path: actualizada.path,
          },
          ipOrigen: req.ip,
          userAgent: req.get('user-agent'),
        }).catch(() => undefined);

        await cliente.query('COMMIT');
        res.status(200).json(actualizada);
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        if ((error as { code?: string } | null)?.code === '23505') {
          throw new AppError({
            status: 409,
            code: 'CODIGO_DUPLICADO',
            message: `Ya existe un área orgánica con el código ${datos.codigo ?? ''}.`,
          });
        }
        throw error;
      } finally {
        cliente.release();
      }
    }),
  );

  router.patch(
    '/maestras/area/:id/estado',
    exigirRoles('ADMINISTRADOR'),
    manejar(async (req, res) => {
      const id = String(req.params['id'] ?? '');
      if (!UUID_RE.test(id)) {
        throw new AppError({ status: 400, code: 'ID_NO_VALIDO', message: 'UUID inválido.' });
      }
      const actorId = String(res.locals['idOperador'] ?? '');

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const upd = await cliente.query<{
          id: string;
          codigo: string;
          nombre: string;
          vigente: boolean;
        }>(
          `UPDATE sigd_org.area
              SET vigente = NOT vigente
            WHERE area_id = $1::uuid
            RETURNING area_id AS id, codigo, nombre, vigente`,
          [id],
        );
        const fila = upd.rows[0];
        if (!fila) {
          throw new NotFoundError({ detail: 'El área orgánica no existe.' });
        }

        await registrarAuditoriaSistema(cliente, {
          esquema: 'sigd_org',
          tabla: 'area',
          operacion: 'UPDATE',
          usuarioId: actorId || null,
          datosAntes: { id: fila.id, codigo: fila.codigo, vigente: !fila.vigente },
          datosDespues: { id: fila.id, codigo: fila.codigo, vigente: fila.vigente },
          ipOrigen: req.ip,
          userAgent: req.get('user-agent'),
        });

        await cliente.query('COMMIT');
        res.status(200).json(fila);
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    }),
  );

  return router;
}
