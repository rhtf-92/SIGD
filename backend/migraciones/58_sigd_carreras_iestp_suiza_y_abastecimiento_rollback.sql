-- =============================================================================
-- ROLLBACK MIGRACIÓN 58: CARRERAS PROFESIONALES DEL IESTP "SUIZA" Y ABASTECIMIENTO
-- =============================================================================

UPDATE sigd_org.area
SET vigente = FALSE
WHERE codigo IN (
  'ABAST', 'VIG',
  'PE_ADM', 'PE_TURISMO', 'PE_ASIST', 'PE_CONT', 'PE_CONSTR',
  'PE_DSI', 'PE_ELECT', 'PE_ENF', 'PE_FOREST', 'PE_MECAUT', 'PE_AGRO'
);
