-- Reversión controlada de Migración 48 (IMP-03)
-- Solo elimina objetos introducidos por 48_sigd_org_autoridades_delegaciones_participantes.sql.
-- NO toca M41, M43–M47 ni historial de expedientes.

BEGIN;

DROP TABLE IF EXISTS sigd_org.participante_temporal;
DROP TABLE IF EXISTS sigd_org.delegacion_facultad;

DELETE FROM sigd_org.capacidad_permiso
 WHERE id_capacidad IN (
   SELECT id_capacidad FROM sigd_org.capacidad_sistema
    WHERE codigo IN (
      'VALIDADOR_VINCULOS_ACADEMICOS',
      'VALIDADOR_VINCULOS_LABORALES',
      'VALIDADOR_VINCULOS_DIRECTIVOS'
    )
 );

DELETE FROM sigd_org.usuario_capacidad
 WHERE id_capacidad IN (
   SELECT id_capacidad FROM sigd_org.capacidad_sistema
    WHERE codigo IN (
      'VALIDADOR_VINCULOS_ACADEMICOS',
      'VALIDADOR_VINCULOS_LABORALES',
      'VALIDADOR_VINCULOS_DIRECTIVOS'
    )
 );

DELETE FROM sigd_org.capacidad_sistema
 WHERE codigo IN (
   'VALIDADOR_VINCULOS_ACADEMICOS',
   'VALIDADOR_VINCULOS_LABORALES',
   'VALIDADOR_VINCULOS_DIRECTIVOS'
 );

DELETE FROM sigd_org.permiso_sistema
 WHERE codigo = 'IDENTIDAD_VINCULO_VALIDAR'
   AND NOT EXISTS (
     SELECT 1 FROM sigd_org.rol_permiso rp
      WHERE rp.permiso_id = sigd_org.permiso_sistema.permiso_id
   );

COMMIT;
