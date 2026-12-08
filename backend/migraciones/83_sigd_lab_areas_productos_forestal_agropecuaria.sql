-- =============================================================================
-- SIGD - Migración M83 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Sincroniza la unidad responsable oficial de los 9 ítems BIEN_PRODUCTIVO
-- del TUPA-2026 en sigd_doc.tupa_procedimiento:
--   - p2-fila-09 (Venta de Mangos): COORD_MFOR (Coordinación de Manejo Forestal)
--   - p2-fila-10 y p3-fila-01..07 (animales): COORD_PAGR (Coordinación de Producción Agropecuaria)
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M83] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

DO $$
DECLARE
  v_version_id UUID;
  v_area_mfor UUID;
  v_area_pagr UUID;
BEGIN
  SELECT tv.id_version
    INTO v_version_id
    FROM sigd_doc.tupa_version tv
   WHERE tv.codigo = 'TUPA-2026'
     AND tv.estado = 'VIGENTE'
   LIMIT 1;

  IF v_version_id IS NULL THEN
    RAISE EXCEPTION '[M83] No se encontró versión VIGENTE TUPA-2026 en sigd_doc.tupa_version';
  END IF;

  SELECT area_id INTO v_area_mfor
    FROM sigd_org.area
   WHERE codigo = 'COORD_MFOR' AND vigente = true
   LIMIT 1;

  IF v_area_mfor IS NULL THEN
    RAISE EXCEPTION '[M83] No existe área activa COORD_MFOR en sigd_org.area';
  END IF;

  SELECT area_id INTO v_area_pagr
    FROM sigd_org.area
   WHERE codigo = 'COORD_PAGR' AND vigente = true
   LIMIT 1;

  IF v_area_pagr IS NULL THEN
    RAISE EXCEPTION '[M83] No existe área activa COORD_PAGR en sigd_org.area';
  END IF;

  UPDATE sigd_doc.tupa_procedimiento
     SET unidad_responsable_id = v_area_mfor,
         actualizado_en = now()
   WHERE id_version = v_version_id
     AND activo = true
     AND codigo_ref = 'p2-fila-09'
     AND unidad_responsable_id IS DISTINCT FROM v_area_mfor;

  UPDATE sigd_doc.tupa_procedimiento
     SET unidad_responsable_id = v_area_pagr,
         actualizado_en = now()
   WHERE id_version = v_version_id
     AND activo = true
     AND codigo_ref IN (
       'p2-fila-10',
       'p3-fila-01',
       'p3-fila-02',
       'p3-fila-03',
       'p3-fila-04',
       'p3-fila-05',
       'p3-fila-06',
       'p3-fila-07'
     )
     AND unidad_responsable_id IS DISTINCT FROM v_area_pagr;
END $$;

COMMIT;
