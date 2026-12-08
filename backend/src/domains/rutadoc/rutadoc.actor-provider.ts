import type { Request } from 'express';
import type { Pool } from 'pg';
import { resolverOperadorBigInt } from './derivaciones.service.js';
import type { ActorRutaDoc } from './rutadoc.types.js';
import { verificarTokenAcceso, type ClaimsJwt } from '../../core/auth/jwt.service.js';
import { validarEstadoSesionJwt } from '../../core/auth/session-revocation.guard.js';
import { AuthorizationService, esModoEstrictoAutorizacion } from '../../core/auth/authorization.service.js';

/** Punto de conexión de IdentiCore: sólo acepta una sesión/token ya verificado. */
export interface ActorProviderRutaDoc {
  obtenerActor(req: Request): ActorRutaDoc | null | Promise<ActorRutaDoc | null>;
}

/** Adaptador productivo mientras IdentiCore no publique su middleware: falla cerrado. */
export const actorProviderNoConfigurado: ActorProviderRutaDoc = Object.freeze({
  obtenerActor: () => null,
});

/**
 * Proveedor de actor autenticado vía JWT institucional con evaluación estricta de autorización
 * relacional (mitigación de BOLA / SEC-01).
 *
 * Jerarquía de autorización (fail-closed):
 * 1. SUPER_ADMIN / ADMIN / DIRECTOR -> Visibilidad institucional amplia.
 * 2. CIUDADANO / ESTUDIANTE -> Acceso estrictamente limitado a expedientes donde es titular (solicitante_id).
 * 3. MESA_PARTES -> Acceso a expedientes en fases iniciales (REGISTRADO, RECEPCIONADO, EN_CALIFICACION) o de su área.
 * 4. Operadores de área -> Acceso si el expediente está asignado a su área o registra movimientos históricos en su unidad.
 * 5. Cualquier otro caso o error relacional -> Denegación de acceso (retorna false / 403 Forbidden).
 */
export function crearJwtActorProvider(pool: Pool): ActorProviderRutaDoc {
  return {
    async obtenerActor(req: Request): Promise<ActorRutaDoc | null> {
      const auth = req.headers.authorization;
      if (!auth || !auth.startsWith('Bearer ')) {
        return null;
      }
      const token = auth.slice(7).trim();
      let claims: ClaimsJwt;
      try {
        claims = verificarTokenAcceso(token);
      } catch {
        return null;
      }

      const usuarioId = claims.sub;
      const roles = claims.roles ?? [];

      const esPersonal = claims.ctx === 'PERSONAL';
      const rolesInstitucionales = esPersonal
        ? []
        : roles.filter((r) => r.toUpperCase() !== 'CIUDADANO');

      try {
        await validarEstadoSesionJwt(pool, claims, {
          exigirInstitucional: !esPersonal && rolesInstitucionales.length > 0,
        });
      } catch {
        return null;
      }

      let idPersona: string | null = null;
      let areaId: string | null = null;

      try {
        const resUser = await pool.query<{ id_persona: string | null; area_id: string | null }>(
          `SELECT u.id_persona::text AS id_persona,
                  COALESCE(rol_area.area_id, p.area_id)::text AS area_id
             FROM sigd_auth.cuenta_usuario u
        LEFT JOIN sigd_auth.perfil_usuario p ON p.id_usuario = u.id_usuario
        LEFT JOIN LATERAL (
          SELECT ur.area_id
            FROM sigd_org.usuario_rol ur
            JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
           WHERE ur.id_usuario = u.id_usuario
             AND r.codigo = ANY($2::text[])
             AND ur.vigente_desde <= now()
             AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
           ORDER BY ur.vigente_desde DESC
           LIMIT 1
        ) rol_area ON true
            WHERE u.id_usuario = $1 AND u.activo = true`,
          [usuarioId, roles],
        );
        if (resUser.rows.length === 0) {
          const resSimple = await pool.query<{ id_persona: string | null }>(
            `SELECT id_persona::text FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1`,
            [usuarioId],
          );
          if (resSimple.rows && resSimple.rows.length > 0) {
            idPersona = resSimple.rows[0].id_persona;
          } else {
            return null;
          }
        } else {
          idPersona = resUser.rows[0].id_persona;
          areaId = resUser.rows[0].area_id;
        }
      } catch {
        return null;
      }

      const contextoOperacion: 'PERSONAL' | 'INSTITUCIONAL' =
        claims.ctx === 'PERSONAL' ? 'PERSONAL' : 'INSTITUCIONAL';
      const modoEstricto = esModoEstrictoAutorizacion();
      let esSoloTecnicoSinAccesoExpedientes = false;
      if (modoEstricto && contextoOperacion === 'INSTITUCIONAL') {
        const resTecnico = await new AuthorizationService(pool).autorizar({
          usuarioId,
          rolesDeclarados: roles,
          accion: 'EXPEDIENTE_VER',
          contextoOperacion,
          modoEstricto: true,
        });
        if (!resTecnico.autorizado && resTecnico.codigoDenegacion === 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES') {
          esSoloTecnicoSinAccesoExpedientes = true;
        }
      }
      const esAdminOInstitucional =
        !modoEstricto &&
        contextoOperacion === 'INSTITUCIONAL' &&
        roles.some((r) => ['SUPERADMINISTRADOR', 'ADMINISTRADOR', 'DIRECTOR'].includes(r));

      const puedeVerExpediente = async (idExpediente: string): Promise<boolean> => {
        if (esSoloTecnicoSinAccesoExpedientes) {
          return false;
        }
        if (esAdminOInstitucional) {
          return true;
        }

        try {
          const resExp = await pool.query<{
            solicitante_id: string | null;
            area_destino_id: string | null;
            estado: string;
          }>(
            `SELECT solicitante_id::text AS solicitante_id,
                    area_destino_id::text AS area_destino_id,
                    estado
               FROM sigd_tra.expediente
              WHERE expediente_id = $1::uuid`,
            [idExpediente],
          );

          if (!resExp.rows || resExp.rows.length === 0) {
            return false;
          }

          const exp = {
            ...resExp.rows[0],
            modalidad_entrega: null as string | null,
            usuario_asignado_id: null as string | null,
          };
          try {
            const resExtra = await pool.query<{
              area_actual_id: string | null;
              estado_nuevo: string | null;
              usuario_asignado_id: string | null;
              persona_asignada_id: string | null;
              modalidad: string | null;
            }>(
              `SELECT u.area_actual_id,
                      u.estado_nuevo,
                      COALESCE(ea.id_usuario::text, u.usuario_asignado_id::text) AS usuario_asignado_id,
                      COALESCE(ea.id_persona::text, u.persona_asignada_id::text) AS persona_asignada_id,
                      ec.modalidad
                 FROM sigd_tra.expediente e
                 LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
                 LEFT JOIN sigd_rut.expediente_asignacion ea ON ea.expediente_id = e.expediente_id AND ea.activo = true
                 LEFT JOIN sigd_tra.expediente_entrega_configuracion ec ON ec.expediente_id = e.expediente_id
                WHERE e.expediente_id = $1::uuid
                ORDER BY ea.asignado_en DESC NULLS LAST
                LIMIT 1`,
              [idExpediente],
            );
            const extra = resExtra.rows?.[0];
            if (extra) {
              if (extra.area_actual_id) exp.area_destino_id = extra.area_actual_id;
              if (extra.estado_nuevo) exp.estado = extra.estado_nuevo;
              exp.usuario_asignado_id = extra.usuario_asignado_id ?? null;
              (exp as { persona_asignada_id?: string | null }).persona_asignada_id = extra.persona_asignada_id ?? null;
              exp.modalidad_entrega = extra.modalidad ?? null;
            }
          } catch {
            // Entornos unitarios mockeados sin estado_actual_expediente / entrega_configuracion
          }

          // 1. Titularidad del expediente (para administrados o cualquier usuario titular)
          if (idPersona && exp.solicitante_id === idPersona) {
            return true;
          }

          // En contexto PERSONAL no aplica ninguna facultad institucional ajena
          if (contextoOperacion === 'PERSONAL') {
            return false;
          }

          if (modoEstricto) {
            const authz = new AuthorizationService(pool);
            const decision = await authz.autorizar({
              usuarioId,
              rolesDeclarados: roles,
              accion: 'EXPEDIENTE_VER',
              contextoOperacion,
              modoEstricto: true,
              recurso: {
                tipo: 'EXPEDIENTE',
                id: idExpediente,
                areaId: exp.area_destino_id ?? undefined,
                areaCustodiaActualId: exp.area_destino_id ?? undefined,
                propietarioPersonaId: exp.solicitante_id ?? undefined,
                expedienteAsignadoAUsuarioId: exp.usuario_asignado_id ?? undefined,
              },
            });
            if (decision.autorizado) {
              return true;
            }
            if (
              decision.codigoDenegacion === 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES' ||
              decision.reglaDenegacion === 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES' ||
              decision.reglaDenegacion === 'TECNICO_SIN_LECTURA_SUSTANTIVA'
            ) {
              return false;
            }
            // Operadores de Mesa de Partes en fases de ingreso o entrega presencial en resueltos
            if (roles.includes('MESA_PARTES')) {
              if (['REGISTRADO', 'PENDIENTE_PAGO', 'RECEPCIONADO', 'EN_CALIFICACION'].includes(exp.estado)) {
                return true;
              }
              if (exp.estado === 'RESUELTO' && exp.modalidad_entrega === 'RECOJO_PRESENCIAL') {
                return true;
              }
            }
            // Operador de área que intervino históricamente en movimientos del expediente
            if (areaId) {
              const resMov = await pool.query(
                `SELECT 1 FROM sigd_rut.movimiento_tramite
                  WHERE expediente_id = $1::uuid
                    AND (
                      datos->>'areaId' = $2::text OR
                      datos->>'areaOrigenId' = $2::text OR
                      datos->>'area_destino_id' = $2::text OR
                      datos->>'area_origen_id' = $2::text OR
                      usuario_operador_id = $3::bigint
                    )
                  LIMIT 1`,
                [idExpediente, areaId, resolverOperadorBigInt(usuarioId)],
              );
              if (resMov.rows && resMov.rows.length > 0) {
                return true;
              }
            }
            return false;
          }

          // Si es rol exclusivo de administrado y no es el solicitante -> denegar acceso
          if (roles.every((r) => ['CIUDADANO', 'ESTUDIANTE'].includes(r))) {
            return false;
          }

          // 2. Operadores de Mesa de Partes / Ventanilla (fases de ingreso, su área, o entrega presencial en resueltos)
          if (roles.includes('MESA_PARTES')) {
            if (['REGISTRADO', 'PENDIENTE_PAGO', 'RECEPCIONADO', 'EN_CALIFICACION'].includes(exp.estado)) {
              return true;
            }
            if (exp.estado === 'RESUELTO' && exp.modalidad_entrega === 'RECOJO_PRESENCIAL') {
              return true;
            }
            if (areaId && exp.area_destino_id === areaId) {
              return true;
            }
          }

          // 3. Operador asignado al área destino/actual o asignación nominal activa en BD
          if (areaId && exp.area_destino_id === areaId) {
            return true;
          }
          if (
            !esSoloTecnicoSinAccesoExpedientes &&
            roles.some((r) => ['ESPECIALISTA', 'SECRETARIO'].includes(r)) &&
            (exp.usuario_asignado_id === usuarioId ||
              Boolean(
                idPersona &&
                  (exp as { persona_asignada_id?: string | null }).persona_asignada_id === idPersona,
              ))
          ) {
            return true;
          }

          // 4. Operador de área que intervino en el flujo histórico de movimientos (esquema físico real)
          if (areaId) {
            const resMov = await pool.query(
              `SELECT 1 FROM sigd_rut.movimiento_tramite
                WHERE expediente_id = $1::uuid
                  AND (
                    datos->>'areaId' = $2::text OR
                    datos->>'areaOrigenId' = $2::text OR
                    datos->>'area_destino_id' = $2::text OR
                    datos->>'area_origen_id' = $2::text OR
                    usuario_operador_id = $3::bigint
                  )
                LIMIT 1`,
              [idExpediente, areaId, resolverOperadorBigInt(usuarioId)],
            );
            if (resMov.rows && resMov.rows.length > 0) {
              return true;
            }
          }

          return false;
        } catch {
          return false;
        }
      };

      return {
        id: usuarioId,
        idPersona,
        roles,
        contextoOperacion,
        unidadOrganicaId: areaId,
        puedeVerExpediente,
        esSoloTecnicoSinAccesoExpedientes,
      };
    },
  };
}
