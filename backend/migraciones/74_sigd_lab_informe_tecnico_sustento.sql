-- =============================================================================
-- SIGD — Migración 74 (EXCLUSIVA DE LABORATORIO `sigd_lab`)
-- Bloque 6A-1: Sustento Documental de Atención Técnica (INF / INFORME_A4_V1)
-- =============================================================================
-- Objetivo:
--   1) Añadir persistencia estructurada e historial WORM inmutable para Informes
--      Técnicos de Atención (`sigd_doc.informe_tecnico_detalle` y
--      `sigd_doc.informe_tecnico_historial`) reutilizando `documento_interno`.
--   2) Incorporar políticas de revisión (`REVISAR`) para `INF` en SEC_ACAD, SDA y
--      DIR sin habilitar firma digital (DNIe) ni emisión oficial en SEC_ACAD.
--   3) Índice completo en FKs, cero bloqueos de tabla y script rollback explícito.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS sigd_doc.informe_tecnico_detalle (
  documento_interno_id       uuid PRIMARY KEY
                               REFERENCES sigd_doc.documento_interno(documento_interno_id)
                               ON DELETE CASCADE,
  codigo_trazabilidad        varchar(60)  NOT NULL,
  expediente_id              uuid         NULL
                               REFERENCES sigd_tra.expediente(expediente_id)
                               ON DELETE RESTRICT,
  procedimiento_codigo_ref   varchar(50)  NULL,
  unidad_revision_area_id    uuid         NULL
                               REFERENCES sigd_org.area(area_id)
                               ON DELETE RESTRICT,
  antecedentes               text         NOT NULL,
  documentos_evaluados       jsonb        NOT NULL DEFAULT '[]'::jsonb,
  analisis_tecnico           text         NOT NULL,
  observaciones_tecnicas     text         NULL,
  conclusiones               text         NOT NULL,
  recomendaciones            jsonb        NOT NULL DEFAULT '[]'::jsonb,
  referencias_anexos         jsonb        NOT NULL DEFAULT '[]'::jsonb,
  limitacion_datos_academicos text        NOT NULL,
  estado_revision            varchar(40)  NOT NULL DEFAULT 'BORRADOR',
  version_documental         integer      NOT NULL DEFAULT 1,
  ultima_observacion         text         NULL,
  es_solo_laboratorio        boolean      NOT NULL DEFAULT true,
  motivo_bloqueo_oficial     text         NULL,
  revisado_por               uuid         NULL
                               REFERENCES sigd_auth.cuenta_usuario(id_usuario)
                               ON DELETE RESTRICT,
  revisado_en                timestamptz  NULL,
  creado_en                  timestamptz  NOT NULL DEFAULT now(),
  actualizado_en             timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_inf_det_estado_rev
    CHECK (estado_revision IN ('BORRADOR', 'PENDIENTE_REVISION', 'OBSERVADA', 'REVISION_CONFORME', 'ANULADO')),
  CONSTRAINT chk_inf_det_version_pos
    CHECK (version_documental >= 1),
  CONSTRAINT chk_inf_det_docs_arr
    CHECK (jsonb_typeof(documentos_evaluados) = 'array'),
  CONSTRAINT chk_inf_det_rec_arr
    CHECK (jsonb_typeof(recomendaciones) = 'array'),
  CONSTRAINT chk_inf_det_ref_arr
    CHECK (jsonb_typeof(referencias_anexos) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_inf_det_expediente
  ON sigd_doc.informe_tecnico_detalle(expediente_id)
  WHERE expediente_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_inf_det_unidad_rev
  ON sigd_doc.informe_tecnico_detalle(unidad_revision_area_id)
  WHERE unidad_revision_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_inf_det_revisado_por
  ON sigd_doc.informe_tecnico_detalle(revisado_por)
  WHERE revisado_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_inf_det_estado_rev
  ON sigd_doc.informe_tecnico_detalle(estado_revision);

CREATE TABLE IF NOT EXISTS sigd_doc.informe_tecnico_historial (
  historial_id               uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_interno_id       uuid         NOT NULL
                               REFERENCES sigd_doc.documento_interno(documento_interno_id)
                               ON DELETE CASCADE,
  version_documental         integer      NOT NULL,
  tipo_evento                varchar(60)  NOT NULL,
  estado_anterior            varchar(40)  NULL,
  estado_posterior           varchar(40)  NOT NULL,
  actor_usuario_id           uuid         NULL
                               REFERENCES sigd_auth.cuenta_usuario(id_usuario)
                               ON DELETE RESTRICT,
  area_actor_id              uuid         NULL
                               REFERENCES sigd_org.area(area_id)
                               ON DELETE RESTRICT,
  sha256_pdf                 char(64)     NULL,
  clave_idempotencia         varchar(100) NULL,
  snapshot_datos             jsonb        NOT NULL DEFAULT '{}'::jsonb,
  detalle                    text         NULL,
  creado_en                  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_inf_hist_version_pos CHECK (version_documental >= 1),
  CONSTRAINT chk_inf_hist_sha CHECK (sha256_pdf IS NULL OR sha256_pdf ~ '^[0-9a-fA-F]{64}$'),
  CONSTRAINT chk_inf_hist_snapshot_obj CHECK (jsonb_typeof(snapshot_datos) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_inf_hist_doc_ver
  ON sigd_doc.informe_tecnico_historial(documento_interno_id, version_documental DESC, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_inf_hist_actor
  ON sigd_doc.informe_tecnico_historial(actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_inf_hist_area
  ON sigd_doc.informe_tecnico_historial(area_actor_id)
  WHERE area_actor_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_inf_hist_idempotencia
  ON sigd_doc.informe_tecnico_historial(documento_interno_id, tipo_evento, clave_idempotencia)
  WHERE clave_idempotencia IS NOT NULL;

CREATE OR REPLACE FUNCTION sigd_doc.fn_proteger_informe_hist_worm()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'INFORME_HISTORIAL_INMUTABLE_WORM: No se permite modificar ni eliminar historial técnico (%).', TG_OP
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS tr_proteger_informe_hist_worm ON sigd_doc.informe_tecnico_historial;
CREATE TRIGGER tr_proteger_informe_hist_worm
  BEFORE UPDATE OR DELETE ON sigd_doc.informe_tecnico_historial
  FOR EACH ROW EXECUTE FUNCTION sigd_doc.fn_proteger_informe_hist_worm();

-- Políticas explícitas REVISAR para INF (manteniendo firma/emisión fuera de SEC_ACAD sin DNIe)
INSERT INTO sigd_doc.politica_documental_unidad (
  area_id,
  tipo_documental_id,
  accion,
  roles_permitidos,
  aplica_subarbol,
  vigente,
  aprobado_oficial,
  observaciones
)
SELECT
  a.area_id,
  td.tipo_documental_id,
  'REVISAR',
  v.roles,
  false,
  true,
  false,
  v.obs
FROM (
  VALUES
    ('SEC_ACAD', '["SECRETARIO", "DIRECTOR"]'::jsonb, 'Revisión técnica interna de informes en SEC_ACAD (Bloque 6A-1 lab, SoD activa; sin firma oficial).'),
    ('SDA', '["DIRECTOR", "SECRETARIO"]'::jsonb, 'Revisión académica superior de informes técnicos INF en SDA (Bloque 6A-1 lab).'),
    ('DIR', '["DIRECTOR", "SECRETARIO"]'::jsonb, 'Revisión directiva de informes técnicos INF en DIR (Bloque 6A-1 lab).')
) AS v(codigo_area, roles, obs)
JOIN sigd_org.area a ON a.codigo = v.codigo_area
JOIN sigd_doc.tipo_documento td ON td.codigo = 'INF'
ON CONFLICT (area_id, tipo_documental_id, accion) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    GRANT SELECT, INSERT, UPDATE ON sigd_doc.informe_tecnico_detalle TO sigd_app;
    GRANT SELECT, INSERT ON sigd_doc.informe_tecnico_historial TO sigd_app;
  END IF;
END $$;

COMMIT;
