-- ============================================================================
-- SIGD RENATO - REVERSIÓN SEGURA DE MIGRACIÓN 41 (A5)
-- Impide cualquier reversión destructiva si ya existen vínculos reales,
-- membresías validadas, clasificaciones administrativas posteriores o
-- dependencias referenciales en PostgreSQL, y ejecuta el retiro de forma atómica.
-- No utiliza DROP CASCADE.
-- ============================================================================

DO $rev41_guardia$
DECLARE
  v_tabla_vinculo regclass;
  v_tabla_ui regclass;
  v_cantidad_vinculos bigint := 0;
  v_dependencias bigint := 0;
  v_dependencias_objetos bigint := 0;
  v_membresias_y_clasificaciones bigint := 0;
BEGIN
  v_tabla_ui := to_regclass('sigd_auth.usuario_institucion');
  v_tabla_vinculo := to_regclass('sigd_auth.vinculo_institucional');

  -- Bloqueos exclusivos en la MISMA transacción antes de las guardias y del retiro DDL
  -- para impedir altas o clasificaciones concurrentes entre verificación y eliminación.
  IF v_tabla_ui IS NOT NULL THEN
    EXECUTE 'LOCK TABLE sigd_auth.usuario_institucion IN ACCESS EXCLUSIVE MODE';
  END IF;
  IF v_tabla_vinculo IS NOT NULL THEN
    EXECUTE 'LOCK TABLE sigd_auth.vinculo_institucional IN ACCESS EXCLUSIVE MODE';
  END IF;

  IF v_tabla_vinculo IS NOT NULL THEN
    EXECUTE 'SELECT COUNT(*) FROM sigd_auth.vinculo_institucional' INTO v_cantidad_vinculos;
    IF v_cantidad_vinculos > 0 THEN
      RAISE EXCEPTION
        'REVERSION_BLOQUEADA_DATOS_M41: Existen % registros en sigd_auth.vinculo_institucional; queda prohibida la reversión destructiva de datos institucionales reales.',
        v_cantidad_vinculos
        USING ERRCODE = '23514';
    END IF;

    SELECT COUNT(*)
      INTO v_dependencias
      FROM pg_constraint
     WHERE confrelid = v_tabla_vinculo;

    IF v_dependencias > 0 THEN
      RAISE EXCEPTION
        'REVERSION_BLOQUEADA_DEPENDENCIAS_M41: Existen % restricciones referenciales dependientes de sigd_auth.vinculo_institucional; no se permite eliminar la tabla.',
        v_dependencias
        USING ERRCODE = '23514';
    END IF;

    -- Dependencias externas o posteriores (vistas, reglas, funciones, indices, restricciones, triggers)
    -- Identificadas por (classid, objid, objsubid) y (refclassid, refobjid, refobjsubid) respecto al delta real de M41.
    SELECT COUNT(*)
      INTO v_dependencias_objetos
      FROM pg_depend d
     WHERE d.refclassid = 'pg_class'::regclass
       AND d.refobjid = v_tabla_vinculo
       AND d.deptype IN ('n', 'a')
       AND NOT (
         d.classid = 'pg_class'::regclass
         AND d.objsubid = 0
         AND (
           (d.objid = v_tabla_vinculo AND d.refobjsubid = 0)
           OR EXISTS (
             SELECT 1
               FROM pg_index i
               JOIN pg_class ic ON ic.oid = i.indexrelid
               JOIN pg_namespace n ON n.oid = ic.relnamespace
              WHERE i.indexrelid = d.objid
                AND i.indrelid = v_tabla_vinculo
                AND n.nspname = 'sigd_auth'
                AND ic.relname IN (
                  'vinculo_institucional_pkey',
                  'ux_vinculo_institucional_activo_unico',
                  'ix_vinculo_institucional_persona_estado',
                  'ix_vinculo_institucional_vencimiento'
                )
           )
         )
       )
       AND NOT (
         d.classid = 'pg_constraint'::regclass
         AND d.objsubid = 0
         AND EXISTS (
           SELECT 1
             FROM pg_constraint c
            WHERE c.oid = d.objid
              AND c.conrelid = v_tabla_vinculo
              AND (
                (
                  c.contype IN ('c', 'f', 'p')
                  AND c.conname IN (
                    'chk_vinculo_tipo',
                    'chk_vinculo_estado',
                    'chk_vinculo_programa',
                    'chk_vinculo_docente_contratado_fin',
                    'chk_vinculo_rango_fechas',
                    'chk_vinculo_fuente_validacion',
                    'chk_vinculo_validacion_activa',
                    'chk_vinculo_cese_requerido',
                    'vinculo_institucional_pkey',
                    'vinculo_institucional_id_persona_fkey',
                    'vinculo_institucional_institucion_id_fkey',
                    'vinculo_institucional_cesado_por_fkey',
                    'vinculo_institucional_validado_por_fkey',
                    'vinculo_institucional_evidencia_verificada_por_fkey',
                    'vinculo_institucional_creado_por_fkey'
                  )
                )
                OR (
                  c.contype = 'n'
                  AND array_length(c.conkey, 1) = 1
                  AND EXISTS (
                    SELECT 1
                      FROM pg_attribute a
                     WHERE a.attrelid = v_tabla_vinculo
                       AND a.attnum = c.conkey[1]
                       AND NOT a.attisdropped
                       AND a.attname IN (
                         'vinculo_id',
                         'id_persona',
                         'institucion_id',
                         'tipo_vinculo',
                         'estado',
                         'fecha_inicio',
                         'evidencia_verificada',
                         'creado_en',
                         'actualizado_en'
                       )
                  )
                )
              )
         )
       )
       AND NOT (
         d.classid = 'pg_trigger'::regclass
         AND d.objsubid = 0
         AND EXISTS (
           SELECT 1
             FROM pg_trigger t
            WHERE t.oid = d.objid
              AND t.tgrelid = v_tabla_vinculo
              AND NOT t.tgisinternal
              AND t.tgname IN (
                'tr_proteger_vinculo_institucional_no_delete',
                'tr_proteger_vinculo_institucional_no_truncate'
              )
         )
       )
       AND NOT (
         d.classid = 'pg_attrdef'::regclass
         AND d.objsubid = 0
         AND EXISTS (
           SELECT 1
             FROM pg_attrdef ad
             JOIN pg_attribute a
               ON a.attrelid = ad.adrelid
              AND a.attnum = ad.adnum
            WHERE ad.oid = d.objid
              AND ad.adrelid = v_tabla_vinculo
              AND ad.adnum = d.refobjsubid
              AND NOT a.attisdropped
              AND a.attname IN (
                'vinculo_id',
                'estado',
                'fecha_inicio',
                'evidencia_verificada',
                'creado_en',
                'actualizado_en'
              )
         )
       );

    IF v_dependencias_objetos > 0 THEN
      RAISE EXCEPTION
        'REVERSION_BLOQUEADA_DEPENDENCIAS_M41: Existen % objetos dependientes de sigd_auth.vinculo_institucional.',
        v_dependencias_objetos
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF v_tabla_ui IS NOT NULL AND EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'sigd_auth'
       AND table_name = 'usuario_institucion'
       AND column_name = 'tipo_membresia'
  ) THEN
    SELECT COUNT(*)
      INTO v_dependencias_objetos
      FROM pg_depend d
      JOIN pg_attribute a
        ON a.attrelid = d.refobjid
       AND a.attnum = d.refobjsubid
     WHERE d.refclassid = 'pg_class'::regclass
       AND d.refobjid = v_tabla_ui
       AND NOT a.attisdropped
       AND a.attname IN (
         'tipo_membresia',
         'casilla_habilitada_por_membresia',
         'clasificado_por',
         'clasificado_en',
         'motivo_clasificacion'
       )
       AND d.deptype IN ('n', 'a')
       AND NOT (
         d.classid = 'pg_constraint'::regclass
         AND d.objsubid = 0
         AND EXISTS (
           SELECT 1
             FROM pg_constraint c
            WHERE c.oid = d.objid
              AND c.conrelid = v_tabla_ui
              AND (
                (
                  c.contype = 'c'
                  AND c.conname = 'chk_usuario_institucion_tipo_membresia'
                )
                OR (
                  c.contype = 'f'
                  AND c.conname = 'usuario_institucion_clasificado_por_fkey'
                )
                OR (
                  c.contype = 'n'
                  AND array_length(c.conkey, 1) = 1
                  AND c.conkey[1] = a.attnum
                  AND a.attname IN (
                    'tipo_membresia',
                    'casilla_habilitada_por_membresia'
                  )
                )
              )
         )
       )
       AND NOT (
         d.classid = 'pg_attrdef'::regclass
         AND d.objsubid = 0
         AND EXISTS (
           SELECT 1
             FROM pg_attrdef ad
            WHERE ad.oid = d.objid
              AND ad.adrelid = v_tabla_ui
              AND ad.adnum = a.attnum
              AND a.attname IN (
                'tipo_membresia',
                'casilla_habilitada_por_membresia'
              )
         )
       );

    IF v_dependencias_objetos > 0 THEN
      RAISE EXCEPTION
        'REVERSION_BLOQUEADA_DEPENDENCIAS_M41: Existen % objetos o restricciones dependientes de las columnas M41 en sigd_auth.usuario_institucion.',
        v_dependencias_objetos
        USING ERRCODE = '23514';
    END IF;

    EXECUTE $sql$
      SELECT COUNT(*)
        FROM sigd_auth.usuario_institucion
       WHERE tipo_membresia = 'INTERNO_VALIDADO'
          OR clasificado_por IS NOT NULL
          OR casilla_habilitada_por_membresia = TRUE
          OR (
            (tipo_membresia <> 'SIN_CLASIFICAR' OR clasificado_en IS NOT NULL OR motivo_clasificacion IS NOT NULL)
            AND motivo_clasificacion IS DISTINCT FROM 'Reclasificación aditiva R2.1 para cuenta ciudadana externa (no concluyente respecto a pertenencia interna futura)'
          )
    $sql$ INTO v_membresias_y_clasificaciones;

    IF v_membresias_y_clasificaciones > 0 THEN
      RAISE EXCEPTION
        'REVERSION_BLOQUEADA_MEMBRESIAS_M41: Existen % registros con membresías validadas o clasificaciones administrativas posteriores en sigd_auth.usuario_institucion.',
        v_membresias_y_clasificaciones
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Retiro atómico dentro de la misma transacción y bajo LOCK TABLE ACCESS EXCLUSIVE MODE.
  EXECUTE 'DROP TRIGGER IF EXISTS tr_proteger_vinculo_institucional_no_truncate ON sigd_auth.vinculo_institucional;';
  EXECUTE 'DROP TRIGGER IF EXISTS tr_proteger_vinculo_institucional_no_delete ON sigd_auth.vinculo_institucional;';
  EXECUTE 'DROP FUNCTION IF EXISTS sigd_auth.proteger_vinculo_institucional_no_delete();';

  EXECUTE 'DROP INDEX IF EXISTS sigd_auth.ix_vinculo_institucional_vencimiento;';
  EXECUTE 'DROP INDEX IF EXISTS sigd_auth.ix_vinculo_institucional_persona_estado;';
  EXECUTE 'DROP INDEX IF EXISTS sigd_auth.ix_vinculo_institucional_usuario_estado;';
  EXECUTE 'DROP INDEX IF EXISTS sigd_auth.ux_vinculo_institucional_activo_unico;';

  EXECUTE 'DROP TABLE IF EXISTS sigd_auth.vinculo_institucional RESTRICT;';

  EXECUTE 'ALTER TABLE sigd_auth.usuario_institucion DROP CONSTRAINT IF EXISTS chk_usuario_institucion_tipo_membresia;';

  EXECUTE 'ALTER TABLE sigd_auth.usuario_institucion DROP COLUMN IF EXISTS motivo_clasificacion, DROP COLUMN IF EXISTS clasificado_en, DROP COLUMN IF EXISTS clasificado_por, DROP COLUMN IF EXISTS casilla_habilitada_por_membresia, DROP COLUMN IF EXISTS tipo_membresia;';
END
$rev41_guardia$;
