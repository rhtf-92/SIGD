-- Sincroniza el correlativo CUT con los CUT ya persistidos.
-- Los expedientes insertados por migraciones no consumen la secuencia anual,
-- por lo que la primera radicacion podia generar un codigo duplicado (23505).
-- Idempotente: nunca reduce el correlativo actual.

INSERT INTO sigd_tra.secuencia_anual_cut (anio_fiscal, ultimo_correlativo)
SELECT m.anio, m.max_correlativo
  FROM (
      SELECT split_part(codigo_expediente, '-', 2)::INT AS anio,
             MAX(split_part(codigo_expediente, '-', 3)::INT) AS max_correlativo
        FROM sigd_tra.expediente
       WHERE codigo_expediente ~ '^EXP-[0-9]{4}-[0-9]{6}$'
       GROUP BY 1
      UNION ALL
      SELECT split_part(codigo_expediente, '-', 2)::INT,
             MAX(split_part(codigo_expediente, '-', 3)::INT)
        FROM sigd_doc.expediente
       WHERE codigo_expediente ~ '^EXP-[0-9]{4}-[0-9]{6}$'
       GROUP BY 1
  ) m
 WHERE NOT EXISTS (
     SELECT 1 FROM sigd_tra.secuencia_anual_cut s
      WHERE s.anio_fiscal = m.anio
 )
ON CONFLICT (anio_fiscal) DO NOTHING;

UPDATE sigd_tra.secuencia_anual_cut s
   SET ultimo_correlativo = GREATEST(s.ultimo_correlativo, m.max_correlativo)
  FROM (
      SELECT split_part(codigo_expediente, '-', 2)::INT AS anio,
             MAX(split_part(codigo_expediente, '-', 3)::INT) AS max_correlativo
        FROM sigd_tra.expediente
       WHERE codigo_expediente ~ '^EXP-[0-9]{4}-[0-9]{6}$'
       GROUP BY 1
      UNION ALL
      SELECT split_part(codigo_expediente, '-', 2)::INT,
             MAX(split_part(codigo_expediente, '-', 3)::INT)
        FROM sigd_doc.expediente
       WHERE codigo_expediente ~ '^EXP-[0-9]{4}-[0-9]{6}$'
       GROUP BY 1
  ) m
 WHERE m.anio = s.anio_fiscal
   AND m.max_correlativo > s.ultimo_correlativo;
