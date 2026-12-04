BEGIN;

INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, nivel, vigente)
SELECT 'DIRECCION', 'Dirección General', NULL, 'a.DIRECCION'::ltree, 1, TRUE
 WHERE NOT EXISTS (
   SELECT 1
     FROM sigd_org.area
    WHERE codigo = 'DIRECCION'
       OR lower(btrim(nombre)) = lower('Dirección General')
 )
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, nivel, vigente)
SELECT 'SECRETARIA_ACADEMICA',
       'Secretaría Académica',
       (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIRECCION' AND vigente LIMIT 1),
       'a.SECRETARIA_ACADEMICA'::ltree,
       CASE
         WHEN EXISTS (SELECT 1 FROM sigd_org.area WHERE codigo = 'DIRECCION' AND vigente) THEN 2
         ELSE 1
       END,
       TRUE
 WHERE NOT EXISTS (
   SELECT 1
     FROM sigd_org.area
    WHERE codigo = 'SECRETARIA_ACADEMICA'
       OR lower(btrim(nombre)) = lower('Secretaría Académica')
 )
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, nivel, vigente)
SELECT 'MESA_PARTES', 'Mesa de Partes', NULL, 'a.MESA_PARTES'::ltree, 1, TRUE
 WHERE NOT EXISTS (
   SELECT 1
     FROM sigd_org.area
    WHERE codigo = 'MESA_PARTES'
       OR lower(btrim(nombre)) = lower('Mesa de Partes')
 )
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, nivel, vigente)
SELECT datos.codigo,
       datos.nombre,
       (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIRECCION' AND vigente LIMIT 1),
       text2ltree('a.' || datos.codigo),
       CASE
         WHEN EXISTS (SELECT 1 FROM sigd_org.area WHERE codigo = 'DIRECCION' AND vigente) THEN 2
         ELSE 1
       END,
       TRUE
  FROM (VALUES
    ('UNIDAD_ACADEMICA', 'Unidad Académica'),
    ('AREA_ACADEMICA', 'Área Académica'),
    ('SECRETARIA_GENERAL', 'Secretaría General'),
    ('ADMINISTRACION', 'Administración'),
    ('BIBLIOTECA', 'Biblioteca'),
    ('ABASTECIMIENTOS', 'Abastecimientos'),
    ('TOPICO', 'Tópico')
  ) AS datos(codigo, nombre)
 WHERE NOT EXISTS (
   SELECT 1
     FROM sigd_org.area existente
    WHERE existente.codigo = datos.codigo
       OR lower(btrim(existente.nombre)) = lower(btrim(datos.nombre))
 )
ON CONFLICT (codigo) DO NOTHING;

-- Los trámites TUPA se asignan a su dependencia especializada; los que no
-- declaran una dependencia distinta conservan Mesa de Partes como destino.
WITH destinos(codigo, unidad_organica) AS (
  VALUES
    ('TUPA-01', 'Secretaría Académica'),
    ('TUPA-02', 'Unidad Académica'),
    ('TUPA-03', 'Secretaría Académica'),
    ('TUPA-04', 'Mesa de Partes'),
    ('TUPA-05', 'Área Académica'),
    ('TUPA-06', 'Área Académica'),
    ('TUPA-07', 'Área Académica'),
    ('TUPA-08', 'Mesa de Partes'),
    ('TUPA-09', 'Secretaría General'),
    ('TUPA-10', 'Biblioteca'),
    ('TUPA-11', 'Secretaría Académica'),
    ('TUPA-12', 'Biblioteca'),
    ('TUPA-13', 'Secretaría Académica'),
    ('TUPA-14', 'Secretaría General'),
    ('TUPA-15', 'Unidad Académica'),
    ('TUPA-16', 'Mesa de Partes'),
    ('TUPA-17', 'Mesa de Partes'),
    ('TUPA-18', 'Secretaría Académica'),
    ('TUPA-19', 'Secretaría Académica'),
    ('TUPA-20', 'Secretaría Académica'),
    ('TUPA-21', 'Área Académica'),
    ('TUPA-22', 'Mesa de Partes'),
    ('TUPA-23', 'Área Académica'),
    ('TUPA-24', 'Dirección General'),
    ('TUPA-25', 'Secretaría Académica'),
    ('TUPA-26', 'Mesa de Partes'),
    ('TUPA-27', 'Dirección General'),
    ('TUPA-28', 'Secretaría Académica'),
    ('TUPA-29', 'Secretaría Académica'),
    ('TUPA-30', 'Secretaría Académica'),
    ('TUPA-31', 'Secretaría Académica'),
    ('TUPA-32', 'Secretaría Académica'),
    ('TUPA-33', 'Secretaría Académica'),
    ('TUPA-34', 'Secretaría Académica'),
    ('TUPA-35', 'Secretaría Académica'),
    ('TUPA-36', 'Secretaría Académica'),
    ('TUPA-37', 'Secretaría Académica'),
    ('TUPA-38', 'Secretaría Académica'),
    ('TUPA-39', 'Secretaría Académica'),
    ('TUPA-40', 'Secretaría Académica'),
    ('TUPA-41', 'Secretaría Académica'),
    ('TUPA-42', 'Secretaría Académica'),
    ('TUPA-43', 'Secretaría Académica'),
    ('TUPA-44', 'Secretaría Académica'),
    ('TUPA-45', 'Secretaría Académica'),
    ('TUPA-46', 'Secretaría Académica'),
    ('TUPA-47', 'Tópico'),
    ('TUPA-48', 'Mesa de Partes')
)
UPDATE sigd_doc.tipo_tramite_tupa AS tipo
   SET unidad_organica = destinos.unidad_organica
  FROM destinos
 WHERE tipo.codigo = destinos.codigo
   AND tipo.unidad_organica IS DISTINCT FROM destinos.unidad_organica;

UPDATE sigd_doc.expediente AS documental
   SET area_actual_id = destino.area_id
  FROM sigd_doc.tipo_tramite_tupa AS tipo,
       sigd_org.area AS mesa,
       sigd_org.area AS destino
 WHERE documental.tipo_tramite_id = tipo.tipo_tramite_id
   AND documental.estado = 'REGISTRADO'
   AND documental.area_actual_id = mesa.area_id
   AND mesa.codigo = 'MESA_PARTES'
   AND mesa.vigente = TRUE
   AND lower(btrim(destino.nombre)) = lower(btrim(tipo.unidad_organica))
   AND destino.vigente = TRUE
   AND destino.area_id <> mesa.area_id
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_tra.expediente tramite
       JOIN sigd_rut.movimiento_tramite movimiento
         ON movimiento.expediente_id = tramite.expediente_id
      WHERE tramite.codigo_expediente = documental.codigo_expediente
   )
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_tra.expediente tramite
       JOIN sigd_rut.movimiento_compensatorio movimiento
         ON movimiento.expediente_id = tramite.expediente_id
      WHERE tramite.codigo_expediente = documental.codigo_expediente
   );

UPDATE sigd_tra.expediente AS tramite
   SET area_destino_id = documental.area_actual_id
  FROM sigd_doc.expediente AS documental,
       sigd_org.area AS mesa
 WHERE tramite.codigo_expediente = documental.codigo_expediente
   AND tramite.estado IN ('REGISTRADO', 'RECEPCIONADO')
   AND tramite.area_destino_id = mesa.area_id
   AND mesa.codigo = 'MESA_PARTES'
   AND mesa.vigente = TRUE
   AND documental.area_actual_id <> mesa.area_id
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
