-- ============================================================================
-- SIGD RENATO - MIGRACIÓN 41 (CANDIDATA NO APLICADA — UBICADA EN pendientes/):
-- Identidad Institucional Real y Vínculo con el IESTP «Suiza» (CIERRE R2.1)
--
-- Reglas estrictas incorporadas:
--   1. El vínculo institucional pertenece a id_persona + institucion_id
--      (una persona puede registrar vínculos antes de tener cuenta y asociar
--      su cuenta posteriormente sin duplicar identidad civil).
--   2. Admite vínculos simultáneos vigentes e historial completo sin DELETE.
--   3. Los identificadores de cuenta (validado_por, creado_por, cesado_por)
--      solo auditan el acto administrativo sin convertirse en titulares.
--   4. No existe rol, portal ni vínculo especial para postulantes
--      (operan como ciudadanos externos EXT/EXTERNO_PORTAL sin evolución auto).
--   5. No se asigna 'INTERNO_VALIDADO' por defecto (DEFAULT 'SIN_CLASIFICAR')
--      ni se conceden vínculos internos 'ACTIVO' por roles previos.
--   6. Todo vínculo 'ACTIVO' exige validador autorizado distinto al titular,
--      fecha, fuente y documento sustento.
--   7. Compatible con runner DDL > 21 (sin BEGIN/COMMIT de nivel superior).
-- ============================================================================

ALTER TABLE sigd_auth.usuario_institucion
  ADD COLUMN IF NOT EXISTS tipo_membresia VARCHAR(30) NOT NULL DEFAULT 'SIN_CLASIFICAR',
  ADD COLUMN IF NOT EXISTS casilla_habilitada_por_membresia BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS clasificado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS clasificado_en TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS motivo_clasificacion VARCHAR(250) NULL;

DO $mig41_ui$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'chk_usuario_institucion_tipo_membresia'
       AND conrelid = 'sigd_auth.usuario_institucion'::regclass
  ) THEN
    ALTER TABLE sigd_auth.usuario_institucion
      ADD CONSTRAINT chk_usuario_institucion_tipo_membresia
      CHECK (tipo_membresia IN ('SIN_CLASIFICAR', 'EXTERNO_PORTAL', 'INTERNO_VALIDADO'));
  END IF;
END
$mig41_ui$;

-- Reclasificación aditiva segura únicamente para cuentas cuya única asignación vigente
-- es CIUDADANO (externos autorregistrados), sin constituir conclusión definitiva sobre
-- su eventual pertenencia académica o laboral ni crear vínculos internos automáticos.
-- Cuentas con roles internos permanecen en 'SIN_CLASIFICAR' hasta validación formal.
UPDATE sigd_auth.usuario_institucion ui
   SET tipo_membresia = 'EXTERNO_PORTAL',
       clasificado_en = COALESCE(ui.clasificado_en, CURRENT_TIMESTAMP),
       motivo_clasificacion = COALESCE(
         ui.motivo_clasificacion,
         'Reclasificación aditiva R2.1 para cuenta ciudadana externa (no concluyente respecto a pertenencia interna futura)'
       )
 WHERE ui.tipo_membresia = 'SIN_CLASIFICAR'
   AND EXISTS (
     SELECT 1
       FROM sigd_org.usuario_rol ur
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
      WHERE ur.id_usuario = ui.id_usuario
        AND ur.institucion_id = ui.institucion_id
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
        AND r.codigo = 'CIUDADANO'
   )
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_org.usuario_rol ur2
       JOIN sigd_org.rol_sistema r2 ON r2.rol_id = ur2.rol_id AND r2.vigente = TRUE
      WHERE ur2.id_usuario = ui.id_usuario
        AND ur2.institucion_id = ui.institucion_id
        AND ur2.vigente_desde <= now()
        AND (ur2.vigente_hasta IS NULL OR ur2.vigente_hasta > now())
        AND r2.codigo <> 'CIUDADANO'
   );

CREATE TABLE IF NOT EXISTS sigd_auth.vinculo_institucional (
  vinculo_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_persona UUID NOT NULL REFERENCES sigd_auth.persona(id_persona) ON DELETE RESTRICT,
  institucion_id UUID NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  tipo_vinculo VARCHAR(30) NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE_VALIDACION',
  programa_codigo VARCHAR(20) NULL,
  codigo_matricula_o_modular VARCHAR(40) NULL,
  fecha_inicio TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_fin TIMESTAMPTZ NULL,
  fecha_cese TIMESTAMPTZ NULL,
  motivo_cese VARCHAR(250) NULL,
  cesado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  validado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  validado_en TIMESTAMPTZ NULL,
  fuente_validacion VARCHAR(40) NULL,
  documento_sustento VARCHAR(160) NULL,
  evidencia_verificada BOOLEAN NOT NULL DEFAULT FALSE,
  evidencia_referencia VARCHAR(250) NULL,
  evidencia_verificada_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  evidencia_verificada_en TIMESTAMPTZ NULL,
  observaciones VARCHAR(500) NULL,
  creado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT chk_vinculo_tipo
    CHECK (tipo_vinculo IN (
      'ESTUDIANTE',
      'EGRESADO',
      'TITULADO',
      'DOCENTE_NOMBRADO',
      'DOCENTE_CONTRATADO',
      'ADMINISTRATIVO',
      'DIRECTIVO',
      'PRACTICANTE_INTERNO'
    )),

  CONSTRAINT chk_vinculo_estado
    CHECK (estado IN (
      'PENDIENTE_VALIDACION',
      'ACTIVO',
      'SUSPENDIDO',
      'CESADO',
      'EGRESADO_HISTORICO'
    )),

  CONSTRAINT chk_vinculo_programa
    CHECK (
      programa_codigo IS NULL
      OR programa_codigo IN ('AOT', 'ASAD', 'CONT', 'CCIV', 'DSI', 'EIND', 'ENF', 'GAD', 'MFOR', 'MAUT', 'PAGR', 'ADE')
    ),

  CONSTRAINT chk_vinculo_docente_contratado_fin
    CHECK (tipo_vinculo <> 'DOCENTE_CONTRATADO' OR fecha_fin IS NOT NULL),

  CONSTRAINT chk_vinculo_rango_fechas
    CHECK (fecha_fin IS NULL OR fecha_fin > fecha_inicio),

  CONSTRAINT chk_vinculo_fuente_validacion
    CHECK (
      fuente_validacion IS NULL
      OR fuente_validacion IN (
        'SECRETARIA_ACADEMICA',
        'RRHH_ADMINISTRACION',
        'DIRECCION_GENERAL',
        'NOMINA_INSTITUCIONAL',
        'VERIFICACION_PRESENCIAL'
      )
    ),

  CONSTRAINT chk_vinculo_validacion_activa
    CHECK (
      estado <> 'ACTIVO'
      OR (
        validado_por IS NOT NULL
        AND validado_en IS NOT NULL
        AND fuente_validacion IS NOT NULL
        AND NULLIF(btrim(documento_sustento), '') IS NOT NULL
        AND evidencia_verificada = TRUE
        AND NULLIF(btrim(evidencia_referencia), '') IS NOT NULL
        AND evidencia_verificada_por IS NOT NULL
        AND evidencia_verificada_en IS NOT NULL
      )
    ),

  CONSTRAINT chk_vinculo_cese_requerido
    CHECK (estado NOT IN ('CESADO', 'SUSPENDIDO') OR fecha_cese IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_vinculo_institucional_activo_unico
  ON sigd_auth.vinculo_institucional (
    id_persona,
    institucion_id,
    tipo_vinculo,
    COALESCE(programa_codigo, ''),
    COALESCE(codigo_matricula_o_modular, '')
  )
  WHERE estado IN ('PENDIENTE_VALIDACION', 'ACTIVO');

CREATE INDEX IF NOT EXISTS ix_vinculo_institucional_persona_estado
  ON sigd_auth.vinculo_institucional (id_persona, institucion_id, estado);

CREATE INDEX IF NOT EXISTS ix_vinculo_institucional_vencimiento
  ON sigd_auth.vinculo_institucional (fecha_fin)
  WHERE estado = 'ACTIVO' AND fecha_fin IS NOT NULL;

CREATE OR REPLACE FUNCTION sigd_auth.proteger_vinculo_institucional_no_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, sigd_auth
AS $func$
BEGIN
  RAISE EXCEPTION 'INTEGRIDAD_WORM_VINCULO: No se permite eliminar físicamente registros de sigd_auth.vinculo_institucional; utilice estado CESADO o SUSPENDIDO.'
    USING ERRCODE = '23514';
END;
$func$;

DROP TRIGGER IF EXISTS tr_proteger_vinculo_institucional_no_delete ON sigd_auth.vinculo_institucional;
CREATE TRIGGER tr_proteger_vinculo_institucional_no_delete
  BEFORE DELETE ON sigd_auth.vinculo_institucional
  FOR EACH ROW
  EXECUTE FUNCTION sigd_auth.proteger_vinculo_institucional_no_delete();

DROP TRIGGER IF EXISTS tr_proteger_vinculo_institucional_no_truncate ON sigd_auth.vinculo_institucional;
CREATE TRIGGER tr_proteger_vinculo_institucional_no_truncate
  BEFORE TRUNCATE ON sigd_auth.vinculo_institucional
  FOR EACH STATEMENT
  EXECUTE FUNCTION sigd_auth.proteger_vinculo_institucional_no_delete();
