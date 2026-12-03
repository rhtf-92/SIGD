-- Reconciliacion de esquemas creados por versiones previas de las migraciones 03, 05 y 06.
ALTER TABLE sigd_org.area ADD COLUMN IF NOT EXISTS path LTREE;
UPDATE sigd_org.area
   SET path = text2ltree('a.' || replace(codigo, '.', '_'))
 WHERE path IS NULL;
ALTER TABLE sigd_org.area ALTER COLUMN path SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_area_path ON sigd_org.area (path);

ALTER TABLE sigd_org.calendario_laboral
    ADD COLUMN IF NOT EXISTS anio INT GENERATED ALWAYS AS (EXTRACT(YEAR FROM fecha)::INT) STORED;
ALTER TABLE sigd_org.calendario_laboral
    ADD COLUMN IF NOT EXISTS es_feriado BOOLEAN GENERATED ALWAYS AS (NOT es_laborable) STORED;
ALTER TABLE sigd_org.calendario_laboral
    ADD COLUMN IF NOT EXISTS registrado_por UUID NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_calendario_fecha_unidad
    ON sigd_org.calendario_laboral (fecha, unidad_territorial);

ALTER TABLE sigd_tra.expediente ADD COLUMN IF NOT EXISTS numero VARCHAR(30);
UPDATE sigd_tra.expediente SET numero = codigo_expediente WHERE numero IS NULL;
ALTER TABLE sigd_tra.expediente ALTER COLUMN numero SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_tra_expediente_numero
    ON sigd_tra.expediente (numero);

ALTER TABLE sigd_tra.expediente ADD COLUMN IF NOT EXISTS dni_solicitante CHAR(8);
ALTER TABLE sigd_tra.expediente ADD COLUMN IF NOT EXISTS tipo_documental_id UUID;
UPDATE sigd_tra.expediente
   SET tipo_documental_id = (
       SELECT d.tipo_documental_id
         FROM sigd_doc.tipo_documento d
        WHERE d.codigo = 'REGISTRO_CIUDADANO' AND d.vigente = TRUE
        ORDER BY d.tipo_documental_id
        LIMIT 1
   )
 WHERE tipo_documental_id IS NULL;

ALTER TABLE sigd_tra.expediente
    ADD COLUMN IF NOT EXISTS area_destino_id UUID
        REFERENCES sigd_org.area (area_id) ON DELETE RESTRICT;
UPDATE sigd_tra.expediente
   SET area_destino_id = (
       SELECT a.area_id
         FROM sigd_org.area a
        WHERE a.codigo IN ('MESA_PARTES', 'MP-VIRT') AND a.vigente = TRUE
        ORDER BY CASE WHEN a.codigo = 'MESA_PARTES' THEN 0 ELSE 1 END
        LIMIT 1
   )
 WHERE area_destino_id IS NULL;

ALTER TABLE sigd_tra.expediente
    ADD COLUMN IF NOT EXISTS estado VARCHAR(30) NOT NULL DEFAULT 'REGISTRADO';
UPDATE sigd_tra.expediente SET estado = 'REGISTRADO' WHERE estado IS NULL;
ALTER TABLE sigd_tra.expediente ALTER COLUMN estado SET NOT NULL;

ALTER TABLE sigd_tra.tramite ADD COLUMN IF NOT EXISTS codigo_tramite VARCHAR(30);
ALTER TABLE sigd_tra.tramite
    ADD COLUMN IF NOT EXISTS estado VARCHAR(30) NOT NULL DEFAULT 'REGISTRADO';
UPDATE sigd_tra.tramite SET estado = 'REGISTRADO' WHERE estado IS NULL;
ALTER TABLE sigd_tra.tramite ALTER COLUMN estado SET NOT NULL;
ALTER TABLE sigd_tra.tramite ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMPTZ;

ALTER TABLE sigd_rut.estado_actual_expediente ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMPTZ;
ALTER TABLE sigd_rut.estado_actual_expediente ADD COLUMN IF NOT EXISTS usuario_actual_id UUID;
ALTER TABLE sigd_rut.estado_actual_expediente ADD COLUMN IF NOT EXISTS secuencia BIGINT;
UPDATE sigd_rut.estado_actual_expediente SET secuencia = 1 WHERE secuencia IS NULL;
ALTER TABLE sigd_rut.estado_actual_expediente ALTER COLUMN secuencia SET NOT NULL;
ALTER TABLE sigd_rut.estado_actual_expediente ADD COLUMN IF NOT EXISTS evento TEXT;
UPDATE sigd_rut.estado_actual_expediente SET evento = estado_nuevo WHERE evento IS NULL;
ALTER TABLE sigd_rut.estado_actual_expediente ALTER COLUMN evento SET NOT NULL;
ALTER TABLE sigd_rut.estado_actual_expediente ADD COLUMN IF NOT EXISTS id_movimiento UUID;
ALTER TABLE sigd_rut.estado_actual_expediente ADD COLUMN IF NOT EXISTS fecha_hora TIMESTAMPTZ(3);
UPDATE sigd_rut.estado_actual_expediente
   SET fecha_hora = actualizado_en
 WHERE fecha_hora IS NULL;
ALTER TABLE sigd_rut.estado_actual_expediente ALTER COLUMN fecha_hora SET NOT NULL;
ALTER TABLE sigd_rut.estado_actual_expediente ADD COLUMN IF NOT EXISTS usuario_operador_id UUID;
UPDATE sigd_rut.estado_actual_expediente
   SET usuario_operador_id = usuario_actual_id
 WHERE usuario_operador_id IS NULL;

-- No se eliminan objetos de Reportes. La migracion historica ya creo las vistas
-- materializadas; fallar de forma explicita si el cluster difiere evita perder tablas.
DO $validar_reportes$
DECLARE
    v_nombre TEXT;
    v_rel REGCLASS;
    v_tipo "char";
BEGIN
    FOREACH v_nombre IN ARRAY ARRAY[
        'sigd_tra.mv_kpis_mgd_mensual',
        'sigd_tra.mv_tiempos_retencion_area'
    ]
    LOOP
        v_rel := to_regclass(v_nombre);
        IF v_rel IS NULL THEN
            RAISE EXCEPTION 'Falta la vista materializada requerida: %', v_nombre;
        END IF;
        SELECT relkind INTO v_tipo FROM pg_class WHERE oid = v_rel;
        IF v_tipo <> 'm' THEN
            RAISE EXCEPTION 'Se esperaba una vista materializada para %, se encontro relkind=%',
                v_nombre, v_tipo;
        END IF;
    END LOOP;
END;
$validar_reportes$;
