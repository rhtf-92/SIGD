import type { Pool, PoolClient } from 'pg';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

export const NOTA_MINIMA_APROBATORIA_IDIOMAS = 13.0;
export const CRITERIO_CALIFICACION_FUENTE = 'REGLA_ACADEMICA_PROYECTO';

export interface ActorCentroIdiomas {
  idUsuario: string;
  roles: readonly string[];
}

async function exigirOperadorCentroIdiomas(
  client: PoolClient,
  usuarioId: string,
  roles: readonly string[],
  expedienteId: string,
  permitirEvaluadorDesignado = false,
): Promise<{ areaCiId: string }> {
  if (roles.includes('CIUDADANO')) {
    throw new ForbiddenError({ detail: 'Las cuentas ciudadanas no pueden ejecutar actuaciones académicas del Centro de Idiomas.' });
  }
  await exigirNoAutoActuacionSobreExpedientePropio(client, usuarioId, expedienteId, 'operar trámite de Centro de Idiomas en');

  const ciAreaRes = await client.query<{ area_id: string }>(
    `SELECT area_id::text FROM sigd_org.area WHERE codigo = 'CI' AND vigente = TRUE LIMIT 1`,
  );
  const areaCiId = ciAreaRes.rows[0]?.area_id;
  if (!areaCiId) {
    throw new NotFoundError({ detail: 'El área Centro de Idiomas (CI) no está activa en Organicore.' });
  }

  const esOperadorCi = await client.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
        WHERE ur.id_usuario = $1::uuid
          AND ur.area_id = $2::uuid
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          AND rs.codigo <> 'CIUDADANO'
     ) AS ok`,
    [usuarioId, areaCiId],
  );

  if (esOperadorCi.rows[0]?.ok) {
    return { areaCiId };
  }

  if (permitirEvaluadorDesignado) {
    const esEval = await client.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_doc.examen_suficiencia_idiomas
          WHERE expediente_id = $1::uuid
            AND evaluador_usuario_id = $2::uuid
       ) AS ok`,
      [expedienteId, usuarioId],
    );
    if (esEval.rows[0]?.ok) {
      return { areaCiId };
    }
  }

  throw new ForbiddenError({
    detail: 'Solo el responsable autorizado del Centro de Idiomas (CI) o el evaluador formalmente designado puede realizar esta actuación.',
  });
}

async function obtenerExpedienteIdiomas(client: PoolClient, expedienteId: string) {
  const res = await client.query<{
    expediente_id: string;
    codigo_expediente: string;
    solicitante_id: string;
    codigo_tramite: string;
    denominacion: string;
    pago_verificado: boolean;
    tiene_vinculo_alumno: boolean;
  }>(
    `SELECT e.expediente_id::text, e.codigo_expediente, e.solicitante_id::text,
            t.codigo AS codigo_tramite, t.denominacion,
            EXISTS (
              SELECT 1 FROM sigd_tes.aplicacion_pago ap
              JOIN sigd_tes.pago p ON p.orden_id = ap.orden_id
             WHERE ap.expediente_id = e.expediente_id AND p.estado = 'VERIFICADO'
            ) AS pago_verificado,
            EXISTS (
              SELECT 1 FROM sigd_auth.vinculo_institucional vi
               WHERE vi.id_persona = e.solicitante_id
                 AND vi.estado = 'ACTIVO'
                 AND vi.tipo_vinculo IN ('ESTUDIANTE', 'EGRESADO')
            ) AS tiene_vinculo_alumno
       FROM sigd_doc.expediente e
       JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
      WHERE e.expediente_id = $1::uuid
        FOR UPDATE OF e`,
    [expedienteId],
  );
  if (!res.rows[0]) {
    throw new NotFoundError({ detail: 'Expediente no encontrado.' });
  }
  return res.rows[0];
}

export async function obtenerEstadoOperativoCentroIdiomas(pool: Pool, expedienteId: string, usuarioId?: string) {
  const expRes = await pool.query<{
    expediente_id: string;
    solicitante_id: string;
    codigo_expediente: string;
    codigo_tramite: string;
    denominacion: string;
    pago_verificado: boolean;
  }>(
    `SELECT e.expediente_id::text, e.solicitante_id::text, e.codigo_expediente, t.codigo AS codigo_tramite, t.denominacion,
            EXISTS (
              SELECT 1 FROM sigd_tes.aplicacion_pago ap
              JOIN sigd_tes.pago p ON p.orden_id = ap.orden_id
             WHERE ap.expediente_id = e.expediente_id AND p.estado = 'VERIFICADO'
            ) AS pago_verificado
       FROM sigd_doc.expediente e
       JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
      WHERE e.expediente_id = $1::uuid LIMIT 1`,
    [expedienteId],
  );
  const exp = expRes.rows[0];
  if (!exp || !['SUZ26-007', 'SUZ26-008', 'SUZ26-009'].includes(exp.codigo_tramite)) {
    return { aplicaCentroIdiomasOperativo: false };
  }

  let esTitularSolicitud = false;
  if (usuarioId) {
    const titRes = await pool.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM sigd_auth.cuenta_usuario
          WHERE id_usuario = $1::uuid AND id_persona = $2::uuid AND activo = TRUE
       ) AS ok`,
      [usuarioId, exp.solicitante_id],
    ).catch(() => ({ rows: [{ ok: false }] }));
    esTitularSolicitud = Boolean(titRes.rows[0]?.ok);
  }

  const [cursoRes, examenRes] = await Promise.all([
    pool.query(`SELECT * FROM sigd_doc.curso_idiomas_inscripcion WHERE expediente_id = $1::uuid LIMIT 1`, [expedienteId]).catch(() => ({ rows: [] })),
    pool.query(`SELECT * FROM sigd_doc.examen_suficiencia_idiomas WHERE expediente_id = $1::uuid LIMIT 1`, [expedienteId]).catch(() => ({ rows: [] })),
  ]);

  let historialExamen: unknown[] = [];
  if (examenRes.rows[0]?.examen_id) {
    const h = await pool.query(
      `SELECT * FROM sigd_doc.examen_suficiencia_historial WHERE examen_id = $1::uuid ORDER BY creado_en DESC`,
      [examenRes.rows[0].examen_id],
    ).catch(() => ({ rows: [] }));
    historialExamen = h.rows;
  }

  const examen = examenRes.rows[0] ?? null;
  const habilitaConstanciaSuficiencia = Boolean(
    examen &&
      examen.resultado === 'APROBADO' &&
      examen.asistencia === 'ASISTIO' &&
      examen.nota_obtenida !== null &&
      Number(examen.nota_obtenida) >= Number(examen.nota_minima_aprobatoria ?? NOTA_MINIMA_APROBATORIA_IDIOMAS) &&
      examen.conformidad_responsable_ci === true,
  );

  return {
    aplicaCentroIdiomasOperativo: true,
    esTitularSolicitud,
    codigoProcedimiento: exp.codigo_tramite,
    denominacion: exp.denominacion,
    cut: exp.codigo_expediente,
    pagoVerificado: exp.pago_verificado,
    esCurso: exp.codigo_tramite === 'SUZ26-007' || exp.codigo_tramite === 'SUZ26-008',
    esExamenSuficiencia: exp.codigo_tramite === 'SUZ26-009',
    reglaCalificacion: {
      escalaMin: 0,
      escalaMax: 20,
      notaMinimaAprobatoria: NOTA_MINIMA_APROBATORIA_IDIOMAS,
      fuente: CRITERIO_CALIFICACION_FUENTE,
      nota: 'Regla académica adoptada para el proyecto SIGD (0–20, mínima 13); no equivale a aprobación automática por pago ni asigna 0 por inasistencia.',
    },
    curso: cursoRes.rows[0] ?? null,
    examen,
    habilitaConstanciaSuficiencia,
    historialExamen,
  };
}

/**
 * Inscripción y programación operativa de Cursos del Centro de Idiomas (SUZ26-007 alumnos / SUZ26-008 externos).
 * Pagar el curso jamás implica aprobarlo: inicia en INSCRITO.
 */
export async function registrarInscripcionCursoIdiomas(
  pool: Pool,
  expedienteId: string,
  actor: ActorCentroIdiomas,
  input: {
    idioma: 'INGLES' | 'PORTUGUES';
    turno: 'MANANA' | 'TARDE' | 'NOCHE';
    condicionVerificada: boolean;
    periodoProgramado?: string;
    fechaInicio?: string;
    fechaFin?: string;
    docenteAsignado?: string;
    observaciones?: string;
  },
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirOperadorCentroIdiomas(client, actor.idUsuario, actor.roles, expedienteId);
    const exp = await obtenerExpedienteIdiomas(client, expedienteId);
    if (exp.codigo_tramite !== 'SUZ26-007' && exp.codigo_tramite !== 'SUZ26-008') {
      throw new ConflictError({
        code: 'PROCEDIMIENTO_NO_ES_CURSO_IDIOMAS',
        detail: 'La inscripción operativa de curso aplica exclusivamente a SUZ26-007 (alumnos) y SUZ26-008 (externos).',
      });
    }
    const condicion = exp.codigo_tramite === 'SUZ26-007' ? 'ALUMNO_IESTP' : 'EXTERNO';
    if (exp.codigo_tramite === 'SUZ26-007' && !input.condicionVerificada && !exp.tiene_vinculo_alumno) {
      throw new ValidationError({
        invalidParams: [{
          name: 'condicionVerificada',
          reason: 'Para SUZ26-007 (S/ 300.00) debe verificar expresamente la condición de alumno vigente del IESTP Suiza.',
        }],
      });
    }

    const res = await client.query(
      `INSERT INTO sigd_doc.curso_idiomas_inscripcion (
         expediente_id, tipo_tramite_codigo, condicion_solicitante, condicion_verificada,
         verificado_condicion_por, idioma, turno, periodo_programado, fecha_inicio, fecha_fin,
         docente_asignado, resultado_academico, observaciones, registrado_por
       ) VALUES (
         $1::uuid, $2, $3, $4,
         $5::uuid, $6, $7, $8, $9::date, $10::date,
         $11, 'INSCRITO', $12, $5::uuid
       )
       ON CONFLICT (expediente_id) DO UPDATE SET
         condicion_verificada = EXCLUDED.condicion_verificada,
         idioma = EXCLUDED.idioma,
         turno = EXCLUDED.turno,
         periodo_programado = COALESCE(EXCLUDED.periodo_programado, sigd_doc.curso_idiomas_inscripcion.periodo_programado),
         fecha_inicio = COALESCE(EXCLUDED.fecha_inicio, sigd_doc.curso_idiomas_inscripcion.fecha_inicio),
         fecha_fin = COALESCE(EXCLUDED.fecha_fin, sigd_doc.curso_idiomas_inscripcion.fecha_fin),
         docente_asignado = COALESCE(EXCLUDED.docente_asignado, sigd_doc.curso_idiomas_inscripcion.docente_asignado),
         observaciones = COALESCE(EXCLUDED.observaciones, sigd_doc.curso_idiomas_inscripcion.observaciones),
         actualizado_en = now()
       RETURNING *`,
      [
        expedienteId,
        exp.codigo_tramite,
        condicion,
        Boolean(input.condicionVerificada || exp.tiene_vinculo_alumno),
        actor.idUsuario,
        input.idioma,
        input.turno,
        input.periodoProgramado?.trim() ?? null,
        input.fechaInicio ?? null,
        input.fechaFin ?? null,
        input.docenteAsignado?.trim() ?? null,
        input.observaciones?.trim() ?? null,
      ],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_doc',
      tabla: 'curso_idiomas_inscripcion',
      operacion: 'INSERT',
      usuario_id: actor.idUsuario,
      datos_despues: {
        inscripcion_id: res.rows[0].inscripcion_id,
        expediente_id: expedienteId,
        codigo_tramite: exp.codigo_tramite,
        idioma: input.idioma,
        turno: input.turno,
        resultado_academico: res.rows[0].resultado_academico,
      },
    });
    await client.query('COMMIT');
    return { ok: true, curso: res.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function registrarResultadoCursoIdiomas(
  pool: Pool,
  expedienteId: string,
  actor: ActorCentroIdiomas,
  input: {
    asistenciaPorcentaje?: number;
    notaFinal?: number | null;
    resultadoAcademico: 'EN_CURSO' | 'APROBADO' | 'DESAPROBADO' | 'RETIRADO';
    observaciones?: string;
  },
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirOperadorCentroIdiomas(client, actor.idUsuario, actor.roles, expedienteId);

    if (input.resultadoAcademico === 'APROBADO') {
      if (input.notaFinal === undefined || input.notaFinal === null || input.notaFinal < NOTA_MINIMA_APROBATORIA_IDIOMAS) {
        throw new ValidationError({
          invalidParams: [{
            name: 'notaFinal',
            reason: `No se puede registrar APROBADO sin calificación mínima de ${NOTA_MINIMA_APROBATORIA_IDIOMAS} (escala 0–20). Pagar el curso no implica aprobarlo.`,
          }],
        });
      }
    }

    const res = await client.query(
      `UPDATE sigd_doc.curso_idiomas_inscripcion
          SET asistencia_porcentaje = COALESCE($2, asistencia_porcentaje),
              nota_final = COALESCE($3, nota_final),
              resultado_academico = $4,
              observaciones = COALESCE($5, observaciones),
              actualizado_en = now()
        WHERE expediente_id = $1::uuid
        RETURNING *`,
      [
        expedienteId,
        input.asistenciaPorcentaje ?? null,
        input.notaFinal ?? null,
        input.resultadoAcademico,
        input.observaciones?.trim() ?? null,
      ],
    );
    if (!res.rows[0]) {
      throw new NotFoundError({ detail: 'Debe registrar primero la inscripción del curso antes de asentar resultados académicos.' });
    }
    await registrarMutacion(client, {
      esquema: 'sigd_doc',
      tabla: 'curso_idiomas_inscripcion',
      operacion: 'UPDATE',
      usuario_id: actor.idUsuario,
      datos_despues: {
        expediente_id: expedienteId,
        nota_final: res.rows[0].nota_final,
        resultado_academico: res.rows[0].resultado_academico,
      },
    });
    await client.query('COMMIT');
    return { ok: true, curso: res.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * SUZ26-009: Programación y designación formal de evaluador por el Responsable del Centro de Idiomas.
 */
export async function programarExamenSuficiencia(
  pool: Pool,
  expedienteId: string,
  actor: ActorCentroIdiomas,
  input: {
    idioma: 'INGLES' | 'PORTUGUES';
    evaluadorUsuarioId?: string | null;
    evaluadorNombre: string;
    documentoDesignacion?: string;
    fechaProgramada: string;
    horaProgramada: string;
    lugarEvaluacion: string;
  },
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirOperadorCentroIdiomas(client, actor.idUsuario, actor.roles, expedienteId);
    const exp = await obtenerExpedienteIdiomas(client, expedienteId);
    if (exp.codigo_tramite !== 'SUZ26-009') {
      throw new ConflictError({
        code: 'PROCEDIMIENTO_NO_ES_EXAMEN_SUFICIENCIA',
        detail: 'La programación de Examen de Suficiencia aplica exclusivamente a SUZ26-009.',
      });
    }
    if (!exp.pago_verificado) {
      throw new ConflictError({
        code: 'PAGO_VERIFICADO_REQUERIDO',
        detail: 'El pago del Examen de Suficiencia (S/ 300.00) debe estar VERIFICADO en Tesorería antes de programar la evaluación.',
      });
    }

    const res = await client.query(
      `INSERT INTO sigd_doc.examen_suficiencia_idiomas (
         expediente_id, idioma, responsable_ci_id, evaluador_usuario_id, evaluador_nombre,
         documento_designacion, fecha_programada, hora_programada, lugar_evaluacion,
         confirmacion_solicitante, asistencia, resultado
       ) VALUES (
         $1::uuid, $2, $3::uuid, $4::uuid, $5,
         $6, $7::date, $8::time, $9,
         'PENDIENTE', 'PENDIENTE', 'PROGRAMADO'
       )
       ON CONFLICT (expediente_id) DO UPDATE SET
         idioma = EXCLUDED.idioma,
         evaluador_usuario_id = EXCLUDED.evaluador_usuario_id,
         evaluador_nombre = EXCLUDED.evaluador_nombre,
         documento_designacion = COALESCE(EXCLUDED.documento_designacion, sigd_doc.examen_suficiencia_idiomas.documento_designacion),
         fecha_programada = EXCLUDED.fecha_programada,
         hora_programada = EXCLUDED.hora_programada,
         lugar_evaluacion = EXCLUDED.lugar_evaluacion,
         actualizado_en = now()
       RETURNING *`,
      [
        expedienteId,
        input.idioma,
        actor.idUsuario,
        input.evaluadorUsuarioId ?? null,
        input.evaluadorNombre.trim(),
        input.documentoDesignacion?.trim() ?? null,
        input.fechaProgramada,
        input.horaProgramada,
        input.lugarEvaluacion.trim(),
      ],
    );

    await client.query(
      `INSERT INTO sigd_doc.examen_suficiencia_historial (examen_id, evento, detalle, actor_id)
       VALUES ($1::uuid, 'PROGRAMACION_Y_DESIGNACION', $2::jsonb, $3::uuid)`,
      [
        res.rows[0].examen_id,
        JSON.stringify({
          idioma: input.idioma,
          evaluadorNombre: input.evaluadorNombre.trim(),
          documentoDesignacion: input.documentoDesignacion ?? null,
          fechaProgramada: input.fechaProgramada,
          horaProgramada: input.horaProgramada,
          lugarEvaluacion: input.lugarEvaluacion.trim(),
        }),
        actor.idUsuario,
      ],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_doc',
      tabla: 'examen_suficiencia_idiomas',
      operacion: 'INSERT',
      usuario_id: actor.idUsuario,
      datos_despues: {
        examen_id: res.rows[0].examen_id,
        expediente_id: expedienteId,
        fecha_programada: input.fechaProgramada,
        evaluador: input.evaluadorNombre.trim(),
      },
    });
    await client.query('COMMIT');
    return { ok: true, examen: res.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * SUZ26-009: Confirmación de fecha/hora o solicitud de reprogramación por el solicitante titular (sin cobro automático).
 */
export async function confirmarProgramacionSolicitanteExamen(
  pool: Pool,
  expedienteId: string,
  usuarioId: string,
  decision: 'CONFIRMADA' | 'REPROGRAMACION_SOLICITADA',
  motivo?: string,
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const exp = await obtenerExpedienteIdiomas(client, expedienteId);
    const esTitular = await client.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM sigd_auth.cuenta_usuario
          WHERE id_usuario = $1::uuid AND id_persona = $2::uuid AND activo = TRUE
       ) AS ok`,
      [usuarioId, exp.solicitante_id],
    );
    if (!esTitular.rows[0]?.ok) {
      throw new ForbiddenError({ detail: 'Solo el titular de la solicitud puede confirmar su asistencia o pedir reprogramación.' });
    }

    const res = await client.query(
      `UPDATE sigd_doc.examen_suficiencia_idiomas
          SET confirmacion_solicitante = $2,
              confirmado_solicitante_en = now(),
              motivo_reprogramacion = CASE WHEN $2 = 'REPROGRAMACION_SOLICITADA' THEN $3 ELSE motivo_reprogramacion END,
              actualizado_en = now()
        WHERE expediente_id = $1::uuid
        RETURNING *`,
      [expedienteId, decision, motivo?.trim() ?? null],
    );
    if (!res.rows[0]) {
      throw new NotFoundError({ detail: 'El examen aún no ha sido programado por el Centro de Idiomas.' });
    }
    await client.query(
      `INSERT INTO sigd_doc.examen_suficiencia_historial (examen_id, evento, detalle, actor_id)
       VALUES ($1::uuid, $2, $3::jsonb, $4::uuid)`,
      [res.rows[0].examen_id, `SOLICITANTE_${decision}`, JSON.stringify({ motivo: motivo?.trim() ?? null }), usuarioId],
    );
    await client.query('COMMIT');
    return { ok: true, examen: res.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * SUZ26-009: Registro de asistencia, calificación (0–20, mínima 13) e informe del evaluador.
 * - JAMÁS asigna nota 0 a quien no rindió el examen (INASISTENCIA -> nota_obtenida = NULL, resultado = AUSENTE).
 */
export async function registrarEvaluacionExamenSuficiencia(
  pool: Pool,
  expedienteId: string,
  actor: ActorCentroIdiomas,
  input: {
    asistencia: 'ASISTIO' | 'INASISTENCIA';
    notaObtenida?: number | null;
    informeEvaluador: string;
  },
) {
  if (!input.informeEvaluador || input.informeEvaluador.trim().length < 10) {
    throw new ValidationError({
      invalidParams: [{ name: 'informeEvaluador', reason: 'El informe del evaluador debe contener al menos 10 caracteres.' }],
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirOperadorCentroIdiomas(client, actor.idUsuario, actor.roles, expedienteId, true);

    let notaFinal: number | null = null;
    let resultado: 'APROBADO' | 'DESAPROBADO' | 'AUSENTE';

    if (input.asistencia === 'INASISTENCIA') {
      if (input.notaObtenida !== undefined && input.notaObtenida !== null) {
        throw new ValidationError({
          invalidParams: [{
            name: 'notaObtenida',
            reason: 'No se debe asignar calificación (ni cero) cuando el postulante registró INASISTENCIA.',
          }],
        });
      }
      notaFinal = null;
      resultado = 'AUSENTE';
    } else {
      if (input.notaObtenida === undefined || input.notaObtenida === null || !Number.isFinite(input.notaObtenida) || input.notaObtenida < 0 || input.notaObtenida > 20) {
        throw new ValidationError({
          invalidParams: [{ name: 'notaObtenida', reason: 'La calificación debe estar en la escala vigesimal de 0 a 20.' }],
        });
      }
      notaFinal = Number(input.notaObtenida.toFixed(2));
      resultado = notaFinal >= NOTA_MINIMA_APROBATORIA_IDIOMAS ? 'APROBADO' : 'DESAPROBADO';
    }

    const res = await client.query(
      `UPDATE sigd_doc.examen_suficiencia_idiomas
          SET asistencia = $2,
              nota_obtenida = $3,
              resultado = $4,
              informe_evaluador = $5,
              evaluado_en = now(),
              conformidad_responsable_ci = FALSE,
              actualizado_en = now()
        WHERE expediente_id = $1::uuid
        RETURNING *`,
      [expedienteId, input.asistencia, notaFinal, resultado, input.informeEvaluador.trim()],
    );
    if (!res.rows[0]) {
      throw new NotFoundError({ detail: 'No existe programación de examen de suficiencia para este expediente.' });
    }

    await client.query(
      `INSERT INTO sigd_doc.examen_suficiencia_historial (examen_id, evento, detalle, actor_id)
       VALUES ($1::uuid, 'EVALUACION_REGISTRADA', $2::jsonb, $3::uuid)`,
      [
        res.rows[0].examen_id,
        JSON.stringify({
          asistencia: input.asistencia,
          notaObtenida: notaFinal,
          resultado,
          criterio: CRITERIO_CALIFICACION_FUENTE,
          informeEvaluador: input.informeEvaluador.trim(),
        }),
        actor.idUsuario,
      ],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_doc',
      tabla: 'examen_suficiencia_idiomas',
      operacion: 'UPDATE',
      usuario_id: actor.idUsuario,
      datos_despues: {
        examen_id: res.rows[0].examen_id,
        expediente_id: expedienteId,
        asistencia: input.asistencia,
        nota_obtenida: notaFinal,
        resultado,
      },
    });
    await client.query('COMMIT');
    return { ok: true, examen: res.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * SUZ26-009: Conformidad del Responsable del Centro de Idiomas.
 * Solo habilita emisión de constancia/certificado si resultado === APROBADO.
 */
export async function registrarConformidadResponsableCI(
  pool: Pool,
  expedienteId: string,
  actor: ActorCentroIdiomas,
  observaciones?: string,
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirOperadorCentroIdiomas(client, actor.idUsuario, actor.roles, expedienteId);

    const cur = await client.query<{
      examen_id: string;
      asistencia: string;
      resultado: string;
      nota_obtenida: string | null;
    }>(
      `SELECT examen_id::text, asistencia, resultado, nota_obtenida::text
         FROM sigd_doc.examen_suficiencia_idiomas
        WHERE expediente_id = $1::uuid FOR UPDATE`,
      [expedienteId],
    );
    const ex = cur.rows[0];
    if (!ex) throw new NotFoundError({ detail: 'Examen de suficiencia no encontrado.' });
    if (ex.asistencia === 'PENDIENTE') {
      throw new ConflictError({
        code: 'EVALUACION_NO_REGISTRADA',
        detail: 'Debe registrarse previamente la asistencia e informe del evaluador.',
      });
    }

    const res = await client.query(
      `UPDATE sigd_doc.examen_suficiencia_idiomas
          SET conformidad_responsable_ci = TRUE,
              conformidad_ci_por = $2::uuid,
              conformidad_ci_en = now(),
              conformidad_observaciones = $3,
              actualizado_en = now()
        WHERE examen_id = $1::uuid
        RETURNING *`,
      [ex.examen_id, actor.idUsuario, observaciones?.trim() ?? null],
    );

    const habilitaCertificado = ex.resultado === 'APROBADO' && ex.asistencia === 'ASISTIO';
    await client.query(
      `INSERT INTO sigd_doc.examen_suficiencia_historial (examen_id, evento, detalle, actor_id)
       VALUES ($1::uuid, 'CONFORMIDAD_RESPONSABLE_CI', $2::jsonb, $3::uuid)`,
      [
        ex.examen_id,
        JSON.stringify({ resultado: ex.resultado, habilitaCertificado, observaciones: observaciones?.trim() ?? null }),
        actor.idUsuario,
      ],
    );

    await client.query('COMMIT');
    return {
      ok: true,
      examen: res.rows[0],
      habilitaEmisionConstancia: habilitaCertificado,
      mensaje: habilitaCertificado
        ? 'Conformidad registrada. Postulante APROBADO: habilitado para emisión del documento de suficiencia.'
        : `Conformidad registrada con resultado ${ex.resultado}. No corresponde emitir certificado de aprobación.`,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * SUZ26-009: Reprogramación trazable SIN cobro automático adicional.
 */
export async function reprogramarExamenSuficiencia(
  pool: Pool,
  expedienteId: string,
  actor: ActorCentroIdiomas,
  input: { fechaProgramada: string; horaProgramada: string; lugarEvaluacion: string; motivo: string },
) {
  if (!input.motivo || input.motivo.trim().length < 5) {
    throw new ValidationError({
      invalidParams: [{ name: 'motivo', reason: 'Debe indicar el motivo justificado de la reprogramación.' }],
    });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirOperadorCentroIdiomas(client, actor.idUsuario, actor.roles, expedienteId);

    const res = await client.query(
      `UPDATE sigd_doc.examen_suficiencia_idiomas
          SET fecha_programada = $2::date,
              hora_programada = $3::time,
              lugar_evaluacion = $4,
              confirmacion_solicitante = 'PENDIENTE',
              asistencia = 'PENDIENTE',
              nota_obtenida = NULL,
              resultado = 'REPROGRAMADO',
              reprogramaciones_count = reprogramaciones_count + 1,
              motivo_reprogramacion = $5,
              cobra_reprogramacion = FALSE,
              actualizado_en = now()
        WHERE expediente_id = $1::uuid
        RETURNING *`,
      [expedienteId, input.fechaProgramada, input.horaProgramada, input.lugarEvaluacion.trim(), input.motivo.trim()],
    );
    if (!res.rows[0]) throw new NotFoundError({ detail: 'Examen de suficiencia no encontrado.' });

    await client.query(
      `INSERT INTO sigd_doc.examen_suficiencia_historial (examen_id, evento, detalle, actor_id)
       VALUES ($1::uuid, 'REPROGRAMACION_SIN_COBRO', $2::jsonb, $3::uuid)`,
      [
        res.rows[0].examen_id,
        JSON.stringify({
          fechaProgramada: input.fechaProgramada,
          horaProgramada: input.horaProgramada,
          lugarEvaluacion: input.lugarEvaluacion.trim(),
          motivo: input.motivo.trim(),
          cobraReprogramacion: false,
        }),
        actor.idUsuario,
      ],
    );
    await client.query('COMMIT');
    return { ok: true, examen: res.rows[0], cobraReprogramacion: false };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * SUZ26-009: Revisión de resultados preservando la calificación original y el sustento completo.
 */
export async function registrarRevisionResultadoExamen(
  pool: Pool,
  expedienteId: string,
  actor: ActorCentroIdiomas,
  input: { nuevaNota?: number | null; sustento: string },
) {
  if (!input.sustento || input.sustento.trim().length < 10) {
    throw new ValidationError({
      invalidParams: [{ name: 'sustento', reason: 'El sustento de la revisión debe tener al menos 10 caracteres.' }],
    });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await exigirOperadorCentroIdiomas(client, actor.idUsuario, actor.roles, expedienteId, true);

    const cur = await client.query<{ examen_id: string; nota_obtenida: string | null; asistencia: string }>(
      `SELECT examen_id::text, nota_obtenida::text, asistencia
         FROM sigd_doc.examen_suficiencia_idiomas
        WHERE expediente_id = $1::uuid FOR UPDATE`,
      [expedienteId],
    );
    const ex = cur.rows[0];
    if (!ex) throw new NotFoundError({ detail: 'Examen de suficiencia no encontrado.' });
    if (ex.asistencia !== 'ASISTIO') {
      throw new ConflictError({
        code: 'NO_APLICA_REVISION_SIN_ASISTENCIA',
        detail: 'No corresponde revisión de nota cuando el postulante no rindió el examen.',
      });
    }

    const notaAnterior = ex.nota_obtenida !== null ? Number(ex.nota_obtenida) : null;
    const notaDefinitiva =
      input.nuevaNota !== undefined && input.nuevaNota !== null
        ? Number(input.nuevaNota.toFixed(2))
        : notaAnterior;
    if (notaDefinitiva === null || notaDefinitiva < 0 || notaDefinitiva > 20) {
      throw new ValidationError({
        invalidParams: [{ name: 'nuevaNota', reason: 'La calificación revisada debe estar entre 0 y 20.' }],
      });
    }
    const resultadoNuevo = notaDefinitiva >= NOTA_MINIMA_APROBATORIA_IDIOMAS ? 'APROBADO' : 'DESAPROBADO';

    const res = await client.query(
      `UPDATE sigd_doc.examen_suficiencia_idiomas
          SET revision_solicitada = TRUE,
              revision_sustento = $2,
              nota_original_previa = COALESCE(nota_original_previa, $3),
              nota_obtenida = $4,
              resultado = $5,
              revision_resuelta_en = now(),
              actualizado_en = now()
        WHERE examen_id = $1::uuid
        RETURNING *`,
      [ex.examen_id, input.sustento.trim(), notaAnterior, notaDefinitiva, resultadoNuevo],
    );

    await client.query(
      `INSERT INTO sigd_doc.examen_suficiencia_historial (examen_id, evento, detalle, actor_id)
       VALUES ($1::uuid, 'REVISION_RESULTADO', $2::jsonb, $3::uuid)`,
      [
        ex.examen_id,
        JSON.stringify({ notaOriginalPrevia: notaAnterior, notaRevisada: notaDefinitiva, resultadoNuevo, sustento: input.sustento.trim() }),
        actor.idUsuario,
      ],
    );
    await client.query('COMMIT');
    return { ok: true, examen: res.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
