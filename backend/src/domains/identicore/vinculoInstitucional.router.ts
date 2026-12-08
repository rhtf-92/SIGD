/**
 * Router para la gestión de Vínculos Institucionales (Fase 5B)
 * Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
 *
 * NOTA DE SEGURIDAD ARQUITECTÓNICA:
 * La autorización de mutaciones administrativas está restringida de forma provisional
 * al rol canónico 'ADMINISTRADOR'. Esta autorización provisional sobre el RBAC existente
 * será formalmente refinada y granularizada en la Fase 5D.
 */

import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import { validarEstadoSesionJwt } from '../../core/auth/session-revocation.guard.js';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../shared/domain/errors/index.js';
import { VinculoInstitucionalService } from './vinculoInstitucional.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const crearVinculoSchema = z.object({
  tipoVinculo: z.union([z.string().min(1), z.number().int().positive()]),
  vigenteDesde: z.string().optional(),
  vigenteHasta: z.string().nullable().optional(),
});

const finalizarVinculoSchema = z.object({
  motivoFinalizacion: z.string().max(255).optional(),
  fechaFinalizacion: z.string().optional(),
});

const anularVinculoSchema = z.object({
  motivoAnulacion: z.string().min(1, 'El motivo de anulación es obligatorio').max(255),
});

async function exigirRolAdministrador(req: Request, pool: Pool): Promise<string> {
  const token = extraerTokenBearer(req.get('authorization'));
  if (!token) {
    throw new UnauthorizedError({ detail: 'Debe autenticarse para gestionar vínculos institucionales.' });
  }
  const claims = verificarTokenAcceso(token);
  if (claims.ctx === 'PERSONAL') {
    throw new ForbiddenError({ detail: 'Se requiere contexto operativo institucional para gestionar vínculos.' });
  }
  if (!claims.roles.some((r) => ['ADMINISTRADOR', 'SUPERADMINISTRADOR'].includes(r.toUpperCase()))) {
    throw new ForbiddenError({
      message: 'Acceso restringido: se requiere rol ADMINISTRADOR o SUPERADMINISTRADOR para gestionar vínculos institucionales.',
      detail: 'Control de autoridad jerárquica sobre vínculos académicos y laborales.',
    });
  }
  await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: true });
  return claims.sub;
}

export function crearRouterVinculosInstitucionales(pool: Pool): Router {
  const router = Router();
  const service = new VinculoInstitucionalService(pool);

  // 1. Catálogo de tipos de vínculo (público / institucional)
  router.get('/identidad/catalogo-vinculos', async (_req: Request, res: Response) => {
    const tipos = await service.listarCatalogoTipos();
    res.status(200).json({ tipos });
  });

  // 2. Consulta propia "MIS VÍNCULOS" (Autenticado, protección BOLA estricta)
  router.get('/identidad/mis-vinculos', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Debe autenticarse para consultar sus vínculos.' });
    }
    const claims = verificarTokenAcceso(token);
    await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: false });

    const soloVigentes = req.query.solo_vigentes === 'true' || req.query.soloVigentes === 'true';
    const fechaCorte = typeof req.query.fecha_corte === 'string'
      ? req.query.fecha_corte
      : typeof req.query.fechaCorte === 'string'
        ? req.query.fechaCorte
        : undefined;

    const [vinculos, resumenAcademico] = await Promise.all([
      service.listarMisVinculos(claims.sub, {
        soloVigentes,
        fechaCorte,
      }),
      service.obtenerContextoAutocompletadoPropio(
        claims.sub,
        fechaCorte ? new Date(fechaCorte) : new Date(),
      ),
    ]);
    res.status(200).json({ vinculos, resumenAcademico });
  });

  // 3. Consulta de vínculos por persona (Exclusivo ADMINISTRADOR provisional)
  router.get('/identidad/personas/:personaId/vinculos', async (req: Request, res: Response) => {
    await exigirRolAdministrador(req, pool);
    const personaId = String(req.params.personaId ?? '');
    if (!personaId || !UUID_REGEX.test(personaId)) {
      throw new ValidationError({
        message: 'El identificador de persona no es un UUID válido.',
        invalidParams: [{ name: 'personaId', reason: 'UUID v4 inválido' }],
      });
    }

    const soloVigentes = req.query.solo_vigentes === 'true' || req.query.soloVigentes === 'true';
    const fechaCorte = typeof req.query.fecha_corte === 'string'
      ? req.query.fecha_corte
      : typeof req.query.fechaCorte === 'string'
        ? req.query.fechaCorte
        : undefined;

    const vinculos = await service.listarVinculosPorPersona(personaId, {
      soloVigentes,
      fechaCorte,
    });
    res.status(200).json({ personaId, vinculos });
  });

  // 4. Creación administrativa de vínculo (Exclusivo ADMINISTRADOR provisional)
  router.post('/identidad/personas/:personaId/vinculos', async (req: Request, res: Response) => {
    await exigirRolAdministrador(req, pool);
    const personaId = String(req.params.personaId ?? '');
    if (!personaId || !UUID_REGEX.test(personaId)) {
      throw new ValidationError({
        message: 'El identificador de persona no es un UUID válido.',
        invalidParams: [{ name: 'personaId', reason: 'UUID v4 inválido' }],
      });
    }

    const body = crearVinculoSchema.parse(req.body);
    const creado = await service.crearVinculo({
      personaId,
      tipoVinculo: body.tipoVinculo,
      vigenteDesde: body.vigenteDesde,
      vigenteHasta: body.vigenteHasta,
    });
    res.status(201).json(creado);
  });

  // 5. Finalización de vínculo (Exclusivo ADMINISTRADOR provisional)
  router.patch('/identidad/vinculos/:vinculoId/finalizar', async (req: Request, res: Response) => {
    await exigirRolAdministrador(req, pool);
    const vinculoId = String(req.params.vinculoId ?? '');
    const body = finalizarVinculoSchema.parse(req.body);

    const finalizado = await service.finalizarVinculo({
      vinculoId,
      motivoFinalizacion: body.motivoFinalizacion,
      fechaFinalizacion: body.fechaFinalizacion,
    });
    res.status(200).json(finalizado);
  });

  // 6. Anulación de vínculo (Exclusivo ADMINISTRADOR provisional)
  router.patch('/identidad/vinculos/:vinculoId/anular', async (req: Request, res: Response) => {
    const usuarioId = await exigirRolAdministrador(req, pool);
    const vinculoId = String(req.params.vinculoId ?? '');
    const body = anularVinculoSchema.parse(req.body);

    const anulado = await service.anularVinculo({
      vinculoId,
      motivoAnulacion: body.motivoAnulacion,
      anuladoPor: usuarioId,
    });
    res.status(200).json(anulado);
  });

  return router;
}
