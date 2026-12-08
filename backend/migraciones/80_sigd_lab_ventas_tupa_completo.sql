-- =============================================================================
-- SIGD - Migración M80 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- 1. Reasigna `p2-fila-09` (Mangos) a `COORD_MFOR` (Manejo Forestal, v3),
--    superando v2 provisional (`COORD_PAGR`) sin locks ni mutar históricos.
-- 2. Habilita TODAS las Ventas productivas TUPA (`p2-fila-10`, `p3-fila-02`..`p3-fila-07`,
--    incluyendo tarifas por categoría y peso en Kg) en `COORD_PAGR` (Producción
--    Agropecuaria) bajo el circuito Stock previo -> Aceptación -> Pago -> Entrega.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M80] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

-- 1. Variantes oficiales TUPA para p3-fila-04 (Patos Adultos Machos: S/ 50.00 / S/ 55.00)
INSERT INTO sigd_doc.tupa_tarifa_variante (
  id_procedimiento, id_registro_version, codigo_variante, nombre_variante,
  descripcion, monto, moneda, orden, fuente
)
SELECT p.id_procedimiento, p.registro_version_id, 'ESTANDAR_50', 'Pato macho estándar',
       'Tarifa TUPA oficial categoría S/ 50.00', 50.00, 'PEN', 1, 'OFICIAL'
  FROM sigd_doc.tupa_procedimiento p
 WHERE p.codigo_ref = 'p3-fila-04'
   AND p.id_version = (SELECT id_version FROM sigd_doc.tupa_version WHERE codigo = 'TUPA-2026')
ON CONFLICT (id_procedimiento, id_registro_version, codigo_variante) DO NOTHING;

INSERT INTO sigd_doc.tupa_tarifa_variante (
  id_procedimiento, id_registro_version, codigo_variante, nombre_variante,
  descripcion, monto, moneda, orden, fuente
)
SELECT p.id_procedimiento, p.registro_version_id, 'ESPECIAL_55', 'Pato macho reproductor / mayor tamaño',
       'Tarifa TUPA oficial categoría S/ 55.00', 55.00, 'PEN', 2, 'OFICIAL'
  FROM sigd_doc.tupa_procedimiento p
 WHERE p.codigo_ref = 'p3-fila-04'
   AND p.id_version = (SELECT id_version FROM sigd_doc.tupa_version WHERE codigo = 'TUPA-2026')
ON CONFLICT (id_procedimiento, id_registro_version, codigo_variante) DO NOTHING;

-- 2. Reasignación v3 de Mangos (p2-fila-09) hacia Coordinación de Manejo Forestal (COORD_MFOR)
UPDATE sigd_doc.configuracion_atencion_comercial
   SET activo = FALSE,
       observacion_institucional = 'Superada por v3 (asignación funcional a Manejo Forestal — COORD_MFOR).'
 WHERE codigo_tupa = 'p2-fila-09'
   AND version IN (1, 2);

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
  3,
  'a0000000-0000-0000-0000-000000000029'::uuid, -- COORD_MFOR (Forestal)
  'Mangos (Ciento)',
  'Ciento',
  15.00,
  FALSE,
  TRUE,
  TRUE,
  '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
  TRUE,
  TRUE,
  'Criterio funcional confirmado: Mangos atendidos por Forestal (COORD_MFOR) verificando stock antes del cobro en Tesorería.'
)
ON CONFLICT (codigo_tupa, version) DO UPDATE
  SET area_atencion_id = EXCLUDED.area_atencion_id,
      activo = TRUE,
      observacion_institucional = EXCLUDED.observacion_institucional;

-- 3. Habilitación integral de Ventas Agropecuarias en COORD_PAGR (stock/peso previo al pago)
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
) VALUES
  (
    'p2-fila-10', 1, 'a0000000-0000-0000-0000-00000000002b'::uuid,
    'Patos BB', 'Unidad', 15.00, FALSE, TRUE, TRUE,
    '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
    TRUE, TRUE, 'Venta agropecuaria COORD_PAGR sujeta a disponibilidad previa antes de pago.'
  ),
  (
    'p3-fila-02', 1, 'a0000000-0000-0000-0000-00000000002b'::uuid,
    'Pati Pollos', 'Unidad', 15.00, FALSE, TRUE, TRUE,
    '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
    TRUE, TRUE, 'Venta agropecuaria COORD_PAGR sujeta a disponibilidad previa antes de pago.'
  ),
  (
    'p3-fila-03', 1, 'a0000000-0000-0000-0000-00000000002b'::uuid,
    'Patos Adultos Hembras', 'Unidad', 40.00, FALSE, TRUE, TRUE,
    '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
    TRUE, TRUE, 'Venta agropecuaria COORD_PAGR sujeta a disponibilidad previa antes de pago.'
  ),
  (
    'p3-fila-04', 1, 'a0000000-0000-0000-0000-00000000002b'::uuid,
    'Patos Adultos Machos', 'Unidad', NULL, TRUE, TRUE, TRUE,
    '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
    TRUE, TRUE, 'Venta agropecuaria COORD_PAGR con variantes (S/ 50.00 / S/ 55.00) y stock previo al pago.'
  ),
  (
    'p3-fila-05', 1, 'a0000000-0000-0000-0000-00000000002b'::uuid,
    'Porcino para Consumo (Kg)', 'Kilogramo', 20.00, FALSE, TRUE, TRUE,
    '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
    TRUE, TRUE, 'Venta agropecuaria COORD_PAGR por peso (kg) verificado antes del pago.'
  ),
  (
    'p3-fila-06', 1, 'a0000000-0000-0000-0000-00000000002b'::uuid,
    'Porcino en Pie (Kg)', 'Kilogramo', NULL, TRUE, TRUE, TRUE,
    '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
    TRUE, TRUE, 'Venta agropecuaria COORD_PAGR por modalidad/peso (Reproductor S/ 25.00 / Carne S/ 15.00).'
  ),
  (
    'p3-fila-07', 1, 'a0000000-0000-0000-0000-00000000002b'::uuid,
    'Ganado Vacuno en Pie / Carcasa (Kg)', 'Kilogramo', NULL, TRUE, TRUE, TRUE,
    '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
    TRUE, TRUE, 'Venta agropecuaria COORD_PAGR por modalidad/peso (Carcasa S/ 20.00 / En Pie S/ 15.00).'
  )
ON CONFLICT (codigo_tupa, version) DO UPDATE
  SET area_atencion_id = EXCLUDED.area_atencion_id,
      activo = TRUE,
      precio_base = EXCLUDED.precio_base,
      tiene_variantes = EXCLUDED.tiene_variantes,
      observacion_institucional = EXCLUDED.observacion_institucional;

COMMIT;
