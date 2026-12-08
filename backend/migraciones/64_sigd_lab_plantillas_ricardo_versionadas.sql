-- =============================================================================
-- SIGD - Migración M64 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Registro versionado de las plantillas documentales adaptadas del formato
-- de Ricardo (origin/B_AREVALO) dentro de DocuCore:
--   1. MEMORANDO_A4_V2 (version 2) -> Memorando General A4 multipágina
--   2. MEMORANDO_NSP_A4_V1 (version 1) -> Memorándum especializado NSP (1 pág.)
--
-- REGLAS DE SEGURIDAD Y NO REGRESIÓN:
--   * NO modifica ni reemplaza MEMORANDO_A4_V1 (v1 sigue vigente y por defecto).
--   * NO altera documentos históricos ya registrados (DEFAULT 'MEMORANDO_A4_V1', 1).
--   * NO marca las nuevas plantillas como aprobado_oficial = true.
--   * NO modifica sigd_doc.configuracion_tipo_documento.
-- =============================================================================

BEGIN;

-- 1. Trazabilidad exacta de plantilla y versión por documento interno
ALTER TABLE sigd_doc.documento_interno
  ADD COLUMN IF NOT EXISTS plantilla_codigo VARCHAR(50) NOT NULL DEFAULT 'MEMORANDO_A4_V1',
  ADD COLUMN IF NOT EXISTS plantilla_version SMALLINT NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'chk_doc_interno_plantilla_version_pos'
       AND conrelid = 'sigd_doc.documento_interno'::regclass
  ) THEN
    ALTER TABLE sigd_doc.documento_interno
      ADD CONSTRAINT chk_doc_interno_plantilla_version_pos CHECK (plantilla_version >= 1);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_doc_interno_plantilla
  ON sigd_doc.documento_interno (tipo_documental_id, plantilla_codigo, plantilla_version);

-- 2. Registrar MEMORANDO_A4_V2 (Memorando General - Formato Ricardo v2)
INSERT INTO sigd_doc.plantilla_documental (
  codigo,
  version,
  tipo_documental_id,
  titulo_encabezado,
  subtitulo_encabezado,
  esquema_campos,
  vigente,
  aprobado_oficial
)
SELECT
  'MEMORANDO_A4_V2',
  2,
  td.tipo_documental_id,
  'MEMORANDO',
  'FORMATO INSTITUCIONAL MULTIPÁGINA (RICARDO V2)',
  jsonb_build_object(
    'formato', 'RICARDO_A4_V2',
    'etiqueta_ui', 'Memorando General A4 — Formato Ricardo (v2)',
    'especialidad', 'GENERAL',
    'laboratorio_solo', true,
    'margenesMm', 25,
    'multipagina', true,
    'admiteTablas', true,
    'admiteListas', true,
    'camposRequeridos', jsonb_build_array('area_emisora_id', 'area_destinataria_id', 'asunto', 'cuerpo')
  ),
  true,
  false
FROM sigd_doc.tipo_documento td
WHERE td.codigo = 'MEM'
ON CONFLICT (codigo, version) DO NOTHING;

-- 3. Registrar MEMORANDO_NSP_A4_V1 (Memorándum Especializado Inasistencia NSP)
INSERT INTO sigd_doc.plantilla_documental (
  codigo,
  version,
  tipo_documental_id,
  titulo_encabezado,
  subtitulo_encabezado,
  esquema_campos,
  vigente,
  aprobado_oficial
)
SELECT
  'MEMORANDO_NSP_A4_V1',
  1,
  td.tipo_documental_id,
  'MEMORÁNDUM DE INASISTENCIA A EVALUACIÓN (NSP)',
  'FORMATO ESPECIALIZADO NSP — 1 PÁGINA A4 (RICARDO V1)',
  jsonb_build_object(
    'formato', 'RICARDO_NSP_A4_V1',
    'etiqueta_ui', 'Memorándum de Inasistencia NSP — Formato Ricardo (v1)',
    'especialidad', 'NSP',
    'laboratorio_solo', true,
    'margenesMm', 25,
    'objetivoPaginas', 1,
    'admiteTablas', true,
    'admiteListas', true,
    'camposEspeciales', jsonb_build_array(
      'procedimiento_tupa',
      'fecha_citacion',
      'hora_citacion',
      'modalidad_citacion',
      'observacion_comision'
    ),
    'camposRequeridos', jsonb_build_array('area_emisora_id', 'area_destinataria_id', 'asunto', 'cuerpo')
  ),
  true,
  false
FROM sigd_doc.tipo_documento td
WHERE td.codigo = 'MEM'
ON CONFLICT (codigo, version) DO NOTHING;

COMMIT;
