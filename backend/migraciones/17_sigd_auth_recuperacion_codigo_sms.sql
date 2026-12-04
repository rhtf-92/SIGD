ALTER TABLE sigd_auth.recuperacion_password
    ADD COLUMN IF NOT EXISTS intentos_fallidos SMALLINT NOT NULL DEFAULT 0
        CHECK (intentos_fallidos BETWEEN 0 AND 5);

UPDATE sigd_auth.recuperacion_password
   SET usado_en = now()
 WHERE usado_en IS NULL;
