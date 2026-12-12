-- =============================================================================
-- MIGRACIÓN 66 · BLOQUES P2 Y P3 (NO-DNIe): PAGOS DIRECTOS EN CAJA SIN
-- EXPEDIENTE INNECESARIO, CURSOS DE IDIOMAS (SUZ26-007/008) Y EXAMEN DE
-- SUFICIENCIA DE IDIOMAS (SUZ26-009)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- 100% aditiva e idempotente. Preserva íntegros los registros históricos.
-- =============================================================================

-- 1. Vínculo trazable de Pagos Directos en Caja (sin crear expediente innecesario;
--    admite vinculación opcional a expediente existente sin duplicar cobros)
CREATE TABLE IF NOT EXISTS sigd_tes.pago_directo_registro (
  pago_directo_id         UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  orden_id                UUID          NOT NULL UNIQUE REFERENCES sigd_tes.orden_pago(id) ON DELETE RESTRICT,
  tipo_tramite_codigo     VARCHAR(20)   NOT NULL,
  expediente_vinculado_id UUID          NULL REFERENCES sigd_doc.expediente(expediente_id) ON DELETE SET NULL,
  solicitante_documento   VARCHAR(30)   NOT NULL,
  solicitante_nombre      VARCHAR(240)  NOT NULL,
  cantidad                NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (cantidad > 0),
  importe_unitario        NUMERIC(12,2) NOT NULL CHECK (importe_unitario >= 0),
  importe_total           NUMERIC(12,2) NOT NULL CHECK (importe_total >= 0),
  dias_retraso_verificados INT          NULL CHECK (dias_retraso_verificados IS NULL OR dias_retraso_verificados > 0),
  verificado_biblioteca_por UUID        NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  sustento                TEXT          NULL,
  registrado_por          UUID          NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  creado_en               TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pago_directo_exp
  ON sigd_tes.pago_directo_registro (expediente_vinculado_id, tipo_tramite_codigo)
  WHERE expediente_vinculado_id IS NOT NULL;

-- 2. Cursos del Centro de Idiomas (SUZ26-007 alumnos S/ 300.00 · SUZ26-008 externos S/ 350.00)
CREATE TABLE IF NOT EXISTS sigd_doc.curso_idiomas_inscripcion (
  inscripcion_id                 UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  expediente_id                  UUID          NOT NULL UNIQUE REFERENCES sigd_doc.expediente(expediente_id) ON DELETE CASCADE,
  tipo_tramite_codigo            VARCHAR(20)   NOT NULL CHECK (tipo_tramite_codigo IN ('SUZ26-007', 'SUZ26-008')),
  condicion_solicitante          VARCHAR(30)   NOT NULL CHECK (condicion_solicitante IN ('ALUMNO_IESTP', 'EXTERNO')),
  condicion_verificada           BOOLEAN       NOT NULL DEFAULT FALSE,
  verificado_condicion_por       UUID          NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  idioma                         VARCHAR(30)   NOT NULL CHECK (idioma IN ('INGLES', 'PORTUGUES')),
  turno                          VARCHAR(20)   NOT NULL CHECK (turno IN ('MANANA', 'TARDE', 'NOCHE')),
  periodo_programado             VARCHAR(80)   NULL,
  fecha_inicio                   DATE          NULL,
  fecha_fin                      DATE          NULL,
  docente_asignado               VARCHAR(180)  NULL,
  asistencia_porcentaje          NUMERIC(5,2)  NULL CHECK (asistencia_porcentaje IS NULL OR (asistencia_porcentaje >= 0 AND asistencia_porcentaje <= 100)),
  nota_final                     NUMERIC(4,2)  NULL CHECK (nota_final IS NULL OR (nota_final >= 0 AND nota_final <= 20)),
  nota_minima_aprobatoria        NUMERIC(4,2)  NOT NULL DEFAULT 13.00,
  criterio_calificacion_fuente   VARCHAR(60)   NOT NULL DEFAULT 'REGLA_ACADEMICA_PROYECTO',
  resultado_academico            VARCHAR(30)   NOT NULL DEFAULT 'INSCRITO' CHECK (
    resultado_academico IN ('INSCRITO', 'EN_CURSO', 'APROBADO', 'DESAPROBADO', 'RETIRADO')
  ),
  observaciones                  TEXT          NULL,
  registrado_por                 UUID          NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  creado_en                      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  actualizado_en                 TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- 3. Examen de Suficiencia de Idiomas (SUZ26-009 · S/ 300.00)
CREATE TABLE IF NOT EXISTS sigd_doc.examen_suficiencia_idiomas (
  examen_id                      UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  expediente_id                  UUID          NOT NULL UNIQUE REFERENCES sigd_doc.expediente(expediente_id) ON DELETE CASCADE,
  idioma                         VARCHAR(30)   NOT NULL CHECK (idioma IN ('INGLES', 'PORTUGUES')),
  responsable_ci_id              UUID          NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  evaluador_usuario_id           UUID          NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  evaluador_nombre               VARCHAR(180)  NULL,
  documento_designacion          VARCHAR(120)  NULL,
  fecha_programada               DATE          NULL,
  hora_programada                TIME          NULL,
  lugar_evaluacion               VARCHAR(180)  NULL,
  confirmacion_solicitante       VARCHAR(30)   NOT NULL DEFAULT 'PENDIENTE' CHECK (
    confirmacion_solicitante IN ('PENDIENTE', 'CONFIRMADA', 'REPROGRAMACION_SOLICITADA')
  ),
  confirmado_solicitante_en      TIMESTAMPTZ   NULL,
  asistencia                     VARCHAR(20)   NOT NULL DEFAULT 'PENDIENTE' CHECK (
    asistencia IN ('PENDIENTE', 'ASISTIO', 'INASISTENCIA')
  ),
  nota_obtenida                  NUMERIC(4,2)  NULL CHECK (nota_obtenida IS NULL OR (nota_obtenida >= 0 AND nota_obtenida <= 20)),
  nota_minima_aprobatoria        NUMERIC(4,2)  NOT NULL DEFAULT 13.00,
  criterio_calificacion_fuente   VARCHAR(60)   NOT NULL DEFAULT 'REGLA_ACADEMICA_PROYECTO',
  resultado                      VARCHAR(30)   NOT NULL DEFAULT 'PROGRAMADO' CHECK (
    resultado IN ('PROGRAMADO', 'APROBADO', 'DESAPROBADO', 'AUSENTE', 'REPROGRAMADO', 'EN_REVISION_RESULTADO')
  ),
  informe_evaluador              TEXT          NULL,
  evaluado_en                    TIMESTAMPTZ   NULL,
  conformidad_responsable_ci     BOOLEAN       NOT NULL DEFAULT FALSE,
  conformidad_ci_por             UUID          NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  conformidad_ci_en              TIMESTAMPTZ   NULL,
  conformidad_observaciones      TEXT          NULL,
  reprogramaciones_count         INT           NOT NULL DEFAULT 0,
  motivo_reprogramacion          TEXT          NULL,
  cobra_reprogramacion           BOOLEAN       NOT NULL DEFAULT FALSE,
  revision_solicitada            BOOLEAN       NOT NULL DEFAULT FALSE,
  revision_sustento              TEXT          NULL,
  nota_original_previa           NUMERIC(4,2)  NULL,
  revision_resuelta_en           TIMESTAMPTZ   NULL,
  documento_resultado_id         UUID          NULL,
  creado_en                      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  actualizado_en                 TIMESTAMPTZ   NOT NULL DEFAULT now(),
  -- Regla innegociable: JAMÁS asignar nota cuando hubo INASISTENCIA, ni aprobar sin nota >= 13
  CONSTRAINT ck_examen_inasistencia_sin_nota CHECK (
    asistencia <> 'INASISTENCIA' OR (nota_obtenida IS NULL AND resultado IN ('AUSENTE', 'REPROGRAMADO'))
  ),
  CONSTRAINT ck_examen_aprobado_con_nota CHECK (
    resultado <> 'APROBADO' OR (asistencia = 'ASISTIO' AND nota_obtenida IS NOT NULL AND nota_obtenida >= nota_minima_aprobatoria)
  )
);

CREATE TABLE IF NOT EXISTS sigd_doc.examen_suficiencia_historial (
  historial_id    UUID         NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  examen_id       UUID         NOT NULL REFERENCES sigd_doc.examen_suficiencia_idiomas(examen_id) ON DELETE CASCADE,
  evento          VARCHAR(50)  NOT NULL,
  detalle         JSONB        NOT NULL DEFAULT '{}'::jsonb,
  actor_id        UUID         NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  creado_en       TIMESTAMPTZ  NOT NULL DEFAULT now()
);
