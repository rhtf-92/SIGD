-- ==============================================================================
-- Migración 52: Entrega Final por Correo SMTP Verificado o Recojo Presencial
-- Tablas aditivas sin ALTER sobre tablas calientes ni locks exclusivos.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS sigd_tra.verificacion_correo_contacto (
  verificacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  correo VARCHAR(150) NOT NULL,
  documento_identidad VARCHAR(20) NOT NULL,
  codigo_hash CHAR(64) NOT NULL,
  intentos SMALLINT NOT NULL DEFAULT 0,
  max_intentos SMALLINT NOT NULL DEFAULT 5,
  expira_en TIMESTAMPTZ NOT NULL,
  verificado_en TIMESTAMPTZ,
  token_verificacion_hash CHAR(64),
  token_expira_en TIMESTAMPTZ,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verif_correo_doc_creado
  ON sigd_tra.verificacion_correo_contacto (correo, documento_identidad, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_verif_token_hash
  ON sigd_tra.verificacion_correo_contacto (token_verificacion_hash)
  WHERE token_verificacion_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS sigd_tra.expediente_entrega_configuracion (
  expediente_id UUID PRIMARY KEY REFERENCES sigd_tra.expediente(expediente_id) ON DELETE CASCADE,
  modalidad VARCHAR(30) NOT NULL CHECK (modalidad IN ('CASILLA_CUENTA', 'DIGITAL_EMAIL', 'RECOJO_PRESENCIAL')),
  correo_destino VARCHAR(150),
  correo_verificado BOOLEAN NOT NULL DEFAULT FALSE,
  verificacion_id UUID REFERENCES sigd_tra.verificacion_correo_contacto(verificacion_id) ON DELETE SET NULL,
  autorizado_por VARCHAR(40) NOT NULL DEFAULT 'RADICACION_TITULAR',
  autorizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_exp_entrega_modalidad
  ON sigd_tra.expediente_entrega_configuracion (modalidad);

CREATE INDEX IF NOT EXISTS idx_exp_entrega_verificacion
  ON sigd_tra.expediente_entrega_configuracion (verificacion_id)
  WHERE verificacion_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sigd_tra.entrega_enlace_temporal (
  enlace_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expediente_id UUID NOT NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE CASCADE,
  resolucion_id UUID REFERENCES sigd_doc.resolucion(resolucion_id) ON DELETE SET NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  correo_destino VARCHAR(150) NOT NULL,
  expira_en TIMESTAMPTZ NOT NULL,
  usado_en TIMESTAMPTZ,
  descargas_registradas INTEGER NOT NULL DEFAULT 0,
  revocada_en TIMESTAMPTZ,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_enlace_temporal_exp
  ON sigd_tra.entrega_enlace_temporal (expediente_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_enlace_temporal_resolucion
  ON sigd_tra.entrega_enlace_temporal (resolucion_id)
  WHERE resolucion_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sigd_tra.entrega_registro_envio (
  envio_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  expediente_id UUID REFERENCES sigd_tra.expediente(expediente_id) ON DELETE CASCADE,
  verificacion_id UUID REFERENCES sigd_tra.verificacion_correo_contacto(verificacion_id) ON DELETE CASCADE,
  tipo_correo VARCHAR(40) NOT NULL CHECK (tipo_correo IN ('VERIFICACION_CONTACTO', 'RESULTADO_DISPONIBLE', 'TICKET_PRESENCIAL')),
  correo_destino VARCHAR(150) NOT NULL,
  estado_envio VARCHAR(40) NOT NULL CHECK (estado_envio IN ('PENDIENTE', 'ACEPTADO_SMTP', 'FALLIDO', 'NO_CONFIGURADO')),
  intentos INTEGER NOT NULL DEFAULT 0,
  smtp_message_id VARCHAR(255),
  ultimo_error TEXT,
  enviado_en TIMESTAMPTZ,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entrega_envio_exp
  ON sigd_tra.entrega_registro_envio (expediente_id)
  WHERE expediente_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_entrega_envio_verif
  ON sigd_tra.entrega_registro_envio (verificacion_id)
  WHERE verificacion_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_entrega_envio_estado
  ON sigd_tra.entrega_registro_envio (estado_envio, creado_en DESC);

CREATE TABLE IF NOT EXISTS sigd_tra.ticket_recojo_presencial (
  ticket_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expediente_id UUID NOT NULL UNIQUE REFERENCES sigd_tra.expediente(expediente_id) ON DELETE CASCADE,
  resolucion_id UUID REFERENCES sigd_doc.resolucion(resolucion_id) ON DELETE SET NULL,
  codigo_recojo VARCHAR(24) NOT NULL UNIQUE,
  tipo_documento VARCHAR(120) NOT NULL,
  unidad_responsable VARCHAR(160) NOT NULL,
  fecha_disponibilidad TIMESTAMPTZ NOT NULL,
  instrucciones TEXT NOT NULL,
  estado VARCHAR(30) NOT NULL DEFAULT 'DISPONIBLE_RECOJO' CHECK (estado IN ('DISPONIBLE_RECOJO', 'ENTREGADO', 'ANULADO')),
  funcionario_entrega_id UUID REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  fecha_entrega TIMESTAMPTZ,
  receptor_tipo VARCHAR(30) CHECK (receptor_tipo IN ('TITULAR', 'REPRESENTANTE_AUTORIZADO')),
  receptor_nombre VARCHAR(200),
  receptor_documento VARCHAR(20),
  observacion_entrega TEXT,
  evidencia_recepcion VARCHAR(255),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_recojo_codigo
  ON sigd_tra.ticket_recojo_presencial (codigo_recojo);

CREATE INDEX IF NOT EXISTS idx_ticket_recojo_resolucion
  ON sigd_tra.ticket_recojo_presencial (resolucion_id)
  WHERE resolucion_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ticket_recojo_funcionario
  ON sigd_tra.ticket_recojo_presencial (funcionario_entrega_id)
  WHERE funcionario_entrega_id IS NOT NULL;
