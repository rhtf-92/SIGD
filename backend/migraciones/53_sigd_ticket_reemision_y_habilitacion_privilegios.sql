-- ==============================================================================
-- Migración 53: Reemisión/Auditoría de Ticket Presencial, Condición de Identidad,
-- Verificación de Vínculos, Habilitación Institucional Opcional y Token Version.
-- Operación aditiva sin reescritura de tablas calientes ni bloqueos prolongados.
-- ==============================================================================

-- 1. Ticket Presencial: permitir histórico de tickets anulados/perdidos manteniendo
--    un único ticket activo ('DISPONIBLE_RECOJO' o 'ENTREGADO') por expediente.
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  SELECT c.conname
    INTO v_constraint_name
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
   WHERE n.nspname = 'sigd_tra'
     AND t.relname = 'ticket_recojo_presencial'
     AND c.contype = 'u'
     AND array_length(c.conkey, 1) = 1
     AND EXISTS (
       SELECT 1
         FROM pg_attribute a
        WHERE a.attrelid = t.oid
          AND a.attnum = c.conkey[1]
          AND a.attname = 'expediente_id'
     )
   LIMIT 1;

  IF v_constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE sigd_tra.ticket_recojo_presencial DROP CONSTRAINT %I', v_constraint_name);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ticket_recojo_activo_expediente
  ON sigd_tra.ticket_recojo_presencial (expediente_id)
  WHERE estado IN ('DISPONIBLE_RECOJO', 'ENTREGADO');

ALTER TABLE sigd_tra.ticket_recojo_presencial
  ADD COLUMN IF NOT EXISTS motivo_estado TEXT,
  ADD COLUMN IF NOT EXISTS anulado_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS anulado_por_usuario_id UUID REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS ticket_reemplaza_id UUID REFERENCES sigd_tra.ticket_recojo_presencial(ticket_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS carta_poder_referencia VARCHAR(120);

CREATE INDEX IF NOT EXISTS idx_ticket_recojo_anulado_por
  ON sigd_tra.ticket_recojo_presencial (anulado_por_usuario_id)
  WHERE anulado_por_usuario_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ticket_recojo_reemplaza
  ON sigd_tra.ticket_recojo_presencial (ticket_reemplaza_id)
  WHERE ticket_reemplaza_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sigd_tra.ticket_recojo_auditoria (
  auditoria_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES sigd_tra.ticket_recojo_presencial(ticket_id) ON DELETE CASCADE,
  expediente_id UUID NOT NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE CASCADE,
  accion VARCHAR(40) NOT NULL CHECK (accion IN ('EMITIDO', 'REEMITIDO_POR_PERDIDA', 'ANULADO', 'ENTREGADO', 'INTENTO_DUPLICADO_BLOQUEADO')),
  codigo_recojo VARCHAR(24) NOT NULL,
  actor_usuario_id UUID REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  motivo TEXT,
  detalles JSONB NOT NULL DEFAULT '{}'::jsonb,
  registrado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_aud_ticket
  ON sigd_tra.ticket_recojo_auditoria (ticket_id, registrado_en DESC);

CREATE INDEX IF NOT EXISTS idx_ticket_aud_exp
  ON sigd_tra.ticket_recojo_auditoria (expediente_id, registrado_en DESC);

CREATE INDEX IF NOT EXISTS idx_ticket_aud_actor
  ON sigd_tra.ticket_recojo_auditoria (actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;

-- 2. Cuenta de usuario: revocación inmediata de JWT (token_version), condición externo/interno y estado de cuenta separado
ALTER TABLE sigd_auth.cuenta_usuario
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS condicion_actor VARCHAR(30) NOT NULL DEFAULT 'EXTERNO'
    CHECK (condicion_actor IN ('EXTERNO', 'INTERNO')),
  ADD COLUMN IF NOT EXISTS estado_cuenta VARCHAR(20) NOT NULL DEFAULT 'ACTIVA'
    CHECK (estado_cuenta IN ('ACTIVA', 'SUSPENDIDA', 'DESACTIVADA')),
  ADD COLUMN IF NOT EXISTS motivo_suspension TEXT,
  ADD COLUMN IF NOT EXISTS suspendida_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspendida_por UUID REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_cuenta_suspendida_por
  ON sigd_auth.cuenta_usuario (suspendida_por)
  WHERE suspendida_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cuenta_condicion_estado
  ON sigd_auth.cuenta_usuario (condicion_actor, estado_cuenta);

-- 3. Vínculos institucionales: verificación documental/administrativa y categoría EXTERNO base
INSERT INTO sigd_auth.tipo_vinculo_institucional (codigo, nombre, categoria_actor, descripcion)
VALUES ('EXTERNO', 'Usuario Externo', 'EXTERNO', 'Ciudadano o persona externa sin vínculo académico ni laboral con el IESTP Suiza')
ON CONFLICT (codigo) DO NOTHING;

ALTER TABLE sigd_auth.vinculo_institucional
  ADD COLUMN IF NOT EXISTS verificado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS verificado_por UUID REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS verificado_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS fuente_verificacion VARCHAR(120),
  ADD COLUMN IF NOT EXISTS motivo_registro TEXT;

CREATE INDEX IF NOT EXISTS idx_vinculo_verificado_por
  ON sigd_auth.vinculo_institucional (verificado_por)
  WHERE verificado_por IS NOT NULL;

-- 4. Habilitación institucional opcional (separada de PERSONA, CUENTA y VÍNCULO ACADÉMICO)
CREATE TABLE IF NOT EXISTS sigd_org.habilitacion_institucional (
  habilitacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_persona UUID NOT NULL REFERENCES sigd_auth.persona(id_persona) ON DELETE RESTRICT,
  id_usuario UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  id_vinculo_origen UUID REFERENCES sigd_auth.vinculo_institucional(id_vinculo) ON DELETE SET NULL,
  rol_id UUID NOT NULL REFERENCES sigd_org.rol_sistema(rol_id) ON DELETE RESTRICT,
  area_id UUID REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  facultades JSONB NOT NULL DEFAULT '[]'::jsonb,
  ambito_delegado JSONB NOT NULL DEFAULT '{}'::jsonb,
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVA' CHECK (estado IN ('ACTIVA', 'SUSPENDIDA', 'REVOCADA', 'VENCIDA')),
  fecha_inicio TIMESTAMPTZ NOT NULL DEFAULT now(),
  fecha_fin TIMESTAMPTZ,
  motivo TEXT NOT NULL,
  motivo_cambio_estado TEXT,
  otorgado_por UUID REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  actualizado_por UUID REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hab_inst_persona
  ON sigd_org.habilitacion_institucional (id_persona, estado);

CREATE INDEX IF NOT EXISTS idx_hab_inst_usuario
  ON sigd_org.habilitacion_institucional (id_usuario, estado);

CREATE INDEX IF NOT EXISTS idx_hab_inst_vinculo
  ON sigd_org.habilitacion_institucional (id_vinculo_origen)
  WHERE id_vinculo_origen IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hab_inst_rol
  ON sigd_org.habilitacion_institucional (rol_id);

CREATE INDEX IF NOT EXISTS idx_hab_inst_area
  ON sigd_org.habilitacion_institucional (area_id)
  WHERE area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hab_inst_otorgado_por
  ON sigd_org.habilitacion_institucional (otorgado_por)
  WHERE otorgado_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hab_inst_actualizado_por
  ON sigd_org.habilitacion_institucional (actualizado_por)
  WHERE actualizado_por IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_habilitacion_activa_usuario_rol_area
  ON sigd_org.habilitacion_institucional (
    id_usuario,
    rol_id,
    COALESCE(area_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE estado = 'ACTIVA';

CREATE TABLE IF NOT EXISTS sigd_org.habilitacion_auditoria (
  auditoria_hab_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  habilitacion_id UUID REFERENCES sigd_org.habilitacion_institucional(habilitacion_id) ON DELETE CASCADE,
  id_usuario_afectado UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  id_persona_afectada UUID NOT NULL REFERENCES sigd_auth.persona(id_persona) ON DELETE RESTRICT,
  accion VARCHAR(40) NOT NULL CHECK (accion IN (
    'OTORGADA',
    'MODIFICADA',
    'SUSPENDIDA',
    'REACTIVADA',
    'REVOCADA',
    'CUENTA_SUSPENDIDA',
    'CUENTA_REACTIVADA',
    'VINCULO_VERIFICADO',
    'INTENTO_ESCALADA_BLOQUEADO'
  )),
  estado_anterior VARCHAR(30),
  estado_nuevo VARCHAR(30),
  motivo TEXT NOT NULL,
  detalles JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_usuario_id UUID REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hab_aud_hab
  ON sigd_org.habilitacion_auditoria (habilitacion_id, creado_en DESC)
  WHERE habilitacion_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hab_aud_usuario
  ON sigd_org.habilitacion_auditoria (id_usuario_afectado, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_hab_aud_persona
  ON sigd_org.habilitacion_auditoria (id_persona_afectada, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_hab_aud_actor
  ON sigd_org.habilitacion_auditoria (actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;

-- 5. Backfill idempotente para mantener compatibilidad total con cuentas y roles existentes
UPDATE sigd_auth.cuenta_usuario c
   SET estado_cuenta = CASE WHEN c.activo THEN 'ACTIVA' ELSE 'SUSPENDIDA' END
 WHERE (c.activo = FALSE AND c.estado_cuenta = 'ACTIVA');

UPDATE sigd_auth.cuenta_usuario c
   SET condicion_actor = 'INTERNO'
 WHERE c.condicion_actor = 'EXTERNO'
   AND (
     EXISTS (
       SELECT 1
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        WHERE ur.id_usuario = c.id_usuario
          AND r.codigo <> 'CIUDADANO'
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
     )
     OR EXISTS (
       SELECT 1
         FROM sigd_auth.vinculo_institucional vi
         JOIN sigd_auth.tipo_vinculo_institucional tv ON tv.id_tipo_vinculo = vi.id_tipo_vinculo
        WHERE vi.id_persona = c.id_persona
          AND vi.estado = 'ACTIVO'
          AND tv.codigo IN ('ESTUDIANTE_ACTIVO', 'EGRESADO', 'TITULADO', 'DOCENTE', 'ADMINISTRATIVO', 'DIRECTIVO')
     )
   );

UPDATE sigd_auth.vinculo_institucional vi
   SET verificado = TRUE,
       verificado_en = COALESCE(vi.verificado_en, now()),
       fuente_verificacion = COALESCE(vi.fuente_verificacion, 'BASELINE_INSTITUCIONAL_MIGRACION_53')
 FROM sigd_auth.tipo_vinculo_institucional tv
 WHERE vi.id_tipo_vinculo = tv.id_tipo_vinculo
   AND vi.estado = 'ACTIVO'
   AND tv.codigo IN ('ADMINISTRATIVO', 'DIRECTIVO', 'DOCENTE', 'ESTUDIANTE_ACTIVO', 'EGRESADO', 'TITULADO')
   AND vi.verificado = FALSE;

INSERT INTO sigd_org.habilitacion_institucional (
  id_persona, id_usuario, rol_id, area_id, facultades, ambito_delegado,
  estado, fecha_inicio, fecha_fin, motivo
)
SELECT c.id_persona,
       c.id_usuario,
       ur.rol_id,
       ur.area_id,
       '[]'::jsonb,
       CASE
         WHEN r.codigo = 'SUPERADMINISTRADOR' THEN '{"alcanceGlobal": true}'::jsonb
         WHEN r.codigo = 'ADMINISTRADOR' THEN '{"rolesPermitidos": ["MESA_PARTES", "ESPECIALISTA", "SECRETARIO", "TESORERIA"]}'::jsonb
         ELSE '{}'::jsonb
       END,
       'ACTIVA',
       COALESCE(ur.vigente_desde, now()),
       ur.vigente_hasta,
       'Habilitación baseline sincronizada desde usuario_rol vigente (Migración 53)'
  FROM sigd_org.usuario_rol ur
  JOIN sigd_auth.cuenta_usuario c ON c.id_usuario = ur.id_usuario
  JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
 WHERE r.codigo <> 'CIUDADANO'
   AND ur.vigente_desde <= now()
   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
   AND c.activo = TRUE
ON CONFLICT DO NOTHING;
