-- =============================================================================
-- Migración 23 · Configuración explícita de exención documental en TUPA
-- =============================================================================

ALTER TABLE sigd_tupa.tramite_version
    ADD COLUMN IF NOT EXISTS requiere_adjuntos BOOLEAN NOT NULL DEFAULT TRUE;

SELECT set_config('sigd.tupa_correccion_vigente', 'on', false);

UPDATE sigd_tupa.tramite_version tv
   SET requiere_adjuntos = FALSE
  FROM sigd_tupa.version v
 WHERE v.version_id = tv.version_id
   AND v.estado = 'VIGENTE'
   AND (
     tv.codigo IN ('03', '10', '11', '12', '13', '15', '18', '19', '20', '27', '28', '29', '47', '48')
     OR NOT EXISTS (
       SELECT 1
         FROM sigd_tupa.tramite_requisito r
        WHERE r.tramite_version_id = tv.tramite_version_id
     )
   );

SELECT set_config('sigd.tupa_correccion_vigente', 'off', false);
