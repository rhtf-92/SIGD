-- =============================================================================
-- SIGD - Migración M78 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Reasignación directa de Venta de Mangos (`p2-fila-09`) a `COORD_PAGR`
-- (Coordinación de Producción Agropecuaria), reemplazando asignación previa a
-- `COORD_MFOR` sin locks exclusivos y manteniendo versión histórica v1.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M78] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

UPDATE sigd_doc.configuracion_atencion_comercial
   SET activo = FALSE,
       observacion_institucional = 'Superada por v2 (enrutamiento directo hacia COORD_PAGR — Producción Agropecuaria).'
 WHERE codigo_tupa = 'p2-fila-09'
   AND version = 1;

INSERT INTO sigd_doc.configuracion_atencion_comercial (
  codigo_tupa,
  version,
  area_atencion_id,
  producto_nombre,
  unidad_medida,
  precio_base,
  tiene_variantes,
  requiere_pago,
  requiere_autorizacion_salida,
  autorizacion_unidades_requeridas,
  es_provisional_lab,
  activo,
  observacion_institucional
) VALUES (
  'p2-fila-09',
  2,
  'a0000000-0000-0000-0000-00000000002b'::uuid, -- COORD_PAGR (Producción Agropecuaria)
  'Mangos (Ciento)',
  'Ciento',
  15.00,
  FALSE,
  TRUE,
  TRUE,
  '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
  TRUE,
  TRUE,
  'Enrutamiento directo hacia Producción Agropecuaria (COORD_PAGR): Solicita -> Stock COORD_PAGR -> Confirmación ciudadana -> Cobro Tesorería -> Entrega.'
)
ON CONFLICT (codigo_tupa, version) DO UPDATE
  SET area_atencion_id = EXCLUDED.area_atencion_id,
      activo = TRUE,
      observacion_institucional = EXCLUDED.observacion_institucional;

COMMIT;
