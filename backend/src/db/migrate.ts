import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Pool, PoolClient } from 'pg';
import { esperarConJitter, retardoReintento } from '../utils/backoff.util.js';
import {
  ejecutarBootstrapProduccion,
  PERFIL_PRODUCCION,
} from './production-bootstrap.js';

export interface RegistroMigracion {
  id: number;
  nombre_script: string;
  checksum_sha256: string;
  ejecutado_en: Date;
}

/**
 * Identificador del Advisory Lock de sesión para el pipeline DDL.
 *
 * CONTRATO TÉCNICO APLICADO
 * -------------------------
 * `PLAN_DE_TRABAJO_BACKEND_100_CONFORMIDAD.md` §7.4.6 T-BE-CL-01 (tarea asignada
 * a Ricardo · `B_AREVALO`) fija `pg_try_advisory_lock(987654321)`: ese es el valor
 * canónico y el que se aplica por defecto.
 *
 * La §3.3 del mismo plan muestra `928374182` como constante ilustrativa de la
 * arquitectura del runner. Se conserva esa cifra en el log de despliegue para la
 * trazabilidad del dictamen, pero NO debe usarse como lock ID: si dos réplicas
 * toman identificadores distintos el mutex deja de ser efectivo y reaparece la
 * carrera DDL. Queda parametrizable por `MIGRATE_ADVISORY_LOCK_ID` para alinear
 * el despliegue con el valor institucional sin editar código.
 */
export const SIGD_MIGRATION_ADVISORY_LOCK_ID = 987654321;

/**
 * Determina si el proceso HTTP debe ejecutar migraciones DDL automáticamente al arrancar.
 * Por seguridad operativa, permanece DESHABILITADO por defecto y requiere
 * habilitación explícita `MIGRATE_ON_BOOT=true`.
 */
export function debeEjecutarMigracionesEnArranque(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.MIGRATE_ON_BOOT ?? '').trim().toLowerCase() === 'true';
}

const PERFIL_BASELINE = 'BASELINE_2026_V1';
export const MANIFIESTO_BASELINE = [
  '01_sigd_audit.sql', '02_sigd_auth.sql', '03_sigd_org.sql',
  '04_sigd_doc.sql', '05_sigd_tra.sql', 'BASELINE_2026_V1.sql',
  '08_sigd_tupa_acoplamiento.sql', '09_sigd_seguridad_remediacion.sql',
  '10_sigd_seguridad_fix_integridad.sql',
  '11_sigd_fix_post_auditoria_codex.sql',
  '12_sigd_documento_expediente_tra.sql',
  '13_sigd_documento_sha_por_expediente.sql',
  '14_sigd_registro_ubigeo.sql',
  '15_sigd_tupa_acceso_solicitudes.sql',
  '16_sigd_tupa_versionamiento.sql',
  '17_sigd_tupa_documento_oficial.sql',
  '18_sigd_indices_optimizacion.sql',
  '19_sigd_tupa_documento_inmutable.sql',
  '20_sigd_tesoreria_orden_pago.sql',
  '21_sigd_orden_pago_activa_unica.sql',
  '22_sigd_tesoreria_taypi_sandbox.sql',
  '23_sigd_orden_pago_metodo_qr_longitud.sql',
  '24_sigd_tupa_requisitos_documentales.sql',
  '25_sigd_vinculacion_historica.sql',
  '26_sigd_devoluciones_y_pagos_adicionales.sql',
  '27_sigd_causal_pago_duplicado.sql',
  '28_sigd_tupa_versionado_organizacional.sql',
  '29_sigd_tupa_datos_oficiales.sql',
  '30_sigd_devolucion_monto_autorizado_check.sql',
  '31_sigd_vinculos_institucionales.sql',
  '32_sigd_vinculos_indice_anulado_por.sql',
  '33_sigd_organizacion_responsabilidades.sql',
  '34_sigd_autorizacion_perfiles_operativos.sql',
  '35_sigd_autorizador_devolucion_perfil.sql',
  '36_sigd_tupa_versionamiento_operativo.sql',
  '37_sigd_tupa_ajustes_operativos.sql',
  '38_sigd_tupa_ajustes_operativos_complementarios.sql',
  '39_sigd_tupa_pendientes_no_determinados.sql',
  '40_sigd_gobierno_identidades_ciclo_laboral.sql',
  '41_sigd_tupa_requisitos_anexos_evidencias.sql',
  '42_sigd_tupa_proveniencia_y_homologacion_requisitos.sql',
  '43_sigd_workflow_custodia_asignacion_observaciones.sql',
  '44_sigd_evidencia_firma_digital_dnie.sql',
  '45_sigd_casillero_notificaciones_trazabilidad.sql',
  '46_sigd_tupa_destinos_funcionales.sql',
  '47_sigd_superadministrador_gobierno.sql',
  '48_sigd_pre_enrutamiento_responsables.sql',
  '49_sigd_tupa_homologacion_tecnica_72.sql',
  '50_sigd_workflow_tupa_circuitos.sql',
  '51_sigd_limpieza_textos_tupa_requisitos.sql',
  '52_sigd_entrega_smtp_presencial.sql',
  '53_sigd_ticket_reemision_y_habilitacion_privilegios.sql',
  '54_sigd_normalizacion_controlada_areas.sql',
  '55_sigd_catalogo_programas_estudio.sql',
  '56_sigd_enrutamiento_institucional_tupa.sql',
  '57_sigd_vinculacion_programa_expediente.sql',
  '58_sigd_documentos_internos_y_correlativos.sql',
  '59_sigd_firma_documento_interno.sql',
  '60_sigd_entrega_documento_interno.sql',
  '61_sigd_motor_documental_y_rutadoc.sql',
] as const;

interface ScriptMigracion { nombre: string; contenido: string; checksum: string }

function checksumsCoinciden(contenido: string, checksumRegistrado: string): boolean {
  if (crypto.createHash('sha256').update(contenido).digest('hex') === checksumRegistrado) return true;
  const lf = crypto.createHash('sha256').update(contenido.replace(/\r\n/g, '\n')).digest('hex');
  if (lf === checksumRegistrado) return true;
  const crlf = crypto.createHash('sha256').update(contenido.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')).digest('hex');
  return crlf === checksumRegistrado;
}

function cargarManifiesto(directorio: string): ScriptMigracion[] {
  return MANIFIESTO_BASELINE.map((nombre) => {
    const ruta = nombre === PERFIL_BASELINE + '.sql'
      ? path.resolve(directorio, '../baselines', nombre)
      : path.join(directorio, nombre);
    const contenido = fs.readFileSync(ruta, 'utf8');
    return { nombre, contenido, checksum: crypto.createHash('sha256').update(contenido).digest('hex') };
  });
}

async function validarContratosFisicosPorHito(
  cliente: PoolClient,
  cantidadRegistros: number,
  nombresAplicados: ReadonlySet<string>,
): Promise<void> {
  // Hito 1 (después de 01_sigd_audit.sql)
  if (cantidadRegistros >= 1) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT to_regclass('sigd_audit.bitacora_auditoria') IS NOT NULL AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 1: falta sigd_audit.bitacora_auditoria.');
    }
  }

  // Hito 2 (después de 02_sigd_auth.sql)
  if (cantidadRegistros >= 2) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT (to_regclass('sigd_auth.cuenta_usuario') IS NOT NULL AND to_regclass('sigd_auth.persona') IS NOT NULL) AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 2: faltan tablas de sigd_auth.');
    }
  }

  // Hito 3 (después de 03_sigd_org.sql)
  if (cantidadRegistros >= 3) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT (to_regclass('sigd_org.area') IS NOT NULL AND to_regclass('sigd_org.usuario_rol') IS NOT NULL) AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 3: faltan tablas de sigd_org.');
    }
  }

  // Hito 4 (después de 04_sigd_doc.sql)
  if (cantidadRegistros >= 4) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT (to_regclass('sigd_doc.tipo_documento') IS NOT NULL AND to_regclass('sigd_doc.documento_adjunto') IS NOT NULL) AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 4: faltan tablas de sigd_doc.');
    }
  }

  // Hito 5 (después de 05_sigd_tra.sql)
  if (cantidadRegistros >= 5) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT to_regclass('sigd_tra.expediente') IS NOT NULL AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 5: falta sigd_tra.expediente.');
    }
  }

  // Hito 6 (después de BASELINE_2026_V1.sql)
  if (cantidadRegistros >= 6) {
    const contrato = await cliente.query<{ valido: boolean }>(`
      SELECT
        (SELECT count(*) = 9 FROM (VALUES
          ('sigd_tra.expediente'), ('sigd_rut.movimiento_tramite'),
          ('sigd_rut.movimiento_compensatorio'), ('sigd_rut.estado_actual_expediente'),
          ('sigd_tra.mv_kpis_mgd_mensual'), ('sigd_tra.mv_tiempos_retencion_area'),
          ('sigd_rut.estado_tramite'), ('sigd_rut.transicion_estado_tramite'),
          ('sigd_rut.contador_pestana_local')) AS t(nombre)
          WHERE to_regclass(t.nombre) IS NOT NULL)
        AND (SELECT count(*) = 4 FROM (VALUES
          ('sigd_tra.expediente'), ('sigd_rut.movimiento_tramite'),
          ('sigd_rut.movimiento_compensatorio'), ('sigd_rut.estado_actual_expediente'))
          AS t(nombre) JOIN pg_catalog.pg_attribute a
            ON a.attrelid = to_regclass(t.nombre) AND a.attname = 'expediente_id'
           AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped)
        AND (SELECT count(*) = 3 FROM pg_catalog.pg_inherits
          WHERE inhparent = to_regclass('sigd_rut.movimiento_tramite'))
        AND (SELECT count(*) = 6 FROM (VALUES
          ('sigd_rut.movimiento_secuencia', 'fk_rut_secuencia_expediente'),
          ('sigd_rut.movimiento_identidad', 'fk_rut_identidad_expediente'),
          ('sigd_rut.movimiento_tramite', 'fk_rut_movimiento_expediente'),
          ('sigd_rut.movimiento_compensatorio', 'fk_rut_compensacion_expediente'),
          ('sigd_rut.solicitud_compensacion_folios', 'fk_rut_folios_expediente'),
          ('sigd_rut.estado_actual_expediente', 'fk_rut_estado_expediente')) AS fk(tabla, nombre)
          JOIN pg_catalog.pg_constraint c ON c.conrelid = to_regclass(fk.tabla)
            AND c.conname = fk.nombre AND c.contype = 'f'
            AND c.confrelid = to_regclass('sigd_tra.expediente'))
        AND (SELECT count(*) = 5 FROM pg_catalog.pg_trigger
          WHERE NOT tgisinternal AND tgenabled IN ('O', 'A') AND (
            (tgrelid = to_regclass('sigd_rut.movimiento_tramite') AND tgname = 'tr_registrar_movimiento_identidad') OR
            (tgrelid = to_regclass('sigd_rut.movimiento_compensatorio') AND tgname = 'tr_compensacion_inmutable') OR
            (tgrelid = to_regclass('sigd_rut.movimiento_compensatorio') AND tgname = 'tr_compensacion_no_truncar') OR
            (tgrelid = to_regclass('sigd_rut.estado_actual_expediente') AND tgname = 'tr_contador_pestana_local') OR
            (tgrelid = to_regclass('sigd_tra.expediente') AND tgname = 'tr_rutadoc_contador_expediente')))
        AND (SELECT count(*) = 2 FROM pg_catalog.pg_index i
          WHERE i.indisunique AND i.indisvalid AND i.indisready AND i.indpred IS NULL
            AND i.indexprs IS NULL AND i.indrelid IN (
              to_regclass('sigd_tra.mv_kpis_mgd_mensual'),
              to_regclass('sigd_tra.mv_tiempos_retencion_area')))
        AS valido`);
    if (!contrato.rows[0]?.valido) {
      throw new Error('BASELINE_2026_V1 rechazado: falta parte del contrato físico de RutaDoc en Hito 6.');
    }
    const catalogos = await cliente.query<{ valido: boolean }>(`
      SELECT (SELECT count(*) = 10 FROM sigd_rut.estado_tramite)
         AND (SELECT count(*) = 13 FROM sigd_rut.transicion_estado_tramite)
         AND (SELECT es_terminal FROM sigd_rut.estado_tramite WHERE codigo = 'ARCHIVADO')
         AND (SELECT count(*) = 6 FROM sigd_rut.contador_pestana_local) AS valido`);
    if (!catalogos.rows[0]?.valido) {
      throw new Error('BASELINE_2026_V1 rechazado: catálogos o contadores de RutaDoc incompletos en Hito 6.');
    }
  }

  // Hito 7 (después de 08_sigd_tupa_acoplamiento.sql)
  if (cantidadRegistros >= 7) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT (to_regclass('sigd_doc.tupa_registro_version') IS NOT NULL
          AND to_regclass('sigd_doc.expediente_tupa_vinculo') IS NOT NULL) AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 7 (08 TUPA): faltan tablas de acoplamiento TUPA.');
    }
  }

  // Hito 8 (después de 09_sigd_seguridad_remediacion.sql)
  if (cantidadRegistros >= 8) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT (to_regclass('sigd_auth.perfil_usuario') IS NOT NULL
          AND to_regclass('sigd_auth.sesion_usuario') IS NOT NULL
          AND to_regclass('sigd_auth.auditoria_usuarios') IS NOT NULL) AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 8 (09 Seguridad): faltan tablas de remediación de seguridad.');
    }
  }

  // Hito 9 (después de 10_sigd_seguridad_fix_integridad.sql)
  if (cantidadRegistros >= 9) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT to_regprocedure('sigd_auth.fn_prevenir_borrado_persona_con_evidencia()') IS NOT NULL AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 9 (10 Integridad): falta función de integridad de personas.');
    }
  }

  // Hito 10 (después de 11_sigd_fix_post_auditoria_codex.sql)
  if (cantidadRegistros >= 10) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT count(*) = 0 AS valido
        FROM sigd_tra.expediente e
        JOIN sigd_rut.estado_actual_expediente u ON e.expediente_id = u.expediente_id
       WHERE e.estado = 'EN_TRAMITE' AND u.estado_nuevo = 'EN_REVISION';
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 10 (11 FSM): existen expedientes desalineados con estado EN_TRAMITE.');
    }
  }

  // Hito 11 (después de 12_sigd_documento_expediente_tra.sql)
  if (cantidadRegistros >= 11) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT EXISTS (
               SELECT 1 FROM pg_attribute
                WHERE attrelid = 'sigd_doc.documento_adjunto'::regclass
                  AND attname = 'expediente_tra_id' AND NOT attisdropped
                  AND atttypid = 'uuid'::regtype
             )
         AND EXISTS (
               SELECT 1 FROM pg_constraint
                WHERE conrelid = 'sigd_doc.documento_adjunto'::regclass
                  AND conname = 'fk_documento_adjunto_expediente_tra'
                  AND confrelid = 'sigd_tra.expediente'::regclass
             )
         AND EXISTS (
               SELECT 1 FROM pg_constraint
                WHERE conrelid = 'sigd_doc.documento_adjunto'::regclass
                  AND conname = 'chk_documento_adjunto_expediente_unico'
             ) AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 11 (12 Storage): falta la FK exclusiva hacia sigd_tra.expediente.');
    }
  }

  // Hito 12: la unicidad del hash pertenece a cada expediente, no a todo el bucket.
  if (cantidadRegistros >= 12) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT NOT EXISTS (
               SELECT 1 FROM pg_constraint
                WHERE conrelid = 'sigd_doc.documento_adjunto'::regclass
                  AND conname = 'uq_documento_adjunto_sha'
             )
         AND to_regclass('sigd_doc.uq_documento_adjunto_sha_doc') IS NOT NULL
         AND to_regclass('sigd_doc.uq_documento_adjunto_sha_tra') IS NOT NULL
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 12 (13 Storage): unicidad SHA por expediente incompleta.');
    }
  }

  // Hito 13: el registro ciudadano debe disponer del catálogo geográfico físico.
  if (cantidadRegistros >= 13) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT to_regclass('sigd_auth.provincia_ubigeo') IS NOT NULL
         AND to_regclass('sigd_auth.distrito_ubigeo') IS NOT NULL
         AND (SELECT count(*) = 4 FROM sigd_auth.provincia_ubigeo WHERE codigo LIKE '25%')
         AND (SELECT count(*) = 17 FROM sigd_auth.distrito_ubigeo WHERE provincia_codigo LIKE '25%')
         AND EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'sigd_auth' AND table_name = 'persona' AND column_name = 'ubigeo_distrito')
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 13 (14 Registro): catálogo Ucayali incompleto.');
    }
  }

  // Hito 54 (después de 54_sigd_normalizacion_controlada_areas.sql; índice 54 considerando salto histórico 06/07->BASELINE)
  if (nombresAplicados.has('54_sigd_normalizacion_controlada_areas.sql') || cantidadRegistros >= 54) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT (SELECT count(*) = 17 FROM sigd_org.area WHERE vigente = true AND path IS NOT NULL)
         AND to_regprocedure('sigd_org.fn_area_set_path()') IS NOT NULL
         AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'tr_area_set_path' AND tgenabled = 'O')
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 54: normalización institucional de áreas incompleta.');
    }
  }

  // Hito 55 (después de 55_sigd_catalogo_programas_estudio.sql)
  if (nombresAplicados.has('55_sigd_catalogo_programas_estudio.sql') || cantidadRegistros >= 55) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT to_regclass('sigd_org.programa_estudio') IS NOT NULL
         AND (SELECT count(*) = 11 FROM sigd_org.programa_estudio)
         AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pk_org_programa_estudio')
         AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_org_programa_codigo')
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 55: catálogo oficial de programas de estudio incompleto.');
    }
  }

  // Hito 56 (después de 56_sigd_enrutamiento_institucional_tupa.sql)
  if (nombresAplicados.has('56_sigd_enrutamiento_institucional_tupa.sql') || cantidadRegistros >= 56) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT (SELECT count(*) = 72 FROM sigd_doc.tupa_procedimiento)
         AND EXISTS (
           SELECT 1 FROM information_schema.columns 
           WHERE table_schema = 'sigd_doc' AND table_name = 'tupa_procedimiento' AND column_name = 'unidad_responsable_id'
         )
         AND EXISTS (
           SELECT 1 FROM pg_constraint WHERE conname = 'fk_tupa_proc_unidad_responsable'
         )
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 56: enrutamiento institucional de 72 procedimientos TUPA incompleto.');
    }
  }

  // Hito 57 (después de 57_sigd_vinculacion_programa_expediente.sql)
  if (nombresAplicados.has('57_sigd_vinculacion_programa_expediente.sql') || cantidadRegistros >= 57) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT EXISTS (
           SELECT 1 FROM information_schema.columns 
           WHERE table_schema = 'sigd_tra' AND table_name = 'expediente' AND column_name = 'programa_estudios_id'
         )
         AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expediente_programa_estudios_id_fkey')
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 57: vinculación de programa a expediente incompleta.');
    }
  }

  // Hito 58 (después de 58_sigd_documentos_internos_y_correlativos.sql — registro #57 en historia SIGD)
  if (nombresAplicados.has('58_sigd_documentos_internos_y_correlativos.sql') || cantidadRegistros >= 58) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT to_regclass('sigd_doc.documento_interno') IS NOT NULL
         AND to_regclass('sigd_doc.secuencia_documental_unidad') IS NOT NULL
         AND to_regprocedure('sigd_doc.fn_asignar_siguiente_correlativo_documental(uuid, smallint, uuid)') IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM pg_proc 
           WHERE proname = 'fn_asignar_siguiente_correlativo_documental' 
             AND proconfig @> ARRAY['search_path=pg_catalog, sigd_doc, pg_temp']
         )
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 58: estructuras de emisión documental o función de correlativos incompleta.');
    }
  }

  // Hito 59 (después de 59_sigd_firma_documento_interno.sql — registro #58 tras salto histórico)
  if (nombresAplicados.has('59_sigd_firma_documento_interno.sql')) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT to_regclass('sigd_doc.firma_documento_interno') IS NOT NULL
         AND (
           SELECT count(*) = 3 FROM pg_catalog.pg_constraint c
           WHERE c.conrelid = to_regclass('sigd_doc.firma_documento_interno')
             AND c.contype = 'f'
             AND c.conname IN (
               'fk_firma_doc_interno_doc',
               'fk_firma_doc_interno_persona',
               'fk_firma_doc_interno_usuario'
             )
         )
         AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_constraint
           WHERE conrelid = to_regclass('sigd_doc.firma_documento_interno')
             AND conname = 'uq_firma_doc_interno_documento' AND contype = 'u'
         )
         AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_constraint
           WHERE conrelid = to_regclass('sigd_doc.firma_documento_interno')
             AND conname = 'uq_firma_doc_interno_cvd' AND contype = 'u'
         )
         AND to_regclass('sigd_doc.idx_firma_doc_interno_persona') IS NOT NULL
         AND to_regclass('sigd_doc.idx_firma_doc_interno_usuario') IS NOT NULL
         AND to_regclass('sigd_doc.idx_firma_doc_interno_idempotencia') IS NOT NULL
         AND to_regprocedure('sigd_doc.fn_proteger_firma_documento_interno_worm()') IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_trigger
           WHERE tgrelid = to_regclass('sigd_doc.firma_documento_interno')
             AND tgname = 'tr_proteger_firma_documento_interno_worm'
             AND NOT tgisinternal
             AND tgenabled IN ('O', 'A')
         )
         AND (
           NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app')
           OR (
             has_table_privilege('sigd_app', 'sigd_doc.firma_documento_interno', 'SELECT')
             AND has_table_privilege('sigd_app', 'sigd_doc.firma_documento_interno', 'INSERT')
             AND NOT has_table_privilege('sigd_app', 'sigd_doc.firma_documento_interno', 'UPDATE')
             AND NOT has_table_privilege('sigd_app', 'sigd_doc.firma_documento_interno', 'DELETE')
           )
         )
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 59: tabla WORM firma_documento_interno, FKs, índices, trigger o privilegios incompletos.');
    }
  }

  // Hito 60 (después de 60_sigd_entrega_documento_interno.sql — entrega y trazabilidad institucional)
  if (nombresAplicados.has('60_sigd_entrega_documento_interno.sql')) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT to_regclass('sigd_doc.entrega_documento_interno') IS NOT NULL
         AND to_regclass('sigd_doc.entrega_documento_interno_evento') IS NOT NULL
         AND (
           SELECT count(*) = 6 FROM pg_catalog.pg_constraint c
           WHERE c.conrelid = to_regclass('sigd_doc.entrega_documento_interno')
             AND c.contype = 'f'
             AND c.conname IN (
               'fk_entrega_doc_interno_doc',
               'fk_entrega_doc_interno_emisora',
               'fk_entrega_doc_interno_destinataria',
               'fk_entrega_doc_interno_enviado_por',
               'fk_entrega_doc_interno_recibido_por',
               'fk_entrega_doc_interno_acuse_por'
             )
         )
         AND (
           SELECT count(*) = 4 FROM pg_catalog.pg_constraint c
           WHERE c.conrelid = to_regclass('sigd_doc.entrega_documento_interno_evento')
             AND c.contype = 'f'
             AND c.conname IN (
               'fk_entrega_evento_entrega',
               'fk_entrega_evento_doc',
               'fk_entrega_evento_actor',
               'fk_entrega_evento_area'
             )
         )
         AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_constraint
           WHERE conrelid = to_regclass('sigd_doc.entrega_documento_interno')
             AND conname = 'uq_entrega_doc_interno_documento' AND contype = 'u'
         )
         AND to_regclass('sigd_doc.idx_entrega_doc_interno_bandeja_recibidos') IS NOT NULL
         AND to_regclass('sigd_doc.idx_entrega_doc_interno_idempotencia') IS NOT NULL
         AND to_regclass('sigd_doc.idx_entrega_evento_doc') IS NOT NULL
         AND to_regprocedure('sigd_doc.fn_proteger_entrega_doc_interno_evento_worm()') IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_trigger
           WHERE tgrelid = to_regclass('sigd_doc.entrega_documento_interno_evento')
             AND tgname = 'tr_proteger_entrega_doc_interno_evento_worm'
             AND NOT tgisinternal
             AND tgenabled IN ('O', 'A')
         )
         AND (
           NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app')
           OR (
             has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno', 'SELECT')
             AND has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno', 'INSERT')
             AND has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno', 'UPDATE')
             AND NOT has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno', 'DELETE')
             AND has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno_evento', 'SELECT')
             AND has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno_evento', 'INSERT')
             AND NOT has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno_evento', 'UPDATE')
             AND NOT has_table_privilege('sigd_app', 'sigd_doc.entrega_documento_interno_evento', 'DELETE')
           )
         )
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 60: entrega_documento_interno, bitácora WORM, índices o privilegios incompletos.');
    }
  }

  // Hito 61 (después de 61_sigd_motor_documental_y_rutadoc.sql — motor documental general e integración RutaDoc)
  if (nombresAplicados.has('61_sigd_motor_documental_y_rutadoc.sql')) {
    const res = await cliente.query<{ valido: boolean }>(`
      SELECT to_regclass('sigd_doc.configuracion_tipo_documento') IS NOT NULL
         AND to_regclass('sigd_doc.plantilla_documental') IS NOT NULL
         AND to_regclass('sigd_doc.politica_documental_unidad') IS NOT NULL
         AND to_regclass('sigd_doc.regla_actuacion_documental_rutadoc') IS NOT NULL
         AND to_regclass('sigd_doc.documento_interno_actuacion_vinculo') IS NOT NULL
         AND (
           SELECT count(*) = 3 FROM sigd_doc.configuracion_tipo_documento
           WHERE codigo IN ('MEM', 'INF', 'PROV')
             AND es_operativo = true
             AND estado_implementacion = 'OPERATIVO'
             AND aprobado_oficial = false
         )
         AND (
           SELECT count(*) = 7 FROM sigd_doc.configuracion_tipo_documento
           WHERE codigo IN ('MEM_MULT', 'INF_TEC', 'OFI', 'CART', 'RES', 'ACTA', 'CONST')
             AND es_operativo = false
             AND estado_implementacion = 'EN_DISENO'
         )
         AND (
           SELECT count(*) = 4 FROM pg_catalog.pg_constraint c
           WHERE c.conrelid = to_regclass('sigd_doc.documento_interno_actuacion_vinculo')
             AND c.contype = 'f'
             AND c.conname IN (
               'fk_vinculo_act_doc',
               'fk_vinculo_act_exp',
               'fk_vinculo_act_usuario',
               'fk_vinculo_act_movimiento'
             )
         )
         AND to_regclass('sigd_doc.idx_politica_doc_area') IS NOT NULL
         AND to_regclass('sigd_doc.idx_regla_rutadoc_tipo') IS NOT NULL
         AND to_regclass('sigd_doc.uq_vinculo_act_mov_unico') IS NOT NULL
         AND to_regprocedure('sigd_doc.fn_proteger_vinculo_actuacion_worm()') IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_trigger
           WHERE tgrelid = to_regclass('sigd_doc.documento_interno_actuacion_vinculo')
             AND tgname = 'tr_proteger_vinculo_actuacion_worm'
             AND NOT tgisinternal
             AND tgenabled IN ('O', 'A')
         )
         AND to_regprocedure('sigd_doc.fn_validar_regla_numeracion_documento_interno()') IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM pg_catalog.pg_trigger
           WHERE tgrelid = to_regclass('sigd_doc.documento_interno')
             AND tgname = 'tr_validar_regla_numeracion_doc_interno'
             AND NOT tgisinternal
             AND tgenabled IN ('O', 'A')
         )
         AND (
           NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app')
           OR (
             has_table_privilege('sigd_app', 'sigd_doc.configuracion_tipo_documento', 'SELECT')
             AND NOT has_table_privilege('sigd_app', 'sigd_doc.configuracion_tipo_documento', 'INSERT')
             AND has_table_privilege('sigd_app', 'sigd_doc.plantilla_documental', 'SELECT')
             AND has_table_privilege('sigd_app', 'sigd_doc.politica_documental_unidad', 'SELECT')
             AND has_table_privilege('sigd_app', 'sigd_doc.regla_actuacion_documental_rutadoc', 'SELECT')
             AND has_table_privilege('sigd_app', 'sigd_doc.documento_interno_actuacion_vinculo', 'SELECT')
             AND has_table_privilege('sigd_app', 'sigd_doc.documento_interno_actuacion_vinculo', 'INSERT')
             AND has_table_privilege('sigd_app', 'sigd_doc.documento_interno_actuacion_vinculo', 'UPDATE')
             AND NOT has_table_privilege('sigd_app', 'sigd_doc.documento_interno_actuacion_vinculo', 'DELETE')
           )
         )
         AS valido;
    `);
    if (!res.rows[0]?.valido) {
      throw new Error('Contrato físico inválido en Hito 61: tablas del motor documental, políticas, vínculos RutaDoc, triggers o privilegios incompletos.');
    }
  }
}

/** Se ejecuta bajo el mismo advisory lock y antes de crear el ledger. */
async function clasificarDestino(cliente: PoolClient, manifiesto: ScriptMigracion[]): Promise<'FRESH' | 'COMPLETE_BASELINE' | 'PENDING_INCREMENTAL'> {
  const ledger = await cliente.query<{ existe: string | null }>(
    "SELECT to_regclass('public.sigd_migraciones')::text AS existe");
  if (ledger.rows[0]?.existe) {
    const estructura = await cliente.query<{ valida: boolean }>(`
      SELECT count(*) = 4 AND
        count(*) FILTER (WHERE column_name = 'id' AND data_type = 'integer') = 1 AND
        count(*) FILTER (WHERE column_name = 'nombre_script' AND data_type = 'character varying') = 1 AND
        count(*) FILTER (WHERE column_name = 'checksum_sha256' AND data_type = 'character') = 1 AND
        count(*) FILTER (WHERE column_name = 'ejecutado_en' AND data_type = 'timestamp with time zone') = 1
        AS valida
        FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'sigd_migraciones'`);
    if (!estructura.rows[0]?.valida) {
      throw new Error('BASELINE_2026_V1 rechazado: ledger con estructura desconocida.');
    }
  }
  const registros = ledger.rows[0]?.existe
    ? (await cliente.query<Pick<RegistroMigracion, 'nombre_script' | 'checksum_sha256'>>(
      'SELECT nombre_script, checksum_sha256 FROM public.sigd_migraciones ORDER BY id ASC')).rows
    : [];
  if (registros.length === 0) {
    const objetos = await cliente.query<{ total: string }>(`
      SELECT (
        SELECT count(*) FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname NOT LIKE 'pg_%'
          AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
          AND NOT (n.nspname = 'public' AND c.relname IN ('sigd_migraciones', 'sigd_migraciones_id_seq'))
      ) + (
        SELECT count(*) FROM pg_catalog.pg_namespace
        WHERE nspname NOT IN ('public', 'information_schema') AND nspname NOT LIKE 'pg_%'
      ) + (
        SELECT count(*) FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
            WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid
              AND d.deptype = 'e')
      ) AS total`);
    if (Number(objetos.rows[0]?.total) === 0) return 'FRESH';
    throw new Error('BASELINE_2026_V1 rechazado: el destino no está vacío.');
  }

  if (registros.length > manifiesto.length) {
    throw new Error('BASELINE_2026_V1 rechazado: la base de datos contiene más migraciones que el manifiesto.');
  }

  for (let i = 0; i < registros.length; i++) {
    const reg = registros[i];
    const script = manifiesto[i];
    if (reg.nombre_script !== script.nombre) {
      throw new Error(`BASELINE_2026_V1 rechazado: secuencia de migraciones rota en posición ${i + 1} (se esperaba '${script.nombre}', se encontró '${reg.nombre_script}').`);
    }
    if (!checksumsCoinciden(script.contenido, reg.checksum_sha256)) {
      throw new Error(`BASELINE_2026_V1 rechazado: discrepancia de checksum en '${reg.nombre_script}' (posición ${i + 1}).`);
    }
  }

  await validarContratosFisicosPorHito(
    cliente,
    registros.length,
    new Set(registros.map((r) => r.nombre_script)),
  );

  if (registros.length < manifiesto.length) {
    return 'PENDING_INCREMENTAL';
  }

  return 'COMPLETE_BASELINE';
}

function resolverLockId(): number {
  const crudo = process.env.MIGRATE_ADVISORY_LOCK_ID;
  if (!crudo) return SIGD_MIGRATION_ADVISORY_LOCK_ID;
  const valor = Number(crudo);
  if (!Number.isInteger(valor)) {
    throw new Error(`MIGRATE_ADVISORY_LOCK_ID inválido: "${crudo}" no es un entero.`);
  }
  return valor;
}

function directorioMigraciones(): string {
  if (process.env.MIGRATIONS_DIR) {
    return path.resolve(process.env.MIGRATIONS_DIR);
  }
  const moduloActual = path.dirname(fileURLToPath(import.meta.url));
  const rutaDev = path.resolve(moduloActual, '../../migraciones');
  if (fs.existsSync(rutaDev)) {
    return rutaDev;
  }
  const rutaDist = path.resolve(moduloActual, '../../../migraciones');
  if (fs.existsSync(rutaDist)) {
    return rutaDist;
  }
  return rutaDev;
}

async function esperarCandado(cliente: PoolClient, lockId: number, timeoutMs: number): Promise<void> {
  const limite = Date.now() + timeoutMs;
  let intentos = 0;

  for (;;) {
    const resultado = await cliente.query<{ adquirido: boolean }>('SELECT pg_try_advisory_lock($1) AS adquirido', [lockId]);
    if (resultado.rows[0]?.adquirido) {
      console.log(`[MIGRATE] Advisory Lock ${lockId} adquirido.`);
      return;
    }
    if (Date.now() > limite) {
      throw new Error(
        `No se pudo adquirir el Advisory Lock ${lockId} en ${timeoutMs} ms. Otra réplica mantiene el pipeline DDL en ejecución.`,
      );
    }
    intentos += 1;
    const espera = retardoReintento({ baseMs: 250, techoMs: 3000, intento: intentos });
    console.log(`[MIGRATE] Advisory Lock ${lockId} ocupado; esperando ${espera} ms (intento ${intentos}).`);
    await esperarConJitter(espera);
  }
}

async function detectarDriftEspecifico(cliente: PoolClient, archivo: string): Promise<boolean> {
  if (archivo.startsWith('54_')) {
    const res = await cliente.query<{ existe: boolean }>(`
      SELECT EXISTS (SELECT 1 FROM sigd_org.area WHERE codigo = 'MP') AS existe;
    `);
    return Boolean(res.rows[0]?.existe);
  }
  if (archivo.startsWith('55_')) {
    const res = await cliente.query<{ existe: boolean }>(`
      SELECT to_regclass('sigd_org.programa_estudio') IS NOT NULL AS existe;
    `);
    return Boolean(res.rows[0]?.existe);
  }
  if (archivo.startsWith('56_')) {
    const res = await cliente.query<{ existe: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM sigd_doc.tupa_procedimiento p
        JOIN sigd_org.area a ON a.area_id = p.unidad_responsable_id
        WHERE a.codigo = 'CI'
      ) AS existe;
    `);
    return Boolean(res.rows[0]?.existe);
  }
  if (archivo.startsWith('57_')) {
    const res = await cliente.query<{ existe: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'sigd_tra' AND table_name = 'expediente' AND column_name = 'programa_estudios_id'
      ) AS existe;
    `);
    return Boolean(res.rows[0]?.existe);
  }
  if (archivo.startsWith('58_')) {
    const res = await cliente.query<{ existe: boolean }>(`
      SELECT to_regclass('sigd_doc.documento_interno') IS NOT NULL AS existe;
    `);
    return Boolean(res.rows[0]?.existe);
  }
  if (archivo.startsWith('59_')) {
    const res = await cliente.query<{ existe: boolean }>(`
      SELECT to_regclass('sigd_doc.firma_documento_interno') IS NOT NULL AS existe;
    `);
    return Boolean(res.rows[0]?.existe);
  }
  if (archivo.startsWith('60_')) {
    const res = await cliente.query<{ existe: boolean }>(`
      SELECT to_regclass('sigd_doc.entrega_documento_interno') IS NOT NULL AS existe;
    `);
    return Boolean(res.rows[0]?.existe);
  }
  if (archivo.startsWith('61_')) {
    const res = await cliente.query<{ existe: boolean }>(`
      SELECT (
        to_regclass('sigd_doc.configuracion_tipo_documento') IS NOT NULL
        OR to_regclass('sigd_doc.documento_interno_actuacion_vinculo') IS NOT NULL
      ) AS existe;
    `);
    return Boolean(res.rows[0]?.existe);
  }
  return false;
}

export async function ejecutarMigraciones(pool: Pool, opciones: { timeoutLockMs?: number } = {}): Promise<string[]> {
  const perfil = process.env.SIGD_MIGRATION_PROFILE ?? PERFIL_BASELINE;
  if (perfil === PERFIL_PRODUCCION) {
    return await ejecutarBootstrapProduccion(pool, {
      manifiestoBaseline: MANIFIESTO_BASELINE,
      directorioMigraciones: directorioMigraciones(),
      lockId: resolverLockId(),
      esperarCandado,
      timeoutLockMs: opciones.timeoutLockMs,
    });
  }
  if (perfil !== undefined && perfil !== PERFIL_BASELINE) {
    throw new Error('SIGD_MIGRATION_PROFILE no reconocido.');
  }
  const lockId = resolverLockId();
  const timeoutLockMs = opciones.timeoutLockMs ?? 60_000;
  const cliente = await pool.connect();
  const aplicadas: string[] = [];

  try {
    await esperarCandado(cliente, lockId, timeoutLockMs);
    await cliente.query('BEGIN');

    let manifiesto: ScriptMigracion[] | null = null;
    if (perfil === PERFIL_BASELINE) {
      const directorioPerfil = directorioMigraciones();
      if (!fs.existsSync(directorioPerfil)) {
        throw new Error(`No existe el directorio de migraciones: ${directorioPerfil}`);
      }
      manifiesto = cargarManifiesto(directorioPerfil);
    }
    if (manifiesto) {
      const estado = await clasificarDestino(cliente, manifiesto);
      if (estado === 'COMPLETE_BASELINE') {
        await cliente.query('COMMIT');
        return [];
      }
    }

    await cliente.query(`
      CREATE TABLE IF NOT EXISTS public.sigd_migraciones (
        id SERIAL PRIMARY KEY,
        nombre_script VARCHAR(255) NOT NULL UNIQUE,
        checksum_sha256 CHAR(64) NOT NULL,
        ejecutado_en TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const directorio = directorioMigraciones();
    if (!fs.existsSync(directorio)) {
      throw new Error(`No existe el directorio de migraciones: ${directorio}`);
    }

    const archivos = manifiesto?.map((script) => script.nombre) ?? fs
      .readdirSync(directorio)
      .filter((archivo) => archivo.endsWith('.sql') && !archivo.toLowerCase().includes('rollback'))
      .sort();

    for (const archivo of archivos) {
      const contenido = manifiesto?.find((script) => script.nombre === archivo)?.contenido ??
        fs.readFileSync(path.join(directorio, archivo), 'utf-8');
      const checksum = crypto.createHash('sha256').update(contenido).digest('hex');

      const existentes = await cliente.query<RegistroMigracion>(
        'SELECT checksum_sha256 FROM public.sigd_migraciones WHERE nombre_script = $1',
        [archivo],
      );

      if (existentes.rowCount && existentes.rowCount > 0) {
        if (!checksumsCoinciden(contenido, existentes.rows[0].checksum_sha256)) {
          throw new Error(
            `Error de Integridad DDL: ${archivo} fue alterado tras su ejecución. ` +
              `Checksum registrado: ${existentes.rows[0].checksum_sha256}, actual: ${checksum}`,
          );
        }
        continue;
      }

      // GUARDA DEFENSIVA: Si es migración 54 a 61 y la estructura ya existe físicamente en la base,
      // prohibir terminantemente la reejecución DDL y forzar el proceso de adopción auditado.
      if (
        archivo.startsWith('54_') ||
        archivo.startsWith('55_') ||
        archivo.startsWith('56_') ||
        archivo.startsWith('57_') ||
        archivo.startsWith('58_') ||
        archivo.startsWith('59_') ||
        archivo.startsWith('60_') ||
        archivo.startsWith('61_')
      ) {
        const hayDrift = await detectarDriftEspecifico(cliente, archivo);
        if (hayDrift) {
          throw new Error(
            `[MIGRATE RECHAZADO] Detección de drift en '${archivo}': la migración no está registrada en public.sigd_migraciones pero sus estructuras físicas ya existen en la base de datos. Está prohibido reejecutar el script DDL.`,
          );
        }
      }

      console.log(`[MIGRATE] Aplicando migración: ${archivo}`);
      await cliente.query(contenido);
      await cliente.query('INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256) VALUES ($1, $2)', [
        archivo,
        checksum,
      ]);
      aplicadas.push(archivo);
    }

    if (aplicadas.length > 0) {
      const ledgerActualizado = await cliente.query<Pick<RegistroMigracion, 'nombre_script'>>(
        'SELECT nombre_script FROM public.sigd_migraciones ORDER BY id ASC',
      );
      await validarContratosFisicosPorHito(
        cliente,
        ledgerActualizado.rows.length,
        new Set(ledgerActualizado.rows.map((r) => r.nombre_script)),
      );
    }

    await cliente.query('COMMIT');
    console.log(`[MIGRATE] Pipeline DDL completado. Migraciones aplicadas en esta ejecución: ${aplicadas.length}`);
    return aplicadas;
  } catch (error) {
    await cliente.query('ROLLBACK').catch(() => undefined);
    if (perfil === PERFIL_BASELINE) {
      console.error('[MIGRATE] Perfil BASELINE_2026_V1 falló:', error instanceof Error ? error.message : 'error desconocido');
    } else {
      console.error('[MIGRATE] Falla crítica durante la ejecución de migraciones DDL:', error);
    }
    throw error;
  } finally {
    await cliente
      .query('SELECT pg_advisory_unlock($1)', [lockId])
      .then(() => console.log(`[MIGRATE] Advisory Lock ${lockId} liberado.`))
      .catch((error) => console.error(`[MIGRATE] No se pudo liberar el Advisory Lock ${lockId}:`, error));
    cliente.release();
  }
}

export async function listarMigracionesAplicadas(pool: Pool): Promise<RegistroMigracion[]> {
  const resultado = await pool.query<RegistroMigracion>(
    'SELECT id, nombre_script, checksum_sha256, ejecutado_en FROM public.sigd_migraciones ORDER BY nombre_script',
  );
  return resultado.rows;
}
