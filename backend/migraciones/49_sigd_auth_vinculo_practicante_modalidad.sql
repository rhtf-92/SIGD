-- Migración 49: DEC-003B — Diferenciación tipada de PRACTICANTE_INTERNO (ACADEMICA vs ADMINISTRATIVA)
-- Control transaccional gestionado atómicamente por el runner oficial (backend/src/db/migrate.ts).
-- Aditiva y no destructiva: NO modifica registros históricos ni asigna subtipos automáticamente a filas previas.

ALTER TABLE sigd_auth.vinculo_institucional
  ADD COLUMN IF NOT EXISTS modalidad_practica varchar(20),
  ADD COLUMN IF NOT EXISTS area_receptora_id uuid REFERENCES sigd_org.area(area_id),
  ADD COLUMN IF NOT EXISTS supervisor_id uuid REFERENCES sigd_auth.cuenta_usuario(id_usuario);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_vinculo_modalidad_practica_valores'
       AND conrelid = 'sigd_auth.vinculo_institucional'::regclass
  ) THEN
    ALTER TABLE sigd_auth.vinculo_institucional
      ADD CONSTRAINT chk_vinculo_modalidad_practica_valores
      CHECK (modalidad_practica IS NULL OR modalidad_practica IN ('ACADEMICA', 'ADMINISTRATIVA'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_vinculo_modalidad_solo_practicante'
       AND conrelid = 'sigd_auth.vinculo_institucional'::regclass
  ) THEN
    ALTER TABLE sigd_auth.vinculo_institucional
      ADD CONSTRAINT chk_vinculo_modalidad_solo_practicante
      CHECK (tipo_vinculo = 'PRACTICANTE_INTERNO' OR modalidad_practica IS NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_vinculo_practicante_modalidad
  ON sigd_auth.vinculo_institucional (tipo_vinculo, modalidad_practica, estado)
  WHERE tipo_vinculo = 'PRACTICANTE_INTERNO';
