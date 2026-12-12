import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  esAutoridadCompetenteEnDependencia,
  evaluarAutorizacionComunicacion,
} from './autorizacionComunicacion.service.js';
import type { ActorResueltoEnriquecido } from './comunicacionEnvio.service.js';
import { obtenerPoliticaComunicacionDocumental } from './politicasComunicacion.service.js';

type Conexion = Pool | PoolClient;

export const asignarEntregaInternaSchema = z
  .object({
    asignadoAUsuarioId: z.string().uuid('Debe seleccionar un integrante válido del área.'),
    motivo: z.string().trim().min(5, 'Indique el motivo de la asignación interna (mín. 5 caracteres).').max(800),
    versionConcurrencia: z.number().int().positive().optional(),
  })
  .strict();

export const observarYDevolverEntregaSchema = z
  .object({
    motivo: z.string().trim().min(10, 'El motivo de la observación y devolución debe tener al menos 10 caracteres.').max(1500),
    documentoObservacionId: z.string().uuid().optional().nullable(),
    versionConcurrencia: z.number().int().positive().optional(),
  })
  .strict();

export const verificarSubsanacionEntregaSchema = z
  .object({
    documentoSubsanacionId: z.string().uuid('Debe indicar el nuevo documento de subsanación recibido.'),
    conforme: z.boolean(),
    observaciones: z.string().trim().min(5, 'Indique las observaciones de verificación (mín. 5 caracteres).').max(1200),
    versionConcurrencia: z.number().int().positive().optional(),
  })
  .strict();

export const revisarDocumentoDigitalizadoSchema = z
  .object({
    resultado: z.enum(['CONFORME', 'OBSERVADO']),
    observacion: z.string().trim().max(1200).optional().nullable(),
  })
  .strict()
  .refine(
    (d) => d.resultado === 'CONFORME' || Boolean(d.observacion && d.observacion.trim().length >= 10),
    {
      message: 'Cuando se observa un documento físico digitalizado debe indicarse un motivo de al menos 10 caracteres.',
      path: ['observacion'],
    },
  );

const TIPOS_COMPETENCIA_PERSONAL_INDELEGABLE = new Set([
  'DICTAMEN',
  'ACTA',
  'ACTA_CIERRE_ARCHIVO',
  'CERTIFICADO',
  'CERTIFICADO_ESTUDIOS',
  'CERTIFICADO_IDIOMAS',
  'CERTIFICADO_INGLES',
  'RESOLUCION_DIRECTORAL',
  'CONSTANCIA_EXPEDITO',
]);

export interface AsignacionInternaDTO {
  asignacionId: string;
  entregaId: string;
  comunicacionId: string;
  areaId: string;
  asignadoPorNombre: string;
  asignadoPorCargo: string;
  asignadoAUsuarioId: string;
  asignadoANombre: string;
  asignadoACargo: string;
  motivo: string;
  estado: string;
  creadoEn: string;
}

export interface DocumentoDigitalizadoExpedienteDTO {
  documentoAdjuntoId: string;
  expedienteId: string;
  nombreArchivo: string;
  tipoDocumentalCodigo: string | null;
  tipoDocumentalNombre: string | null;
  modalidadOrigen: 'FISICO_DIGITALIZADO' | 'COPIA_DIGITALIZADA' | 'ELECTRONICO_SIGD';
  categoriaFisica: string;
  procedencia: string;
  paginas: number;
  folioInicio: number | null;
  folioFin: number | null;
  sha256: string;
  tamanoBytes: number;
  incorporadoPorNombre: string;
  fechaIncorporacion: string;
  contieneFirmaManuscritaFisica: boolean;
  esFirmaDigitalCriptografica: false;
  esSustentoObligatorio: boolean;
  estadoRevision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
  revisadoPorNombre: string | null;
  revisadoEn: string | null;
  observacionRevision: string | null;
  documentoSubsanacionDeId: string | null;
  avisoIntegridad: string;
}

/**
 * Permite al responsable/autoridad de un área asignar internamente una entrega recibida
 * a otro integrante vigente de la misma área, registrando quién asignó, a quién, cuándo y por qué.
 * Protege competencias personales obligatorias: no permite delegar firma/calificación ni actuaciones
 * indelegables a personal de apoyo/secretaría sin competencia autorizada.
 */
export async function asignarEntregaInterna(
  pool: Pool,
  entregaId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<AsignacionInternaDTO> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }
  const input = asignarEntregaInternaSchema.parse(payloadRaw);
  const { actor, nombreCompleto } = actorResuelto;

  if (actor.contextoEsPersonal || actor.contextoRevocado || actor.requiereSeleccionContexto) {
    throw new ForbiddenError({ detail: 'Debe operar bajo un contexto institucional vigente para asignar documentos.' });
  }

  const esAutoridad = esAutoridadCompetenteEnDependencia(actor);
  if (!esAutoridad) {
    throw new ForbiddenError({
      detail: 'Solo el responsable, jefe o autoridad vigente del área puede asignar documentos internamente.',
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const entRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      area_destino_id: string;
      area_destino_codigo: string;
      es_envio_nominado: boolean;
      usuario_destino_id: string | null;
      rol_destinatario: string;
      finalidad: string;
      estado_destinatario: string;
      version_concurrencia: number;
      tipo_codigo: string;
      documento_id: string;
      expediente_id: string | null;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, cd.area_destino_id::text, cd.area_destino_codigo,
              cd.es_envio_nominado, cd.usuario_destino_id::text, cd.rol_destinatario, cd.finalidad,
              cd.estado_destinatario, cd.version_concurrencia, d.tipo_codigo, ci.documento_id::text,
              COALESCE(ci.expediente_id, d.expediente_id)::text AS expediente_id
         FROM sigd_doc.comunicacion_destinatario cd
         JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
         JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
        WHERE cd.entrega_id = $1::uuid
        FOR UPDATE OF cd`,
      [entregaId],
    );

    if (entRes.rows.length !== 1) {
      throw new NotFoundError({ detail: 'Entrega documental no encontrada.' });
    }
    const ent = entRes.rows[0];

    if (!actor.areaActivaId || actor.areaActivaId !== ent.area_destino_id) {
      throw new ForbiddenError({
        detail: `Solo el responsable del área destinataria (${ent.area_destino_codigo}) puede asignar internamente esta entrega.`,
      });
    }

    if (input.versionConcurrencia !== undefined && input.versionConcurrencia !== Number(ent.version_concurrencia)) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_ENTREGA',
        detail: 'La entrega fue actualizada por otro usuario. Recargue antes de reasignar.',
      });
    }

    if (['ATENDIDO_CONFORME', 'CERRADO_CONOCIMIENTO', 'CERRADO_DESFAVORABLE', 'ARCHIVADO', 'SUSTITUIDO_O_SIN_EFECTO'].includes(ent.estado_destinatario)) {
      throw new ConflictError({
        code: 'ENTREGA_YA_CERRADA',
        detail: `No se puede asignar internamente una entrega en estado ${ent.estado_destinatario}.`,
      });
    }

    // Verificar integrante destino dentro de la MISMA área y evaluar competencias
    const uDestRes = await client.query<{
      id_usuario: string;
      nombre: string;
      cargo_nombre: string | null;
      roles: string[] | null;
      pertenece: boolean;
    }>(
      `SELECT u.id_usuario::text,
              COALESCE(pn.nombre_completo, u.usuario) AS nombre,
              (SELECT c.nombre
                 FROM sigd_org.asignacion_personal ap
                 LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                WHERE ap.id_usuario = u.id_usuario
                  AND ap.area_id = $2::uuid
                  AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                LIMIT 1) AS cargo_nombre,
              ARRAY(
                SELECT DISTINCT r.codigo
                  FROM sigd_org.usuario_rol ur
                  JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
                 WHERE ur.id_usuario = u.id_usuario
                   AND (ur.area_id IS NULL OR ur.area_id = $2::uuid)
                   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
              ) AS roles,
              (
                EXISTS (
                  SELECT 1 FROM sigd_org.asignacion_personal ap
                   WHERE ap.id_usuario = u.id_usuario
                     AND ap.area_id = $2::uuid
                     AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                ) OR EXISTS (
                  SELECT 1 FROM sigd_org.usuario_rol ur
                   WHERE ur.id_usuario = u.id_usuario
                     AND ur.area_id = $2::uuid
                     AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
                )
              ) AS pertenece
         FROM sigd_auth.cuenta_usuario u
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
        WHERE u.id_usuario = $1::uuid AND u.activo = TRUE
        LIMIT 1`,
      [input.asignadoAUsuarioId, ent.area_destino_id],
    );

    if (uDestRes.rows.length !== 1 || !uDestRes.rows[0].pertenece) {
      throw new ValidationError({
        invalidParams: [
          { name: 'asignadoAUsuarioId', reason: 'El trabajador seleccionado no pertenece de forma vigente a esta área.' },
        ],
      });
    }
    const uDest = uDestRes.rows[0];
    const rolesDest = uDest.roles ?? [];

    // Regla dinámica de protección de competencias exigidas por el procedimiento y la actuación (Secc. 9 / Brecha 6)
    const politica = obtenerPoliticaComunicacionDocumental(ent.tipo_codigo);
    let competenciaExigidaPorProcedimiento: string | null = null;
    if (ent.expediente_id) {
      await client.query('SAVEPOINT sp_comp_procedimiento').catch(() => {});
      try {
        const procRes = await client.query<{
          procedimiento_codigo: string | null;
          procedimiento_nombre: string | null;
          tiene_evaluador_activo: boolean;
        }>(
          `SELECT t.codigo AS procedimiento_codigo,
                  t.denominacion AS procedimiento_nombre,
                  EXISTS (
                    SELECT 1 FROM sigd_rut.expediente_evaluador ea
                     WHERE ea.expediente_id = e.expediente_id AND ea.activo = TRUE
                  ) AS tiene_evaluador_activo
             FROM sigd_doc.expediente e
             LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
            WHERE e.expediente_id = $1::uuid
            LIMIT 1`,
          [ent.expediente_id],
        );
        const proc = procRes.rows[0];
        if (proc) {
          const cod = (proc.procedimiento_codigo || '').toUpperCase();
          const areaUpper = ent.area_destino_codigo.toUpperCase();
          if (proc.tiene_evaluador_activo) {
            competenciaExigidaPorProcedimiento =
              'El expediente tiene un evaluador designado activo; la actuación evaluativa no puede delegarse a personal de apoyo.';
          } else if (
            (cod === 'SUZ26-035' || cod === 'SUZ26-034') &&
            areaUpper.startsWith('COORD_') &&
            ent.finalidad !== 'PARA_CONOCIMIENTO'
          ) {
            competenciaExigidaPorProcedimiento =
              'La verificación y consolidación académica del Certificado de Estudios en Coordinación exige competencia de Coordinador de Programa.';
          } else if (cod === 'SUZ26-006' && (areaUpper.includes('IDIOMA') || areaUpper === 'CI' || areaUpper.startsWith('COORD_'))) {
            competenciaExigidaPorProcedimiento =
              'La gestión de evaluación del Certificado de Inglés exige competencia de responsable del Centro de Idiomas o docente evaluador.';
          }
        }
        await client.query('RELEASE SAVEPOINT sp_comp_procedimiento').catch(() => {});
      } catch {
        await client.query('ROLLBACK TO SAVEPOINT sp_comp_procedimiento').catch(() => {});
        await client.query('RELEASE SAVEPOINT sp_comp_procedimiento').catch(() => {});
      }
    }

    const exigeActuacionPersonal =
      Boolean(competenciaExigidaPorProcedimiento) ||
      ent.es_envio_nominado ||
      ent.finalidad === 'PARA_APROBACION' ||
      TIPOS_COMPETENCIA_PERSONAL_INDELEGABLE.has(ent.tipo_codigo.toUpperCase()) ||
      politica.exigeAutoridadParaEnvio;

    const tieneCompetenciaAutorizada = rolesDest.some((r) =>
      ['DIRECTOR', 'COORDINADOR_AREA', 'JEFE_UNIDAD_ACADEMICA', 'SECRETARIO', 'EVALUADOR', 'DOCENTE_EVALUADOR'].includes(r),
    );
    const esPerfilApoyoSinCompetencia =
      !tieneCompetenciaAutorizada &&
      (rolesDest.length === 0 ||
        rolesDest.includes('GESTOR_APOYO_AREA') ||
        rolesDest.includes('SECRETARIA_APOYO') ||
        rolesDest.includes('ADMINISTRATIVO'));

    if (exigeActuacionPersonal && esPerfilApoyoSinCompetencia) {
      throw new ForbiddenError({
        detail:
          competenciaExigidaPorProcedimiento ??
          'Bloqueo por competencia institucional: esta actuación exige intervención personal autorizada y no puede delegarse a personal de apoyo/secretaría sin facultad de calificación o firma.',
      });
    }

    // Marcar asignaciones activas previas como REASIGNADA
    await client.query(
      `UPDATE sigd_doc.comunicacion_asignacion_interna
          SET estado = 'REASIGNADA', actualizado_en = NOW()
        WHERE entrega_id = $1::uuid AND estado = 'ACTIVA'`,
      [entregaId],
    );

    const insAsig = await client.query<{ asignacion_id: string; creado_en: Date }>(
      `INSERT INTO sigd_doc.comunicacion_asignacion_interna (
         entrega_id, comunicacion_id, area_id,
         asignado_por_usuario_id, asignado_por_nombre_snapshot, asignado_por_cargo_snapshot,
         asignado_a_usuario_id, asignado_a_nombre_snapshot, asignado_a_cargo_snapshot,
         motivo, estado
       ) VALUES (
         $1::uuid, $2::uuid, $3::uuid,
         $4::uuid, $5, $6,
         $7::uuid, $8, $9,
         $10, 'ACTIVA'
       ) RETURNING asignacion_id::text, creado_en`,
      [
        entregaId,
        ent.comunicacion_id,
        ent.area_destino_id,
        actor.usuarioId,
        nombreCompleto,
        actor.cargoNombre ?? 'Responsable de Área',
        uDest.id_usuario,
        uDest.nombre,
        uDest.cargo_nombre ?? 'Integrante de Área',
        input.motivo.trim(),
      ],
    );

    await client.query(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET asignado_a_usuario_id = $2::uuid,
              asignado_a_nombre_snapshot = $3,
              asignado_por_usuario_id = $4::uuid,
              asignado_en = NOW(),
              asignacion_motivo = $5,
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid`,
      [entregaId, uDest.id_usuario, uDest.nombre, actor.usuarioId, input.motivo.trim()],
    );

    await client.query(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       ) VALUES (
         $1::uuid, $2::uuid, 'ATENCION_INICIADA', $3, $3,
         $4::uuid, $5::uuid, $6, $7,
         $8::uuid, $9, $10::jsonb
       )`,
      [
        ent.comunicacion_id,
        entregaId,
        ent.estado_destinatario,
        ent.documento_id,
        actor.usuarioId,
        nombreCompleto,
        actor.cargoNombre ?? 'Responsable de Área',
        ent.area_destino_id,
        `Asignación interna a ${uDest.nombre} (${uDest.cargo_nombre ?? 'Integrante'}): ${input.motivo.trim()}`,
        JSON.stringify({
          accion: 'ASIGNACION_INTERNA',
          asignacionId: insAsig.rows[0].asignacion_id,
          asignadoAUsuarioId: uDest.id_usuario,
          asignadoANombre: uDest.nombre,
          motivo: input.motivo.trim(),
        }),
      ],
    );

    await client.query('COMMIT');
    return {
      asignacionId: insAsig.rows[0].asignacion_id,
      entregaId,
      comunicacionId: ent.comunicacion_id,
      areaId: ent.area_destino_id,
      asignadoPorNombre: nombreCompleto,
      asignadoPorCargo: actor.cargoNombre ?? 'Responsable de Área',
      asignadoAUsuarioId: uDest.id_usuario,
      asignadoANombre: uDest.nombre,
      asignadoACargo: uDest.cargo_nombre ?? 'Integrante de Área',
      motivo: input.motivo.trim(),
      estado: 'ACTIVA',
      creadoEn: insAsig.rows[0].creado_en.toISOString(),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Observa y devuelve formalmente un documento recibido al funcionario/área emisora
 * sin sobrescribir ni alterar el documento original (Bloque 3, Secc. 10).
 */
export async function observarYDevolverEntrega(
  pool: Pool,
  entregaId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  entregaId: string;
  comunicacionId: string;
  estadoAnterior: string;
  estadoNuevo: 'PENDIENTE_INFO_COMPLEMENTARIA';
  motivo: string;
  observadoEn: string;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }
  const input = observarYDevolverEntregaSchema.parse(payloadRaw);
  const { actor, nombreCompleto } = actorResuelto;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const entRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      area_destino_id: string;
      usuario_destino_id: string | null;
      es_envio_nominado: boolean;
      rol_destinatario: 'PRINCIPAL' | 'COPIA';
      estado_destinatario: string;
      version_concurrencia: number;
      documento_id: string;
      tipo_codigo: string;
      area_emisora_id: string;
      enviado_por_usuario_id: string;
      estado_comunicacion: string;
      institucion_id: string;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, cd.area_destino_id::text,
              cd.usuario_destino_id::text, cd.es_envio_nominado, cd.rol_destinatario,
              cd.estado_destinatario, cd.version_concurrencia,
              ci.documento_id::text, d.tipo_codigo, ci.area_emisora_id::text,
              ci.enviado_por_usuario_id::text, ci.estado_comunicacion, ci.institucion_id::text
         FROM sigd_doc.comunicacion_destinatario cd
         JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
         JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
        WHERE cd.entrega_id = $1::uuid
        FOR UPDATE OF cd`,
      [entregaId],
    );

    if (entRes.rows.length !== 1) {
      throw new NotFoundError({ detail: 'Entrega documental no encontrada.' });
    }
    const ent = entRes.rows[0];

    const auth = evaluarAutorizacionComunicacion(actor, 'RESPONDER', {
      tipoCodigo: ent.tipo_codigo,
      areaEmisoraId: ent.area_emisora_id,
      enviadoPorUsuarioId: ent.enviado_por_usuario_id,
      estadoComunicacion: ent.estado_comunicacion as never,
      entregaDestino: {
        areaDestinoId: ent.area_destino_id,
        usuarioDestinoId: ent.usuario_destino_id,
        esEnvioNominado: Boolean(ent.es_envio_nominado),
        rolDestinatario: ent.rol_destinatario,
        estadoDestinatario: ent.estado_destinatario as never,
      },
    });
    if (!auth.autorizado || ent.rol_destinatario !== 'PRINCIPAL') {
      throw new ForbiddenError({
        detail: auth.detalle || 'Solo el destinatario principal autorizado puede observar y devolver este documento.',
      });
    }

    if (input.versionConcurrencia !== undefined && input.versionConcurrencia !== Number(ent.version_concurrencia)) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_ENTREGA',
        detail: 'El estado de la entrega cambió antes de registrar la observación.',
      });
    }

    if (!['RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL'].includes(ent.estado_destinatario)) {
      throw new ConflictError({
        code: 'ESTADO_NO_OBSERVABLE',
        detail: `Para observar y devolver un documento debe confirmar primero su recepción (estado actual: ${ent.estado_destinatario}).`,
      });
    }

    const upd = await client.query<{ observado_en: Date }>(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = 'PENDIENTE_INFO_COMPLEMENTARIA',
              observado_motivo = $2,
              observado_por_usuario_id = $3::uuid,
              observado_en = NOW(),
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid
        RETURNING observado_en`,
      [entregaId, input.motivo.trim(), actor.usuarioId],
    );

    if (input.documentoObservacionId) {
      await client.query(
        `INSERT INTO sigd_doc.documento_relacion (
           institucion_id, documento_origen_id, documento_destino_id, tipo_relacion,
           es_continuidad_formal, observacion, creado_por
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'OBSERVACION', TRUE, $4, $5::uuid)
         ON CONFLICT DO NOTHING`,
        [ent.institucion_id, ent.documento_id, input.documentoObservacionId, input.motivo.trim(), actor.usuarioId],
      );
    }

    await client.query(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       ) VALUES (
         $1::uuid, $2::uuid, 'SOLICITUD_INFO_COMPLEMENTARIA', $3, 'PENDIENTE_INFO_COMPLEMENTARIA',
         $4::uuid, $5::uuid, $6, $7,
         $8::uuid, $9, $10::jsonb
       )`,
      [
        ent.comunicacion_id,
        entregaId,
        ent.estado_destinatario,
        input.documentoObservacionId ?? ent.documento_id,
        actor.usuarioId,
        nombreCompleto,
        actor.cargoNombre ?? 'Funcionario Receptor',
        ent.area_destino_id,
        `Documento observado y devuelto al emisor para corrección: ${input.motivo.trim()}`,
        JSON.stringify({
          accion: 'OBSERVAR_Y_DEVOLVER',
          documentoOriginalConservadoId: ent.documento_id,
          documentoObservacionId: input.documentoObservacionId ?? null,
        }),
      ],
    );

    await client.query('COMMIT');
    return {
      entregaId,
      comunicacionId: ent.comunicacion_id,
      estadoAnterior: ent.estado_destinatario,
      estadoNuevo: 'PENDIENTE_INFO_COMPLEMENTARIA',
      motivo: input.motivo.trim(),
      observadoEn: upd.rows[0].observado_en.toISOString(),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Permite al receptor verificar la subsanación recibida (nuevo documento vinculado sin sobrescribir el original).
 */
export async function verificarSubsanacionEntrega(
  pool: Pool,
  entregaId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  entregaId: string;
  estadoNuevo: 'EN_ATENCION' | 'PENDIENTE_INFO_COMPLEMENTARIA';
  conforme: boolean;
  documentoSubsanacionId: string;
  verificadoEn: string;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }
  const input = verificarSubsanacionEntregaSchema.parse(payloadRaw);
  const { actor, nombreCompleto } = actorResuelto;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const entRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      area_destino_id: string;
      estado_destinatario: string;
      version_concurrencia: number;
      documento_id: string;
      institucion_id: string;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, cd.area_destino_id::text,
              cd.estado_destinatario, cd.version_concurrencia, ci.documento_id::text, ci.institucion_id::text
         FROM sigd_doc.comunicacion_destinatario cd
         JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
        WHERE cd.entrega_id = $1::uuid
        FOR UPDATE OF cd`,
      [entregaId],
    );

    if (entRes.rows.length !== 1) {
      throw new NotFoundError({ detail: 'Entrega documental no encontrada.' });
    }
    const ent = entRes.rows[0];

    if (!actor.areaActivaId || actor.areaActivaId !== ent.area_destino_id) {
      throw new ForbiddenError({ detail: 'Solo el área receptora puede verificar la subsanación de este documento.' });
    }
    if (input.documentoSubsanacionId === ent.documento_id) {
      throw new ValidationError({
        invalidParams: [{ name: 'documentoSubsanacionId', reason: 'La subsanación debe ser un nuevo documento; nunca se sobrescribe el original.' }],
      });
    }

    const estadoNuevo = input.conforme ? 'EN_ATENCION' : 'PENDIENTE_INFO_COMPLEMENTARIA';
    const upd = await client.query<{ actualizado_en: Date }>(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = $2,
              subsanado_documento_id = CASE WHEN $3::boolean THEN $4::uuid ELSE subsanado_documento_id END,
              subsanado_en = CASE WHEN $3::boolean THEN NOW() ELSE subsanado_en END,
              observado_motivo = CASE WHEN $3::boolean THEN observado_motivo ELSE $5 END,
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid
        RETURNING actualizado_en`,
      [entregaId, estadoNuevo, input.conforme, input.documentoSubsanacionId, input.observaciones.trim()],
    );

    await client.query(
      `INSERT INTO sigd_doc.documento_relacion (
         institucion_id, documento_origen_id, documento_destino_id, tipo_relacion,
         es_continuidad_formal, observacion, creado_por
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'SUBSANACION', TRUE, $4, $5::uuid)
       ON CONFLICT DO NOTHING`,
      [ent.institucion_id, ent.documento_id, input.documentoSubsanacionId, input.observaciones.trim(), actor.usuarioId],
    );

    await client.query(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       ) VALUES (
         $1::uuid, $2::uuid, $3, $4, $5,
         $6::uuid, $7::uuid, $8, $9,
         $10::uuid, $11, $12::jsonb
       )`,
      [
        ent.comunicacion_id,
        entregaId,
        input.conforme ? 'SUBSANACION_RECIBIDA' : 'SOLICITUD_INFO_COMPLEMENTARIA',
        ent.estado_destinatario,
        estadoNuevo,
        input.documentoSubsanacionId,
        actor.usuarioId,
        nombreCompleto,
        actor.cargoNombre ?? 'Funcionario Receptor',
        ent.area_destino_id,
        input.conforme
          ? `Subsanación verificada conforme: ${input.observaciones.trim()}`
          : `Subsanación observada nuevamente: ${input.observaciones.trim()}`,
        JSON.stringify({
          conforme: input.conforme,
          documentoSubsanacionId: input.documentoSubsanacionId,
          documentoOriginalId: ent.documento_id,
        }),
      ],
    );

    await client.query('COMMIT');
    return {
      entregaId,
      estadoNuevo,
      conforme: input.conforme,
      documentoSubsanacionId: input.documentoSubsanacionId,
      verificadoEn: upd.rows[0].actualizado_en.toISOString(),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Lista todos los documentos físicos digitalizados de un expediente con sus metadatos
 * de procedencia, páginas, foliación, SHA-256 y estado de verificación del receptor.
 */
export async function listarDocumentosDigitalizadosExpediente(
  db: Conexion,
  expedienteId: string,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<DocumentoDigitalizadoExpedienteDTO[]> {
  if (!z.string().uuid().safeParse(expedienteId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'expedienteId', reason: 'UUID de expediente inválido.' }] });
  }
  const { actor } = actorResuelto;
  if (actor.contextoEsPersonal || actor.contextoRevocado || actor.requiereSeleccionContexto) {
    throw new ForbiddenError({ detail: 'Se requiere un contexto institucional vigente.' });
  }

  const res = await db.query<{
    documento_adjunto_id: string;
    expediente_id: string;
    nombre_archivo: string;
    tipo_codigo: string | null;
    tipo_nombre: string | null;
    modalidad_origen: 'FISICO_DIGITALIZADO' | 'COPIA_DIGITALIZADA' | 'ELECTRONICO_SIGD';
    categoria_fisica: string;
    procedencia: string;
    paginas: number;
    folio_inicio: number | null;
    folio_fin: number | null;
    sha256: string;
    tamano_bytes: number;
    incorporado_por_nombre: string;
    creado_en: Date;
    contiene_firma_manuscrita_fisica: boolean;
    es_sustento_obligatorio: boolean;
    estado_revision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
    revisado_por_nombre: string | null;
    revisado_en: Date | null;
    observacion_revision: string | null;
    documento_subsanacion_de_id: string | null;
  }>(
    `SELECT dm.documento_adjunto_id::text,
            dm.expediente_id::text,
            da.nombre_archivo,
            td.codigo AS tipo_codigo,
            td.nombre AS tipo_nombre,
            dm.modalidad_origen,
            dm.categoria_fisica,
            dm.procedencia,
            dm.paginas,
            f.folio_inicio,
            f.folio_fin,
            da.sha256,
            da.tamano_bytes,
            dm.incorporado_por_nombre,
            dm.creado_en,
            dm.contiene_firma_manuscrita_fisica,
            dm.es_sustento_obligatorio,
            dm.estado_revision,
            dm.revisado_por_nombre,
            dm.revisado_en,
            dm.observacion_revision,
            dm.documento_subsanacion_de_id::text
       FROM sigd_doc.documento_digitalizado_meta dm
       JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id = dm.documento_adjunto_id
       LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = da.tipo_documental_id
       LEFT JOIN sigd_tra.expediente_documento_folio f
         ON f.expediente_id = dm.expediente_id AND f.id_documento = dm.documento_adjunto_id
      WHERE dm.expediente_id = $1::uuid
      ORDER BY dm.creado_en ASC`,
    [expedienteId],
  );

  return res.rows.map((r) => ({
    documentoAdjuntoId: r.documento_adjunto_id,
    expedienteId: r.expediente_id,
    nombreArchivo: r.nombre_archivo,
    tipoDocumentalCodigo: r.tipo_codigo,
    tipoDocumentalNombre: r.tipo_nombre,
    modalidadOrigen: r.modalidad_origen,
    categoriaFisica: r.categoria_fisica,
    procedencia: r.procedencia,
    paginas: Number(r.paginas),
    folioInicio: r.folio_inicio !== null ? Number(r.folio_inicio) : null,
    folioFin: r.folio_fin !== null ? Number(r.folio_fin) : null,
    sha256: r.sha256,
    tamanoBytes: Number(r.tamano_bytes),
    incorporadoPorNombre: r.incorporado_por_nombre,
    fechaIncorporacion: r.creado_en.toISOString(),
    contieneFirmaManuscritaFisica: Boolean(r.contiene_firma_manuscrita_fisica),
    esFirmaDigitalCriptografica: false,
    esSustentoObligatorio: Boolean(r.es_sustento_obligatorio),
    estadoRevision: r.estado_revision,
    revisadoPorNombre: r.revisado_por_nombre,
    revisadoEn: r.revisado_en ? r.revisado_en.toISOString() : null,
    observacionRevision: r.observacion_revision,
    documentoSubsanacionDeId: r.documento_subsanacion_de_id,
    avisoIntegridad:
      'Documento físico digitalizado (escaneado) — NO constituye firma digital criptográfica ni sustituye la verificación del original.',
  }));
}

/**
 * Permite al funcionario receptor verificar un documento físico digitalizado
 * (dar CONFORMIDAD u OBSERVAR con motivo obligatorio para devolución y subsanación).
 */
export async function revisarDocumentoDigitalizado(
  pool: Pool,
  documentoAdjuntoId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  documentoAdjuntoId: string;
  estadoRevision: 'CONFORME' | 'OBSERVADO';
  revisadoPorNombre: string;
  revisadoEn: string;
  observacion: string | null;
}> {
  if (!z.string().uuid().safeParse(documentoAdjuntoId).success) {
    throw new ValidationError({
      invalidParams: [{ name: 'documentoAdjuntoId', reason: 'UUID de documento digitalizado inválido.' }],
    });
  }
  const input = revisarDocumentoDigitalizadoSchema.parse(payloadRaw);
  const { actor, nombreCompleto } = actorResuelto;

  if (actor.contextoEsPersonal || actor.contextoRevocado || actor.requiereSeleccionContexto) {
    throw new ForbiddenError({ detail: 'Se requiere contexto institucional vigente para revisar documentos digitalizados.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const cur = await client.query<{
      documento_adjunto_id: string;
      incorporado_por_usuario_id: string;
      estado_revision: string;
    }>(
      `SELECT documento_adjunto_id::text, incorporado_por_usuario_id::text, estado_revision
         FROM sigd_doc.documento_digitalizado_meta
        WHERE documento_adjunto_id = $1::uuid
        FOR UPDATE`,
      [documentoAdjuntoId],
    );

    if (cur.rows.length !== 1) {
      throw new NotFoundError({ detail: 'Documento físico digitalizado no encontrado.' });
    }

    const upd = await client.query<{ revisado_en: Date }>(
      `UPDATE sigd_doc.documento_digitalizado_meta
          SET estado_revision = $2,
              revisado_por_usuario_id = $3::uuid,
              revisado_por_nombre = $4,
              revisado_en = NOW(),
              observacion_revision = $5,
              actualizado_en = NOW()
        WHERE documento_adjunto_id = $1::uuid
        RETURNING revisado_en`,
      [documentoAdjuntoId, input.resultado, actor.usuarioId, nombreCompleto, input.observacion?.trim() || null],
    );

    // Sincronización con SUZ26-035 y SUZ26-006 Certificados Físicos Digitalizados (cuando corresponde)
    await client.query('SAVEPOINT sp_rev_cert_est_sync').catch(() => undefined);
    try {
      const certSyncRes = await client.query<{
        tabla_origen: 'certificado_estudios_superiores' | 'certificado_ingles';
        certificado_id: string;
        expediente_id: string;
        modalidad_documento: string;
        estado: string;
        area_codigo: string | null;
      }>(
        `SELECT 'certificado_estudios_superiores'::text AS tabla_origen,
                c.certificado_id::text, c.expediente_id::text, c.modalidad_documento, c.estado,
                a.codigo AS area_codigo
           FROM sigd_doc.certificado_estudios_superiores c
           JOIN sigd_doc.expediente e ON e.expediente_id = c.expediente_id
           LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
           LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
          WHERE c.documento_adjunto_id = $1::uuid
            AND c.estado <> 'ANULADO'
         UNION ALL
         SELECT 'certificado_ingles'::text AS tabla_origen,
                ci.certificado_id::text, ci.expediente_id::text, ci.modalidad_documento, ci.estado,
                a.codigo AS area_codigo
           FROM sigd_doc.certificado_ingles ci
           JOIN sigd_doc.expediente e ON e.expediente_id = ci.expediente_id
           LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
           LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
          WHERE ci.documento_adjunto_id = $1::uuid
            AND ci.estado <> 'ANULADO'
          LIMIT 1`,
        [documentoAdjuntoId],
      );
      if (certSyncRes.rows.length === 1) {
        const cs = certSyncRes.rows[0];
        if (cs.modalidad_documento === 'FISICO_DIGITALIZADO') {
          if (!actor.roles.includes('SECRETARIO') || cs.area_codigo !== 'SEC') {
            throw new ForbiddenError({
              detail: 'Solo Secretaría Académica (SEC) con el expediente en custodia puede registrar la conformidad o observación del certificado físico digitalizado.',
            });
          }
          if (cs.estado === 'NOTIFICADO') {
            throw new ConflictError({
              code: 'CERTIFICADO_YA_ENTREGADO',
              detail: 'No es posible modificar la revisión documental de un certificado ya entregado.',
            });
          }
          const nuevoEstadoCert = input.resultado === 'CONFORME' ? 'DIGITALIZADO_CONFORME' : 'DIGITALIZADO_OBSERVADO';
          const tablaSql =
            cs.tabla_origen === 'certificado_ingles'
              ? 'sigd_doc.certificado_ingles'
              : 'sigd_doc.certificado_estudios_superiores';
          await client.query(
            `UPDATE ${tablaSql}
                SET estado = $2,
                    revisado_por = $3::uuid,
                    revisado_en = NOW()
              WHERE certificado_id = $1::uuid`,
            [cs.certificado_id, nuevoEstadoCert, actor.usuarioId],
          );
        }
      } else {
        const preVincRes = await client.query<{
          tramite_codigo: string | null;
          modalidad_certificado: string | null;
          categoria_fisica: string | null;
          area_codigo: string | null;
        }>(
          `SELECT tt.codigo AS tramite_codigo, e_tra.modalidad_certificado, dm.categoria_fisica,
                  a.codigo AS area_codigo
             FROM sigd_doc.documento_digitalizado_meta dm
             JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id = dm.documento_adjunto_id
             JOIN sigd_doc.expediente e ON e.expediente_id = da.expediente_id
             LEFT JOIN sigd_tra.expediente e_tra ON e_tra.expediente_id::text = e.expediente_id::text
             LEFT JOIN sigd_tra.tipo_tramite tt ON tt.tipo_tramite_id = e.tipo_tramite_id
             LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
             LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
            WHERE dm.documento_adjunto_id = $1::uuid
            LIMIT 1`,
          [documentoAdjuntoId],
        );
        const pv = preVincRes.rows[0];
        if (
          pv &&
          ['SUZ26-035', 'SUZ26-006'].includes(pv.tramite_codigo ?? '') &&
          pv.modalidad_certificado === 'FISICO_DIGITALIZADO' &&
          ['CERTIFICADO', 'DOCUMENTO_FIRMADO_SELLADO'].includes(pv.categoria_fisica ?? '')
        ) {
          if (!actor.roles.includes('SECRETARIO') || pv.area_codigo !== 'SEC') {
            throw new ForbiddenError({
              detail:
                'Solo Secretaría Académica (SEC) con el expediente en custodia puede registrar la conformidad o observación del certificado físico digitalizado.',
            });
          }
        }
      }
      await client.query('RELEASE SAVEPOINT sp_rev_cert_est_sync').catch(() => undefined);
    } catch (errSync) {
      await client.query('ROLLBACK TO SAVEPOINT sp_rev_cert_est_sync').catch(() => undefined);
      await client.query('RELEASE SAVEPOINT sp_rev_cert_est_sync').catch(() => undefined);
      if (errSync instanceof ForbiddenError || errSync instanceof ConflictError) {
        throw errSync;
      }
    }

    await client.query('COMMIT');
    return {
      documentoAdjuntoId,
      estadoRevision: input.resultado,
      revisadoPorNombre: nombreCompleto,
      revisadoEn: upd.rows[0].revisado_en.toISOString(),
      observacion: input.observacion?.trim() || null,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
