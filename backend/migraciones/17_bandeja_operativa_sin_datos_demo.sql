-- =============================================================================
-- Eliminación de los datos de demostración introducidos por la siembra original
-- de la migración 16. La bandeja debe operar únicamente con expedientes reales.
-- Idempotente: no falla si las filas ya fueron eliminadas.
-- =============================================================================

DELETE FROM sigd_rut.estado_actual_expediente
 WHERE expediente_id IN (
     'a0000000-0000-0000-0000-000000000101',
     'a0000000-0000-0000-0000-000000000102',
     'a0000000-0000-0000-0000-000000000103',
     'a0000000-0000-0000-0000-000000000104',
     'a0000000-0000-0000-0000-000000000105',
     'a0000000-0000-0000-0000-000000000106'
 );

DELETE FROM sigd_tra.expediente
 WHERE expediente_id IN (
     'a0000000-0000-0000-0000-000000000101',
     'a0000000-0000-0000-0000-000000000102',
     'a0000000-0000-0000-0000-000000000103',
     'a0000000-0000-0000-0000-000000000104',
     'a0000000-0000-0000-0000-000000000105',
     'a0000000-0000-0000-0000-000000000106'
 );

DELETE FROM sigd_auth.persona
 WHERE id_persona IN (
     'c0000000-0000-0000-0000-000000000001',
     'c0000000-0000-0000-0000-000000000002',
     'c0000000-0000-0000-0000-000000000003',
     'c0000000-0000-0000-0000-000000000004',
     'c0000000-0000-0000-0000-000000000005',
     'c0000000-0000-0000-0000-000000000006'
 );

DELETE FROM sigd_doc.serie_documental_ccd
 WHERE codigo IN (
     'CCD-SA-TIT', 'CCD-SA-ACTA', 'CCD-SA-MAT', 'CCD-SA-CON',
     'CCD-DG-RES', 'CCD-UA-PPP'
 );
