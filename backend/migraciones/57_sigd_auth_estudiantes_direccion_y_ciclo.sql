-- ============================================================================
-- SIGD RENATO - MIGRACIÓN 57
-- 1. Campos de domicilio/ubigeo en persona_natural y ciclo_academico en
--    vinculo_institucional para integración de estudiantes y FUT completo.
-- 2. Cargo canónico DOCENTE en sigd_org.cargo para los 11 programas de estudio.
-- 3. Respaldo recuperable y completado EXCLUSIVO de campos faltantes en
--    cuentas DEMO (sin alterar usuarios, contraseñas, correos, UUID, sesiones
--    ni DNI autorizados para firma digital).
-- 4. Capacidad acotada VALIDADOR_VINCULOS_ACADEMICOS en SEC para operador.demo.
--
-- Idempotente y compatible con el runner DDL oficial (sin BEGIN/COMMIT).
-- ============================================================================

-- 1. Extensiones de columnas aditivas
ALTER TABLE sigd_auth.persona_natural
  ADD COLUMN IF NOT EXISTS direccion VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS referencia VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS ubigeo_distrito CHAR(6) NULL;

ALTER TABLE sigd_auth.vinculo_institucional
  ADD COLUMN IF NOT EXISTS ciclo_academico VARCHAR(20) NULL;

-- 2. Cargo canónico DOCENTE en sigd_org.cargo (reutilizado por las 11 carreras)
DO $mig57_cargo$
DECLARE
  v_institucion_id uuid;
BEGIN
  SELECT institucion_id INTO v_institucion_id
    FROM sigd_org.institucion
   WHERE activo = TRUE
   ORDER BY CASE WHEN codigo = 'IESTP_SUIZA' THEN 0 ELSE 1 END, creado_en ASC
   LIMIT 1;

  IF v_institucion_id IS NOT NULL THEN
    INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente, institucion_id)
    VALUES (
      'DOCENTE',
      'Docente de Programa de Estudios',
      'Docente titular o contratado adscrito a un programa de estudios del IESTP Suiza',
      TRUE,
      v_institucion_id
    )
    ON CONFLICT (codigo) DO UPDATE
      SET vigente = TRUE,
          nombre = COALESCE(NULLIF(TRIM(sigd_org.cargo.nombre), ''), EXCLUDED.nombre);
  END IF;
END
$mig57_cargo$;

-- 3. Respaldo recuperable previo al completado de campos personales faltantes en DEMO
CREATE TABLE IF NOT EXISTS sigd_auth.backup_m57_identidades_demo (
  backup_id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  id_usuario           UUID         NOT NULL UNIQUE,
  id_persona           UUID         NOT NULL,
  usuario              VARCHAR(60)  NOT NULL,
  nombres_antes        VARCHAR(120) NULL,
  apellidos_antes      VARCHAR(120) NULL,
  telefono_pn_antes    VARCHAR(20)  NULL,
  direccion_pn_antes   VARCHAR(255) NULL,
  referencia_pn_antes  VARCHAR(255) NULL,
  ubigeo_pn_antes      CHAR(6)      NULL,
  telefono_pf_antes    VARCHAR(20)  NULL,
  direccion_pf_antes   VARCHAR(250) NULL,
  referencia_pf_antes  VARCHAR(250) NULL,
  ubigeo_pf_antes      CHAR(6)      NULL,
  respaldado_en        TIMESTAMPTZ  NOT NULL DEFAULT now()
);

INSERT INTO sigd_auth.backup_m57_identidades_demo (
  id_usuario, id_persona, usuario,
  nombres_antes, apellidos_antes,
  telefono_pn_antes, direccion_pn_antes, referencia_pn_antes, ubigeo_pn_antes,
  telefono_pf_antes, direccion_pf_antes, referencia_pf_antes, ubigeo_pf_antes
)
SELECT cu.id_usuario, cu.id_persona, cu.usuario,
       pn.nombres, pn.apellidos,
       pn.telefono, pn.direccion, pn.referencia, pn.ubigeo_distrito,
       pf.telefono, pf.direccion, pf.referencia, pf.ubigeo_distrito
  FROM sigd_auth.cuenta_usuario cu
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
  LEFT JOIN sigd_auth.perfil_usuario pf ON pf.id_usuario = cu.id_usuario
 WHERE (
   cu.usuario LIKE '%.demo'
   OR cu.usuario IN ('admin', 'docente.inst', 'trabajador.h2.test', 'tesorero.personal')
 )
ON CONFLICT (id_usuario) DO NOTHING;

-- 4. Completar EXCLUSIVAMENTE campos faltantes en cuentas DEMO
--    (JAMAIS toca contraseñas, correos, usuarios, UUID, DNI ni sesiones)
DO $mig57_backfill_demo$
DECLARE
  v_ubigeo_calleria CHAR(6);
  v_ubigeo_manantay CHAR(6);
  v_ubigeo_yarina   CHAR(6);
BEGIN
  SELECT codigo INTO v_ubigeo_calleria FROM sigd_auth.distrito_ubigeo WHERE codigo = '250101' LIMIT 1;
  SELECT codigo INTO v_ubigeo_manantay FROM sigd_auth.distrito_ubigeo WHERE codigo = '250107' LIMIT 1;
  SELECT codigo INTO v_ubigeo_yarina   FROM sigd_auth.distrito_ubigeo WHERE codigo = '250105' LIMIT 1;

  -- Completar persona_natural solo donde falte cada campo
  UPDATE sigd_auth.persona_natural pn
     SET telefono = COALESCE(
           NULLIF(TRIM(pn.telefono), ''),
           NULLIF(TRIM(pf.telefono), ''),
           '961' || lpad(((abs(hashtext(cu.usuario)) % 899999) + 100000)::text, 6, '0')
         ),
         ubigeo_distrito = COALESCE(
           NULLIF(TRIM(pn.ubigeo_distrito), ''),
           NULLIF(TRIM(pf.ubigeo_distrito), ''),
           CASE (abs(hashtext(cu.usuario)) % 3)
             WHEN 0 THEN v_ubigeo_manantay
             WHEN 1 THEN v_ubigeo_calleria
             ELSE v_ubigeo_yarina
           END
         ),
         direccion = COALESCE(
           NULLIF(TRIM(pn.direccion), ''),
           NULLIF(TRIM(pf.direccion), ''),
           CASE (abs(hashtext(cu.usuario)) % 3)
             WHEN 0 THEN 'Av. Túpac Amaru Km 4.5, Mz. B Lt. ' || ((abs(hashtext(cu.usuario)) % 28) + 1)::text || ', Manantay'
             WHEN 1 THEN 'Jr. Coronel Portillo ' || (210 + (abs(hashtext(cu.usuario)) % 680))::text || ', Callería'
             ELSE 'Av. Yarinacocha ' || (320 + (abs(hashtext(cu.usuario)) % 550))::text || ', Puerto Callao'
           END
         ),
         referencia = COALESCE(
           NULLIF(TRIM(pn.referencia), ''),
           NULLIF(TRIM(pf.referencia), ''),
           CASE (abs(hashtext(cu.usuario)) % 3)
             WHEN 0 THEN 'A dos cuadras del campus principal del IESTP Suiza'
             WHEN 1 THEN 'Frente al parque principal de Pucallpa'
             ELSE 'Cerca a la plaza central de Yarinacocha'
           END
         )
    FROM sigd_auth.cuenta_usuario cu
    LEFT JOIN sigd_auth.perfil_usuario pf ON pf.id_usuario = cu.id_usuario
   WHERE pn.id_persona = cu.id_persona
     AND (
       cu.usuario LIKE '%.demo'
       OR cu.usuario IN ('admin', 'docente.inst', 'trabajador.h2.test', 'tesorero.personal')
     );

  -- Sincronizar perfil_usuario para las mismas cuentas DEMO (solo completando vacíos)
  INSERT INTO sigd_auth.perfil_usuario (id_usuario, telefono, direccion, ubigeo_distrito, referencia, firma_electronica_habilitada)
  SELECT cu.id_usuario, pn.telefono, LEFT(pn.direccion, 250), pn.ubigeo_distrito, LEFT(pn.referencia, 250), FALSE
    FROM sigd_auth.cuenta_usuario cu
    JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
   WHERE (
     cu.usuario LIKE '%.demo'
     OR cu.usuario IN ('admin', 'docente.inst', 'trabajador.h2.test', 'tesorero.personal')
   )
  ON CONFLICT (id_usuario) DO UPDATE
    SET telefono = COALESCE(NULLIF(TRIM(sigd_auth.perfil_usuario.telefono), ''), EXCLUDED.telefono),
        direccion = COALESCE(NULLIF(TRIM(sigd_auth.perfil_usuario.direccion), ''), EXCLUDED.direccion),
        ubigeo_distrito = COALESCE(NULLIF(TRIM(sigd_auth.perfil_usuario.ubigeo_distrito), ''), EXCLUDED.ubigeo_distrito),
        referencia = COALESCE(NULLIF(TRIM(sigd_auth.perfil_usuario.referencia), ''), EXCLUDED.referencia);
END
$mig57_backfill_demo$;

-- 5. Habilitar capacidad acotada VALIDADOR_VINCULOS_ACADEMICOS (M48) en área SEC
--    para Secretaría Académica DEMO (operador.demo) si existe
DO $mig57_validador$
DECLARE
  v_operador_id uuid;
  v_admin_id uuid;
  v_area_sec_id uuid;
  v_cap_id uuid;
BEGIN
  SELECT id_usuario INTO v_operador_id
    FROM sigd_auth.cuenta_usuario
   WHERE usuario = 'operador.demo' AND activo = TRUE
   LIMIT 1;

  SELECT id_usuario INTO v_admin_id
    FROM sigd_auth.cuenta_usuario
   WHERE usuario IN ('admin', 'admin.demo') AND activo = TRUE
   ORDER BY CASE WHEN usuario = 'admin' THEN 0 ELSE 1 END
   LIMIT 1;

  SELECT area_id INTO v_area_sec_id
    FROM sigd_org.area
   WHERE codigo = 'SEC' AND vigente = TRUE
   LIMIT 1;

  SELECT id_capacidad INTO v_cap_id
    FROM sigd_org.capacidad_sistema
   WHERE codigo = 'VALIDADOR_VINCULOS_ACADEMICOS' AND vigente = TRUE
   LIMIT 1;

  IF v_operador_id IS NOT NULL
     AND v_area_sec_id IS NOT NULL
     AND v_cap_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
         FROM sigd_org.usuario_capacidad uc
        WHERE uc.id_usuario = v_operador_id
          AND uc.id_capacidad = v_cap_id
          AND uc.area_id = v_area_sec_id
          AND uc.activo = TRUE
          AND uc.vigente_desde <= now()
          AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())
     )
  THEN
    INSERT INTO sigd_org.usuario_capacidad (
      id_usuario,
      id_capacidad,
      area_id,
      justificacion,
      asignado_por,
      activo,
      vigente_desde
    )
    VALUES (
      v_operador_id,
      v_cap_id,
      v_area_sec_id,
      'Habilitación oficial de Secretaría Académica para validar vínculos institucionales estudiantiles (M48/M57).',
      COALESCE(v_admin_id, v_operador_id),
      TRUE,
      now()
    );
  END IF;
END
$mig57_validador$;
