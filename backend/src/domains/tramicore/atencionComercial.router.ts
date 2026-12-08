import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Pool } from 'pg';
import { extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import { validarEstadoSesionJwt } from '../../core/auth/session-revocation.guard.js';
import {
  NotFoundError,
  UnauthorizedError,
} from '../../shared/domain/errors/index.js';
import type { AuthorizationService } from '../../core/auth/authorization.service.js';
import type { SmtpService } from '../../core/notifications/smtp.service.js';
import {
  AtencionComercialService,
  verificarTokenSolicitudComercial,
} from './atencionComercial.service.js';

export function crearRouterAtencionComercial(
  pool: Pool,
  authService?: AuthorizationService,
  smtpService?: SmtpService,
): Router {
  const router = Router();
  const service = new AtencionComercialService(pool, authService, smtpService);

  const autenticarUsuarioJwt = async (req: Request) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Token Bearer requerido.' });
    }
    const claims = verificarTokenAcceso(token);
    const sesion = await validarEstadoSesionJwt(pool, claims);
    const idPersona = sesion?.idPersona ?? null;
    if (!idPersona) {
      const pRes = await pool.query<{ id_persona: string | null }>(
        'SELECT id_persona::text FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1',
        [claims.sub],
      );
      return {
        usuarioId: claims.sub,
        contexto: claims.ctx ?? 'PERSONAL',
        idPersona: pRes.rows[0]?.id_persona ?? null,
      };
    }
    return {
      usuarioId: claims.sub,
      contexto: claims.ctx ?? 'PERSONAL',
      idPersona,
    };
  };

  const autenticarCiudadanoOTokenSolicitud = async (req: Request, codigoOId: string) => {
    const tokenSolic = req.get('x-solicitud-token')?.trim();
    if (tokenSolic) {
      const claims = verificarTokenSolicitudComercial(tokenSolic);
      if (
        claims.idSolicitud !== codigoOId &&
        claims.codigoSolicitud.toUpperCase() !== codigoOId.toUpperCase()
      ) {
        throw new UnauthorizedError({ detail: 'El token temporal no corresponde a la solicitud consultada.' });
      }
      return { idPersona: claims.personaId, usuarioId: null as string | null };
    }
    const jwt = await autenticarUsuarioJwt(req);
    if (!jwt.idPersona) {
      throw new UnauthorizedError({ detail: 'No se pudo identificar la persona solicitante.' });
    }
    return { idPersona: jwt.idPersona, usuarioId: jwt.usuarioId };
  };

  // Config + tarifas reales por procedimiento piloto comercial (público)
  router.get('/tramites/solicitudes-comerciales/catalogo/:codigoTupa', async (req: Request, res: Response) => {
    const cfg = await service.obtenerConfiguracionActiva(String(req.params.codigoTupa));
    if (!cfg) {
      throw new NotFoundError({ detail: 'Procedimiento sin configuración comercial activa.' });
    }
    return res.status(200).json(cfg);
  });

  // Consulta pública segura sin cuenta (OTP correo Mailpit)
  router.post('/tramites/solicitudes-comerciales/consulta-publica/solicitar-acceso', async (req: Request, res: Response) => {
    const body = z.object({
      codigoSolicitud: z.string().trim().min(5),
      numeroDocumento: z.string().trim().min(6).max(20),
      correo: z.string().trim().email(),
    }).parse(req.body ?? {});

    const out = await service.solicitarAccesoPublicoOtp(body);
    return res.status(200).json(out);
  });

  router.post('/tramites/solicitudes-comerciales/consulta-publica/confirmar-acceso', async (req: Request, res: Response) => {
    const body = z.object({
      codigoSolicitud: z.string().trim().min(5),
      numeroDocumento: z.string().trim().min(6).max(20),
      correo: z.string().trim().email(),
      verificacionId: z.string().uuid(),
      codigo: z.string().trim().regex(/^[0-9]{6}$/),
    }).parse(req.body ?? {});

    const out = await service.confirmarAccesoPublicoOtp(body);
    return res.status(200).json(out);
  });

  // Bandeja exclusiva de área productiva (COORD_PAGR / COORD_MFOR)
  router.get('/tramites/solicitudes-comerciales/bandeja', async (req: Request, res: Response) => {
    const user = await autenticarUsuarioJwt(req);
    const actor = await service.exigirActorAreaProductiva({
      usuarioId: user.usuarioId,
      contexto: user.contexto,
      permiso: 'EXPEDIENTE_VER',
    });
    const estado = typeof req.query.estado === 'string' ? req.query.estado : undefined;
    const items = await service.listarBandejaArea(actor, { estado });
    return res.status(200).json({
      area: { id: actor.areaId, codigo: actor.areaCodigo, nombre: actor.areaNombre },
      solicitudes: items,
    });
  });

  // Detalle institucional (solo área asignada) o ciudadano titular (JWT o x-solicitud-token)
  router.get('/tramites/solicitudes-comerciales/:codigoOId', async (req: Request, res: Response) => {
    const codigoOId = String(req.params.codigoOId);
    const tokenSolic = req.get('x-solicitud-token')?.trim();
    if (tokenSolic) {
      const c = await autenticarCiudadanoOTokenSolicitud(req, codigoOId);
      const det = await service.obtenerDetallePorCodigoOId(codigoOId, {
        tipo: 'CIUDADANO',
        idPersona: c.idPersona,
      });
      return res.status(200).json(det);
    }

    const user = await autenticarUsuarioJwt(req);
    if (user.contexto === 'INSTITUCIONAL') {
      const actor = await service.exigirActorAreaProductiva({
        usuarioId: user.usuarioId,
        contexto: user.contexto,
        permiso: 'EXPEDIENTE_VER',
      });
      const det = await service.obtenerDetallePorCodigoOId(codigoOId, {
        tipo: 'INSTITUCIONAL',
        actor,
      });
      return res.status(200).json(det);
    }

    if (!user.idPersona) {
      throw new UnauthorizedError({ detail: 'Persona no identificable.' });
    }
    const det = await service.obtenerDetallePorCodigoOId(codigoOId, {
      tipo: 'CIUDADANO',
      idPersona: user.idPersona,
    });
    return res.status(200).json(det);
  });

  // Área productiva registra disponibilidad (total, parcial o sin stock)
  router.post('/tramites/solicitudes-comerciales/:codigoOId/disponibilidad', async (req: Request, res: Response) => {
    const user = await autenticarUsuarioJwt(req);
    const actor = await service.exigirActorAreaProductiva({
      usuarioId: user.usuarioId,
      contexto: user.contexto,
      permiso: 'EXPEDIENTE_ATENDER',
    });
    const body = z.object({
      cantidadDisponible: z.coerce.number().min(0),
      cantidadOfrecida: z.coerce.number().min(0).optional(),
      observacionOperativa: z.string().max(1000).optional(),
      versionEsperada: z.coerce.number().int().positive().optional(),
      idempotencyKey: z.string().max(160).optional(),
    }).parse(req.body ?? {});

    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const out = await service.registrarDisponibilidad({
      actor,
      codigoOId: String(req.params.codigoOId),
      cantidadDisponible: body.cantidadDisponible,
      cantidadOfrecida: body.cantidadOfrecida,
      observacionOperativa: body.observacionOperativa,
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(out);
  });

  // Ciudadano confirma o rechaza oferta -> genera orden de pago en Tesorería
  router.post('/tramites/solicitudes-comerciales/:codigoOId/confirmar-disponibilidad', async (req: Request, res: Response) => {
    const codigoOId = String(req.params.codigoOId);
    const ciudadano = await autenticarCiudadanoOTokenSolicitud(req, codigoOId);
    const body = z.object({
      aceptar: z.boolean(),
      motivo: z.string().max(500).optional(),
      versionEsperada: z.coerce.number().int().positive().optional(),
      idempotencyKey: z.string().max(160).optional(),
    }).parse(req.body ?? {});

    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const out = await service.responderConfirmacionCiudadana({
      codigoOId,
      idPersonaCiudadano: ciudadano.idPersona,
      actorUsuarioId: ciudadano.usuarioId,
      aceptar: body.aceptar,
      motivo: body.motivo,
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(out);
  });

  // Actuación sintética controlada exclusiva sigd_lab para validar papeleta de salida
  router.post('/tramites/solicitudes-comerciales/:codigoOId/autorizacion-salida-lab', async (req: Request, res: Response) => {
    const user = await autenticarUsuarioJwt(req);
    const actor = await service.exigirActorAreaProductiva({
      usuarioId: user.usuarioId,
      contexto: user.contexto,
      permiso: 'EXPEDIENTE_ATENDER',
    });
    const body = z.object({
      observacion: z.string().max(500).optional(),
      versionEsperada: z.coerce.number().int().positive().optional(),
      idempotencyKey: z.string().max(160).optional(),
    }).parse(req.body ?? {});

    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const out = await service.aprobarPapeletaSinteticaLab({
      actor,
      codigoOId: String(req.params.codigoOId),
      observacion: body.observacion,
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(out);
  });

  // Área productiva registra entrega y cierre (bloqueado si falta pago o autorización de salida)
  router.post('/tramites/solicitudes-comerciales/:codigoOId/entregar', async (req: Request, res: Response) => {
    const user = await autenticarUsuarioJwt(req);
    const actor = await service.exigirActorAreaProductiva({
      usuarioId: user.usuarioId,
      contexto: user.contexto,
      permiso: 'EXPEDIENTE_ATENDER',
    });
    const body = z.object({
      cantidadEntregada: z.coerce.number().positive().optional(),
      observacionEntrega: z.string().max(1000).optional(),
      cerrarSolicitud: z.boolean().optional(),
      versionEsperada: z.coerce.number().int().positive().optional(),
      idempotencyKey: z.string().max(160).optional(),
    }).parse(req.body ?? {});

    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const out = await service.registrarEntregaYCierre({
      actor,
      codigoOId: String(req.params.codigoOId),
      cantidadEntregada: body.cantidadEntregada,
      observacionEntrega: body.observacionEntrega,
      cerrarSolicitud: body.cerrarSolicitud,
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(out);
  });

  return router;
}
