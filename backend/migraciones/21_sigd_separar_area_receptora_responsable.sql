BEGIN;

ALTER TABLE sigd_tra.expediente
  ADD COLUMN IF NOT EXISTS area_responsable_id UUID
    REFERENCES sigd_org.area (area_id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_tra_expediente_area_responsable
  ON sigd_tra.expediente (area_responsable_id);

UPDATE sigd_tra.expediente AS tramite
   SET area_responsable_id = destino.area_id
  FROM sigd_doc.expediente AS documental
  JOIN sigd_doc.tipo_tramite_tupa AS tipo
    ON tipo.tipo_tramite_id = documental.tipo_tramite_id
  JOIN sigd_org.area AS destino
    ON lower(btrim(destino.nombre)) = lower(btrim(tipo.unidad_organica))
   AND destino.vigente = TRUE
 WHERE tramite.codigo_expediente = documental.codigo_expediente
   AND tramite.area_responsable_id IS NULL;

UPDATE sigd_doc.expediente AS documental
   SET area_actual_id = mesa.area_id
  FROM sigd_tra.expediente AS tramite
  JOIN sigd_org.area AS mesa
    ON mesa.codigo = 'MESA_PARTES' AND mesa.vigente = TRUE
  JOIN sigd_org.area AS destino
    ON destino.area_id = tramite.area_responsable_id
 WHERE tramite.codigo_expediente = documental.codigo_expediente
   AND documental.estado = 'REGISTRADO'
   AND documental.area_actual_id = destino.area_id
   AND tramite.area_destino_id = destino.area_id
   AND tramite.estado IN ('REGISTRADO', 'RECEPCIONADO')
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_rut.movimiento_tramite movimiento
      WHERE movimiento.expediente_id = tramite.expediente_id
   )
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_rut.movimiento_compensatorio movimiento
      WHERE movimiento.expediente_id = tramite.expediente_id
   );

UPDATE sigd_tra.expediente AS tramite
   SET area_destino_id = mesa.area_id
  FROM sigd_org.area AS mesa,
       sigd_org.area AS destino
 WHERE mesa.codigo = 'MESA_PARTES'
   AND mesa.vigente = TRUE
   AND destino.area_id = tramite.area_responsable_id
   AND tramite.area_destino_id = destino.area_id
   AND tramite.estado IN ('REGISTRADO', 'RECEPCIONADO')
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_rut.movimiento_tramite movimiento
      WHERE movimiento.expediente_id = tramite.expediente_id
   )
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_rut.movimiento_compensatorio movimiento
      WHERE movimiento.expediente_id = tramite.expediente_id
   );

COMMIT;
