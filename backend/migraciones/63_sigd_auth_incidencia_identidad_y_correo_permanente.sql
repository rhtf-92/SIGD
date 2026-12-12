-- =============================================================================
-- MIGRACIÓN 63: INCIDENCIAS DE IDENTIDAD / RECUPERACIÓN DE ACCESO Y
--               CLAVE ÚNICA PERMANENTE DE NOTIFICACIONES DE CORREO (ADITIVA)
-- =============================================================================
-- 100% aditiva e idempotente. No modifica migraciones históricas (01..62) ni
-- altera expedientes existentes.
-- Regla DDL > 21: sin BEGIN ni COMMIT de nivel superior.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Mesa de atención para incidencias de identidad y recuperación de acceso
--    (No genera un procedimiento TUPA pagado, no duplica cuentas ni altera
--     identidades sin verificación presencial/documental del personal autorizado)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_auth.incidencia_identidad (
  incidencia_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_incidencia VARCHAR(32) NOT NULL UNIQUE,
  tipo_incidencia VARCHAR(40) NOT NULL
    CHECK (tipo_incidencia IN (
      'IDENTIDAD_NO_RECONOCIDA',
      'RECUPERACION_ACCESO',
      'DATOS_DESACTUALIZADOS',
      'CONFLICTO_CONTACTO'
    )),
  tipo_documento VARCHAR(10) NOT NULL DEFAULT 'DNI',
  numero_documento VARCHAR(20) NOT NULL,
  nombres_declarados VARCHAR(160) NOT NULL,
  correo_contacto VARCHAR(160) NOT NULL,
  telefono_contacto VARCHAR(30),
  descripcion TEXT NOT NULL,
  estado VARCHAR(30) NOT NULL DEFAULT 'PENDIENTE'
    CHECK (estado IN ('PENDIENTE', 'EN_VERIFICACION', 'RESUELTA', 'RECHAZADA')),
  resolucion_institucional TEXT,
  atendido_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  atendido_en TIMESTAMPTZ NULL,
  ip_hash VARCHAR(64),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_incidencia_identidad_estado
  ON sigd_auth.incidencia_identidad (estado, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_incidencia_identidad_documento
  ON sigd_auth.incidencia_identidad (tipo_documento, numero_documento, creado_en DESC);

-- -----------------------------------------------------------------------------
-- 2. Registro maestro con clave única permanente por evento de negocio de correo
--    (Independiente del estado: cada evento de negocio tiene una única clave
--     maestra y sus intentos/reintentos se conservan en notificacion_correo_evento)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_tra.notificacion_correo_evento_maestro (
  clave_evento_unica VARCHAR(160) PRIMARY KEY,
  expediente_id UUID NOT NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE CASCADE,
  tipo_evento VARCHAR(40) NOT NULL,
  estado_actual VARCHAR(30) NOT NULL DEFAULT 'PENDIENTE'
    CHECK (estado_actual IN (
      'PENDIENTE',
      'ENVIANDO',
      'ACEPTADO_GMAIL',
      'FALLIDO',
      'REINTENTO_AUTORIZADO',
      'NO_CONFIGURADO'
    )),
  total_intentos INTEGER NOT NULL DEFAULT 0 CHECK (total_intentos >= 0),
  ultimo_intento_id UUID NULL REFERENCES sigd_tra.notificacion_correo_evento(notificacion_id) ON DELETE SET NULL,
  primer_intento_en TIMESTAMPTZ NULL,
  ultimo_intento_en TIMESTAMPTZ NULL,
  aceptado_en TIMESTAMPTZ NULL,
  confirmacion_lectura_disponible BOOLEAN NOT NULL DEFAULT FALSE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notif_correo_maestro_exp
  ON sigd_tra.notificacion_correo_evento_maestro (expediente_id, tipo_evento);

-- Backfill idempotente desde eventos existentes en sigd_tra.notificacion_correo_evento
INSERT INTO sigd_tra.notificacion_correo_evento_maestro (
  clave_evento_unica,
  expediente_id,
  tipo_evento,
  estado_actual,
  total_intentos,
  ultimo_intento_id,
  primer_intento_en,
  ultimo_intento_en,
  aceptado_en,
  confirmacion_lectura_disponible
)
SELECT
  e.clave_evento_unica,
  e.expediente_id,
  e.tipo_evento,
  (SELECT e2.estado FROM sigd_tra.notificacion_correo_evento e2
    WHERE e2.clave_evento_unica = e.clave_evento_unica
    ORDER BY e2.intento_numero DESC, e2.creado_en DESC LIMIT 1) AS estado_actual,
  COUNT(*)::integer AS total_intentos,
  (SELECT e2.notificacion_id FROM sigd_tra.notificacion_correo_evento e2
    WHERE e2.clave_evento_unica = e.clave_evento_unica
    ORDER BY e2.intento_numero DESC, e2.creado_en DESC LIMIT 1) AS ultimo_intento_id,
  MIN(e.creado_en) AS primer_intento_en,
  MAX(e.actualizado_en) AS ultimo_intento_en,
  MAX(CASE WHEN e.estado = 'ACEPTADO_GMAIL' THEN e.actualizado_en ELSE NULL END) AS aceptado_en,
  FALSE
FROM sigd_tra.notificacion_correo_evento e
GROUP BY e.clave_evento_unica, e.expediente_id, e.tipo_evento
ON CONFLICT (clave_evento_unica) DO NOTHING;
