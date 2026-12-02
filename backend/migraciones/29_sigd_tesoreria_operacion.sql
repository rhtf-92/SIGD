-- =============================================================================
-- Migración 29 · Bandeja operativa, conciliación auditable y acceso institucional
--
-- Aditiva. No actualiza pagos, expedientes ni cuentas existentes. La referencia
-- oficial se exige únicamente para nuevas verificaciones. Las rutas TUPA siguen
-- sujetas a aprobación institucional antes de derivar expedientes.
-- =============================================================================

BEGIN;

ALTER TABLE sigd_tesoreria.pago_evento
    ADD COLUMN IF NOT EXISTS registro_oficial_referencia VARCHAR(160) NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'chk_tesoreria_evento_conciliacion_oficial'
           AND conrelid = 'sigd_tesoreria.pago_evento'::regclass
    ) THEN
        ALTER TABLE sigd_tesoreria.pago_evento
            ADD CONSTRAINT chk_tesoreria_evento_conciliacion_oficial
            CHECK (
                estado_nuevo <> 'VERIFICADO'
                OR (registro_oficial_referencia IS NOT NULL
                    AND length(btrim(registro_oficial_referencia)) BETWEEN 3 AND 160)
            ) NOT VALID;
    END IF;
END;
$$;

-- Director supervisa Tesorería y aprueba rutas institucionales, sin permisos
-- para registrar ni validar pagos. El Superadministrador conserva solo lectura.
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
 CROSS JOIN sigd_org.permiso_sistema p
 WHERE r.codigo = 'DIRECTOR'
   AND p.codigo IN ('tesoreria:leer', 'tesoreria:rutas:aprobar')
ON CONFLICT DO NOTHING;

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
 CROSS JOIN sigd_org.permiso_sistema p
 WHERE r.codigo = 'ADMINISTRADOR'
   AND p.codigo = 'tesoreria:leer'
ON CONFLICT DO NOTHING;

-- Mantiene el rol operativo limitado al trabajo de Tesorería, sin facultades
-- de administración general heredadas de configuraciones previas.
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r, sigd_org.permiso_sistema p
 WHERE rp.rol_id = r.rol_id
   AND rp.permiso_id = p.permiso_id
   AND r.codigo = 'TESORERO'
   AND p.codigo NOT IN ('tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar');

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
 CROSS JOIN sigd_org.permiso_sistema p
 WHERE r.codigo = 'TESORERO'
   AND p.codigo IN ('tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar')
ON CONFLICT DO NOTHING;

-- Acceso de lectura por columna para que Tesorería consulte solo la información
-- necesaria de la bandeja, el CUT, el trámite y sus adjuntos.
GRANT SELECT (area_id, codigo, nombre) ON sigd_org.area TO sigd_app;
GRANT SELECT (expediente_id, estado_nuevo, area_actual_id)
    ON sigd_rut.estado_actual_expediente TO sigd_app;
GRANT SELECT (
    dni_solicitante, tipo_tramite_id, nombre_solicitante, fecha_radicacion,
    area_destino_id, estado
) ON sigd_tra.expediente TO sigd_app;
GRANT SELECT (expediente_id, asunto) ON sigd_tra.tramite TO sigd_app;
GRANT SELECT (tipo_tramite_id, codigo, denominacion, unidad_organica)
    ON sigd_doc.tipo_tramite_tupa TO sigd_app;
COMMIT;
