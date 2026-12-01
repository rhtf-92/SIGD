-- =============================================================================
-- ROLLBACK MIGRACIÓN 56: JERARQUÍA ORGANIZACIONAL Y CARGOS DEL IES PÚBLICO
-- =============================================================================

BEGIN;

DELETE FROM sigd_org.area
 WHERE codigo IN ('SA', 'UI', 'UFC', 'UBE', 'AC', 'ADM', 'CA')
   AND area_id IN (
       'a0000000-0000-0000-0000-000000000004'::UUID,
       'a0000000-0000-0000-0000-000000000005'::UUID,
       'a0000000-0000-0000-0000-000000000006'::UUID,
       'a0000000-0000-0000-0000-000000000007'::UUID,
       'a0000000-0000-0000-0000-000000000008'::UUID,
       'a0000000-0000-0000-0000-000000000009'::UUID,
       'a0000000-0000-0000-0000-000000000010'::UUID
   );

DELETE FROM sigd_org.cargo
 WHERE codigo IN (
     'JEFE_UNIDAD_INVESTIGACION',
     'JEFE_FORMACION_CONTINUA',
     'JEFE_BIENESTAR_EMPLEABILIDAD',
     'RESPONSABLE_CALIDAD',
     'JEFE_ADMINISTRACION',
     'COORDINADOR_PROGRAMA_ESTUDIOS'
 )
 AND NOT EXISTS (
     SELECT 1 FROM sigd_org.asignacion_personal ap WHERE ap.cargo_id = sigd_org.cargo.cargo_id
 );

COMMIT;
